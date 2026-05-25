import fs from "node:fs/promises";
import path from "node:path";

export class StateStore {
  constructor(workDir) {
    this.workDir = workDir;
    this.path = path.join(workDir, "agent_state.json");
  }

  async read() {
    try {
      const raw = await fs.readFile(this.path, "utf8");
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  async merge(patch) {
    await fs.mkdir(this.workDir, { recursive: true });
    const current = await this.read();
    const next = { ...current, ...patch, updated_at: new Date().toISOString() };
    await fs.writeFile(this.path, JSON.stringify(next, null, 2), "utf8");
    return next;
  }
}
