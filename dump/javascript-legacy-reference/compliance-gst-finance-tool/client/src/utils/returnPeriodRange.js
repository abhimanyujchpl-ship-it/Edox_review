const pad2 = (value) => String(value).padStart(2, '0');

const parseReturnPeriod = (value) => {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < 6) return null;
  const month = parseInt(trimmed.slice(0, 2), 10);
  const year = parseInt(trimmed.slice(2), 10);
  if (!month || month < 1 || month > 12 || !year) return null;
  return { month, year };
};

export const getReturnPeriodRangeParams = (range) => {
  const from = parseReturnPeriod(range?.from);
  const to = parseReturnPeriod(range?.to);
  if (!from || !to) return null;

  const startDate = `${from.year}-${pad2(from.month)}-01`;
  const endDay = new Date(to.year, to.month, 0).getDate();
  const endDate = `${to.year}-${pad2(to.month)}-${pad2(endDay)}`;

  return { start_date: startDate, end_date: endDate };
};

export const isReturnPeriodRangeComplete = (range) =>
  Boolean(range?.from && range?.to);

export const getReturnPeriodRangeKey = (range) =>
  range?.from && range?.to ? `${range.from}-${range.to}` : '';
