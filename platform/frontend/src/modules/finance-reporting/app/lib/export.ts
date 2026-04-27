// @ts-nocheck
export type ExportColumn<T = any> = {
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
    return `"${text.replace(/"/g, '""')}"`;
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
  const a = document.createElement("a");
  a.href = url;
  a.download = sanitizeFileName(filename);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportCsv<T>(filename: string, columns: ExportColumn<T>[], rows: T[]) {
  const headers = columns.map((c) => escapeCsv(c.header)).join(",");
  const lines = rows.map((row) => columns.map((c) => escapeCsv(c.value(row))).join(","));
  const csv = [headers, ...lines].join("\r\n");
  triggerDownload(csv, "text/csv;charset=utf-8;", filename.endsWith(".csv") ? filename : `${filename}.csv`);
}

export function exportExcel<T>(filename: string, columns: ExportColumn<T>[], rows: T[]) {
  const headerRow = columns.map((c) => `<th>${escapeHtml(c.header)}</th>`).join("");
  const bodyRows = rows
    .map((row) => `<tr>${columns.map((c) => `<td>${escapeHtml(c.value(row))}</td>`).join("")}</tr>`)
    .join("");

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
</head>
<body>
  <table border="1">
    <thead><tr>${headerRow}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>
</body>
</html>`;

  triggerDownload(
    html,
    "application/vnd.ms-excel;charset=utf-8;",
    filename.endsWith(".xls") ? filename : `${filename}.xls`
  );
}


