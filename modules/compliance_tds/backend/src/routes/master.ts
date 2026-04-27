import { randomUUID } from "crypto";
import { CompanyRole } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCompany } from "../middleware/company.js";
import { requireRole } from "../middleware/rbac.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const masterRouter = Router();

const defaultPersons = [
  "Artificial Juridical person",
  "Association of Person(AOP)",
  "Trust",
  "Central Govt",
  "State Govt",
  "Body of Individuals",
  "Company",
  "Firm",
  "Individual/HUF"
];

async function ensureMasterTables() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "PersonMaster" (
      "id" TEXT PRIMARY KEY,
      "companyId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "isSystem" BOOLEAN NOT NULL DEFAULT FALSE,
      "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "PersonMaster_companyId_name_key"
    ON "PersonMaster" ("companyId", "name");
  `);

  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "PersonMaster_companyId_isSystem_idx"
    ON "PersonMaster" ("companyId", "isSystem");
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "DeductorDetail" (
      "id" TEXT PRIMARY KEY,
      "companyId" TEXT NOT NULL UNIQUE,
      "personMasterId" TEXT NOT NULL,
      "tan" TEXT NOT NULL,
      "pan" TEXT,
      "gstin" TEXT,
      "name" TEXT NOT NULL,
      "nameAsPerDepartment" TEXT,
      "address" TEXT,
      "city" TEXT,
      "state" TEXT,
      "pinCode" TEXT,
      "phoneNumber" TEXT,
      "email" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "DeductorDetail_companyId_personMasterId_idx"
    ON "DeductorDetail" ("companyId", "personMasterId");
  `);

  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "DeductorDetail_companyId_tan_idx"
    ON "DeductorDetail" ("companyId", "tan");
  `);
}

async function seedDefaultPersons(companyId: string) {
  const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*)::bigint AS count FROM "PersonMaster" WHERE "companyId" = ${companyId}`;
  if (Number(rows[0]?.count ?? 0n) > 0) return;

  for (const name of defaultPersons) {
    await prisma.$executeRaw`
      INSERT INTO "PersonMaster" ("id", "companyId", "name", "isSystem", "isActive", "createdAt", "updatedAt")
      VALUES (${randomUUID()}, ${companyId}, ${name}, TRUE, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT ("companyId", "name") DO NOTHING
    `;
  }
}

masterRouter.get(
  "/persons",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    await ensureMasterTables();
    await seedDefaultPersons(company.companyId);

    const persons = await prisma.$queryRaw<
      Array<{ id: string; name: string; isSystem: boolean; isActive: boolean }>
    >`
      SELECT "id", "name", "isSystem", "isActive"
      FROM "PersonMaster"
      WHERE "companyId" = ${company.companyId}
      ORDER BY "isSystem" DESC, "name" ASC
    `;

    res.json({ persons });
  })
);

masterRouter.post(
  "/persons",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const body = z.object({ name: z.string().min(2) }).parse(req.body ?? {});
    await ensureMasterTables();

    const existing = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "PersonMaster"
      WHERE "companyId" = ${company.companyId} AND LOWER("name") = LOWER(${body.name.trim()})
      LIMIT 1
    `;
    if (existing.length) {
      return res.status(409).json({ error: "PERSON_ALREADY_EXISTS", message: "Person master already exists" });
    }

    const id = randomUUID();
    const person = await prisma.$queryRaw<Array<{ id: string; name: string; isSystem: boolean; isActive: boolean }>>`
      INSERT INTO "PersonMaster" ("id", "companyId", "name", "isSystem", "isActive", "createdAt", "updatedAt")
      VALUES (${id}, ${company.companyId}, ${body.name.trim()}, FALSE, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      RETURNING "id", "name", "isSystem", "isActive"
    `;

    res.status(201).json({ person: person[0] ?? null });
  })
);

masterRouter.patch(
  "/persons/:personId",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const params = z.object({ personId: z.string().uuid() }).parse(req.params);
    const body = z.object({ name: z.string().min(2), isActive: z.boolean().optional() }).parse(req.body ?? {});
    await ensureMasterTables();

    const updated = await prisma.$queryRaw<Array<{ id: string; name: string; isSystem: boolean; isActive: boolean }>>`
      UPDATE "PersonMaster"
      SET "name" = ${body.name.trim()},
          "isActive" = COALESCE(${body.isActive ?? null}, "isActive"),
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${params.personId} AND "companyId" = ${company.companyId}
      RETURNING "id", "name", "isSystem", "isActive"
    `;

    if (!updated.length) return res.status(404).json({ error: "PERSON_NOT_FOUND" });
    res.json({ person: updated[0] });
  })
);

masterRouter.delete(
  "/persons/:personId",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const params = z.object({ personId: z.string().uuid() }).parse(req.params);
    await ensureMasterTables();

    const existing = await prisma.$queryRaw<Array<{ id: string; isSystem: boolean }>>`
      SELECT "id", "isSystem"
      FROM "PersonMaster"
      WHERE "id" = ${params.personId} AND "companyId" = ${company.companyId}
      LIMIT 1
    `;
    if (!existing.length) return res.status(404).json({ error: "PERSON_NOT_FOUND" });
    if (existing[0].isSystem) {
      return res.status(400).json({ error: "SYSTEM_PERSON_LOCKED", message: "Default person masters cannot be deleted" });
    }

    await prisma.$executeRaw`
      DELETE FROM "PersonMaster"
      WHERE "id" = ${params.personId} AND "companyId" = ${company.companyId}
    `;
    res.json({ ok: true });
  })
);

masterRouter.get(
  "/deductor",
  requireAuth,
  requireCompany,
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    await ensureMasterTables();
    const deductor = await prisma.$queryRaw<
      Array<{
        id: string;
        personMasterId: string;
        tan: string;
        pan: string | null;
        gstin: string | null;
        name: string;
        nameAsPerDepartment: string | null;
        address: string | null;
        city: string | null;
        state: string | null;
        pinCode: string | null;
        phoneNumber: string | null;
        email: string | null;
      }>
    >`
      SELECT "id", "personMasterId", "tan", "pan", "gstin", "name", "nameAsPerDepartment", "address", "city", "state", "pinCode", "phoneNumber", "email"
      FROM "DeductorDetail"
      WHERE "companyId" = ${company.companyId}
      LIMIT 1
    `;
    res.json({ deductor: deductor[0] ?? null });
  })
);

masterRouter.put(
  "/deductor",
  requireAuth,
  requireCompany,
  requireRole(CompanyRole.ADMIN),
  asyncHandler(async (req, res) => {
    const company = (req as any).company as { companyId: string };
    const body = z.object({
      personMasterId: z.string().uuid(),
      tan: z.string().min(1),
      pan: z.string().optional(),
      gstin: z.string().optional(),
      name: z.string().min(1),
      nameAsPerDepartment: z.string().optional(),
      address: z.string().optional(),
      city: z.string().optional(),
      state: z.string().optional(),
      pinCode: z.string().optional(),
      phoneNumber: z.string().optional(),
      email: z.string().email().optional()
    }).parse(req.body ?? {});

    await ensureMasterTables();

    const person = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "PersonMaster"
      WHERE "id" = ${body.personMasterId} AND "companyId" = ${company.companyId} AND "isActive" = TRUE
      LIMIT 1
    `;
    if (!person.length) return res.status(400).json({ error: "PERSON_NOT_FOUND", message: "Select a valid deductor type" });

    const updated = await prisma.$queryRaw<
      Array<{
        id: string;
        personMasterId: string;
        tan: string;
        pan: string | null;
        gstin: string | null;
        name: string;
        nameAsPerDepartment: string | null;
        address: string | null;
        city: string | null;
        state: string | null;
        pinCode: string | null;
        phoneNumber: string | null;
        email: string | null;
      }>
    >`
      INSERT INTO "DeductorDetail" (
        "id",
        "companyId",
        "personMasterId",
        "tan",
        "pan",
        "gstin",
        "name",
        "nameAsPerDepartment",
        "address",
        "city",
        "state",
        "pinCode",
        "phoneNumber",
        "email",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        ${randomUUID()},
        ${company.companyId},
        ${body.personMasterId},
        ${body.tan.trim()},
        ${body.pan?.trim() || null},
        ${body.gstin?.trim() || null},
        ${body.name.trim()},
        ${body.nameAsPerDepartment?.trim() || null},
        ${body.address?.trim() || null},
        ${body.city?.trim() || null},
        ${body.state?.trim() || null},
        ${body.pinCode?.trim() || null},
        ${body.phoneNumber?.trim() || null},
        ${body.email?.trim() || null},
        CURRENT_TIMESTAMP,
        CURRENT_TIMESTAMP
      )
      ON CONFLICT ("companyId")
      DO UPDATE SET
        "personMasterId" = EXCLUDED."personMasterId",
        "tan" = EXCLUDED."tan",
        "pan" = EXCLUDED."pan",
        "gstin" = EXCLUDED."gstin",
        "name" = EXCLUDED."name",
        "nameAsPerDepartment" = EXCLUDED."nameAsPerDepartment",
        "address" = EXCLUDED."address",
        "city" = EXCLUDED."city",
        "state" = EXCLUDED."state",
        "pinCode" = EXCLUDED."pinCode",
        "phoneNumber" = EXCLUDED."phoneNumber",
        "email" = EXCLUDED."email",
        "updatedAt" = CURRENT_TIMESTAMP
      RETURNING "id", "personMasterId", "tan", "pan", "gstin", "name", "nameAsPerDepartment", "address", "city", "state", "pinCode", "phoneNumber", "email"
    `;

    res.json({ deductor: updated[0] ?? null });
  })
);

// ─── Nature of Transaction (user-scoped, shared across all clients) ───────────

async function ensureNatureOfTransactionTable() {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "NatureOfTransaction" (
      "id"        TEXT PRIMARY KEY,
      "userId"    TEXT NOT NULL,
      "name"      TEXT NOT NULL,
      "keywords"  TEXT NOT NULL DEFAULT '[]',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "NatureOfTransaction_userId_name_key"
    ON "NatureOfTransaction" ("userId", "name");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "NatureOfTransaction_userId_idx"
    ON "NatureOfTransaction" ("userId");
  `);
}

masterRouter.get(
  "/nature-of-transaction",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    await ensureNatureOfTransactionTable();
    const rows = await prisma.$queryRaw<Array<{ id: string; name: string; keywords: string }>>`
      SELECT "id", "name", "keywords"
      FROM "NatureOfTransaction"
      WHERE "userId" = ${user.id}
      ORDER BY "createdAt" ASC
    `;
    const entries = rows.map((r) => ({
      id: r.id,
      name: r.name,
      keywords: JSON.parse(r.keywords) as string[]
    }));
    res.json({ entries });
  })
);

masterRouter.post(
  "/nature-of-transaction",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const body = z.object({
      name: z.string().min(1),
      keywords: z.array(z.string()).default([])
    }).parse(req.body ?? {});
    await ensureNatureOfTransactionTable();

    const existing = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "NatureOfTransaction"
      WHERE "userId" = ${user.id} AND LOWER("name") = LOWER(${body.name.trim()})
      LIMIT 1
    `;
    if (existing.length) {
      return res.status(409).json({ error: "NATURE_ALREADY_EXISTS", message: "Entry with this name already exists" });
    }

    const id = randomUUID();
    const keywordsJson = JSON.stringify(body.keywords.map((k) => k.trim()).filter(Boolean));
    const rows = await prisma.$queryRaw<Array<{ id: string; name: string; keywords: string }>>`
      INSERT INTO "NatureOfTransaction" ("id", "userId", "name", "keywords", "createdAt", "updatedAt")
      VALUES (${id}, ${user.id}, ${body.name.trim()}, ${keywordsJson}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      RETURNING "id", "name", "keywords"
    `;
    const entry = rows[0];
    res.status(201).json({ entry: { id: entry.id, name: entry.name, keywords: JSON.parse(entry.keywords) as string[] } });
  })
);

masterRouter.put(
  "/nature-of-transaction/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const params = z.object({ id: z.string().min(1) }).parse(req.params);
    const body = z.object({
      name: z.string().min(1).optional(),
      keywords: z.array(z.string()).optional()
    }).parse(req.body ?? {});
    await ensureNatureOfTransactionTable();

    const setClauses: string[] = ['"updatedAt" = CURRENT_TIMESTAMP'];
    if (body.name !== undefined) {
      const duplicate = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "NatureOfTransaction"
        WHERE "userId" = ${user.id} AND LOWER("name") = LOWER(${body.name.trim()}) AND "id" != ${params.id}
        LIMIT 1
      `;
      if (duplicate.length) {
        return res.status(409).json({ error: "NATURE_ALREADY_EXISTS", message: "Entry with this name already exists" });
      }
    }

    const namePart = body.name !== undefined ? body.name.trim() : null;
    const keywordsPart = body.keywords !== undefined
      ? JSON.stringify(body.keywords.map((k) => k.trim()).filter(Boolean))
      : null;

    const rows = await prisma.$queryRaw<Array<{ id: string; name: string; keywords: string }>>`
      UPDATE "NatureOfTransaction"
      SET
        "name"      = COALESCE(${namePart}, "name"),
        "keywords"  = COALESCE(${keywordsPart}, "keywords"),
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${params.id} AND "userId" = ${user.id}
      RETURNING "id", "name", "keywords"
    `;
    if (!rows.length) return res.status(404).json({ error: "NOT_FOUND" });
    const entry = rows[0];
    res.json({ entry: { id: entry.id, name: entry.name, keywords: JSON.parse(entry.keywords) as string[] } });
  })
);

masterRouter.delete(
  "/nature-of-transaction/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = (req as any).user as { id: string };
    const params = z.object({ id: z.string().min(1) }).parse(req.params);
    await ensureNatureOfTransactionTable();

    const deleted = await prisma.$executeRaw`
      DELETE FROM "NatureOfTransaction"
      WHERE "id" = ${params.id} AND "userId" = ${user.id}
    `;
    if (!deleted) return res.status(404).json({ error: "NOT_FOUND" });
    res.json({ ok: true });
  })
);
