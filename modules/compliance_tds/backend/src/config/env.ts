import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  TRUSTED_GATEWAY_TOKEN: z.string().min(16).optional(),
  UPLOAD_DIR: z.string().default("uploads"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  CHALLAN_PORTAL_AUTOMATION_MODE: z.enum(["bridge", "playwright"]).default("playwright"),
  CHALLAN_PORTAL_HEADLESS: z.enum(["true", "false"]).default("true"),
  CHALLAN_PORTAL_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  CHALLAN_PORTAL_LOGIN_URL: z.string().url().default("https://eportal.incometax.gov.in/iec/foservices/#/login"),
  CHALLAN_PORTAL_BRIDGE_URL: z.string().url().optional(),
  CHALLAN_PORTAL_BRIDGE_TOKEN: z.string().optional(),
  IT_LOGIN_URL: z.string().url().optional(),
  IT_USER_ID: z.string().optional(),
  IT_PASSWORD: z.string().optional(),
  IT_FINANCIAL_YEAR: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  AI_API_KEY: z.string().optional(),
  AI_API_URL: z.string().url().default("https://api.openai.com/v1/chat/completions"),
  AI_MODEL: z.string().default("gpt-4o-mini"),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  PY_AI_SERVICE_URL: z.string().url().default("http://localhost:8001"),
  PY_AI_TIMEOUT_MS: z.coerce.number().int().positive().default(45000)
});

export const env = envSchema.parse(process.env);
