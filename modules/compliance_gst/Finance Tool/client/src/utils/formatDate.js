export const formatDisplayDate = (value) => {
  if (!value) return '-';
  const str = String(value).trim();

  // Handle ISO strings that start with YYYY-MM-DD (with or without time zone / time part).
  const isoPrefix = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (isoPrefix) {
    const [, y, m, d] = isoPrefix;
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthLabel = monthNames[Number(m) - 1] || m;
    return `${d}-${monthLabel}-${y}`;
  }

  // Fallback to native parsing for other formats.
  const date = new Date(str);
  if (Number.isNaN(date.getTime())) return '-';
  return date
    .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    .replace(/\s/g, '-');
};
