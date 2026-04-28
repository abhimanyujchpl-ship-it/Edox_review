const escapeCsvValue = (value) => {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (str.includes('"')) {
    str = str.replace(/"/g, '""');
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str}"`;
  }
  return str;
};

const resolveValue = (row, col) => {
  if (typeof col?.exportValue === 'function') return col.exportValue(row);
  if (typeof col?.valueGetter === 'function') return col.valueGetter(row);
  if (col?.id) return row?.[col.id];
  return '';
};

export const buildCsv = (rows = [], columns = []) => {
  const cols = columns?.length
    ? columns
    : (rows[0] ? Object.keys(rows[0]).map((id) => ({ id, label: id })) : []);

  const header = cols.map((col) => escapeCsvValue(col.label ?? col.id)).join(',');
  const lines = rows.map((row) => (
    cols.map((col) => escapeCsvValue(resolveValue(row, col))).join(',')
  ));

  return [header, ...lines].join('\n');
};

export const downloadCsvFromString = (filename, csvString) => {
  const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
};

export const downloadCsv = (filename, rows, columns) => {
  const csvString = buildCsv(rows, columns);
  downloadCsvFromString(filename, csvString);
};

export const buildSectionedCsv = (sections = []) => {
  const parts = [];
  sections.forEach((section, idx) => {
    if (section?.title) {
      parts.push(escapeCsvValue(section.title));
    }
    if (section?.rows?.length) {
      parts.push(buildCsv(section.rows, section.columns || []));
    } else if (section?.columns?.length) {
      const header = section.columns.map((c) => escapeCsvValue(c.label ?? c.id)).join(',');
      parts.push(header);
    }
    if (idx < sections.length - 1) {
      parts.push('');
    }
  });
  return parts.join('\n');
};

export default downloadCsv;
