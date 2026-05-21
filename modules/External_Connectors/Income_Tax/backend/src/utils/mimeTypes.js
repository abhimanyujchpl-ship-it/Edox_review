import path from "path";

export const MIME_TYPES = {
  pdf: "application/pdf",
  json: "application/json",
  xml: "application/xml",
  txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
  octet: "application/octet-stream",
};

const EXTENSION_TO_MIME = {
  ".pdf": MIME_TYPES.pdf,
  ".json": MIME_TYPES.json,
  ".xml": MIME_TYPES.xml,
  ".txt": MIME_TYPES.txt,
  ".csv": MIME_TYPES.csv,
  ".xls": MIME_TYPES.xls,
  ".xlsx": MIME_TYPES.xlsx,
  ".zip": MIME_TYPES.zip,
};

export function getMimeTypeByExtension(extension = "") {
  const ext = String(extension || "").trim().toLowerCase();
  return EXTENSION_TO_MIME[ext] || MIME_TYPES.octet;
}

export function getMimeTypeByFileName(fileName = "") {
  const ext = path.extname(String(fileName || "")).toLowerCase();
  return getMimeTypeByExtension(ext);
}
