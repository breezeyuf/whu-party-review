from __future__ import annotations

import threading
import time
from datetime import timedelta

from sqlalchemy import event as sqlalchemy_event, text

from config import WORKER_ENABLED
from database import SessionLocal
from models import Job, Material, Submission
from utils import get_setting, now
from diagnostics import event, log_exception
from services.ai_job_policy import AiJobRejected, validate_ai_job, lock_submission, job_actor, require_no_other_job

# 站内消息里的任务类型 / 状态用中文，避免界面出现英文枚举
_JOB_TYPE_NAME = {
    "PARSE": "材料解析",
    "AI_CHECK": "AI 校验",
    "BATCH_AI_CHECK": "批量 AI 校验",
    "BATCH_UPLOAD": "批量上传",
    "EXPORT": "数据导出",
}
_JOB_STATUS_NAME = {
    "QUEUED": "排队中",
    "RUNNING": "运行中",
    "SUCCEEDED": "已完成",
    "PARTIAL": "部分失败",
    "FAILED": "失败",
}


_stop = threading.Event()
_threads: list[threading.Thread] = []
_last_scan = 0.0


class _LostAttempt(Exception):
    """Another claim owns the job; discard this attempt's database work."""


def start_workers() -> None:
    _stop.clear()
    if not WORKER_ENABLED:
        event("worker.disabled")
        return
    n = 2
    db = SessionLocal()
    try:
        cfg = get_setting(db, "worker", {"concurrency": 2, "heartbeat_timeout_s": 300})
        n = int(cfg.get("concurrency") or 2)
        timeout = int(cfg.get("heartbeat_timeout_s") or 300)
        _recover(db, timeout)
        db.commit()
    except Exception as e:
        log_exception("worker.recovery_failed", e)
        db.rollback()
    finally:
        db.close()
    for i in range(max(1, n)):
        t = threading.Thread(target=_loop, name=f"worker-{i}", daemon=True)
        t.start()
        _threads.append(t)
    recovery = threading.Thread(target=_recovery_loop, name="worker-recovery", daemon=True)
    recovery.start()
    _threads.append(recovery)
    event("worker.started", threads=len(_threads))


def stop_workers() -> None:
    _stop.set()
    from ai.ocr import shutdown as ocr_shutdown
    ocr_shutdown()


def _loop() -> None:
    global _last_scan
    while not _stop.is_set():
        did = False
        db = SessionLocal()
        try:
            job = _claim(db)
            if job:
                did = True
                _run_claimed(db, job)
            if time.time() - _last_scan > 600:
                _scan(db)
                _last_scan = time.time()
            db.commit()
        except Exception as e:
            db.rollback()
            log_exception("worker.loop_failed", e)
        finally:
            db.close()
        if not did:
            with SessionLocal() as settings_db:
                delay = get_setting(settings_db, 'worker', {}).get('poll_interval_s', 1)
            _stop.wait(max(0.1, float(delay)))


def _claim(db) -> Job | None:
    row = db.execute(
        text("SELECT id FROM jobs WHERE status='QUEUED' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1")
    ).first()
    if not row:
        return None
    job = db.query(Job).filter(Job.id == row[0]).first()
    if not job:
        return None
    job.status = "RUNNING"
    job.stage_text = "执行中"
    # Together with attempts this is a claim generation, including manual retries
    # which reset attempts. Preserve uniqueness if the system clock moves back.
    job.started_at = max(now(), job.started_at + timedelta(microseconds=1)) if job.started_at else now()
    job.heartbeat_at = now()
    job.attempts = (job.attempts or 0) + 1
    db.flush()
    # 先提交领取结果：任务随后失败/回滚时 attempts 不会丢失，避免无限重试
    db.commit()
    job._worker_attempt = (job.id, job.attempts, job.started_at)
    return job


def _lock_attempt(db, attempt, *, protect=False):
    job_id, attempts, started_at = attempt
    with db.no_autoflush:
        return (db.query(Job).filter(Job.id == job_id, Job.status == "RUNNING",
                                    Job.attempts == attempts, Job.started_at == started_at)
                .with_for_update(read=protect, key_share=True).populate_existing().first())


def _no_business_commit(db):
    # Releasing the outer transaction would release the execution lock. Savepoints
    # used by parsing/imports remain supported; only the worker commits the result.
    if not db.in_nested_transaction():
        raise RuntimeError("Job handlers must not commit the worker transaction")


def _run_claimed(db, job: Job) -> None:
    attempt = job._worker_attempt
    job = _lock_attempt(db, attempt, protect=True)
    if job is None:
        db.rollback()
        return
    job._worker_attempt = attempt
    # FOR KEY SHARE survives until the business result commits or rolls back. It
    # permits heartbeat UPDATEs but makes recovery's FOR UPDATE SKIP LOCKED skip
    # an active handler even if its heartbeat thread has stalled.
    sqlalchemy_event.listen(db, "before_commit", _no_business_commit)
    try:
        _run(db, job)
    finally:
        sqlalchemy_event.remove(db, "before_commit", _no_business_commit)


def _recovery_loop() -> None:
    while not _stop.is_set():
        timeout = 300
        try:
            with SessionLocal() as db:
                cfg = get_setting(db, "worker", {})
                timeout = max(1, int(cfg.get("heartbeat_timeout_s") or 300))
                _recover(db, timeout)
                db.commit()
        except Exception as exc:
            log_exception("worker.recovery_failed", exc)
        _stop.wait(min(30, max(1, timeout / 3)))


def _recover(db, timeout: int) -> int:
    cutoff = now() - timedelta(seconds=max(1, timeout))
    jobs = (db.query(Job).filter(Job.status == "RUNNING")
            .filter((Job.heartbeat_at.is_(None)) | (Job.heartbeat_at < cutoff))
            .order_by(Job.id).with_for_update(skip_locked=True).limit(100).all())
    for job in jobs:
        if job.job_type == "BATCH_AI_CHECK" and db.query(Job.id).filter(Job.parent_id == job.id).first():
            # A split parent is a coordinator, not an executing attempt. Its
            # heartbeat naturally stops while children run; do not retry/split it.
            _bump_parent(db, job.id, True)
            if job.status == "RUNNING":
                job.stage_text = "等待子任务完成"
        else:
            _apply_fail(db, job, "任务执行中断，正在重试" if job.attempts < (job.max_attempts or 3)
                        else "任务执行中断，已达到自动重试上限")
            if job.parent_id:
                _bump_parent(db, job.parent_id, False)
    db.flush()
    return len(jobs)


def _heartbeat(db, job: Job) -> None:
    job.heartbeat_at = now()
    db.flush()


def _fail(db, job: Job, err: str, *, attempt=None) -> bool:
    attempt = attempt or job._worker_attempt
    job_id = attempt[0]
    if not db.is_active:
        db.rollback()
    try:
        fresh = _lock_attempt(db, attempt)
        if fresh is None:
            db.rollback()
            return False
        _apply_fail(db, fresh, err)
        return True
    except Exception as exc:
        log_exception("worker.failure_record_failed", exc, job_id=job_id)
        # 会话可能处于 aborted 状态（如 run_check 内部 flush 失败），回滚后重新加载任务再写
        db.rollback()
        fresh = _lock_attempt(db, attempt)
        if fresh:
            try:
                _apply_fail(db, fresh, err)
                return True
            except Exception as exc:
                log_exception("worker.failure_retry_record_failed", exc, job_id=job_id)
                db.rollback()
    return False


def _apply_fail(db, job: Job, err: str) -> None:
    job.error = err[:800]
    if job.attempts < (job.max_attempts or 3):
        job.status = "QUEUED"
        job.stage_text = "等待重试"
        job.finished_at = None
        job.heartbeat_at = None
    else:
        job.status = "FAILED"
        job.finished_at = now()
        _notify_done(db, job)
    _sync_failed_ai_attempt(db, job)
    db.flush()


def _sync_failed_ai_attempt(db, job: Job) -> None:
    if job.job_type != "AI_CHECK":
        return
    sid = (job.params or {}).get("submission_id") or job.target_id
    if sid is None:
        return
    # Keep the reference check in the UPDATE so recovery never replaces the
    # status of a newer job, even if another transaction switched the pointer.
    db.query(Submission).filter(
        Submission.id == sid,
        Submission.ai_job_id == job.id,
        Submission.ai_status.in_(("QUEUED", "RUNNING")),
    ).update({Submission.ai_status: job.status}, synchronize_session="fetch")


def _ok(db, job: Job, result=None, status="SUCCEEDED") -> None:
    attempt = job._worker_attempt
    with db.no_autoflush:
        owned = (db.query(Job.id).filter(Job.id == attempt[0], Job.status == "RUNNING",
                                        Job.attempts == attempt[1], Job.started_at == attempt[2])
                 .with_for_update(key_share=True).first())
    if owned is None:
        db.rollback()
        raise _LostAttempt()
    job.status = status
    job.progress = 100
    job.result = result
    job.error = None
    job.finished_at = now()
    db.flush()
    _notify_done(db, job)


def _notify_done(db, job: Job) -> None:
    if not job.created_by:
        return
    try:
        from services.messages import send_message
        send_message(db, job.created_by, "JOB_DONE",
                     f"任务 {_JOB_TYPE_NAME.get(job.job_type, job.job_type)} #{job.id} {_JOB_STATUS_NAME.get(job.status, job.status)}",
                     job.error or "", "job", job.id)
    except Exception as exc:
        log_exception("worker.notification_failed", exc, job_id=job.id)


def _run(db, job: Job) -> None:
    attempt = getattr(job, "_worker_attempt", None)
    job_id, job_type, parent_id = job.id, job.job_type, getattr(job, "parent_id", None)
    pulse_stop = threading.Event()
    pulse = threading.Thread(target=_pulse, args=(job_id, pulse_stop), kwargs={"attempt": attempt}, daemon=True)
    pulse.start()
    try:
        if job.job_type == "PARSE":
            from ai.pipeline import parse_version
            vid = (job.params or {}).get("version_id") or job.target_id
            parse_version(db, int(vid))
            _ok(db, job, {"version_id": vid})
        elif job.job_type == "AI_CHECK":
            from ai.pipeline import run_check
            sid = (job.params or {}).get("submission_id") or job.target_id
            trig = (job.params or {}).get("trigger_type") or "REVIEW"
            use_llm = (job.params or {}).get("use_llm", True)
            sub = validate_ai_job(db, job)
            sub.ai_status = "RUNNING"
            sub.ai_job_id = job.id
            report = run_check(db, int(sid), trig, job.created_by, job.id, use_llm=use_llm)
            _ok(db, job, {"report_id": report.id, "report_no": report.report_no})
            if job.parent_id:
                _bump_parent(db, job.parent_id, True)
        elif job.job_type == "BATCH_AI_CHECK":
            kids = db.query(Job).filter(Job.parent_id == job.id).all()
            if not kids:
                ids = (job.params or {}).get("submission_ids") or []
                if not ids:
                    _ok(db, job, {"total": 0, "failed": 0})
                    return
                for sid in sorted(ids):
                    sub = lock_submission(db, sid)
                    job_actor(db, job, sub)
                    require_no_other_job(db, sub, job)
                children = []
                for sid in ids:
                    child = Job(
                        job_type="AI_CHECK", status="QUEUED", parent_id=job.id,
                        target_type="submission", target_id=sid,
                        params={"submission_id": sid, "trigger_type": "BATCH", "use_llm": True, **{k: v for k, v in (job.params or {}).items() if k in ("actor_role", "actor_org_id")}},
                        created_by=job.created_by, created_at=now(),
                    )
                    db.add(child)
                    children.append(child)
                db.flush()
                for child in children:
                    sub = db.get(Submission, child.target_id)
                    if sub:
                        sub.ai_status = "QUEUED"
                        sub.ai_job_id = child.id
                db.flush()
                job.stage_text = "已拆分子任务"
                job.status = "RUNNING"
                return
            _bump_parent(db, job.id, True)
        elif job.job_type == "BATCH_UPLOAD":
            from services.importer import process_batch_upload
            process_batch_upload(db, job)
            _ok(db, job, job.result)
        elif job.job_type == "EXPORT":
            from services.exporter import run_export_job
            run_export_job(db, job)
            _ok(db, job, job.result)
        elif job.job_type == "NOTICE_BATCH":
            from services.completion_batch import run_notice_batch
            _ok(db, job, run_notice_batch(db, job))
        else:
            _fail(db, job, f"未知任务类型 {job.job_type}", attempt=attempt)
    except AiJobRejected as exc:
        job.status = "FAILED"
        job.error = exc.biz_message
        job.stage_text = "检查已停止：权限或状态已变化"
        job.finished_at = now()
        _sync_failed_ai_attempt(db, job)
        db.flush()
        _notify_done(db, job)
        if parent_id:
            _bump_parent(db, parent_id, False)
    except _LostAttempt:
        db.rollback()
    except Exception as e:
        log_exception("worker.job_failed", e, job_id=job_id, job_type=job_type)
        owned = _fail(db, job, "任务执行失败，请联系管理员并提供任务编号", attempt=attempt)
        if owned and job_type == "AI_CHECK" and parent_id:
            _bump_parent(db, parent_id, False)
    finally:
        pulse_stop.set()
        pulse.join(timeout=2)


def _pulse(job_id, stopped, interval=5, *, attempt=None):
    while not stopped.wait(interval):
        try:
            with SessionLocal() as heartbeat_db:
                # Avoid blocking shutdown when the worker has already locked its final result.
                heartbeat_db.execute(text("SET LOCAL lock_timeout = '500ms'"))
                query = heartbeat_db.query(Job).filter(Job.id == job_id, Job.status == 'RUNNING')
                if attempt is not None:
                    query = query.filter(Job.attempts == attempt[1], Job.started_at == attempt[2])
                changed = query.update(
                    {'heartbeat_at': now()}, synchronize_session=False)
                heartbeat_db.commit()
                if not changed:
                    return
        except Exception:
            continue


def _bump_parent(db, parent_id: int, ok: bool) -> None:
    # FOR NO KEY UPDATE serialises sibling workers without conflicting with the FK KEY SHARE lock
    # each child's own update holds on this row (plain FOR UPDATE deadlocks between siblings).
    p = db.query(Job).filter(Job.id == parent_id).with_for_update(key_share=True).populate_existing().first()
    if not p:
        return
    kids = [s for (s,) in db.query(Job.status).filter(Job.parent_id == parent_id).all()]
    done = sum(1 for s in kids if s in ("SUCCEEDED", "FAILED", "PARTIAL", "CANCELLED"))
    failed = sum(1 for s in kids if s == "FAILED")
    p.done_count = done
    p.failed_count = failed
    p.progress = int(100 * done / max(1, len(kids) or p.total or 1))
    p.heartbeat_at = now()
    if kids and done >= len(kids):
        st = "SUCCEEDED" if failed == 0 else ("FAILED" if failed == len(kids) else "PARTIAL")
        notify = p.status != st
        p.status = st
        p.progress = 100
        p.result = {"total": len(kids), "failed": failed}
        p.finished_at = now()
        if notify:
            _notify_done(db, p)


def _scan(db) -> None:
    from models import ImportPasswordFile
    from models import Message, ExportFile
    from datetime import datetime, timezone
    db.query(ImportPasswordFile).filter(ImportPasswordFile.expires_at <= now()).delete(synchronize_session=False)
    from services.deadlines import scan_deadlines
    from services.storage import abs_path
    scan_deadlines(db)
    for exported in db.query(ExportFile).filter(ExportFile.expires_at < now()).all():
        try:
            path = abs_path(exported.stored_path)
            path.unlink(missing_ok=True)
        except (OSError, ValueError):
            continue
        db.delete(exported)
    db.execute(text("DELETE FROM revoked_tokens WHERE expires_at < now()"))
