export type ExportColumn<T = Record<string, unknown>> = {
  header: string;
  value: (row: T) => unknown;
};

function sanitizeFileName(name: string): string {
  return (name || "export")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 120);
}

function toText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function escapeCsv(value: unknown): string {
  const text = toText(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

function escapeHtml(value: unknown): string {
  return toText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function triggerDownload(content: BlobPart, mimeType: string, filename: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = sanitizeFileName(filename);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function exportCsv<T>(filename: string, columns: ExportColumn<T>[], rows: T[]) {
  const headers = columns.map((column) => escapeCsv(column.header)).join(",");
  const lines = rows.map((row) => columns.map((column) => escapeCsv(column.value(row))).join(","));
  const csv = [headers, ...lines].join("\r\n");
  const name = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  triggerDownload(csv, "text/csv;charset=utf-8;", name);
}

export function exportExcel<T>(filename: string, columns: ExportColumn<T>[], rows: T[]) {
  const head = columns.map((column) => `<th>${escapeHtml(column.header)}</th>`).join("");
  const body = rows
    .map((row) => `<tr>${columns.map((column) => `<td>${escapeHtml(column.value(row))}</td>`).join("")}</tr>`)
    .join("");

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8" /></head>
<body>
  <table border="1">
    <thead><tr>${head}</tr></thead>
    <tbody>${body}</tbody>
  </table>
</body>
</html>`;

  const name = filename.endsWith(".xls") ? filename : `${filename}.xls`;
  triggerDownload(html, "application/vnd.ms-excel;charset=utf-8;", name);
}
