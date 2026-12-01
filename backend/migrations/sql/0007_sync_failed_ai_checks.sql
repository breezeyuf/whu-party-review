-- Repair submissions stranded by previously exhausted AI check attempts.
UPDATE submissions AS sub
SET ai_status = 'FAILED'
FROM jobs AS job
WHERE sub.ai_job_id = job.id
  AND job.job_type = 'AI_CHECK'
  AND job.target_type = 'submission'
  AND job.target_id = sub.id
  AND job.status = 'FAILED'
  AND sub.ai_status IN ('QUEUED', 'RUNNING');
