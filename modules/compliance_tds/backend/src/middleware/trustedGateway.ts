import { CompanyRole } from "@prisma/client";
import type { Request } from "express";
import { env } from "../config/env.js";

function readHeader(req: Request, key: string): string {
  const value = req.headers[key];
  if (Array.isArray(value)) return String(value[0] ?? "").trim();
  return String(value ?? "").trim();
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function safeToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "user";
}

export function isTrustedGatewayRequest(req: Request): boolean {
  const expected = env.TRUSTED_GATEWAY_TOKEN?.trim();
  if (!expected) return false;
  const provided = readHeader(req, "x-platform-gateway-token");
  return Boolean(provided) && provided === expected;
}

export function normalizeGatewayRole(value: string): CompanyRole {
  const role = value.trim().toLowerCase();
  if (role === "admin" || role === "super_admin") return CompanyRole.ADMIN;
  if (role === "accountant" || role === "finance" || role === "manager") return CompanyRole.ACCOUNTANT;
  return CompanyRole.VIEWER;
}

export function gatewayUserProfile(req: Request): { email: string; name: string | null; role: CompanyRole } {
  const role = normalizeGatewayRole(readHeader(req, "x-user-role"));
  const headerEmail = normalizeEmail(readHeader(req, "x-user-email"));
  const fallbackToken = safeToken(readHeader(req, "x-user-id") || readHeader(req, "x-user-name"));
  const email = headerEmail && headerEmail.includes("@") ? headerEmail : `gateway-${fallbackToken}@edox.local`;
  const nameHeader = readHeader(req, "x-user-name") || readHeader(req, "x-user-id");
  const name = nameHeader ? nameHeader.slice(0, 120) : null;
  return { email, name, role };
}

export function gatewayTenantHeaders(req: Request): {
  workspaceId: string;
  workspaceName: string;
  companyId: string;
  companyName: string;
  role: CompanyRole;
} {
  const workspaceId = readHeader(req, "x-workspace-id");
  const workspaceName = readHeader(req, "x-workspace-name") || workspaceId;
  const companyId = readHeader(req, "x-company-id");
  const companyName = readHeader(req, "x-company-name") || companyId;
  const role = normalizeGatewayRole(readHeader(req, "x-company-role") || readHeader(req, "x-user-role"));
  return { workspaceId, workspaceName, companyId, companyName, role };
}
