import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, Eye, History, MessageSquarePlus, RefreshCw, ShieldCheck, Trash2, XCircle } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import EdoxActionMenu from "../../../components/EdoxActionMenu";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatDateTime, formatNumber } from "../../../lib/utils";
import {
  addTeamApprovalComment,
  addTeamProjectApprover,
  approveTeamApproval,
  getTeamApprovalDetail,
  getTeamApprovals,
  getTeamClientDropdown,
  getTeamMentionables,
  getTeamProjectApprovers,
  getTeamProjects,
  rejectTeamApproval,
  removeTeamProjectApprover,
  teamErrorMessage,
  updateTeamProjectApprover,
  type TeamApproval,
  type TeamApprovalDetail,
  type TeamClientDropdownOption,
  type TeamProject,
  type TeamProjectApprover,
  type TeamUserOption,
} from "../api";
import TeamFormModal from "../components/TeamFormModal";
import TeamStatusChip from "../components/TeamStatusChip";
import {
  TeamBadge,
  TeamEmptyState,
  TeamPageHeader,
  TeamPanel,
  TeamStatCard,
  TeamStatGrid,
  teamInputClass,
  teamPrimaryButtonClass,
  teamSecondaryButtonClass,
  teamTextareaClass,
} from "../components/TeamScaffold";
import { useTeamSelectedClientId } from "../teamSelection";

type ApprovalTab = "pending" | "approved" | "rejected" | "escalated" | "all";
type DecisionAction = { type: "approve" | "reject"; approval: TeamApproval } | null;

type ApprovalFilters = {
  clientId: number | "";
  projectId: number | "";
  requestedBy: number | "";
  approverId: number | "";
  dateFrom: string;
  dateTo: string;
};

const APPROVAL_TABS: ApprovalTab[] = ["pending", "approved", "rejected", "escalated", "all"];
const PENDING_APPROVAL_STATUSES = new Set(["pending", "pending_approval", "awaiting_approval", "escalated"]);
const APPROVED_APPROVAL_STATUSES = new Set(["approved", "closed"]);
const REJECTED_APPROVAL_STATUSES = new Set(["rejected", "cancelled", "canceled"]);

function isApprovalRow(row: TeamApproval | unknown): row is TeamApproval {
  return Boolean(row && typeof row === "object" && "approval_type" in row && "requester_id" in row);
}

function formatKeyLabel(value: string | null | undefined) {
  return String(value || "")
    .replace(/_/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ") || "-";
}

function approvalStatusKey(value: string | null | undefined) {
  return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function isApprovalPending(row: TeamApproval) {
  return Boolean(row.is_pending || row.is_escalated || PENDING_APPROVAL_STATUSES.has(approvalStatusKey(row.status)));
}

function isApprovalApproved(row: TeamApproval) {
  return Boolean(row.is_approved || APPROVED_APPROVAL_STATUSES.has(approvalStatusKey(row.status)));
}

function isApprovalRejected(row: TeamApproval) {
  return Boolean(row.is_rejected || REJECTED_APPROVAL_STATUSES.has(approvalStatusKey(row.status)));
}

function canApproveApproval(row: TeamApproval) {
  return Boolean(isApprovalPending(row) && (row.can_approve ?? row.can_decide));
}

function canRejectApproval(row: TeamApproval) {
  return Boolean(isApprovalPending(row) && (row.can_reject ?? row.can_decide));
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[11px] font-semibold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function pageError(message: string) {
  return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{message}</div>;
}

const approvalExportColumns: ExportColumn<TeamApproval>[] = [
  { header: "Approval ID", value: (row) => row.approval_id || `APR-${row.id}` },
  { header: "Task Code", value: (row) => row.task_code || "" },
  { header: "Task Name", value: (row) => row.task_name || "" },
  { header: "Project", value: (row) => row.project_name || "" },
  { header: "Client", value: (row) => row.client_name || "" },
  { header: "Requested By", value: (row) => row.requested_by_name || "" },
  { header: "Approver", value: (row) => row.approver_name || "" },
  { header: "Status", value: (row) => row.status || "" },
  { header: "Reason", value: (row) => row.reason || "" },
  { header: "Requested Date", value: (row) => formatDateTime(row.created_at) },
  { header: "Escalation Deadline", value: (row) => formatDateTime(row.escalation_deadline) },
  { header: "Escalated", value: (row) => row.is_escalated ? "Yes" : "No" },
  { header: "Reviewed By", value: (row) => row.reviewed_by_name || "" },
  { header: "Reviewed At", value: (row) => formatDateTime(row.reviewed_at) },
];

export default function TeamApprovalsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const { selectedClientId } = useTeamSelectedClientId();
  const approvalIdParam = searchParams.get("approval_id");
  const [tab, setTab] = useState<ApprovalTab>(approvalIdParam ? "all" : "pending");
  const [filters, setFilters] = useState<ApprovalFilters>({
    clientId: selectedClientId ?? "",
    projectId: "",
    requestedBy: "",
    approverId: "",
    dateFrom: "",
    dateTo: "",
  });
  const [rows, setRows] = useState<TeamApproval[]>([]);
  const [clients, setClients] = useState<TeamClientDropdownOption[]>([]);
  const [projects, setProjects] = useState<TeamProject[]>([]);
  const [users, setUsers] = useState<TeamUserOption[]>([]);
  const [detail, setDetail] = useState<TeamApprovalDetail | null>(null);
  const [projectApprovers, setProjectApprovers] = useState<TeamProjectApprover[]>([]);
  const [approverDraft, setApproverDraft] = useState<{ user_id: number | ""; role: string; priority: string; can_approve: boolean; can_reject: boolean }>({
    user_id: "",
    role: "admin",
    priority: "2",
    can_approve: true,
    can_reject: true,
  });
  const [decision, setDecision] = useState<DecisionAction>(null);
  const [reviewNotes, setReviewNotes] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setFilters((prev) => ({ ...prev, clientId: selectedClientId ?? "", projectId: "" }));
  }, [selectedClientId]);

  async function loadOptions(clientId: number | null) {
    const [clientRows, projectRows, userRows] = await Promise.all([getTeamClientDropdown(), getTeamProjects(clientId), getTeamMentionables()]);
    setClients(clientRows);
    setProjects(projectRows);
    setUsers(userRows);
  }

  async function loadApprovals() {
    setLoading(true);
    setError("");
    try {
      const clientId = filters.clientId ? Number(filters.clientId) : null;
      await loadOptions(clientId);
      const approvalRows = await getTeamApprovals(clientId, {
        status: tab === "all" || tab === "escalated" ? null : tab,
        escalated: tab === "escalated",
        projectId: filters.projectId ? Number(filters.projectId) : null,
        requestedBy: filters.requestedBy ? Number(filters.requestedBy) : null,
        approverId: filters.approverId ? Number(filters.approverId) : null,
        dateFrom: filters.dateFrom || null,
        dateTo: filters.dateTo || null,
      });
      setRows(approvalRows.filter(isApprovalRow));
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM approvals."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadApprovals();
  }, [tab, filters]);

  const stats = useMemo(
    () => ({
      total: rows.length,
      pending: rows.filter(isApprovalPending).length,
      approved: rows.filter(isApprovalApproved).length,
      rejected: rows.filter(isApprovalRejected).length,
      escalated: rows.filter((row) => row.is_escalated).length,
    }),
    [rows],
  );

  async function openDetail(approval: TeamApproval) {
    setBusy(true);
    try {
      const approvalDetail = await getTeamApprovalDetail(approval.id);
      setDetail(approvalDetail);
      if (approvalDetail?.project_id) {
        const approvers = await getTeamProjectApprovers(approvalDetail.project_id);
        setProjectApprovers(approvers);
      } else {
        setProjectApprovers([]);
      }
    } catch (detailError) {
      toast.error(teamErrorMessage(detailError, "Could not load approval detail."));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const approvalId = Number(approvalIdParam || 0);
    if (!approvalId || detail?.id === approvalId) return;
    const row = rows.find((item) => item.id === approvalId);
    if (row) void openDetail(row);
  }, [approvalIdParam, rows, detail?.id]);

  async function refreshDetail() {
    if (!detail) return;
    const approvalDetail = await getTeamApprovalDetail(detail.id);
    setDetail(approvalDetail);
    if (approvalDetail?.project_id) {
      setProjectApprovers(await getTeamProjectApprovers(approvalDetail.project_id));
    }
  }

  async function handleDecision() {
    if (!decision) return;
    if (decision.type === "reject" && (detail?.require_rejection_reason || decision.approval.require_rejection_reason) && !rejectionReason.trim()) {
      toast.error("Rejection reason is required for this project.");
      return;
    }
    setBusy(true);
    try {
      if (decision.type === "approve") {
        await approveTeamApproval(decision.approval.id, reviewNotes.trim() || null);
        toast.success("Approval approved.");
      } else {
        await rejectTeamApproval(decision.approval.id, {
          rejection_reason: rejectionReason.trim() || null,
          review_notes: reviewNotes.trim() || null,
        });
        toast.success("Approval rejected.");
      }
      setDecision(null);
      setReviewNotes("");
      setRejectionReason("");
      await loadApprovals();
      if (detail?.id === decision.approval.id) {
        await refreshDetail();
      }
    } catch (decisionError) {
      toast.error(teamErrorMessage(decisionError, "Could not update the approval."));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddComment() {
    if (!detail || !comment.trim()) {
      toast.error("Enter a comment before saving.");
      return;
    }
    setBusy(true);
    try {
      await addTeamApprovalComment(detail.id, comment.trim());
      toast.success("Comment added.");
      setComment("");
      await refreshDetail();
    } catch (commentError) {
      toast.error(teamErrorMessage(commentError, "Could not add the comment."));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddApprover() {
    if (!detail?.project_id || !approverDraft.user_id) {
      toast.error("Select a user before adding an approver.");
      return;
    }
    setBusy(true);
    try {
      await addTeamProjectApprover(detail.project_id, {
        user_id: Number(approverDraft.user_id),
        role: approverDraft.role,
        priority: approverDraft.priority ? Number(approverDraft.priority) : null,
        can_approve: approverDraft.can_approve,
        can_reject: approverDraft.can_reject,
      });
      toast.success("Project approver added.");
      setApproverDraft({ user_id: "", role: "admin", priority: "2", can_approve: true, can_reject: true });
      setProjectApprovers(await getTeamProjectApprovers(detail.project_id));
    } catch (approverError) {
      toast.error(teamErrorMessage(approverError, "Could not add the project approver."));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateApprover(row: TeamProjectApprover, role: string) {
    if (!detail?.project_id) return;
    setBusy(true);
    try {
      await updateTeamProjectApprover(detail.project_id, row.id, {
        user_id: row.user_id,
        role,
        priority: row.priority ?? null,
        can_approve: row.can_approve ?? true,
        can_reject: row.can_reject ?? true,
      });
      toast.success("Project approver updated.");
      setProjectApprovers(await getTeamProjectApprovers(detail.project_id));
    } catch (approverError) {
      toast.error(teamErrorMessage(approverError, "Could not update the project approver."));
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveApprover(row: TeamProjectApprover) {
    if (!detail?.project_id) return;
    setBusy(true);
    try {
      await removeTeamProjectApprover(detail.project_id, row.id);
      toast.success("Project approver removed.");
      setProjectApprovers(await getTeamProjectApprovers(detail.project_id));
    } catch (approverError) {
      toast.error(teamErrorMessage(approverError, "Could not remove the project approver."));
    } finally {
      setBusy(false);
    }
  }

  function exportApprovals(format: "csv" | "excel") {
    if (!rows.length) {
      toast.error("No approvals available to export.");
      return;
    }
    if (format === "csv") exportCsv("team-approvals", approvalExportColumns, rows);
    else exportExcel("team-approvals", approvalExportColumns, rows);
  }

  return (
    <div className="space-y-4">
      <TeamPageHeader
        title="Approvals"
        description="Review task approval requests with project-aware permissions, escalation context, comments, and audit history."
        actions={
          <>
            <button type="button" onClick={() => void loadApprovals()} className={teamPrimaryButtonClass}>
              <RefreshCw className="mr-1 h-4 w-4" /> Refresh
            </button>
            <ExportButtons onExportCsv={() => exportApprovals("csv")} onExportExcel={() => exportApprovals("excel")} disabled={!rows.length || loading} />
          </>
        }
      />

      {error ? pageError(error) : null}

      <TeamStatGrid>
        <TeamStatCard label="Total" value={formatNumber(stats.total)} helper="Approvals in current filter" />
        <TeamStatCard label="Pending" value={formatNumber(stats.pending)} helper="Awaiting decision" />
        <TeamStatCard label="Approved" value={formatNumber(stats.approved)} helper="Approved records" />
        <TeamStatCard label="Rejected" value={formatNumber(stats.rejected)} helper="Rejected records" />
        <TeamStatCard label="Escalated" value={formatNumber(stats.escalated)} helper="Past escalation deadline" />
      </TeamStatGrid>

      <TeamPanel title="Tabs & Filters" description="Filters are applied inside the selected EDOX workspace/entity and TEAM client scope.">
        <div className="mb-4 flex flex-wrap gap-2">
          {APPROVAL_TABS.map((item) => (
            <button key={item} type="button" onClick={() => setTab(item)} className={tab === item ? teamPrimaryButtonClass : teamSecondaryButtonClass}>
              {formatKeyLabel(item)}
            </button>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <Field label="Client">
            <select value={filters.clientId} onChange={(event) => setFilters((prev) => ({ ...prev, clientId: event.target.value ? Number(event.target.value) : "", projectId: "" }))} className={teamInputClass}>
              <option value="">All accessible clients</option>
              {clients.map((client) => <option key={client.id} value={client.id}>{client.label}</option>)}
            </select>
          </Field>
          <Field label="Project">
            <select value={filters.projectId} onChange={(event) => setFilters((prev) => ({ ...prev, projectId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
              <option value="">All projects</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </Field>
          <Field label="Requested By">
            <select value={filters.requestedBy} onChange={(event) => setFilters((prev) => ({ ...prev, requestedBy: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
              <option value="">Anyone</option>
              {users.map((user) => <option key={user.id} value={user.id}>{user.label}</option>)}
            </select>
          </Field>
          <Field label="Approver">
            <select value={filters.approverId} onChange={(event) => setFilters((prev) => ({ ...prev, approverId: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
              <option value="">Anyone</option>
              {users.map((user) => <option key={user.id} value={user.id}>{user.label}</option>)}
            </select>
          </Field>
          <Field label="From">
            <input type="date" value={filters.dateFrom} onChange={(event) => setFilters((prev) => ({ ...prev, dateFrom: event.target.value }))} className={teamInputClass} />
          </Field>
          <Field label="To">
            <input type="date" value={filters.dateTo} onChange={(event) => setFilters((prev) => ({ ...prev, dateTo: event.target.value }))} className={teamInputClass} />
          </Field>
        </div>
      </TeamPanel>

      <TeamPanel title="Approval Register" description="Task approval queue with action controls based on backend permission validation.">
        {loading ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">Loading approvals...</div>
        ) : rows.length === 0 ? (
          <TeamEmptyState message="No approvals found for the selected filters." />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  {["Approval ID", "Task Code", "Task Name", "Project", "Client", "Requested By", "Approver", "Status", "Reason", "Requested Date", "Escalation Deadline", "Reviewed By", "Reviewed At", "Actions"].map((header) => (
                    <th key={header} className={`px-3 py-3 font-semibold ${header === "Actions" ? "w-24 text-right" : ""}`}>{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row.id} className="bg-white align-top">
                    <td className="px-3 py-3 font-semibold text-slate-900">{row.approval_id || `APR-${row.id}`}</td>
                    <td className="px-3 py-3 text-slate-700">{row.task_code || "-"}</td>
                    <td className="px-3 py-3 min-w-[220px] text-slate-700">{row.task_name || "-"}</td>
                    <td className="px-3 py-3 text-slate-600">{row.project_name || "-"}</td>
                    <td className="px-3 py-3 text-slate-600">{row.client_name || "-"}</td>
                    <td className="px-3 py-3 text-slate-600">{row.requested_by_name || "-"}</td>
                    <td className="px-3 py-3 text-slate-600">{row.approver_name || "-"}</td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <TeamStatusChip value={row.status} />
                        {row.is_escalated ? <TeamBadge label="Escalated" tone="rose" /> : null}
                      </div>
                    </td>
                    <td className="px-3 py-3 max-w-[220px] text-slate-600">{row.reason || "-"}</td>
                    <td className="px-3 py-3 text-slate-600">{formatDateTime(row.created_at)}</td>
                    <td className="px-3 py-3 text-slate-600">{formatDateTime(row.escalation_deadline)}</td>
                    <td className="px-3 py-3 text-slate-600">{row.reviewed_by_name || "-"}</td>
                    <td className="px-3 py-3 text-slate-600">{formatDateTime(row.reviewed_at)}</td>
                    <td className="px-3 py-3 text-right">
                      <EdoxActionMenu
                        actions={[
                          { key: "view", label: "View", icon: <Eye className="h-4 w-4" />, onClick: () => void openDetail(row) },
                          {
                            key: "approve",
                            label: "Approve",
                            icon: <CheckCircle2 className="h-4 w-4" />,
                            variant: "success",
                            hidden: !canApproveApproval(row),
                            onClick: () => setDecision({ type: "approve", approval: row }),
                          },
                          {
                            key: "reject",
                            label: "Reject",
                            icon: <XCircle className="h-4 w-4" />,
                            variant: "danger",
                            hidden: !canRejectApproval(row),
                            onClick: () => setDecision({ type: "reject", approval: row }),
                          },
                          { key: "audit", label: "Audit Log", icon: <History className="h-4 w-4" />, onClick: () => void openDetail(row) },
                          { key: "comment", label: "Add Note", icon: <MessageSquarePlus className="h-4 w-4" />, onClick: () => void openDetail(row) },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TeamPanel>

      <TeamFormModal
        open={Boolean(detail)}
        title={detail ? detail.approval_id || `APR-${detail.id}` : "Approval Detail"}
        description="Task, project, client, comments, approval history, and project approver management."
        mode="drawer"
        onClose={() => {
          setDetail(null);
          setComment("");
          setProjectApprovers([]);
        }}
        footer={
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className={teamSecondaryButtonClass} onClick={() => detail?.task_id && navigate(`/team/tasks/${detail.task_id}`)} disabled={!detail?.task_id}>
              Open Task Detail
            </button>
            <div className="flex flex-wrap gap-2">
              {detail && canRejectApproval(detail) ? (
                <button type="button" className={teamSecondaryButtonClass} onClick={() => setDecision({ type: "reject", approval: detail })}>Reject</button>
              ) : null}
              {detail && canApproveApproval(detail) ? (
                <button type="button" className={teamPrimaryButtonClass} onClick={() => setDecision({ type: "approve", approval: detail })}>Approve</button>
              ) : null}
            </div>
          </div>
        }
      >
        {detail ? (
          <div className="space-y-5">
            <div className="grid gap-3 md:grid-cols-2">
              <InfoItem label="Task" value={`${detail.task_code || "-"} | ${detail.task_name || "-"}`} />
              <InfoItem label="Project" value={detail.project_name || "-"} />
              <InfoItem label="Client" value={detail.client_name || "-"} />
              <InfoItem label="Requester" value={detail.requested_by_name || "-"} />
              <InfoItem label="Approver" value={detail.approver_name || "-"} />
              <InfoItem label="Status" value={formatKeyLabel(detail.status)} />
              <InfoItem label="Requested Date" value={formatDateTime(detail.created_at)} />
              <InfoItem label="Escalation Deadline" value={formatDateTime(detail.escalation_deadline)} />
            </div>

            <TeamPanel title="Reason & Current State">
              <p className="text-sm text-slate-700">{detail.reason || "No reason recorded."}</p>
              {detail.rejection_reason ? <p className="mt-2 text-sm text-rose-700">Rejection: {detail.rejection_reason}</p> : null}
              {detail.review_notes ? <p className="mt-2 text-sm text-slate-600">Review notes: {detail.review_notes}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <TeamStatusChip value={detail.task_status} />
                <TeamStatusChip value={detail.task_approval_status} />
                {detail.require_rejection_reason ? <TeamBadge label="Reason required on rejection" tone="amber" /> : null}
                {detail.is_escalated ? <TeamBadge label="Escalated" tone="rose" /> : null}
              </div>
            </TeamPanel>

            <TeamPanel title="Comments" description="Add internal approval notes. Comments are also shown in the audit trail.">
              <div className="space-y-3">
                {(detail.comments || []).length ? detail.comments!.map((row) => (
                  <div key={row.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                    <p className="text-sm text-slate-700">{row.comments}</p>
                    <p className="mt-1 text-xs text-slate-500">{row.performed_by_name || "Unknown"} | {formatDateTime(row.created_at)}</p>
                  </div>
                )) : <TeamEmptyState message="No comments have been added yet." />}
                <textarea value={comment} onChange={(event) => setComment(event.target.value)} className={teamTextareaClass} placeholder="Add a comment for the approval record" />
                <button type="button" onClick={() => void handleAddComment()} disabled={busy} className={teamPrimaryButtonClass}>
                  <MessageSquarePlus className="mr-1 h-4 w-4" /> Add Comment
                </button>
              </div>
            </TeamPanel>

            <TeamPanel title="Audit Log & Approval History" description="Backend-generated audit entries for creation, comments, approval, and rejection.">
              {(detail.audit_logs || []).length ? (
                <div className="space-y-3">
                  {detail.audit_logs!.map((row) => (
                    <div key={row.id} className="rounded-xl border border-slate-200 bg-white px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <TeamBadge label={formatKeyLabel(row.action)} tone={row.action === "rejected" ? "rose" : row.action === "approved" ? "emerald" : "slate"} />
                        <span className="text-xs text-slate-500">{formatDateTime(row.created_at)}</span>
                      </div>
                      <p className="mt-1 text-sm text-slate-700">{row.comments || `${formatKeyLabel(row.old_status)} -> ${formatKeyLabel(row.new_status)}`}</p>
                      <p className="mt-1 text-xs text-slate-500">By {row.performed_by_name || "Unknown"}</p>
                    </div>
                  ))}
                </div>
              ) : <TeamEmptyState message="No audit log entries were found." />}
            </TeamPanel>

            <TeamPanel title="Project Approver Management" description="Approvers are backed by project owner/admin membership and project settings.">
              {detail.project_id ? (
                <div className="space-y-4">
                  <div className="grid gap-3 md:grid-cols-5">
                    <Field label="User">
                      <select value={approverDraft.user_id} onChange={(event) => setApproverDraft((prev) => ({ ...prev, user_id: event.target.value ? Number(event.target.value) : "" }))} className={teamInputClass}>
                        <option value="">Select user</option>
                        {users.map((user) => <option key={user.id} value={user.id}>{user.label}</option>)}
                      </select>
                    </Field>
                    <Field label="Role">
                      <select value={approverDraft.role} onChange={(event) => setApproverDraft((prev) => ({ ...prev, role: event.target.value }))} className={teamInputClass}>
                        <option value="admin">Admin Approver</option>
                        <option value="owner">Owner Approver</option>
                      </select>
                    </Field>
                    <Field label="Priority">
                      <input value={approverDraft.priority} onChange={(event) => setApproverDraft((prev) => ({ ...prev, priority: event.target.value.replace(/[^\d]/g, "") }))} className={teamInputClass} />
                    </Field>
                    <label className="mt-6 flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm text-slate-700">
                      <input type="checkbox" checked={approverDraft.can_approve} onChange={(event) => setApproverDraft((prev) => ({ ...prev, can_approve: event.target.checked }))} />
                      Can approve
                    </label>
                    <label className="mt-6 flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm text-slate-700">
                      <input type="checkbox" checked={approverDraft.can_reject} onChange={(event) => setApproverDraft((prev) => ({ ...prev, can_reject: event.target.checked }))} />
                      Can reject
                    </label>
                  </div>
                  <button type="button" onClick={() => void handleAddApprover()} disabled={busy} className={teamPrimaryButtonClass}>
                    <ShieldCheck className="mr-1 h-4 w-4" /> Add Approver
                  </button>
                  <div className="space-y-2">
                    {projectApprovers.map((row) => (
                      <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                        <div>
                          <p className="text-sm font-semibold text-slate-800">{row.user_name || `User ${row.user_id}`}</p>
                          <p className="text-xs text-slate-500">Priority {row.priority || "-"} | Approve {row.can_approve ? "Yes" : "No"} | Reject {row.can_reject ? "Yes" : "No"}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <select value={row.role} onChange={(event) => void handleUpdateApprover(row, event.target.value)} className={`${teamInputClass} h-9 w-36`}>
                            <option value="admin">Admin</option>
                            <option value="owner">Owner</option>
                          </select>
                          <button type="button" onClick={() => void handleRemoveApprover(row)} className={teamSecondaryButtonClass}>
                            <Trash2 className="mr-1 h-4 w-4" /> Remove
                          </button>
                        </div>
                      </div>
                    ))}
                    {!projectApprovers.length ? <TeamEmptyState message="No project approvers configured yet." /> : null}
                  </div>
                </div>
              ) : <TeamEmptyState message="This approval is not linked to a project." />}
            </TeamPanel>
          </div>
        ) : null}
      </TeamFormModal>

      <TeamFormModal
        open={decision !== null}
        title={decision?.type === "approve" ? "Approve Request?" : "Reject Request"}
        description={decision ? `${decision.approval.approval_id || `APR-${decision.approval.id}`} | ${decision.approval.task_name || "Approval request"}` : ""}
        onClose={() => {
          setDecision(null);
          setReviewNotes("");
          setRejectionReason("");
        }}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={teamSecondaryButtonClass} onClick={() => setDecision(null)}>Cancel</button>
            <button
              type="button"
              className={decision?.type === "reject" ? "inline-flex h-9 items-center justify-center rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50" : teamPrimaryButtonClass}
              onClick={() => void handleDecision()}
              disabled={busy}
            >
              {decision?.type === "approve" ? "Approve" : "Reject"}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {decision?.type === "approve" ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              This will approve the request and update the related task/workflow.
            </div>
          ) : null}
          {decision?.type === "reject" ? (
            <Field label={(detail?.require_rejection_reason || decision.approval.require_rejection_reason) ? "Rejection Reason *" : "Rejection Reason"}>
              <textarea value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} className={teamTextareaClass} />
            </Field>
          ) : null}
          <Field label="Review Notes">
            <textarea value={reviewNotes} onChange={(event) => setReviewNotes(event.target.value)} className={teamTextareaClass} />
          </Field>
        </div>
      </TeamFormModal>

    </div>
  );
}

function InfoItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-slate-800">{value}</p>
    </div>
  );
}
