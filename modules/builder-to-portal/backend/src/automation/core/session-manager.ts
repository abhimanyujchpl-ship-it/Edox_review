import { randomUUID } from "node:crypto";

import { sessionsRepository } from "../../modules/builder-to-portal/repositories/sessions.repository.js";
import type { SessionRecord } from "../../modules/builder-to-portal/dto/models.js";
import { browserManager } from "./browser-manager.js";
import type { BrowserSessionRuntime } from "../shared/types.js";

export type SessionRequest = {
  userId: number;
  portalId: number;
  companyId: number | null;
  licenseId: number;
  headless: boolean;
};

export async function openAutomationSession(input: SessionRequest): Promise<{
  session: SessionRecord;
  runtime: BrowserSessionRuntime;
}> {
  const contextKey = `builder:${input.licenseId}:${input.userId}:${randomUUID()}`;
  const page = await browserManager.getOrCreatePage(contextKey, input.headless);
  const context = page.context();
  const session = await sessionsRepository.create({
    user_id: input.userId,
    portal_id: input.portalId,
    company_id: input.companyId,
    license_id: input.licenseId,
    status: "open",
    current_url: page.url() || null,
    current_state: "initialized",
    browser_context_key: contextKey,
  });
  return {
    session,
    runtime: {
      context,
      page,
      currentFrame: null,
      contextKey,
    },
  };
}

export async function closeAutomationSession(session: SessionRecord): Promise<void> {
  await sessionsRepository.close(session.id);
  await browserManager.closeContext(session.browser_context_key);
}

