import { JOB_STATUS, JOB_STATUS_SET, JOB_TTL_MS } from "../../utils/constants.js";
import { redactForLog } from "../../utils/logger.js";

const activeJobs = new Map();

function nowIso() {
  return new Date().toISOString();
}

function normalizeStatus(status) {
  const normalized = String(status || "").trim().toLowerCase();
  return JOB_STATUS_SET.has(normalized) ? normalized : JOB_STATUS.QUEUED;
}

function buildJobId(prefix = "itx") {
  const rand = Math.random().toString(16).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function cleanupExpiredJobs(ttlMs = JOB_TTL_MS) {
  const now = Date.now();
  for (const [jobId, job] of activeJobs.entries()) {
    const finished = [JOB_STATUS.COMPLETED, JOB_STATUS.FAILED, JOB_STATUS.CANCELLED].includes(job.status);
    if (!finished) continue;
    const finishedAt = Date.parse(job.completedAt || job.updatedAt || job.createdAt || "");
    if (!Number.isFinite(finishedAt) || now - finishedAt > ttlMs) {
      activeJobs.delete(jobId);
    }
  }
}

export function createJob(payload = {}) {
  cleanupExpiredJobs();
  const createdAt = nowIso();
  const jobId = String(payload.jobId || buildJobId(payload.type || "job"));
  const job = {
    jobId,
    type: String(payload.type || "generic").trim() || "generic",
    status: JOB_STATUS.QUEUED,
    userId: payload.userId,
    entityId: payload.entityId,
    createdAt,
    updatedAt: createdAt,
    startedAt: null,
    completedAt: null,
    result: null,
    error: null,
    payload: redactForLog(payload.payload || {}),
  };
  activeJobs.set(jobId, job);
  return { ...job };
}

export function updateJob(jobId, patch = {}) {
  const targetId = String(jobId || "").trim();
  if (!activeJobs.has(targetId)) return null;
  const prev = activeJobs.get(targetId);
  const nextStatus = patch.status ? normalizeStatus(patch.status) : prev.status;
  const next = {
    ...prev,
    ...patch,
    status: nextStatus,
    updatedAt: nowIso(),
  };
  if (nextStatus === JOB_STATUS.RUNNING && !next.startedAt) {
    next.startedAt = nowIso();
  }
  if ([JOB_STATUS.COMPLETED, JOB_STATUS.FAILED, JOB_STATUS.CANCELLED].includes(nextStatus)) {
    next.completedAt = next.completedAt || nowIso();
  }
  activeJobs.set(targetId, next);
  return { ...next };
}

export function getJob(jobId, scope = {}) {
  cleanupExpiredJobs();
  const target = activeJobs.get(String(jobId || ""));
  if (!target) return null;
  if (scope.userId !== undefined && String(target.userId || "") !== String(scope.userId || "")) return null;
  if (scope.entityId !== undefined && String(target.entityId || "") !== String(scope.entityId || "")) return null;
  return { ...target };
}

export function listJobsForScope(scope = {}, filters = {}) {
  cleanupExpiredJobs();
  const statusFilter = filters.status ? normalizeStatus(filters.status) : "";
  const items = [];
  for (const job of activeJobs.values()) {
    if (scope.userId !== undefined && String(job.userId || "") !== String(scope.userId || "")) continue;
    if (scope.entityId !== undefined && String(job.entityId || "") !== String(scope.entityId || "")) continue;
    if (statusFilter && job.status !== statusFilter) continue;
    items.push({ ...job });
  }
  items.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return {
    success: true,
    items,
    total: items.length,
  };
}

export function cancelJob(jobId, scope = {}) {
  const job = getJob(jobId, scope);
  if (!job) return { success: false, error: "Job not found" };
  if ([JOB_STATUS.COMPLETED, JOB_STATUS.FAILED, JOB_STATUS.CANCELLED].includes(job.status)) {
    return { success: false, error: "Job already finished" };
  }
  const updated = updateJob(jobId, { status: JOB_STATUS.CANCELLED, error: "Cancelled by user" });
  return { success: true, job: updated };
}
