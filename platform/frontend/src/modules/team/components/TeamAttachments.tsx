import { useEffect, useMemo, useState } from "react";
import { Download, RefreshCw, Trash2, UploadCloud } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { formatDateTime } from "../../../lib/utils";
import {
  deleteTeamAttachment,
  getTeamAttachmentsByEntity,
  teamAttachmentDownloadUrl,
  teamErrorMessage,
  uploadTeamAttachments,
  type TeamAttachmentRow,
} from "../api";
import TeamDataTable from "./TeamDataTable";
import TeamConfirmDialog from "./TeamConfirmDialog";
import {
  TeamBadge,
  TeamEmptyState,
  TeamLoadingState,
  TeamPanel,
  teamInputClass,
  teamPrimaryButtonClass,
  teamSecondaryButtonClass,
} from "./TeamScaffold";

const MAX_FILES = 5;
const MAX_SIZE = 10 * 1024 * 1024;
const SAFE_EXTENSIONS = new Set(["pdf", "png", "jpg", "jpeg", "gif", "bmp", "webp", "xlsx", "xls", "doc", "docx", "csv", "txt", "zip"]);

function prettySize(size?: number | null) {
  if (!size) return "-";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExtension(fileName: string) {
  return fileName.split(".").pop()?.toLowerCase() || "";
}

type TeamAttachmentsProps = {
  entityType: "task" | "project" | "client" | "chat_message";
  entityId: number;
  title?: string;
  description?: string;
};

export default function TeamAttachments({ entityType, entityId, title = "Attachments", description }: TeamAttachmentsProps) {
  const toast = useToast();
  const [rows, setRows] = useState<TeamAttachmentRow[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [fileDescription, setFileDescription] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TeamAttachmentRow | null>(null);

  const uploadDisabled = uploading || files.length === 0;
  const emptyMessage = useMemo(() => `No files uploaded for this ${entityType.replace("_", " ")} yet.`, [entityType]);

  async function load() {
    setLoading(true);
    try {
      setRows(await getTeamAttachmentsByEntity(entityType, entityId));
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not load attachments."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [entityType, entityId]);

  function handleFiles(nextFiles: FileList | null) {
    const selected = Array.from(nextFiles || []);
    if (selected.length > MAX_FILES) {
      toast.error(`Select at most ${MAX_FILES} files per upload.`);
      return;
    }
    const unsafe = selected.find((file) => !SAFE_EXTENSIONS.has(fileExtension(file.name)));
    if (unsafe) {
      toast.error(`${unsafe.name} is not an allowed TEAM file type.`);
      return;
    }
    const oversized = selected.find((file) => file.size > MAX_SIZE);
    if (oversized) {
      toast.error(`${oversized.name} exceeds the 10MB limit.`);
      return;
    }
    setFiles(selected);
  }

  async function handleUpload() {
    if (!files.length) return;
    setUploading(true);
    try {
      await uploadTeamAttachments({ entityType, entityId, files, description: fileDescription.trim() || undefined });
      toast.success("Attachment uploaded.");
      setFiles([]);
      setFileDescription("");
      await load();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not upload attachment."));
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(row: TeamAttachmentRow) {
    if (!row.id) return;
    try {
      await deleteTeamAttachment(row.id);
      toast.success("Attachment deleted.");
      await load();
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not delete attachment."));
    } finally {
      setDeleteTarget(null);
    }
  }

  return (
    <TeamPanel
      title={title}
      description={description || "Upload, download, and manage TEAM files with workspace access checks."}
      actions={
        <button type="button" onClick={load} className={teamSecondaryButtonClass}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </button>
      }
    >
      <div className="mb-5 grid gap-3 rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-4 lg:grid-cols-[1fr_1fr_auto]">
        <input type="file" multiple onChange={(event) => handleFiles(event.target.files)} className={teamInputClass} />
        <input value={fileDescription} onChange={(event) => setFileDescription(event.target.value)} className={teamInputClass} placeholder="Optional description" />
        <button type="button" onClick={handleUpload} disabled={uploadDisabled} className={teamPrimaryButtonClass}>
          <UploadCloud className="mr-2 h-4 w-4" /> {uploading ? "Uploading..." : "Upload"}
        </button>
        {files.length ? <p className="text-xs text-slate-500 lg:col-span-3">{files.map((file) => file.name).join(", ")}</p> : null}
      </div>

      {loading ? (
        <TeamLoadingState message="Loading attachments..." />
      ) : rows.length === 0 ? (
        <TeamEmptyState message={emptyMessage} />
      ) : (
        <TeamDataTable
          rows={rows}
          rowKey={(row, index) => `${row.id || "legacy"}-${row.source_type}-${row.source_id}-${row.file_name}-${index}`}
          columns={[
            { key: "file", header: "File", render: (row) => <span className="font-semibold text-slate-800">{row.original_file_name || row.file_name}</span> },
            { key: "type", header: "Type", render: (row) => row.mime_type || fileExtension(row.file_name || "") || "-" },
            { key: "size", header: "Size", render: (row) => prettySize(row.file_size) },
            { key: "uploaded_by", header: "Uploaded By", render: (row) => row.uploaded_by_name || (row.uploaded_by ? `User ${row.uploaded_by}` : "-") },
            { key: "uploaded_at", header: "Uploaded At", render: (row) => formatDateTime(row.created_at) },
            { key: "description", header: "Description", render: (row) => row.description || <TeamBadge label={row.is_uploaded_file ? "No description" : "Legacy"} tone="slate" /> },
            {
              key: "actions",
              header: "Actions",
              render: (row) => (
                <div className="flex flex-wrap gap-2">
                  {row.id ? (
                    <a className={teamSecondaryButtonClass} href={teamAttachmentDownloadUrl(row.id)} target="_blank" rel="noreferrer">
                      <Download className="mr-2 h-4 w-4" /> Download
                    </a>
                  ) : null}
                  {row.id ? (
                    <button type="button" onClick={() => setDeleteTarget(row)} className={teamSecondaryButtonClass}>
                      <Trash2 className="mr-2 h-4 w-4" /> Delete
                    </button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      )}
      <TeamConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Attachment"
        message={`Delete "${deleteTarget?.original_file_name || deleteTarget?.file_name || "this attachment"}"? This file will be hidden from TEAM views.`}
        confirmLabel="Delete"
        destructive
        busy={loading}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget ? void handleDelete(deleteTarget) : undefined}
      />
    </TeamPanel>
  );
}
