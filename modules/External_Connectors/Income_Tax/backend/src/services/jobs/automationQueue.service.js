import { JOB_STATUS } from "../../utils/constants.js";
import { createJob, getJob, updateJob } from "./jobStore.service.js";

const queue = [];
let processing = false;

async function runQueue() {
  if (processing) return;
  processing = true;
  while (queue.length > 0) {
    const item = queue.shift();
    const { jobId, handler } = item;
    const current = getJob(jobId, { userId: item.userId, entityId: item.entityId });
    if (!current || current.status === JOB_STATUS.CANCELLED) {
      continue;
    }

    updateJob(jobId, { status: JOB_STATUS.RUNNING });
    try {
      const result = await handler(current);
      const nextStatus = String(result?.status || JOB_STATUS.COMPLETED).toLowerCase();
      if (nextStatus === JOB_STATUS.WAITING_FOR_USER) {
        updateJob(jobId, {
          status: JOB_STATUS.WAITING_FOR_USER,
          result: result?.result || null,
        });
      } else if (nextStatus === JOB_STATUS.FAILED) {
        updateJob(jobId, {
          status: JOB_STATUS.FAILED,
          error: result?.error || "Job failed",
        });
      } else if (nextStatus === JOB_STATUS.CANCELLED) {
        updateJob(jobId, {
          status: JOB_STATUS.CANCELLED,
          error: result?.error || "Job cancelled",
        });
      } else {
        updateJob(jobId, {
          status: JOB_STATUS.COMPLETED,
          result: result?.result || result || { message: "Mock job completed" },
        });
      }
    } catch (error) {
      updateJob(jobId, {
        status: JOB_STATUS.FAILED,
        error: error?.message || "Unhandled queue error",
      });
    }
  }
  processing = false;
}

function defaultMockHandler() {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve({
        status: JOB_STATUS.COMPLETED,
        result: { message: "Mock queue handler completed" },
      });
    }, 120);
  });
}

export async function enqueueAutomationJob(payload = {}, handler = defaultMockHandler) {
  const job = createJob(payload);
  queue.push({
    jobId: job.jobId,
    userId: payload.userId,
    entityId: payload.entityId,
    handler,
  });
  void runQueue();
  return {
    success: true,
    job,
  };
}

export async function processNextAutomationJob() {
  if (!queue.length) {
    return {
      success: true,
      message: "Queue is empty",
    };
  }
  void runQueue();
  return {
    success: true,
    message: "Queue processing started",
  };
}

export function getQueueStats() {
  return {
    queued: queue.length,
    processing,
  };
}
