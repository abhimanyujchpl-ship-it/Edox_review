import { useEffect, useState } from "react";
import { Download, RefreshCw, Trash2 } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import EdoxActionMenu from "../../../components/EdoxActionMenu";
import { formatDateTime } from "../../../lib/utils";
import {
  deleteTeamAttachment,
  getTeamAttachments,
  getTeamClientDropdown,
  getTeamProjects,
  getTeamTasks,
  teamAttachmentDownloadUrl,
  teamErrorMessage,
  type TeamAttachmentRow,
  type TeamClientDropdownOption,
  type TeamProject,
  type TeamTask,
} from "../api";
import TeamAttachments from "../components/TeamAttachments";
import TeamConfirmDialog from "../components/TeamConfirmDialog";
import TeamDataTable from "../components/TeamDataTable";
import { TeamBadge, TeamEmptyState, TeamLoadingState, TeamPageHeader, TeamPanel, teamInputClass, teamSecondaryButtonClass } from "../components/TeamScaffold";
import { useTeamSelectedClientId } from "../teamSelection";

function sizeLabel(size?: number | null) {
  if (!size) return "-";
  return size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${(size / 1024).toFixed(1)} KB`;
}

export default function TeamAttachmentsPage() {
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const [rows, setRows] = useState<TeamAttachmentRow[]>([]);
  const [clients, setClients] = useState<TeamClientDropdownOption[]>([]);
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [tasks, setTasks] = useState<TeamTask[]>([]);
  const [targetType, setTargetType] = useState<"task" | "project" | "client">("task");
  const [targetId, setTargetId] = useState<number | "">("");
  const [projectFilter, setProjectFilter] = useState<number | "">("");
  const [loading, setLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<TeamAttachmentRow | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [attachmentRows, clientRows, projectRows, taskRows] = await Promise.all([
        getTeamAttachments(selectedClientId, { projectId: projectFilter ? Number(projectFilter) : null }),
        getTeamClientDropdown(),
        getTeamProjects(selectedClientId),
        getTeamTasks(selectedClientId, true),
      ]);
      setRows(attachmentRows);
      setClients(clientRows);
      setProjects(projectRows);
      setTasks(taskRows);
    } catch (error) {
      toast.error(teamErrorMessage(error, "Could not load TEAM attachments."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [selectedClientId, projectFilter]);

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

  const targetOptions = targetType === "task" ? tasks : targetType === "project" ? projects : clients;

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Attachments"
        description="Upload and manage reusable TEAM files across tasks, projects, clients, and chat-ready entities."
        actions={<button onClick={load} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</button>}
      />

      <TeamPanel title="Upload Target" description="Choose where the reusable attachment component should attach new files.">
        <div className="grid gap-3 lg:grid-cols-3">
          <select value={targetType} onChange={(event) => { setTargetType(event.target.value as "task" | "project" | "client"); setTargetId(""); }} className={teamInputClass}>
            <option value="task">Task</option>
            <option value="project">Project</option>
            <option value="client">Client</option>
          </select>
          <select value={targetId} onChange={(event) => setTargetId(event.target.value ? Number(event.target.value) : "")} className={teamInputClass}>
            <option value="">Select {targetType}</option>
            {targetOptions.map((item) => (
              <option key={item.id} value={targetType === "client" ? (item as TeamClientDropdownOption).id : item.id}>
                {"title" in item ? `${item.task_code || ""} ${item.title}` : "name" in item ? item.name : item.display_name}
              </option>
            ))}
          </select>
          <select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value ? Number(event.target.value) : "")} className={teamInputClass}>
            <option value="">All project attachments</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </div>
      </TeamPanel>

      {targetId ? <TeamAttachments entityType={targetType} entityId={Number(targetId)} title={`Upload To ${targetType.replace("_", " ")}`} /> : null}

      <TeamPanel title="Attachment Register" description="Real uploads include download/delete actions; legacy filename rows remain read-only.">
        {loading ? (
          <TeamLoadingState message="Loading attachments..." />
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No TEAM attachments found." />
        ) : (
          <TeamDataTable
            rows={rows}
            rowKey={(row, index) => `${row.id || "legacy"}-${row.source_type}-${row.source_id}-${row.file_name}-${index}`}
            columns={[
              { key: "file", header: "File", render: (row) => <span className="font-semibold text-slate-800">{row.original_file_name || row.file_name}</span> },
              { key: "source", header: "Source", render: (row) => `${row.source_name} (${row.source_type})` },
              { key: "client", header: "Client", render: (row) => row.client_name || "-" },
              { key: "type", header: "Type", render: (row) => row.mime_type || <TeamBadge label={row.is_uploaded_file ? "File" : "Legacy"} tone="slate" /> },
              { key: "size", header: "Size", render: (row) => sizeLabel(row.file_size) },
              { key: "uploaded", header: "Uploaded", render: (row) => formatDateTime(row.created_at) },
              {
                key: "actions",
                header: "Actions",
                className: "w-24 text-right",
                render: (row) => {
                  const attachmentId = row.id;
                  return attachmentId ? (
                    <EdoxActionMenu
                      actions={[
                        { key: "download", label: "Download", icon: <Download className="h-4 w-4" />, onClick: () => window.open(teamAttachmentDownloadUrl(attachmentId), "_blank", "noopener,noreferrer") },
                        { key: "delete", label: "Delete", icon: <Trash2 className="h-4 w-4" />, variant: "danger", onClick: () => setDeleteTarget(row) },
                      ]}
                    />
                  ) : <TeamBadge label="Read-only" tone="slate" />;
                },
              },
            ]}
          />
        )}
      </TeamPanel>
      <TeamConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Attachment"
        message={`Delete "${deleteTarget?.original_file_name || deleteTarget?.file_name || "this attachment"}"?`}
        confirmLabel="Delete"
        destructive
        busy={loading}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget ? void handleDelete(deleteTarget) : undefined}
      />
    </div>
  );
}
