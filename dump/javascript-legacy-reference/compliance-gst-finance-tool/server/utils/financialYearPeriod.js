function parseYmdToDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeReturnPeriod(value) {
  const text = String(value || "").trim();
  const match = /^(\d{1,2})(\d{4})$/.exec(text);
  if (!match) return null;
  const month = Number(match[1]);
  const year = Number(match[2]);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) return null;
  return `${String(month).padStart(2, "0")}${year}`;
}

function buildFinancialYearReturnPeriods(financialYear) {
  const startDate = parseYmdToDate(financialYear?.year_start);
  const endDate = parseYmdToDate(financialYear?.year_end);
  if (!startDate || !endDate) return new Set();

  const periods = new Set();
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
  const endMonth = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
  while (cursor <= endMonth) {
    const month = cursor.getMonth() + 1;
    const year = cursor.getFullYear();
    periods.add(`${String(month).padStart(2, "0")}${year}`);
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return periods;
}

function isReturnPeriodInFinancialYear(returnPeriod, financialYear) {
  const normalizedPeriod = normalizeReturnPeriod(returnPeriod);
  if (!normalizedPeriod) return false;
  const periods = buildFinancialYearReturnPeriods(financialYear);
  return periods.has(normalizedPeriod);
}

async function loadFinancialYearById(pool, financialYearId) {
  const parsed = Number(financialYearId);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  const result = await pool.query(
    `SELECT id, name, year_start, year_end FROM financial_years WHERE id = $1 LIMIT 1`,
    [parsed]
  );
  return result.rows[0] || null;
}

module.exports = {
  normalizeReturnPeriod,
  buildFinancialYearReturnPeriods,
  isReturnPeriodInFinancialYear,
  loadFinancialYearById,
};
