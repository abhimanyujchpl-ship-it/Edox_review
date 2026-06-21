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

  setApiBase(apiBase) {
    this.apiBase = String(apiBase || "").trim().replace(/\/+$/, "");
  }

  buildUrl(path) {
    const raw = String(path || "");
    if (/^https?:\/\//i.test(raw)) {
      return raw;
    }
    return `${this.apiBase}${raw.startsWith("/") ? raw : `/${raw}`}`;
  }

  agentHeaders(extra = {}) {
    const headers = {
      "x-agent-id": this.agentId,
      ...extra,
    };
    if (this.agentToken) headers["x-agent-token"] = this.agentToken;
    return headers;
  }

  async request(method, path, body = null, options = {}) {
    const url = this.buildUrl(path);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const response = await fetch(url, {
        method,
        headers: this.agentHeaders({ "content-type": "application/json" }),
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

  async requestText(method, path, options = {}) {
    const url = this.buildUrl(path);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const response = await fetch(url, {
        method,
        headers: this.agentHeaders(),
        signal: controller.signal,
      });
      const text = await response.text();
      if (!response.ok) {
        const error = new Error(text || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return text;
    } catch (error) {
      if (options.optional && (error.status === 404 || error.status === 405)) {
        this.logger.warn("Agent backend text endpoint is not available yet", { path, status: error.status });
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

  pairStart(payload) {
    return this.request("POST", "/automation-agent/pair/start", payload);
  }

  pairPoll(payload) {
    return this.request("POST", "/automation-agent/pair/poll", payload);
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

  workflowManifest(moduleKey, action, currentVersion = "") {
    const params = new URLSearchParams();
    if (currentVersion) params.set("current_version", currentVersion);
    const query = params.toString();
    return this.request(
      "GET",
      `/automation-agent/workflows/${encodeURIComponent(moduleKey)}/${encodeURIComponent(action)}/manifest${query ? `?${query}` : ""}`,
      null,
      { optional: true }
    );
  }

  workflowSource(sourceUrl) {
    return this.requestText("GET", sourceUrl);
  }
}
