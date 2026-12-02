from __future__ import annotations

import re
from typing import Any, Optional

from ai.dates import find_dates, parse_date, FULLWIDTH
from ai.node_sources import eligible_nodes, bound_sources


FIELD_PATTERNS = [
    ("name", r"(?:姓名|申请人)[:：\s]*([^\s，。；]{2,10})"),
    ("gender", r"(?:性别)[:：\s]*(男|女)"),
    ("ethnicity", r"(?:民族)[:：\s]*([^\s，。]{1,10})"),
    ("birth_date", r"(?:出生日期|出生年月|生于)[:：\s]*([0-9〇零○Ｏ一二三四五六七八九十年月日.\-/ \t]{4,24})"),
    ("native_place", r"(?:籍贯)[:：\s]*([^\s，。]{2,20})"),
    ("student_no", r"(?:学号)[:：\s]*([A-Za-z0-9]{4,20})"),
    ("branch", r"(?:党支部|所在支部)[:：\s]*([^\n]{2,30})"),
]

APPLICATION_DATE_LABEL = re.compile(
    r"(?:^|[，,；;。\s])(?:(?:递交)?(?:入党)?申请(?:书)?(?:日期|时间)|落款(?:日期|时间)?|签署日期|署名日期)[:：\s]*$"
)
APPLICATION_SIGNER = re.compile(r"(?:申请人|签名|署名)(?:\s*[:：]\s*|\s+)[^\s，。；:：]{2,12}")


def application_date_evidence(text: str) -> Optional[dict]:
    """Accept a labelled date or a date attached to the applicant's signature."""
    candidates = {}
    for hit in find_dates(text):
        if not hit['date']:
            continue
        previous, _, prefix = text[:hit['start']].rpartition('\n')
        prior_line = previous.rstrip().rpartition('\n')[2].strip()
        prefix = prefix.strip()
        suffix = text[hit['end']:].partition('\n')[0].strip()
        labelled = APPLICATION_DATE_LABEL.search(prefix) or (not prefix and APPLICATION_DATE_LABEL.search(prior_line))
        signed = not suffix.strip('。；;.') and (
            APPLICATION_SIGNER.fullmatch(prefix) or (
                re.fullmatch(r"(?:日期[:：\s]*)?", prefix) and APPLICATION_SIGNER.fullmatch(prior_line)
            )
        )
        if labelled or signed:
            candidates[hit['date']] = hit
    return next(iter(candidates.values())) if len(candidates) == 1 else None


def extract_fields(text: str, *, application_letter: bool = False) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    if not text:
        return fields
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if lines:
        title = lines[0]
        if len(title) <= 30:
            fields["title"] = title
    for ln in lines[:8]:
        if any(k in ln for k in ("党组织", "党支部", "敬爱的")):
            fields["salutation"] = ln
            break
    for ln in lines[-12:]:
        if "此致" in ln or "敬礼" in ln:
            fields["closing"] = ln
        if any(k in ln for k in ("汇报人", "申请人", "志愿人", "签名")):
            m = re.search(r"(?:汇报人|申请人|志愿人|签名)[:：\s]*([^\s，。]{2,10})", ln)
            if m:
                fields["signature_name"] = m.group(1)
    if application_letter or any(re.sub(r"\s+", "", line) == "入党申请书" for line in lines[:5]):
        signature_date = application_date_evidence(text)
    else:
        dates = find_dates(text)
        signature_date = dates[-1] if dates else None
    if signature_date and signature_date['date']:
        fields["signature_date"] = signature_date["date"].isoformat()
        fields["signature_date_raw"] = text[signature_date['start']:signature_date['end']].strip()
    for key, pat in FIELD_PATTERNS:
        m = re.search(pat, text.translate(FULLWIDTH) if key == 'birth_date' else text)
        if m:
            fields[key] = text[m.start(1):m.end(1)].strip()
    if "birth_date" in fields:
        fields['birth_date_raw'] = fields['birth_date']
        d, raw, err = parse_date(fields["birth_date"])
        if d:
            fields["birth_date"] = d.isoformat()
        elif err:
            fields["birth_date_invalid"] = err
    fields["char_count"] = len(re.sub(r"\s+", "", text))
    return fields


def extract_nodes(text: str, pages: list, type_row, node_defs: list) -> list[dict]:
    results = []
    if not text:
        return results
    date_map = {}
    if type_row and type_row.date_node_map:
        date_map = type_row.date_node_map or {}
    node_defs = eligible_nodes(node_defs, type_row)
    fields = extract_fields(text, application_letter=date_map.get('signature_date') == 'T02')
    dates = find_dates(text)
    range_defs = {nd.code: nd for nd in node_defs if nd.value_kind == 'DATE_RANGE'}
    for field_key, node_code in date_map.items():
        if node_code in range_defs:
            continue
        raw = None
        if field_key == "signature_date":
            raw = fields.get("signature_date_raw") or fields.get("signature_date")
        elif field_key.startswith("field:"):
            name = field_key.split(":", 1)[1]
            field_name = {"出生日期": "birth_date"}.get(name, name)
            raw = fields.get(field_name + '_raw') or fields.get(field_name)
        d, raw_s, err = parse_date(str(raw)) if raw else (None, None, "未抽取到")
        evidence_raw = raw or raw_s
        loc = _locate(pages, evidence_raw or '')
        results.append({
            "node_code": node_code,
            "seq_index": 0,
            "value_date": d,
            "value_end_date": None,
            "hours": _find_hours(text) if node_code == "T10" else None,
            "raw_text": evidence_raw,
            "invalid_reason": err if not d else None,
            "page_no": loc[0],
            "bbox": loc[1],
            "confidence": 0.9 if d else 0.4,
            "method": "RULE",
        })
    for nd in node_defs:
        kws = nd.extract_keywords or []
        if nd.code in range_defs:
            from ai.date_ranges import explicit_ranges
            for hit in explicit_ranges(text, dates, kws, typed=nd.code in date_map.values()):
                anchor = text[hit['start']:hit['end']].splitlines()[0] if 'start' in hit else ''
                page_no, bbox = _locate(pages, anchor)
                results.append({
                    'node_code': nd.code, 'seq_index': 0,
                    'value_date': hit['date'], 'value_end_date': hit['end_date'],
                    'hours': _find_hours(text) if getattr(nd, 'has_hours', nd.code == 'T10') else None,
                    'raw_text': hit['raw'], 'invalid_reason': hit.get('invalid_reason'),
                    'page_no': page_no, 'bbox': bbox,
                    'confidence': .9 if hit['date'] else .4, 'method': 'RULE',
                })
            continue
        if not kws:
            continue
        if any(r["node_code"] == nd.code for r in results):
            continue
        hits = []
        if nd.code == 'T02':
            hit = application_date_evidence(text)
            if hit:
                hits.append(hit)
        else:
            for d in dates:
                ctx = text[max(0, d["start"] - 30): d["end"] + 12]
                if any(k in ctx for k in kws):
                    hits.append(d)
        # Do not guess a thought-report date from an unrelated date elsewhere
        # in the document (for example, a birth date in an autobiography).
        # False positives contaminate the archive timeline and can affect rules.
        for i, h in enumerate(hits):
            original_raw = text[h['start']:h['end']].strip()
            loc = _locate(pages, original_raw)
            results.append({
                "node_code": nd.code,
                "seq_index": i if nd.value_kind == "DATE_SEQ" else 0,
                "value_date": h.get("date"),
                "value_end_date": None,
                "hours": _find_hours(text) if nd.code == "T10" else None,
                "raw_text": original_raw,
                "invalid_reason": h.get("invalid_reason"),
                "page_no": loc[0],
                "bbox": loc[1],
                "confidence": 0.85 if h.get("date") else 0.4,
                "method": "RULE",
            })
    from ai.date_evidence import bound_extractions
    return bound_extractions(bound_sources(results, node_defs, type_row), pages, full_text=text)


def _find_hours(text: str) -> Optional[float]:
    m = re.search(r"(\d+(?:\.\d+)?)\s*学时", text or "")
    return float(m.group(1)) if m else None


def _locate(pages: list, snippet: str) -> tuple[Optional[int], Optional[list]]:
    if not snippet or not pages:
        return None, None
    for p in pages:
        for b in p.get("blocks") or []:
            if snippet and snippet in (b.get("text") or ""):
                return p.get("page_no"), b.get("bbox")
        if snippet in (p.get("text") or ""):
            return p.get("page_no"), None
    return pages[0].get("page_no") if pages else None, None
