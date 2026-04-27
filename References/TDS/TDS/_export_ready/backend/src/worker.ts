import "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { ReconciliationRunStatus } from "@prisma/client";
import { runReconciliation } from "./worker/runReconciliation.js";

async function main() {
  // eslint-disable-next-line no-console
  console.log("Worker started");

  while (true) {
    const run = await prisma.reconciliationRun.findFirst({
      where: { status: ReconciliationRunStatus.QUEUED },
      orderBy: { createdAt: "asc" }
    });

    if (!run) {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }

    try {
      await runReconciliation(run.id);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Worker failed";
      await prisma.reconciliationRun.update({ where: { id: run.id }, data: { status: ReconciliationRunStatus.FAILED, errorMessage: message, finishedAt: new Date() } });
      // eslint-disable-next-line no-console
      console.error("Reconciliation failed:", message);
    }
  }
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});
