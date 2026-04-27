import { Prisma, ReconStatus } from "@prisma/client";

type BooksRow = {
  id: string;
  tan: string;
  pan: string;
  section: string;
  periodKey: string;
  tdsDeducted: Prisma.Decimal;
  amountPaid: Prisma.Decimal;
};

type FormRow = {
  id: string;
  tan: string;
  pan: string;
  section: string;
  periodKey: string;
  tdsDeducted: Prisma.Decimal;
  amountPaid: Prisma.Decimal;
};

export type MatchResult = {
  booksId?: string;
  form26asId?: string;
  status: ReconStatus;
  amountDiff?: Prisma.Decimal | null;
  reason?: string | null;
};

function absPaiseDiff(a: Prisma.Decimal, b: Prisma.Decimal): number {
  const paiseA = Math.round(Number(a) * 100);
  const paiseB = Math.round(Number(b) * 100);
  return Math.abs(paiseA - paiseB);
}

function decimalDiff(a: Prisma.Decimal, b: Prisma.Decimal) {
  return new Prisma.Decimal(Number(a) - Number(b));
}

function keyExact(row: { tan: string; pan: string; section: string; periodKey: string }) {
  return `${row.tan}|${row.pan}|${row.section}|${row.periodKey}`;
}

function keyTanPanPeriod(row: { tan: string; pan: string; periodKey: string }) {
  return `${row.tan}|${row.pan}|${row.periodKey}`;
}

function keyTanSecPeriod(row: { tan: string; section: string; periodKey: string }) {
  return `${row.tan}|${row.section}|${row.periodKey}`;
}

export function reconcileRows(args: { books: BooksRow[]; form: FormRow[]; tolerancePaise: number }): MatchResult[] {
  const { books, form, tolerancePaise } = args;

  const formByExact = new Map<string, FormRow[]>();
  const formByTanPanPeriod = new Map<string, FormRow[]>();
  const formByTanSecPeriod = new Map<string, FormRow[]>();

  for (const f of form) {
    const k1 = keyExact(f);
    const k2 = keyTanPanPeriod(f);
    const k3 = keyTanSecPeriod(f);
    formByExact.set(k1, [...(formByExact.get(k1) ?? []), f]);
    formByTanPanPeriod.set(k2, [...(formByTanPanPeriod.get(k2) ?? []), f]);
    formByTanSecPeriod.set(k3, [...(formByTanSecPeriod.get(k3) ?? []), f]);
  }

  const usedFormIds = new Set<string>();
  const results: MatchResult[] = [];

  // 1) Exact TAN+PAN+Section+Period within tolerance
  for (const b of books) {
    const candidates = (formByExact.get(keyExact(b)) ?? []).filter((c) => !usedFormIds.has(c.id));
    let matched: FormRow | undefined;
    for (const c of candidates) {
      if (absPaiseDiff(b.tdsDeducted, c.tdsDeducted) <= tolerancePaise) {
        matched = c;
        break;
      }
    }
    if (matched) {
      usedFormIds.add(matched.id);
      results.push({
        booksId: b.id,
        form26asId: matched.id,
        status: ReconStatus.MATCHED,
        amountDiff: decimalDiff(b.tdsDeducted, matched.tdsDeducted),
        reason: "Exact TAN+PAN+Section+Period within tolerance"
      });
    }
  }

  const unmatchedBooks = books.filter((b) => !results.some((r) => r.booksId === b.id));

  // 2) PAN mismatch: TAN+Section+Period and amount matches, PAN differs
  for (const b of unmatchedBooks) {
    const candidates = (formByTanSecPeriod.get(keyTanSecPeriod(b)) ?? []).filter((c) => !usedFormIds.has(c.id));
    let matched: FormRow | undefined;
    for (const c of candidates) {
      if (c.pan !== b.pan && absPaiseDiff(b.tdsDeducted, c.tdsDeducted) <= tolerancePaise) {
        matched = c;
        break;
      }
    }
    if (matched) {
      usedFormIds.add(matched.id);
      results.push({
        booksId: b.id,
        form26asId: matched.id,
        status: ReconStatus.PAN_MISMATCH,
        amountDiff: decimalDiff(b.tdsDeducted, matched.tdsDeducted),
        reason: `PAN differs (Books=${b.pan}, 26AS=${matched.pan})`
      });
    }
  }

  const unmatchedBooks2 = books.filter((b) => !results.some((r) => r.booksId === b.id));

  // 3) Section mismatch / amount mismatch using TAN+PAN+Period candidates
  for (const b of unmatchedBooks2) {
    const candidates = (formByTanPanPeriod.get(keyTanPanPeriod(b)) ?? []).filter((c) => !usedFormIds.has(c.id));
    if (!candidates.length) continue;

    const sameSection = candidates.filter((c) => c.section === b.section);
    const pool = sameSection.length ? sameSection : candidates;

    let best: FormRow | undefined;
    let bestDiff = Number.MAX_SAFE_INTEGER;
    for (const c of pool) {
      const diff = absPaiseDiff(b.tdsDeducted, c.tdsDeducted);
      if (diff < bestDiff) {
        best = c;
        bestDiff = diff;
      }
    }
    if (!best) continue;

    usedFormIds.add(best.id);

    if (best.section !== b.section) {
      results.push({
        booksId: b.id,
        form26asId: best.id,
        status: ReconStatus.SECTION_MISMATCH,
        amountDiff: decimalDiff(b.tdsDeducted, best.tdsDeducted),
        reason: `Section differs (Books=${b.section}, 26AS=${best.section})`
      });
      continue;
    }

    if (bestDiff > tolerancePaise) {
      results.push({
        booksId: b.id,
        form26asId: best.id,
        status: ReconStatus.AMOUNT_MISMATCH,
        amountDiff: decimalDiff(b.tdsDeducted, best.tdsDeducted),
        reason: `TDS amount differs by ₹${(bestDiff / 100).toFixed(2)}`
      });
      continue;
    }

    results.push({
      booksId: b.id,
      form26asId: best.id,
      status: ReconStatus.MATCHED,
      amountDiff: decimalDiff(b.tdsDeducted, best.tdsDeducted),
      reason: "Matched within tolerance"
    });
  }

  const unmatchedBooks3 = books.filter((b) => !results.some((r) => r.booksId === b.id));
  for (const b of unmatchedBooks3) {
    results.push({ booksId: b.id, status: ReconStatus.NOT_REFLECTED, amountDiff: null, reason: "Missing in Form 26AS" });
  }

  for (const f of form) {
    if (usedFormIds.has(f.id)) continue;
    results.push({ form26asId: f.id, status: ReconStatus.EXTRA_IN_26AS, amountDiff: null, reason: "Present in 26AS but missing in Books" });
  }

  return results;
}

