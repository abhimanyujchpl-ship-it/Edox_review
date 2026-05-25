export class ApiClient {
  constructor({ apiBase, agentId, agentToken, requestTimeoutMs, logger }) {
    this.apiBase = apiBase;
    this.agentId = agentId;
    this.agentToken = agentToken;
    this.requestTimeoutMs = requestTimeoutMs;
    this.logger = logger;
  }

  setAgentToken(token) {
    this.agentToken = String(token || "").trim();
  }

  async request(method, path, body = null, options = {}) {
    const url = `${this.apiBase}${path.startsWith("/") ? path : `/${path}`}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const headers = {
        "content-type": "application/json",
        "x-agent-id": this.agentId,
      };
      if (this.agentToken) headers["x-agent-token"] = this.agentToken;

      const response = await fetch(url, {
        method,
        headers,
        body: body === null ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await response.text();
      const payload = text ? JSON.parse(text) : {};
      if (!response.ok) {
        const error = new Error(payload?.detail || payload?.message || `HTTP ${response.status}`);
        error.status = response.status;
        error.payload = payload;
        throw error;
      }
      return payload;
    } catch (error) {
      if (options.optional && (error.status === 404 || error.status === 405)) {
        this.logger.warn("Agent backend endpoint is not available yet", { path, status: error.status });
        return null;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  register(payload) {
    return this.request("POST", "/automation-agent/register", payload, { optional: true });
  }

  heartbeat(payload) {
    return this.request("POST", "/automation-agent/heartbeat", payload, { optional: true });
  }

  nextJob(payload) {
    return this.request("POST", "/automation-agent/jobs/next", payload, { optional: true });
  }

  updateJob(jobId, payload) {
    return this.request("POST", `/automation-agent/jobs/${encodeURIComponent(jobId)}/status`, payload, { optional: true });
  }

  completeJob(jobId, payload) {
    return this.request("POST", `/automation-agent/jobs/${encodeURIComponent(jobId)}/complete`, payload, { optional: true });
  }

  failJob(jobId, payload) {
    return this.request("POST", `/automation-agent/jobs/${encodeURIComponent(jobId)}/fail`, payload, { optional: true });
  }
}
