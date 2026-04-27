import { prisma } from "../lib/prisma.js";
import { ReconciliationRunStatus } from "@prisma/client";
import { reconcileRows } from "../services/reconciliationEngine.js";

export async function runReconciliation(runId: string) {
  const run = await prisma.reconciliationRun.findUnique({ where: { id: runId } });
  if (!run) return;

  await prisma.reconciliationRun.update({ where: { id: runId }, data: { status: ReconciliationRunStatus.RUNNING, startedAt: new Date() } });

  const companyId = run.companyId;

  const books = await prisma.booksTds.findMany({
    where: {
      companyId,
      ...(run.fromDate || run.toDate
        ? {
            txnDate: {
              gte: run.fromDate ?? undefined,
              lte: run.toDate ?? undefined
            }
          }
        : {})
    },
    select: { id: true, tan: true, pan: true, section: true, periodKey: true, tdsDeducted: true, amountPaid: true }
  });

  const form = await prisma.form26asTds.findMany({
    where: {
      companyId,
      ...(run.fromDate || run.toDate
        ? {
            creditDate: {
              gte: run.fromDate ?? undefined,
              lte: run.toDate ?? undefined
            }
          }
        : {})
    },
    select: { id: true, tan: true, pan: true, section: true, periodKey: true, tdsDeducted: true, amountPaid: true }
  });

  await prisma.reconciliationResult.deleteMany({ where: { runId } });

  const results = reconcileRows({ books, form, tolerancePaise: run.tolerancePaise });

  const chunkSize = 2000;
  for (let i = 0; i < results.length; i += chunkSize) {
    const chunk = results.slice(i, i + chunkSize);
    await prisma.reconciliationResult.createMany({
      data: chunk.map((r) => ({
        runId,
        booksId: r.booksId ?? null,
        form26asId: r.form26asId ?? null,
        status: r.status,
        amountDiff: r.amountDiff ?? null,
        reason: r.reason ?? null
      }))
    });
  }

  const grouped = results.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});

  await prisma.reconciliationRun.update({
    where: { id: runId },
    data: {
      status: ReconciliationRunStatus.COMPLETED,
      finishedAt: new Date(),
      stats: {
        counts: grouped,
        totals: { booksRows: books.length, formRows: form.length, resultRows: results.length }
      }
    }
  });

  await prisma.auditLog.create({
    data: { companyId, userId: run.createdById, action: "RECON_COMPLETED", entityType: "ReconciliationRun", entityId: runId, meta: { counts: grouped } }
  });
}

