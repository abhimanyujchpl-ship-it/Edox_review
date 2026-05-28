import { Fragment, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { IncomeTaxFiledReturnGroup, IncomeTaxFiledReturnRow } from "../api/incomeTaxApi";
import IncomeTaxEmptyState from "./IncomeTaxEmptyState";

const ROWS_PER_PAGE = 10;
const TWO_LINE_CLAMP_STYLE: CSSProperties = {
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
  whiteSpace: "normal",
  wordBreak: "break-word",
};

function formatDate(value?: string | null) {
  const token = String(value || "").trim();
  if (!token) return "-";
  const parsed = new Date(token);
  if (Number.isNaN(parsed.getTime())) return token;
  return parsed.toLocaleString();
}

function resolveAssessmentYearDisplay(group: IncomeTaxFiledReturnGroup, row: IncomeTaxFiledReturnRow | null) {
  const rowDisplay = String(row?.assessmentYearDisplay || "").trim();
  if (rowDisplay) return rowDisplay;
  const groupDisplay = String(group?.assessmentYearDisplay || "").trim();
  if (groupDisplay) return groupDisplay;
  const normalized = String(row?.assessmentYear || group?.assessmentYear || "").trim();
  if (!normalized) return "-";
  return `A.Y.  ${normalized}`;
}

function resolveDocumentType(row: IncomeTaxFiledReturnRow | null) {
  return String(row?.documentType || row?.documentKind || row?.viewAs || row?.category || "-").trim() || "-";
}

function resolveRowIdentity(row: IncomeTaxFiledReturnRow | null, fallback: string) {
  const key = String(row?.returnRecordUid || row?.fileId || row?.id || "").trim();
  return key || fallback;
}

function isRowDownloadable(row: IncomeTaxFiledReturnRow | null) {
  const fileId = String(row?.fileId || row?.id || "").trim();
  const normalizedStatus = String(row?.downloadStatus || "").trim().toLowerCase();
  return Boolean(fileId && (!normalizedStatus || normalizedStatus === "downloaded"));
}

function getActionButtonClass({
  compact,
  disabled,
  tone,
}: {
  compact: boolean;
  disabled: boolean;
  tone: "neutral" | "brand" | "danger";
}) {
  const sizeClass = compact ? "h-7 px-2.5 text-xs" : "h-8 px-4 text-sm";
  const baseClass = `${sizeClass} rounded-lg border inline-flex items-center justify-center gap-1.5 transition-colors`;
  if (disabled) {
    return `${baseClass} border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed`;
  }
  if (tone === "danger") {
    return `${baseClass} border-rose-300 bg-white text-rose-700 hover:bg-rose-50`;
  }
  if (tone === "brand") {
    return `${baseClass} border-blue-200 bg-white text-blue-700 hover:bg-blue-50`;
  }
  return `${baseClass} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
}

function resolvePrimaryActionRow(group: IncomeTaxFiledReturnGroup, latestRow: IncomeTaxFiledReturnRow | null) {
  const candidates = [latestRow, ...(Array.isArray(group.otherRows) ? group.otherRows : [])];
  for (const row of candidates) {
    if (isRowDownloadable(row)) return row || null;
  }
  return latestRow;
}

type InactiveOfflineFilesTableProps = {
  groupedRows: IncomeTaxFiledReturnGroup[];
  allRows?: IncomeTaxFiledReturnRow[];
  loading?: boolean;
  sessionStatus?: string;
  viewLoadingFileId?: string | null;
  downloadLoadingFileId?: string | null;
  deleteLoadingFileId?: string | null;
  onView?: (fileId: string) => void;
  onDownload: (fileId: string) => void;
  onDelete: (fileId: string) => void;
};

export default function InactiveOfflineFilesTable({
  groupedRows = [],
  allRows = [],
  loading = false,
  sessionStatus = "inactive",
  viewLoadingFileId = null,
  downloadLoadingFileId = null,
  deleteLoadingFileId = null,
  onView,
  onDownload,
  onDelete,
}: InactiveOfflineFilesTableProps) {
  const [page, setPage] = useState(1);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  void sessionStatus;
  void allRows;

  useEffect(() => {
    setPage(1);
  }, [groupedRows.length]);

  const totalPages = Math.max(1, Math.ceil(groupedRows.length / ROWS_PER_PAGE));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const pagedGroups = useMemo(
    () => groupedRows.slice((currentPage - 1) * ROWS_PER_PAGE, currentPage * ROWS_PER_PAGE),
    [groupedRows, currentPage],
  );

  function toggleExpanded(rowKey: string) {
    setExpandedRows((current) => ({ ...current, [rowKey]: !current[rowKey] }));
  }

  function renderActions(
    row: IncomeTaxFiledReturnRow | null,
    compact = false,
    deleteTargetRow: IncomeTaxFiledReturnRow | null = row,
  ) {
    const fileId = String(row?.fileId || row?.id || "").trim();
    const downloadable = isRowDownloadable(row);
    const deleteFileId = String(deleteTargetRow?.fileId || deleteTargetRow?.id || "").trim();
    const deletable = Boolean(deleteFileId);
    const viewing = Boolean(fileId) && fileId === String(viewLoadingFileId || "");
    const downloading = Boolean(fileId) && fileId === String(downloadLoadingFileId || "");
    const deleting = Boolean(deleteFileId) && deleteFileId === String(deleteLoadingFileId || "");
    const disabled = viewing || downloading || deleting;
    return (
      <div className={`flex flex-col items-start ${compact ? "gap-1.5" : "gap-2"}`}>
        <div className={`flex items-center ${compact ? "gap-1.5" : "gap-2"}`}>
          {onView ? (
            <button
              type="button"
              disabled={!downloadable || disabled}
              onClick={() => {
                if (fileId && downloadable) onView(fileId);
              }}
              className={getActionButtonClass({
                compact,
                disabled: !downloadable || disabled,
                tone: "neutral",
              })}
            >
              {viewing ? <span className="inline-block h-3 w-3 rounded-full border-2 border-slate-400/40 border-t-slate-600 animate-spin" aria-hidden="true" /> : null}
              {viewing ? "Opening..." : "View"}
            </button>
          ) : null}
          <button
            type="button"
            disabled={!downloadable || disabled}
            onClick={() => {
              if (fileId && downloadable) onDownload(fileId);
            }}
            className={getActionButtonClass({
              compact,
              disabled: !downloadable || disabled,
              tone: "brand",
            })}
          >
            {downloading ? <span className="inline-block h-3 w-3 rounded-full border-2 border-slate-400/40 border-t-slate-600 animate-spin" aria-hidden="true" /> : null}
            {downloading ? "Downloading..." : "Download"}
          </button>
        </div>
        <button
          type="button"
          disabled={!deletable || disabled}
          onClick={() => {
            if (deleteFileId && deletable) onDelete(deleteFileId);
          }}
          className={getActionButtonClass({
            compact,
            disabled: !deletable || disabled,
            tone: "danger",
          })}
        >
          {deleting ? <span className="inline-block h-3 w-3 rounded-full border-2 border-rose-500/35 border-t-rose-700 animate-spin" aria-hidden="true" /> : null}
          {deleting ? "Deleting..." : "Delete"}
        </button>
      </div>
    );
  }

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Filed Returns</h2>
          <p className="text-sm text-slate-500 mt-1">Latest filed return appears first. Use See More for additional rows in the same assessment year.</p>
        </div>
      </div>

      {pagedGroups.length === 0 ? (
        <IncomeTaxEmptyState
          title={loading ? "Loading filed returns..." : "No filed return rows yet"}
          description="Fetched filed return rows will appear here with full card details."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-[1450px] w-full text-sm text-slate-700">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-3 py-3 text-left font-medium w-[70px]">Sl. No</th>
                <th className="px-3 py-3 text-left font-medium w-[130px]">Assessment Year</th>
                <th className="px-3 py-3 text-left font-medium w-[230px]">Filing Type</th>
                <th className="px-3 py-3 text-left font-medium w-[330px]">Latest Status</th>
                <th className="px-3 py-3 text-left font-medium w-[130px]">Status Date</th>
                <th className="px-3 py-3 text-left font-medium w-[180px]">Acknowledgement No</th>
                <th className="px-3 py-3 text-left font-medium w-[130px]">Filing Date</th>
                <th className="px-3 py-3 text-left font-medium w-[130px]">Document Type</th>
                <th className="px-3 py-3 text-left font-medium w-[175px]">Downloaded Date</th>
                <th className="px-3 py-3 text-left font-medium w-[220px]">Actions</th>
                <th className="px-3 py-3 text-left font-medium w-[110px]">More</th>
              </tr>
            </thead>
            <tbody>
              {pagedGroups.map((group, index) => {
                const latestRow = group.latestRow || null;
                const primaryActionRow = resolvePrimaryActionRow(group, latestRow);
                const serial = ((currentPage - 1) * ROWS_PER_PAGE) + index + 1;
                const rowKey = resolveRowIdentity(latestRow, `${group.assessmentYear}-${serial}`);
                const expanded = Boolean(expandedRows[rowKey]);
                return (
                  <Fragment key={rowKey}>
                    <tr key={rowKey} className="border-t border-slate-200 align-top">
                      <td className="px-3 py-3 text-slate-700">{serial}</td>
                      <td className="px-3 py-3 text-slate-700">{resolveAssessmentYearDisplay(group, latestRow)}</td>
                      <td className="px-3 py-3 text-slate-700 max-w-[18rem]">
                        <span className="block" style={TWO_LINE_CLAMP_STYLE}>{latestRow?.filingType || "-"}</span>
                      </td>
                      <td className="px-3 py-3 text-slate-700 max-w-[24rem]">
                        <span className="block" style={TWO_LINE_CLAMP_STYLE}>{latestRow?.latestStatus || "-"}</span>
                      </td>
                      <td className="px-3 py-3 text-slate-700">{latestRow?.latestStatusDate || "-"}</td>
                      <td className="px-3 py-3 text-slate-700 max-w-[14rem]">
                        <span className="block" style={TWO_LINE_CLAMP_STYLE}>{latestRow?.acknowledgementNo || "-"}</span>
                      </td>
                      <td className="px-3 py-3 text-slate-700">{latestRow?.filingDate || "-"}</td>
                      <td className="px-3 py-3 text-slate-700 max-w-[10rem]">
                        <span className="block" style={TWO_LINE_CLAMP_STYLE}>{resolveDocumentType(latestRow)}</span>
                      </td>
                      <td className="px-3 py-3 text-slate-700">{formatDate(latestRow?.downloadedAt || latestRow?.createdAt)}</td>
                      <td className="px-3 py-3">
                        {renderActions(primaryActionRow, false, latestRow || primaryActionRow)}
                      </td>
                      <td className="px-3 py-3">
                        {group.hasMore ? (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(rowKey)}
                            className="h-8 min-w-[78px] px-3 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 leading-tight"
                          >
                            {expanded ? "Hide" : "See More"}
                          </button>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                    {expanded && group.hasMore ? (
                      <tr className="border-t border-slate-100 bg-slate-50/60">
                        <td colSpan={11} className="px-3 py-3">
                          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                            <table className="min-w-full text-xs">
                              <thead className="bg-slate-100 text-slate-600">
                                <tr>
                                  <th className="px-2 py-2 text-left font-medium">Assessment Year</th>
                                  <th className="px-2 py-2 text-left font-medium">Filing Type</th>
                                  <th className="px-2 py-2 text-left font-medium">Latest Status</th>
                                  <th className="px-2 py-2 text-left font-medium">Status Date</th>
                                  <th className="px-2 py-2 text-left font-medium">Acknowledgement No</th>
                                  <th className="px-2 py-2 text-left font-medium">Filing Date</th>
                                  <th className="px-2 py-2 text-left font-medium">ITR Type</th>
                                  <th className="px-2 py-2 text-left font-medium">Filed By</th>
                                  <th className="px-2 py-2 text-left font-medium">Filing Section</th>
                                  <th className="px-2 py-2 text-left font-medium">Document Type</th>
                                  <th className="px-2 py-2 text-left font-medium">Downloaded Date</th>
                                  <th className="px-2 py-2 text-left font-medium">Actions</th>
                                </tr>
                              </thead>
                              <tbody>
                                {group.otherRows.map((row, rowIndex) => {
                                  const nestedRowKey = resolveRowIdentity(row, `${rowKey}-other-${rowIndex}`);
                                  return (
                                    <tr key={nestedRowKey} className="border-t border-slate-100">
                                      <td className="px-2 py-2 text-slate-700">{resolveAssessmentYearDisplay(group, row)}</td>
                                      <td className="px-2 py-2 text-slate-700 max-w-[14rem]">
                                        <span className="block" style={TWO_LINE_CLAMP_STYLE}>{row?.filingType || "-"}</span>
                                      </td>
                                      <td className="px-2 py-2 text-slate-700 max-w-[22rem]">
                                        <span className="block" style={TWO_LINE_CLAMP_STYLE}>{row?.latestStatus || "-"}</span>
                                      </td>
                                      <td className="px-2 py-2 text-slate-700">{row?.latestStatusDate || "-"}</td>
                                      <td className="px-2 py-2 text-slate-700 max-w-[12rem]">
                                        <span className="block" style={TWO_LINE_CLAMP_STYLE}>{row?.acknowledgementNo || "-"}</span>
                                      </td>
                                      <td className="px-2 py-2 text-slate-700">{row?.filingDate || "-"}</td>
                                      <td className="px-2 py-2 text-slate-700">{row?.itrType || "-"}</td>
                                      <td className="px-2 py-2 text-slate-700">{row?.filedBy || "-"}</td>
                                      <td className="px-2 py-2 text-slate-700">{row?.filingSection || "-"}</td>
                                      <td className="px-2 py-2 text-slate-700 max-w-[9rem]">
                                        <span className="block" style={TWO_LINE_CLAMP_STYLE}>{resolveDocumentType(row)}</span>
                                      </td>
                                      <td className="px-2 py-2 text-slate-700">{formatDate(row?.downloadedAt || row?.createdAt)}</td>
                                      <td className="px-2 py-2">{renderActions(row, true)}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {groupedRows.length > ROWS_PER_PAGE ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            Page {currentPage} of {totalPages}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((prev) => Math.max(prev - 1, 1))}
              className="h-8 px-3 rounded-lg border border-slate-300 text-slate-700 text-xs hover:bg-slate-50 disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((prev) => Math.min(prev + 1, totalPages))}
              className="h-8 px-3 rounded-lg border border-slate-300 text-slate-700 text-xs hover:bg-slate-50 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
