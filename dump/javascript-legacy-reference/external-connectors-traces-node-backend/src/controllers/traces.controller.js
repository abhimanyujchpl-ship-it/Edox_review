import { tracesPlaywrightService } from "../services/playwright/traces-playwright.service.js";

export async function openLogin(entityId, tanNumber) {
  return tracesPlaywrightService.openLoginSession({ userId: entityId, tracesUserId: tanNumber });
}

export async function fetchDownloads(entityId, filters) {
  return tracesPlaywrightService.fetchRows(entityId, filters);
}

export async function fetchStatements(entityId, filters) {
  return tracesPlaywrightService.fetchStatementStatus(entityId, filters);
}
