export function scoreMatch(a, b, tolerance = 10, dateRangeDays = 30) {
  let score = 0;
  if (a.pan === b.pan) score += 20;
  if (a.tan === b.tan) score += 20;
  if ((a.section || '') === (b.section || '')) score += 10;
  if ((a.deductorName || '').toLowerCase() === (b.deductorName || '').toLowerCase()) score += 15;

  const amountGap = Math.abs((a.amountPaidCredited || 0) - (b.amountPaidCredited || 0));
  if (amountGap === 0) score += 20;
  else if (amountGap <= tolerance) score += 10;

  const tdsGap = Math.abs((a.tdsDeducted || 0) - (b.tdsDeducted || 0));
  if (tdsGap === 0) score += 10;
  else if (tdsGap <= tolerance) score += 5;

  const d1 = new Date(a.transactionDate || a.date || 0);
  const d2 = new Date(b.date || b.transactionDate || 0);
  const dayGap = Math.abs((d1 - d2) / (1000 * 60 * 60 * 24));
  if (dayGap <= dateRangeDays) score += 5;

  return Math.min(100, score);
}

export function classifyStatus(score, a, b) {
  if (score >= 85) return 'Matched';
  if (score >= 60) return 'Partial';
  if (!b) return 'Missing Books';
  if (!a) return 'Missing 26AS';
  if (a.tan !== b.tan) return 'TAN Gap';
  if (a.section !== b.section) return 'Section Gap';
  if (Math.abs(a.tdsDeducted - b.tdsDeducted) > 0) return 'TDS Gap';
  return 'Needs Review';
}

export function riskFromStatus(status, absGap) {
  if (status === 'Matched') return 'Low';
  if (status === 'Partial') return 'Medium';
  if (absGap > 100000) return 'Critical';
  if (absGap > 25000) return 'High';
  return 'Medium';
}
