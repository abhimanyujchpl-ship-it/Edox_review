import api from "../../lib/api";

export type TeamClient = {
  id: number;
  company_id?: number | null;
  company_name?: string | null;
  client_code?: string | null;
  client_name?: string | null;
  legal_name?: string | null;
  display_name: string | null;
  tally_company_name: string | null;
  entity_code: string | null;
  gstin: string | null;
  pan: string | null;
  email?: string | null;
  phone?: string | null;
  billing_address?: string | null;
  shipping_address?: string | null;
  payment_terms?: string | null;
  client_group?: string | null;
  series_no?: number | null;
  tags?: string[];
  owner_user_id?: number | null;
  owner_name?: string | null;
  status?: string | null;
  notes?: string | null;
  is_active: boolean;
  created_at?: string | null;
  updated_at?: string | null;
};

export type TeamProject = {
  id: number;
  client_id: number | null;
  client_name: string | null;
  code: string | null;
  project_code?: string | null;
  name: string;
  project_name?: string | null;
  description: string | null;
  status: string;
  priority: string;
  icon?: string | null;
  color?: string | null;
  owner_user_id?: number | null;
  owner_name?: string | null;
  primary_client_id?: number | null;
  primary_client_name?: string | null;
  members_count?: number;
  open_tasks_count?: number;
  pending_approvals_count?: number;
  completed_tasks_count?: number;
  progress_percentage?: number;
  start_date?: string | null;
  due_date: string | null;
  target_date?: string | null;
  archived_at?: string | null;
  attachments_count: number;
  task_count: number;
  created_at: string | null;
  updated_at: string | null;
};

export type TeamProjectMember = {
  id: number;
  user_id: number;
  user_name: string | null;
  role: string;
  created_at: string | null;
  updated_at: string | null;
};

export type TeamProjectClientLink = {
  id: number;
  client_id: number;
  client_name: string | null;
  is_primary: boolean;
  role: string | null;
  created_at: string | null;
};

export type TeamProjectSettings = {
  admins_can_approve: boolean;
  only_owner_approves: boolean;
  members_can_create_tasks: boolean;
  require_rejection_reason: boolean;
  allow_multi_project_links: boolean;
  auto_approve_owner_tasks: boolean;
  auto_approve_admin_tasks: boolean;
  approval_tagged_member_id: number | null;
  escalation_enabled: boolean;
  escalation_hours: number | null;
  reminder_interval_hours: number | null;
};

export type TeamApproval = {
  id: number;
  approval_id?: string | null;
  task_id: number | null;
  project_id: number | null;
  client_id: number | null;
  requester_id: number | null;
  approver_id: number | null;
  approval_type: string | null;
  status: string;
  reason: string | null;
  rejection_reason: string | null;
  review_notes: string | null;
  reviewed_by: number | null;
  reviewed_at: string | null;
  escalation_deadline: string | null;
  created_at: string | null;
  updated_at: string | null;
  task_code?: string | null;
  task_name?: string | null;
  task_status?: string | null;
  task_approval_status?: string | null;
  project_name?: string | null;
  client_name?: string | null;
  requested_by_name?: string | null;
  approver_name?: string | null;
  reviewed_by_name?: string | null;
  is_escalated?: boolean;
  require_rejection_reason?: boolean;
  can_decide?: boolean;
  can_approve?: boolean;
  can_reject?: boolean;
  is_pending?: boolean;
  is_approved?: boolean;
  is_rejected?: boolean;
};

export type TeamApprovalAuditLog = {
  id: number;
  approval_id?: number | null;
  action: string;
  old_status: string | null;
  new_status: string | null;
  performed_by: number | null;
  performed_by_name?: string | null;
  comments: string | null;
  created_at: string | null;
};

export type TeamProjectDetail = TeamProject & {
  status_breakdown?: Array<{ status: string; count: number }>;
  recent_activity?: TeamActivity[];
  approvals?: TeamApproval[];
  attachments?: TeamAttachmentRow[];
  settings?: TeamProjectSettings;
  members: TeamProjectMember[];
  client_links: TeamProjectClientLink[];
};

export type TeamApprovalDetail = TeamApproval & {
  task?: TeamTask | null;
  project?: TeamProject | null;
  client?: Partial<TeamClient> | null;
  settings?: TeamProjectSettings | null;
  audit_logs?: TeamApprovalAuditLog[];
  comments?: TeamApprovalAuditLog[];
  approval_history?: TeamApprovalAuditLog[];
};

export type TeamTask = {
  id: number;
  client_id: number | null;
  client_name: string | null;
  project_id: number | null;
  project_name: string | null;
  task_code?: string | null;
  title: string;
  description: string | null;
  assignee_id?: number | null;
  stage?: string | null;
  status: string;
  priority: string;
  start_date?: string | null;
  task_type: string;
  approval_status: string;
  recurrence_rule: string | null;
  due_date: string | null;
  target_date?: string | null;
  assignee_name: string | null;
  category?: string | null;
  section?: string | null;
  estimated_hours?: number | null;
  actual_hours?: number | null;
  completion_percentage?: number | null;
  tags?: string[];
  external_id?: string | null;
  notes?: string | null;
  created_by?: number | null;
  created_by_name?: string | null;
  attachments_count: number;
  created_at: string | null;
  updated_at: string | null;
  archived_at?: string | null;
};

export type TeamTaskCollaborator = {
  id: number;
  user_id: number;
  user_name: string | null;
  created_at: string | null;
};

export type TeamTaskLinkedProject = {
  id: number;
  project_id: number;
  project_name: string | null;
  created_at: string | null;
};

export type TeamTaskDetail = TeamTask & {
  collaborators: TeamTaskCollaborator[];
  linked_projects: TeamTaskLinkedProject[];
  activity: TeamActivity[];
  approvals: TeamApproval[];
  attachments: TeamAttachmentRow[];
  project_settings?: TeamProjectSettings | null;
};

export type TeamActivity = {
  id: number;
  client_id: number | null;
  client_name: string | null;
  feature_key: string;
  action: string;
  module?: string | null;
  project_id?: number | null;
  task_id?: number | null;
  detail: string | null;
  description?: string | null;
  metadata?: Record<string, unknown>;
  actor_name: string | null;
  created_at: string | null;
};

export type TeamChatMessage = {
  id: number;
  client_id: number | null;
  client_name: string | null;
  thread_id?: number | null;
  sender_id?: number | null;
  author_name: string;
  message: string;
  content?: string | null;
  mentions?: number[];
  created_at: string | null;
};

export type TeamChatThreadMember = {
  id: number;
  thread_id: number;
  user_id: number;
  user_name?: string | null;
  role: string;
  last_read_message_id?: number | null;
  joined_at?: string | null;
};

export type TeamChatThread = {
  id: number;
  thread_type: "dm" | "group" | string;
  name?: string | null;
  display_name?: string | null;
  company_id?: number | null;
  created_by?: number | null;
  members?: TeamChatThreadMember[];
  member_count?: number;
  last_message?: TeamChatMessage | null;
  last_message_text?: string | null;
  last_message_at?: string | null;
  unread_count?: number;
  can_manage?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
};

export type TeamChatMentionable = {
  id: number;
  type: "user" | "project" | "task" | string;
  label: string;
  subtitle?: string | null;
};

export type TeamNotification = {
  id: number;
  client_id: number | null;
  client_name: string | null;
  title: string;
  message: string;
  category: string;
  type?: string | null;
  action_url?: string | null;
  metadata?: Record<string, unknown>;
  is_read: boolean;
  read_at?: string | null;
  created_at: string | null;
};

export type TeamNotificationPreferences = {
  in_app: boolean;
  chat: boolean;
  approvals: boolean;
  tasks: boolean;
  clients?: boolean;
  checklist?: boolean;
  mentions: boolean;
  daily_summary: boolean;
  email_digest?: boolean;
  quiet_hours_start?: string;
  quiet_hours_end?: string;
};

export type TeamSavedView = {
  id: number;
  client_id: number | null;
  client_name: string | null;
  feature_key: string;
  name: string;
  filters_json: Record<string, unknown>;
  sorting?: Record<string, unknown>;
  grouping?: Record<string, unknown>;
  columns?: string[];
  is_default?: boolean;
  user_id?: number | null;
  created_by: string | null;
  created_at: string | null;
};

export type TeamShareLink = {
  id: number;
  client_id: number | null;
  client_name: string | null;
  feature_key: string;
  label: string;
  name?: string | null;
  slug?: string | null;
  target_path: string;
  token: string;
  public_url?: string | null;
  task_ids?: number[];
  allowed_columns?: string[];
  protection?: string;
  expires_at?: string | null;
  view_count?: number;
  last_accessed_at?: string | null;
  status: string;
  created_by: string | null;
  created_at: string | null;
};

export type TeamAttachmentRow = {
  id?: number | null;
  entity_type?: string;
  entity_id?: number;
  original_file_name?: string;
  stored_file_name?: string;
  mime_type?: string | null;
  file_size?: number | null;
  uploaded_by?: number | null;
  uploaded_by_name?: string | null;
  description?: string | null;
  is_uploaded_file?: boolean;
  source_type: string;
  source_id: number;
  source_name: string;
  client_id: number | null;
  client_name: string | null;
  file_name: string;
  created_at: string | null;
};

export type TeamSearchResult = {
  kind: "project" | "task" | "client" | "approval" | "checklist" | "chat";
  id: number;
  client_id: number | null;
  client_name: string | null;
  name?: string | null;
  title?: string | null;
  message?: string | null;
  project_name?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
};

export type TeamDashboardData = {
  cards: {
    clients: number;
    projects: number;
    active_projects: number;
    tasks: number;
    open_tasks: number;
    overdue_tasks: number;
    due_today: number;
    pending_approvals: number;
    completed_tasks: number;
    recurring_tasks: number;
    checklist_pending: number;
    checklist_missed: number;
    notifications: number;
  };
  recent_projects: TeamProject[];
  recent_tasks: TeamTask[];
  recent_activity: TeamActivity[];
  project_progress_list: Array<{
    project_id: number;
    project_name: string;
    status: string;
    progress_percentage: number;
  }>;
  task_status_breakdown: Array<{
    status: string;
    count: number;
  }>;
  priority_breakdown: Array<{
    priority: string;
    count: number;
  }>;
  upcoming_due_tasks: TeamTask[];
  recent_activity_count: number;
};

export type TeamAnalyticsData = {
  summary: Record<string, number>;
  client_workload: Array<Record<string, unknown>>;
  user_workload: Array<Record<string, unknown>>;
  projects: Array<Record<string, unknown>>;
  team_members: Array<Record<string, unknown>>;
  tasks: {
    rows: TeamTask[];
    status_breakdown: Array<{ label: string; count: number }>;
    stage_breakdown: Array<{ label: string; count: number }>;
    priority_breakdown: Array<{ label: string; count: number }>;
    due_date_overdue: number;
    target_date_overdue: number;
    recently_completed: TeamTask[];
    completed_late: number;
    reopened_rejected: number;
  };
  approvals: {
    pending: number;
    approved: number;
    rejected: number;
    escalated: number;
    average_time_hours: number;
    aging: Array<Record<string, unknown>>;
  };
  clients: Array<Record<string, unknown>>;
  checklist: Record<string, number>;
};

export type TeamSettings = {
  default_landing: string;
  notify_on_due_tasks: boolean;
  approvals_required: boolean;
  calendar_start_week: string;
};

export type TeamProjectCreatePayload = {
  client_id: number;
  name: string;
  code?: string | null;
  description?: string | null;
  status?: string;
  priority?: string;
  start_date?: string | null;
  due_date?: string | null;
  target_date?: string | null;
  icon?: string | null;
  color?: string | null;
  attachments?: string[];
};

export type TeamClientCreatePayload = {
  company_id?: number | null;
  client_name: string;
  legal_name?: string | null;
  gstin?: string | null;
  pan?: string | null;
  email?: string | null;
  phone?: string | null;
  billing_address?: string | null;
  shipping_address?: string | null;
  payment_terms?: string | null;
  client_group?: string | null;
  series_no?: number | null;
  tags?: string[];
  owner_user_id?: number | null;
  status?: string;
  notes?: string | null;
};

export type TeamClientDropdownOption = {
  id: number;
  team_client_id?: number | null;
  company_id?: number | null;
  label: string;
  client_code?: string | null;
};

export type TeamUserOption = {
  id: number;
  label: string;
  email: string | null;
  role?: string | null;
};

export type TeamTaskCreatePayload = {
  client_id?: number | null;
  project_id?: number | null;
  title: string;
  description?: string | null;
  assignee_id?: number | null;
  stage?: string | null;
  status?: string;
  priority?: string;
  start_date?: string | null;
  target_date?: string | null;
  category?: string | null;
  section?: string | null;
  estimated_hours?: number | null;
  actual_hours?: number | null;
  completion_percentage?: number | null;
  tags?: string[];
  external_id?: string | null;
  notes?: string | null;
  task_type?: string;
  approval_status?: string;
  recurrence_rule?: string | null;
  due_date?: string | null;
  assignee_name?: string | null;
  attachments?: string[];
};

export type TeamTaskUpdatePayload = Partial<TeamTaskCreatePayload>;

export type TeamTaskBulkUpdatePayload = {
  task_ids: number[];
  status?: string | null;
  stage?: string | null;
  priority?: string | null;
  assignee_id?: number | null;
  due_date?: string | null;
  target_date?: string | null;
  project_id?: number | null;
  archive?: boolean;
  delete_soft?: boolean;
};

export type TeamTaskListFilters = {
  includeCompleted?: boolean;
  includeArchived?: boolean;
  projectId?: number | null;
  assigneeId?: number | null;
  overdue?: boolean;
  dueToday?: boolean;
  dueWeek?: boolean;
  taskId?: number | null;
  status?: string | null;
  stage?: string | null;
  priority?: string | null;
  category?: string | null;
  section?: string | null;
  tag?: string | null;
  dueDateFrom?: string | null;
  dueDateTo?: string | null;
  targetDateFrom?: string | null;
  targetDateTo?: string | null;
  sortBy?: string | null;
  sortDirection?: string | null;
  search?: string | null;
};

export type TeamTaskCalendarFilters = {
  dateMode?: "due" | "target";
  dateFrom?: string | null;
  dateTo?: string | null;
  projectId?: number | null;
  assigneeId?: number | null;
  stage?: string | null;
  status?: string | null;
  priority?: string | null;
  overdueOnly?: boolean;
  search?: string | null;
};

export type TeamApprovalFilters = {
  projectId?: number | null;
  status?: string | null;
  requestedBy?: number | null;
  approverId?: number | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  escalated?: boolean;
};

export type TeamProjectApprover = {
  id: number;
  user_id: number;
  user_name?: string | null;
  role: string;
  priority?: number | null;
  can_approve?: boolean;
  can_reject?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
};

export type TeamChecklistAssignment = {
  id: number;
  checklist_item_id?: number;
  user_id: number;
  user_name?: string | null;
  assignment_role: "primary" | "secondary" | string;
  assigned_from?: string | null;
  assigned_to?: string | null;
  created_at?: string | null;
};

export type TeamChecklistCustomField = {
  key?: string;
  name?: string;
  label?: string;
  type?: "text" | "number" | "date" | "date_range" | "boolean" | "dropdown" | string;
  required?: boolean;
  options?: string[];
};

export type TeamChecklistItem = {
  id: number;
  client_id: number | null;
  company_id?: number | null;
  client_name?: string | null;
  title: string;
  description?: string | null;
  category?: string | null;
  frequency: string;
  effective_from?: string | null;
  effective_to?: string | null;
  completion_rule: string;
  remarks_required: boolean;
  schedule_options: Record<string, unknown>;
  custom_fields: Record<string, unknown>;
  status: string;
  assignments?: TeamChecklistAssignment[];
  primary_assignees?: TeamChecklistAssignment[];
  secondary_assignees?: TeamChecklistAssignment[];
  created_at?: string | null;
  updated_at?: string | null;
};

export type TeamChecklistOccurrence = {
  id: number;
  checklist_item_id: number;
  client_id: number | null;
  company_id?: number | null;
  client_name?: string | null;
  item_title?: string | null;
  title?: string | null;
  description?: string | null;
  category?: string | null;
  frequency?: string | null;
  remarks_required?: boolean;
  custom_fields?: Record<string, unknown>;
  assignments?: TeamChecklistAssignment[];
  assigned_users?: TeamChecklistAssignment[];
  occurrence_date: string;
  period_start_date?: string | null;
  period_end_date?: string | null;
  status: string;
  confirmed_by?: number | null;
  confirmed_by_name?: string | null;
  confirmed_at?: string | null;
  remarks?: string | null;
  custom_field_values?: Record<string, unknown>;
  is_late_confirm?: boolean;
  late_confirm_reason?: string | null;
  can_confirm?: boolean;
  can_late_confirm?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
};

export type TeamChecklistHoliday = {
  id: number;
  client_id: number | null;
  company_id?: number | null;
  holiday_date: string;
  holiday_name: string;
  description?: string | null;
  is_weekend_exemption: boolean;
  created_at?: string | null;
};

export type TeamChecklistCategory = {
  name: string;
  color?: string | null;
  icon?: string | null;
  display_order?: number | null;
  status?: string | null;
};

export type TeamChecklistSettings = {
  week_starts_on: string;
  show_holidays: boolean;
  late_confirmation_window_hours: number;
  daily_reminder_time: string;
  weekly_reminder_day: string;
  monthly_reminder_day: number;
  auto_mark_missed: boolean;
  allow_late_confirmation: boolean;
  default_completion_rule: string;
  include_secondary_assignments: boolean;
};

export type TeamChecklistReportFilters = {
  clientId?: number | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  frequency?: string | null;
  status?: string | null;
  assignedUser?: number | null;
  category?: string | null;
};

export type TeamChecklistSummary = {
  total: number;
  pending: number;
  confirmed: number;
  missed: number;
  late_confirmed: number;
  exempt: number;
  completion_percentage: number;
};

export type TeamRecurringException = {
  id: number;
  series_id?: number;
  original_date: string;
  exception_type: "skip" | "move" | string;
  new_date?: string | null;
  reason?: string | null;
  created_by?: number | null;
  created_at?: string | null;
};

export type TeamRecurringSeries = {
  id: number;
  project_id: number | null;
  project_name?: string | null;
  client_id: number | null;
  company_id?: number | null;
  client_name?: string | null;
  title: string;
  description?: string | null;
  recurrence_rule: Record<string, unknown>;
  start_date?: string | null;
  end_date?: string | null;
  timezone?: string | null;
  assignment_strategy: string;
  default_assignee_id?: number | null;
  default_assignee_name?: string | null;
  rotation_members: number[];
  task_template: Record<string, unknown>;
  status: string;
  next_occurrence?: string | null;
  created_by?: number | null;
  created_by_name?: string | null;
  exceptions?: TeamRecurringException[];
  created_at?: string | null;
  updated_at?: string | null;
};

export type TeamRecurringSeriesPayload = {
  project_id?: number | null;
  client_id?: number | null;
  title: string;
  description?: string | null;
  recurrence_rule: Record<string, unknown>;
  start_date?: string | null;
  end_date?: string | null;
  timezone?: string | null;
  assignment_strategy?: string;
  default_assignee_id?: number | null;
  rotation_members?: number[];
  task_template?: Record<string, unknown>;
  status?: string;
};

export type TeamSavedViewCreatePayload = {
  client_id?: number | null;
  feature_key: string;
  name: string;
  filters_json?: Record<string, unknown>;
  sorting?: Record<string, unknown>;
  grouping?: Record<string, unknown>;
  columns?: string[];
  is_default?: boolean;
};

export type TeamShareLinkCreatePayload = {
  client_id?: number | null;
  feature_key: string;
  label: string;
  target_path: string;
  task_ids?: number[];
  allowed_columns?: string[];
  protection?: string;
  password?: string | null;
  expires_at?: string | null;
};

export type TeamPublicShareMeta = {
  name: string;
  protection: string;
  expires_at: string | null;
  requires_password: boolean;
};

function withClientParams(clientId?: number | null, extra: Record<string, unknown> = {}) {
  return {
    ...extra,
    ...(clientId ? { client_id: clientId } : {}),
  };
}

function rowsPayload<T>(payload: { rows?: T[] } | undefined): T[] {
  return Array.isArray(payload?.rows) ? payload.rows : [];
}

type TaskPayloadEnvelope<T> = {
  task?: T;
  data?: T | { task?: T };
};

function hasNumericId(value: unknown): value is { id: number } {
  return typeof value === "object" && value !== null && Number.isInteger((value as { id?: unknown }).id);
}

function taskPayload<T extends { id: number }>(payload: TaskPayloadEnvelope<T> | T | undefined): T | undefined {
  if (!payload) return undefined;
  if (hasNumericId(payload)) return payload as T;
  if (hasNumericId((payload as TaskPayloadEnvelope<T>).task)) return (payload as TaskPayloadEnvelope<T>).task;
  const data = (payload as TaskPayloadEnvelope<T>).data;
  if (hasNumericId(data)) return data as T;
  if (data && hasNumericId((data as { task?: T }).task)) return (data as { task?: T }).task;
  return undefined;
}

export function teamErrorMessage(error: unknown, fallback: string) {
  const response = (error as { response?: { status?: number; data?: { detail?: unknown; message?: unknown } } })?.response;
  const status = response?.status;
  if (status === 401 || status === 403) return "You do not have access to this TEAM feature. Please check your license or permissions.";
  if (status === 404) return "The requested TEAM record could not be found.";
  if (status === 409) {
    const detail = response?.data?.detail ?? response?.data?.message;
    if (typeof detail === "string" && detail.trim()) return detail.trim();
    return "This TEAM record cannot be edited in its current state.";
  }
  if (status === 413) return "The selected file is too large for TEAM upload limits.";

  const clean = (value: unknown) => {
    if (typeof value !== "string") return "";
    const text = value.replace(/^Error:\s*/i, "").trim();
    if (!text) return "";
    const unsafePatterns = [/traceback/i, /stack/i, /sql/i, /syntaxerror/i, /<[^>]+>/, /\{.*\}/s, /\[object Object\]/i];
    if (unsafePatterns.some((pattern) => pattern.test(text))) return "";
    return text.length > 220 ? `${text.slice(0, 217)}...` : text;
  };

  const detail = response?.data?.detail ?? response?.data?.message;
  const cleanDetail = clean(detail);
  if (cleanDetail) return cleanDetail;
  if (detail && typeof detail === "object") {
    const nestedDetail = (detail as { detail?: unknown }).detail;
    const nestedMessage = (detail as { message?: unknown }).message;
    const cleanNested = clean(nestedDetail) || clean(nestedMessage);
    if (cleanNested) return cleanNested;
  }
  const cleanError = error instanceof Error ? clean(error.message) : "";
  if (cleanError && !/request failed with status code/i.test(cleanError) && !/network error/i.test(cleanError)) return cleanError;
  return fallback;
}

export async function getTeamClientOptions(search?: string) {
  const response = await api.get<{ rows: TeamClient[] }>("/team/client-options", {
    params: search ? { search } : undefined,
  });
  return rowsPayload(response.data);
}

export async function getTeamClientDropdown(search?: string) {
  const response = await api.get<{ rows: TeamClientDropdownOption[] }>("/team/clients/dropdown", {
    params: search ? { search } : undefined,
  });
  return rowsPayload(response.data);
}

export async function getTeamClients(search?: string, filters: { status?: string; group?: string; tag?: string } = {}) {
  const response = await api.get<{ rows: TeamClient[] }>("/team/clients", {
    params: {
      ...(search ? { search } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.group ? { group: filters.group } : {}),
      ...(filters.tag ? { tag: filters.tag } : {}),
    },
  });
  return rowsPayload(response.data);
}

export async function getTeamClientDetail(clientRecordId: number) {
  const response = await api.get<{ client: TeamClient }>(`/team/clients/${clientRecordId}`);
  return response.data?.client;
}

export async function createTeamClient(payload: TeamClientCreatePayload) {
  const response = await api.post<{ client: TeamClient }>("/team/clients", payload);
  return response.data?.client;
}

export async function updateTeamClient(clientRecordId: number, payload: Partial<TeamClientCreatePayload>) {
  const response = await api.put<{ client: TeamClient }>(`/team/clients/${clientRecordId}`, payload);
  return response.data?.client;
}

export async function updateTeamClientStatus(clientRecordId: number, isActive: boolean) {
  const response = await api.patch<{ detail: string; status: string }>(`/team/clients/${clientRecordId}/status`, {
    is_active: isActive,
  });
  return response.data;
}

export async function deleteTeamClient(clientRecordId: number) {
  const response = await api.delete<{ detail: string }>(`/team/clients/${clientRecordId}`);
  return response.data;
}

export async function getTeamDashboard(options: {
  clientId?: number | null;
  projectId?: number | null;
  dateFrom?: string | null;
  dateTo?: string | null;
} = {}) {
  const response = await api.get<TeamDashboardData>("/team/dashboard", {
    params: withClientParams(options.clientId, {
      ...(options.projectId ? { project_id: options.projectId } : {}),
      ...(options.dateFrom ? { date_from: options.dateFrom } : {}),
      ...(options.dateTo ? { date_to: options.dateTo } : {}),
    }),
  });
  return response.data;
}

export async function getTeamProjects(
  clientId?: number | null,
  filters: {
    projectId?: number | null;
    status?: string | null;
    search?: string | null;
    ownerUserId?: number | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    includeArchived?: boolean;
  } = {},
) {
  const response = await api.get<{ rows: TeamProject[] }>("/team/projects", {
    params: withClientParams(clientId, {
      ...(filters.projectId ? { project_id: filters.projectId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.search ? { search: filters.search } : {}),
      ...(filters.ownerUserId ? { owner_user_id: filters.ownerUserId } : {}),
      ...(filters.dateFrom ? { date_from: filters.dateFrom } : {}),
      ...(filters.dateTo ? { date_to: filters.dateTo } : {}),
      ...(filters.includeArchived ? { include_archived: true } : {}),
    }),
  });
  return rowsPayload(response.data);
}

export async function createTeamProject(payload: TeamProjectCreatePayload) {
  const response = await api.post<TeamProject>("/team/projects", payload);
  return response.data;
}

export async function getTeamProjectDetail(projectId: number) {
  const response = await api.get<{ project: TeamProjectDetail }>(`/team/projects/${projectId}`);
  return response.data?.project;
}

export async function updateTeamProject(projectId: number, payload: Partial<TeamProjectCreatePayload>) {
  const response = await api.put<{ project: TeamProject }>(`/team/projects/${projectId}`, payload);
  return response.data?.project;
}

export async function deleteTeamProject(projectId: number) {
  const response = await api.delete<{ detail: string }>(`/team/projects/${projectId}`);
  return response.data;
}

export async function archiveTeamProject(projectId: number) {
  const response = await api.patch<{ detail: string }>(`/team/projects/${projectId}/archive`);
  return response.data;
}

export async function unarchiveTeamProject(projectId: number) {
  const response = await api.patch<{ detail: string }>(`/team/projects/${projectId}/unarchive`);
  return response.data;
}

export async function addTeamProjectMember(projectId: number, payload: { user_id: number; role: string }) {
  const response = await api.post<{ member: TeamProjectMember }>(`/team/projects/${projectId}/members`, payload);
  return response.data?.member;
}

export async function updateTeamProjectMember(projectId: number, memberId: number, payload: { user_id: number; role: string }) {
  const response = await api.put<{ member: TeamProjectMember }>(`/team/projects/${projectId}/members/${memberId}`, payload);
  return response.data?.member;
}

export async function removeTeamProjectMember(projectId: number, memberId: number) {
  const response = await api.delete<{ detail: string }>(`/team/projects/${projectId}/members/${memberId}`);
  return response.data;
}

export async function linkTeamProjectClient(projectId: number, payload: { team_client_id: number; role?: string | null; is_primary?: boolean }) {
  const response = await api.post<{ link: TeamProjectClientLink }>(`/team/projects/${projectId}/clients`, payload);
  return response.data?.link;
}

export async function unlinkTeamProjectClient(projectId: number, linkId: number) {
  const response = await api.delete<{ detail: string }>(`/team/projects/${projectId}/clients/${linkId}`);
  return response.data;
}

export async function setTeamProjectPrimaryClient(projectId: number, teamClientId: number) {
  const response = await api.patch<{ detail: string }>(`/team/projects/${projectId}/primary-client`, {
    team_client_id: teamClientId,
  });
  return response.data;
}

export async function getTeamProjectSettings(projectId: number) {
  const response = await api.get<{ settings: TeamProjectSettings }>(`/team/projects/${projectId}/settings`);
  return response.data?.settings;
}

export async function updateTeamProjectSettings(projectId: number, payload: Partial<TeamProjectSettings>) {
  const response = await api.put<{ detail: string }>(`/team/projects/${projectId}/settings`, payload);
  return response.data;
}

export async function transferTeamProjectOwnership(projectId: number, userId: number) {
  const response = await api.post<{ detail: string; owner_user_id: number }>(`/team/projects/${projectId}/transfer-ownership`, {
    user_id: userId,
  });
  return response.data;
}

export async function getTeamTasks(
  clientId?: number | null,
  includeCompletedOrFilters: boolean | TeamTaskListFilters = true,
  maybeFilters: TeamTaskListFilters = {},
) {
  const includeCompleted =
    typeof includeCompletedOrFilters === "boolean" ? includeCompletedOrFilters : (includeCompletedOrFilters.includeCompleted ?? true);
  const filters = (typeof includeCompletedOrFilters === "boolean" ? maybeFilters : includeCompletedOrFilters) || {};
  const response = await api.get<{ rows: TeamTask[] }>("/team/tasks", {
    params: withClientParams(clientId, {
      include_completed: includeCompleted,
      ...(filters.includeArchived ? { include_archived: true } : {}),
      ...(filters.projectId ? { project_id: filters.projectId } : {}),
      ...(filters.assigneeId ? { assignee_id: filters.assigneeId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.stage ? { stage: filters.stage } : {}),
      ...(filters.priority ? { priority: filters.priority } : {}),
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.section ? { section: filters.section } : {}),
      ...(filters.tag ? { tag: filters.tag } : {}),
      ...(filters.dueDateFrom ? { due_date_from: filters.dueDateFrom } : {}),
      ...(filters.dueDateTo ? { due_date_to: filters.dueDateTo } : {}),
      ...(filters.targetDateFrom ? { target_date_from: filters.targetDateFrom } : {}),
      ...(filters.targetDateTo ? { target_date_to: filters.targetDateTo } : {}),
      ...(filters.sortBy ? { sort_by: filters.sortBy } : {}),
      ...(filters.sortDirection ? { sort_direction: filters.sortDirection } : {}),
      ...(filters.search ? { search: filters.search } : {}),
      ...(filters.overdue ? { overdue: true } : {}),
      ...(filters.dueToday ? { due_today: true } : {}),
      ...(filters.dueWeek ? { due_week: true } : {}),
      ...(filters.taskId ? { task_id: filters.taskId } : {}),
    }),
  });
  return rowsPayload(response.data);
}

export async function createTeamTask(payload: TeamTaskCreatePayload) {
  const response = await api.post<TeamTask>("/team/tasks", payload);
  return response.data;
}

export async function getTeamTaskDetail(taskId: number) {
  const response = await api.get<TaskPayloadEnvelope<TeamTaskDetail> | TeamTaskDetail>(`/team/tasks/${taskId}`);
  return taskPayload<TeamTaskDetail>(response.data);
}

export async function updateTeamTask(taskId: number, payload: TeamTaskUpdatePayload) {
  const response = await api.put<TaskPayloadEnvelope<TeamTask> | TeamTask>(`/team/tasks/${taskId}`, payload);
  return taskPayload<TeamTask>(response.data);
}

export async function deleteTeamTask(taskId: number) {
  const response = await api.delete<{ detail: string }>(`/team/tasks/${taskId}`);
  return response.data;
}

export async function archiveTeamTask(taskId: number) {
  const response = await api.patch<{ detail: string }>(`/team/tasks/${taskId}/archive`);
  return response.data;
}

export async function bulkUpdateTeamTasks(payload: TeamTaskBulkUpdatePayload) {
  const response = await api.put<{ detail: string; updated_count: number }>("/team/tasks/bulk-update", payload);
  return response.data;
}

export async function addTeamTaskCollaborator(taskId: number, userId: number) {
  const response = await api.post<{ collaborator: TeamTaskCollaborator }>(`/team/tasks/${taskId}/collaborators`, {
    user_id: userId,
  });
  return response.data?.collaborator;
}

export async function removeTeamTaskCollaborator(taskId: number, collaboratorId: number) {
  const response = await api.delete<{ detail: string }>(`/team/tasks/${taskId}/collaborators/${collaboratorId}`);
  return response.data;
}

export async function linkTeamTaskProject(taskId: number, projectId: number) {
  const response = await api.post<{ link: TeamTaskLinkedProject }>(`/team/tasks/${taskId}/projects`, {
    project_id: projectId,
  });
  return response.data?.link;
}

export async function unlinkTeamTaskProject(taskId: number, linkId: number) {
  const response = await api.delete<{ detail: string }>(`/team/tasks/${taskId}/projects/${linkId}`);
  return response.data;
}

export async function getTeamCalendar(clientId?: number | null, filters: TeamTaskCalendarFilters = {}) {
  const response = await api.get<{ rows: TeamTask[] }>("/team/tasks/calendar", {
    params: withClientParams(clientId, {
      mode: filters.dateMode || "due",
      ...(filters.dateFrom ? { date_from: filters.dateFrom } : {}),
      ...(filters.dateTo ? { date_to: filters.dateTo } : {}),
      ...(filters.projectId ? { project_id: filters.projectId } : {}),
      ...(filters.assigneeId ? { assignee_id: filters.assigneeId } : {}),
      ...(filters.stage ? { stage: filters.stage } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.priority ? { priority: filters.priority } : {}),
      ...(filters.overdueOnly ? { overdue_only: true } : {}),
      ...(filters.search ? { search: filters.search } : {}),
    }),
  });
  return rowsPayload(response.data);
}

export async function rescheduleTeamTask(taskId: number, payload: { due_date?: string | null; target_date?: string | null; start_date?: string | null }) {
  const response = await api.patch<{ detail: string; task?: TeamTask }>(`/team/tasks/${taskId}/reschedule`, payload);
  return response.data;
}

export async function getTeamApprovals(clientId?: number | null, options: TeamApprovalFilters = {}) {
  const response = await api.get<{ rows: TeamApproval[] | TeamTask[] }>("/team/approvals", {
    params: withClientParams(clientId, {
      ...(options.projectId ? { project_id: options.projectId } : {}),
      ...(options.status ? { status: options.status } : {}),
      ...(options.requestedBy ? { requested_by: options.requestedBy } : {}),
      ...(options.approverId ? { approver_id: options.approverId } : {}),
      ...(options.dateFrom ? { date_from: options.dateFrom } : {}),
      ...(options.dateTo ? { date_to: options.dateTo } : {}),
      ...(options.escalated ? { escalated: true } : {}),
    }),
  });
  return Array.isArray(response.data?.rows) ? response.data.rows : [];
}

export async function getTeamApprovalDetail(approvalId: number) {
  const response = await api.get<{ approval: TeamApprovalDetail }>(`/team/approvals/${approvalId}/detail`);
  return response.data?.approval;
}

export async function approveTeamApproval(approvalId: number, reviewNotes?: string | null) {
  const response = await api.patch<{ approval?: TeamApproval; data?: TeamApproval }>(`/team/approvals/${approvalId}/approve`, {
    review_notes: reviewNotes || null,
  });
  return response.data?.data || response.data?.approval;
}

export async function rejectTeamApproval(approvalId: number, payload: { rejection_reason?: string | null; review_notes?: string | null }) {
  const response = await api.patch<{ approval?: TeamApproval; data?: TeamApproval }>(`/team/approvals/${approvalId}/reject`, {
    rejection_reason: payload.rejection_reason || null,
    review_notes: payload.review_notes || null,
  });
  return response.data?.data || response.data?.approval;
}

export async function addTeamApprovalComment(approvalId: number, comment: string) {
  const response = await api.post<{ comment: TeamApprovalAuditLog }>(`/team/approvals/${approvalId}/comments`, { comment });
  return response.data?.comment;
}

export async function getTeamApprovalAuditLogs(approvalId: number) {
  const response = await api.get<{ rows: TeamApprovalAuditLog[] }>(`/team/approvals/${approvalId}/audit-logs`);
  return rowsPayload(response.data);
}

export async function getTeamProjectApprovers(projectId: number) {
  const response = await api.get<{ rows: TeamProjectApprover[] }>(`/team/projects/${projectId}/approvers`);
  return rowsPayload(response.data);
}

export async function addTeamProjectApprover(projectId: number, payload: { user_id: number; role?: string; priority?: number | null; can_approve?: boolean; can_reject?: boolean }) {
  const response = await api.post<{ member: TeamProjectMember }>(`/team/projects/${projectId}/approvers`, payload);
  return response.data;
}

export async function updateTeamProjectApprover(projectId: number, memberId: number, payload: { user_id: number; role?: string; priority?: number | null; can_approve?: boolean; can_reject?: boolean }) {
  const response = await api.put<{ member: TeamProjectMember }>(`/team/projects/${projectId}/approvers/${memberId}`, payload);
  return response.data;
}

export async function removeTeamProjectApprover(projectId: number, memberId: number) {
  const response = await api.delete<{ detail: string }>(`/team/projects/${projectId}/approvers/${memberId}`);
  return response.data;
}

export async function getTeamChecklist(clientId?: number | null) {
  const response = await api.get<{ rows: TeamTask[] }>("/team/checklist", {
    params: withClientParams(clientId),
  });
  return rowsPayload(response.data);
}

function checklistReportParams(filters: TeamChecklistReportFilters = {}) {
  return withClientParams(filters.clientId, {
    ...(filters.dateFrom ? { date_from: filters.dateFrom } : {}),
    ...(filters.dateTo ? { date_to: filters.dateTo } : {}),
    ...(filters.frequency ? { frequency: filters.frequency } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.assignedUser ? { assigned_user: filters.assignedUser } : {}),
    ...(filters.category ? { category: filters.category } : {}),
  });
}

export async function getTeamChecklistItems(clientId?: number | null, filters: { category?: string | null; status?: string | null; frequency?: string | null } = {}) {
  const response = await api.get<{ rows: TeamChecklistItem[] }>("/team/checklist/items", {
    params: withClientParams(clientId, {
      ...(filters.category ? { category: filters.category } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.frequency ? { frequency: filters.frequency } : {}),
    }),
  });
  return rowsPayload(response.data);
}

export async function createTeamChecklistItem(payload: Partial<TeamChecklistItem> & { client_id?: number | null; title: string; effective_from?: string | null }) {
  const response = await api.post<{ item: TeamChecklistItem }>("/team/checklist/items", payload);
  return response.data?.item;
}

export async function updateTeamChecklistItem(itemId: number, payload: Partial<TeamChecklistItem>) {
  const response = await api.put<{ item: TeamChecklistItem }>(`/team/checklist/items/${itemId}`, payload);
  return response.data?.item;
}

export async function deleteTeamChecklistItem(itemId: number) {
  const response = await api.delete<{ detail: string }>(`/team/checklist/items/${itemId}`);
  return response.data;
}

export async function addTeamChecklistAssignment(itemId: number, payload: { user_id: number; assignment_role?: string; assigned_from?: string | null; assigned_to?: string | null }) {
  const response = await api.post<{ assignment: TeamChecklistAssignment }>(`/team/checklist/items/${itemId}/assignments`, payload);
  return response.data?.assignment;
}

export async function deleteTeamChecklistAssignment(assignmentId: number) {
  const response = await api.delete<{ detail: string }>(`/team/checklist/assignments/${assignmentId}`);
  return response.data;
}

export async function getTeamChecklistMonthlyGrid(clientId: number | null | undefined, month: number, year: number) {
  const response = await api.get<{ rows: TeamChecklistOccurrence[]; generated_count?: number }>("/team/checklist/monthly-grid", {
    params: withClientParams(clientId, { month, year }),
  });
  return rowsPayload(response.data);
}

export async function getTeamChecklistFocus(clientId?: number | null, focusDate?: string | null) {
  const response = await api.get<{ rows: TeamChecklistOccurrence[] }>("/team/checklist/focus", {
    params: withClientParams(clientId, focusDate ? { date: focusDate } : {}),
  });
  return rowsPayload(response.data);
}

export async function confirmTeamChecklistOccurrence(occurrenceId: number, payload: { remarks?: string | null; custom_field_values?: Record<string, unknown> }) {
  const response = await api.post<{ occurrence: TeamChecklistOccurrence }>(`/team/checklist/occurrences/${occurrenceId}/confirm`, payload);
  return response.data?.occurrence;
}

export async function lateConfirmTeamChecklistOccurrence(occurrenceId: number, payload: { user_id?: number | null; remarks?: string | null; late_confirm_reason: string; custom_field_values?: Record<string, unknown> }) {
  const response = await api.post<{ occurrence: TeamChecklistOccurrence }>(`/team/checklist/occurrences/${occurrenceId}/late-confirm`, payload);
  return response.data?.occurrence;
}

export async function getTeamChecklistHolidays(clientId?: number | null) {
  const response = await api.get<{ rows: TeamChecklistHoliday[] }>("/team/checklist/holidays", { params: withClientParams(clientId) });
  return rowsPayload(response.data);
}

export async function createTeamChecklistHoliday(payload: { client_id?: number | null; holiday_date: string; holiday_name: string; description?: string | null; is_weekend_exemption?: boolean }) {
  const response = await api.post<{ holiday: TeamChecklistHoliday }>("/team/checklist/holidays", payload);
  return response.data?.holiday;
}

export async function deleteTeamChecklistHoliday(holidayId: number) {
  const response = await api.delete<{ detail: string }>(`/team/checklist/holidays/${holidayId}`);
  return response.data;
}

export async function getTeamChecklistCategories() {
  const response = await api.get<{ rows: TeamChecklistCategory[] }>("/team/checklist/categories");
  return rowsPayload(response.data);
}

export async function createTeamChecklistCategory(payload: TeamChecklistCategory) {
  const response = await api.post<{ rows: TeamChecklistCategory[] }>("/team/checklist/categories", payload);
  return rowsPayload(response.data);
}

export async function getTeamChecklistSettings() {
  const response = await api.get<{ settings: TeamChecklistSettings }>("/team/checklist/settings");
  return response.data?.settings;
}

export async function updateTeamChecklistSettings(payload: Partial<TeamChecklistSettings>) {
  const response = await api.put<{ settings: TeamChecklistSettings }>("/team/checklist/settings", payload);
  return response.data?.settings;
}

export async function getTeamChecklistSummary(filters: TeamChecklistReportFilters = {}) {
  const response = await api.get<{ summary: TeamChecklistSummary }>("/team/checklist/reports/summary", { params: checklistReportParams(filters) });
  return response.data?.summary;
}

export async function getTeamChecklistDetailReport(filters: TeamChecklistReportFilters = {}) {
  const response = await api.get<{ rows: TeamChecklistOccurrence[] }>("/team/checklist/reports/detail", { params: checklistReportParams(filters) });
  return rowsPayload(response.data);
}

export async function getTeamChecklistItemPerformance(filters: TeamChecklistReportFilters = {}) {
  const response = await api.get<{ rows: Array<Record<string, unknown>> }>("/team/checklist/reports/item-performance", { params: checklistReportParams(filters) });
  return rowsPayload(response.data);
}

export async function getTeamChecklistUserPerformance(filters: TeamChecklistReportFilters = {}) {
  const response = await api.get<{ rows: Array<Record<string, unknown>> }>("/team/checklist/reports/user-performance", { params: checklistReportParams(filters) });
  return rowsPayload(response.data);
}

export async function downloadTeamChecklistExport(type: "csv" | "pdf", filters: TeamChecklistReportFilters = {}) {
  const response = await api.get<Blob>(`/team/checklist/export/${type}`, {
    params: checklistReportParams(filters),
    responseType: "blob",
  });
  const blob = new Blob([response.data], { type: type === "pdf" ? "application/pdf" : "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `team_checklist.${type}`;
  link.click();
  URL.revokeObjectURL(url);
}

export async function getTeamRecurring(clientId?: number | null) {
  const response = await api.get<{ rows: TeamTask[] }>("/team/recurring", {
    params: withClientParams(clientId),
  });
  return rowsPayload(response.data);
}

export async function getTeamRecurringSeries(clientId?: number | null, filters: { projectId?: number | null; status?: string | null } = {}) {
  const response = await api.get<{ rows: TeamRecurringSeries[] }>("/team/recurring/series", {
    params: withClientParams(clientId, {
      ...(filters.projectId ? { project_id: filters.projectId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
    }),
  });
  return rowsPayload(response.data);
}

export async function getTeamRecurringSeriesDetail(seriesId: number) {
  const response = await api.get<{ series: TeamRecurringSeries }>(`/team/recurring/series/${seriesId}`);
  return response.data?.series;
}

export async function createTeamRecurringSeries(payload: TeamRecurringSeriesPayload) {
  const response = await api.post<{ series: TeamRecurringSeries }>("/team/recurring/series", payload);
  return response.data?.series;
}

export async function updateTeamRecurringSeries(seriesId: number, payload: Partial<TeamRecurringSeriesPayload>) {
  const response = await api.put<{ series: TeamRecurringSeries }>(`/team/recurring/series/${seriesId}`, payload);
  return response.data?.series;
}

export async function deleteTeamRecurringSeries(seriesId: number) {
  const response = await api.delete<{ detail: string }>(`/team/recurring/series/${seriesId}`);
  return response.data;
}

export async function pauseTeamRecurringSeries(seriesId: number) {
  const response = await api.patch<{ detail: string }>(`/team/recurring/series/${seriesId}/pause`);
  return response.data;
}

export async function resumeTeamRecurringSeries(seriesId: number) {
  const response = await api.patch<{ detail: string }>(`/team/recurring/series/${seriesId}/resume`);
  return response.data;
}

export async function previewTeamRecurringSeries(seriesId: number, payload: { occurrence_count?: number; until_date?: string | null }) {
  const response = await api.post<{ rows: string[] }>(`/team/recurring/series/${seriesId}/preview`, payload);
  return rowsPayload(response.data);
}

export async function generateTeamRecurringSeries(seriesId: number, payload: { occurrence_count?: number; until_date?: string | null }) {
  const response = await api.post<{ created_task_ids: number[]; skipped_duplicates?: number }>(`/team/recurring/series/${seriesId}/generate`, payload);
  return response.data;
}

export async function createTeamRecurringException(seriesId: number, payload: { original_date: string; exception_type: "skip" | "move"; new_date?: string | null; reason?: string | null }) {
  const response = await api.post<{ exception: TeamRecurringException }>(`/team/recurring/series/${seriesId}/exceptions`, payload);
  return response.data?.exception;
}

export async function deleteTeamRecurringException(exceptionId: number) {
  const response = await api.delete<{ detail: string }>(`/team/recurring/exceptions/${exceptionId}`);
  return response.data;
}

export async function getTeamRecurringAudit() {
  const response = await api.get<{ rows: TeamActivity[] }>("/team/recurring/audit");
  return rowsPayload(response.data);
}

export async function getTeamChat(clientId?: number | null) {
  const response = await api.get<{ rows: TeamChatMessage[] }>("/team/chat", {
    params: withClientParams(clientId),
  });
  return rowsPayload(response.data);
}

export async function createTeamChatMessage(payload: { client_id?: number | null; message: string }) {
  const response = await api.post<TeamChatMessage>("/team/chat", payload);
  return response.data;
}

export async function getTeamChatThreads(search?: string | null) {
  const response = await api.get<{ rows: TeamChatThread[] }>("/team/chat/threads", {
    params: search ? { q: search } : undefined,
  });
  return rowsPayload(response.data);
}

export async function createTeamDirectThread(payload: { target_user_id: number; client_id?: number | null }) {
  const response = await api.post<{ thread: TeamChatThread }>("/team/chat/dm-thread", payload);
  return response.data?.thread;
}

export async function createTeamGroupThread(payload: { member_ids: number[]; client_id?: number | null; name: string }) {
  const response = await api.post<{ thread: TeamChatThread }>("/team/chat/group-thread", payload);
  return response.data?.thread;
}

export async function renameTeamGroupThread(threadId: number, name: string) {
  const response = await api.put<{ thread: TeamChatThread }>(`/team/chat/group-thread/${threadId}`, { name });
  return response.data?.thread;
}

export async function addTeamChatThreadMember(threadId: number, payload: { user_id: number; role?: string }) {
  const response = await api.post<{ member: TeamChatThreadMember }>(`/team/chat/threads/${threadId}/members`, payload);
  return response.data?.member;
}

export async function removeTeamChatThreadMember(threadId: number, memberId: number) {
  const response = await api.delete<{ detail: string }>(`/team/chat/threads/${threadId}/members/${memberId}`);
  return response.data;
}

export async function getTeamChatMessages(threadId: number) {
  const response = await api.get<{ rows: TeamChatMessage[] }>("/team/chat/messages", { params: { thread_id: threadId } });
  return rowsPayload(response.data);
}

export async function postTeamChatMessage(payload: { thread_id: number; message: string; mentions?: number[] }) {
  const response = await api.post<{ message: TeamChatMessage }>("/team/chat/messages", payload);
  return response.data?.message;
}

export async function markTeamChatRead(threadId: number, lastReadMessageId?: number | null) {
  const response = await api.patch<{ detail: string }>("/team/chat/mark-read", {
    thread_id: threadId,
    last_read_message_id: lastReadMessageId || null,
  });
  return response.data;
}

export async function getTeamChatUnreadCount() {
  const response = await api.get<{ count: number }>("/team/chat/unread-count");
  return response.data?.count || 0;
}

export async function searchTeamChatMessages(query: string) {
  const response = await api.get<{ rows: TeamChatMessage[] }>("/team/chat/search-messages", { params: { q: query } });
  return rowsPayload(response.data);
}

export async function getTeamChatMentionables() {
  const response = await api.get<{ rows: TeamChatMentionable[] }>("/team/chat/mentionables/all");
  return rowsPayload(response.data);
}

export async function getTeamAttachments(clientId?: number | null, options: { projectId?: number | null } = {}) {
  const response = await api.get<{ rows: TeamAttachmentRow[] }>("/team/attachments", {
    params: withClientParams(clientId, {
      ...(options.projectId ? { project_id: options.projectId } : {}),
    }),
  });
  return rowsPayload(response.data);
}

export async function getTeamAttachmentsByEntity(entityType: string, entityId: number) {
  const response = await api.get<{ rows: TeamAttachmentRow[] }>("/team/attachments/by-entity", {
    params: { entity_type: entityType, entity_id: entityId },
  });
  return rowsPayload(response.data);
}

export async function uploadTeamAttachments(payload: { entityType: string; entityId: number; files: File[]; description?: string }) {
  const formData = new FormData();
  formData.append("entity_type", payload.entityType);
  formData.append("entity_id", String(payload.entityId));
  if (payload.description) formData.append("description", payload.description);
  payload.files.forEach((file) => formData.append("files", file));
  const response = await api.post<{ rows: TeamAttachmentRow[] }>("/team/attachments/upload", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return rowsPayload(response.data);
}

export function teamAttachmentDownloadUrl(attachmentId: number) {
  const baseURL = (api.defaults.baseURL || "").replace(/\/$/, "");
  return `${baseURL}/team/attachments/${attachmentId}/download`;
}

export async function deleteTeamAttachment(attachmentId: number) {
  const response = await api.delete<{ detail: string }>(`/team/attachments/${attachmentId}`);
  return response.data;
}

export async function getTeamNotifications(clientId?: number | null) {
  const response = await api.get<{ rows: TeamNotification[] }>("/team/notifications", {
    params: withClientParams(clientId),
  });
  return rowsPayload(response.data);
}

export async function updateTeamNotification(notificationId: number, isRead: boolean) {
  const response = await api.patch<{ detail: string; is_read: boolean }>(`/team/notifications/${notificationId}`, {
    is_read: isRead,
  });
  return response.data;
}

export async function getTeamNotificationUnreadCount() {
  const response = await api.get<{ count: number }>("/team/notifications/unread-count");
  return response.data?.count || 0;
}

export async function markAllTeamNotificationsRead() {
  const response = await api.patch<{ detail: string; updated_count: number }>("/team/notifications/mark-all-read");
  return response.data;
}

export async function deleteTeamNotification(notificationId: number) {
  const response = await api.delete<{ detail: string }>(`/team/notifications/${notificationId}`);
  return response.data;
}

export async function clearReadTeamNotifications() {
  const response = await api.delete<{ detail: string; deleted_count: number }>("/team/notifications/clear-read");
  return response.data;
}

export async function getTeamNotificationPreferences() {
  const response = await api.get<{ preferences: TeamNotificationPreferences }>("/team/notifications/preferences");
  return response.data?.preferences;
}

export async function updateTeamNotificationPreferences(payload: Partial<TeamNotificationPreferences>) {
  const response = await api.put<{ preferences: TeamNotificationPreferences }>("/team/notifications/preferences", payload);
  return response.data?.preferences;
}

export async function getTeamActivity(
  clientId?: number | null,
  options: {
    projectId?: number | null;
    taskId?: number | null;
    userId?: number | null;
    module?: string | null;
    action?: string | null;
    search?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
  } = {},
) {
  const response = await api.get<{ rows: TeamActivity[] }>("/team/activity", {
    params: withClientParams(clientId, {
      ...(options.projectId ? { project_id: options.projectId } : {}),
      ...(options.taskId ? { task_id: options.taskId } : {}),
      ...(options.userId ? { user_id: options.userId } : {}),
      ...(options.module ? { module: options.module } : {}),
      ...(options.action ? { action: options.action } : {}),
      ...(options.search ? { search: options.search } : {}),
      ...(options.dateFrom ? { date_from: options.dateFrom } : {}),
      ...(options.dateTo ? { date_to: options.dateTo } : {}),
    }),
  });
  return rowsPayload(response.data);
}

export type TeamAnalyticsFilters = {
  projectId?: number | null;
  userId?: number | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  status?: string | null;
  priority?: string | null;
};

export async function getTeamAnalytics(clientId?: number | null, filters: TeamAnalyticsFilters = {}) {
  const response = await api.get<TeamAnalyticsData>("/team/analytics", {
    params: withClientParams(clientId, {
      ...(filters.projectId ? { project_id: filters.projectId } : {}),
      ...(filters.userId ? { user_id: filters.userId } : {}),
      ...(filters.dateFrom ? { date_from: filters.dateFrom } : {}),
      ...(filters.dateTo ? { date_to: filters.dateTo } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.priority ? { priority: filters.priority } : {}),
    }),
  });
  return response.data;
}

export async function downloadTeamAnalyticsCsv(table: string, clientId?: number | null, filters: TeamAnalyticsFilters = {}) {
  const response = await api.get<Blob>("/team/analytics/export/csv", {
    params: withClientParams(clientId, {
      table,
      ...(filters.projectId ? { project_id: filters.projectId } : {}),
      ...(filters.userId ? { user_id: filters.userId } : {}),
      ...(filters.dateFrom ? { date_from: filters.dateFrom } : {}),
      ...(filters.dateTo ? { date_to: filters.dateTo } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.priority ? { priority: filters.priority } : {}),
    }),
    responseType: "blob",
  });
  return response.data;
}

export async function getTeamMentionables() {
  const response = await api.get<{ rows: TeamUserOption[] }>("/team/chat/mentionables");
  return rowsPayload(response.data);
}

export async function getTeamSettings() {
  const response = await api.get<{ settings: TeamSettings }>("/team/settings");
  return response.data?.settings;
}

export async function updateTeamSettings(payload: Partial<TeamSettings>) {
  const response = await api.patch<{ detail: string; settings: TeamSettings }>("/team/settings", payload);
  return response.data;
}

export async function getTeamSavedViews(clientId?: number | null) {
  const response = await api.get<{ rows: TeamSavedView[] }>("/team/saved-views", {
    params: withClientParams(clientId),
  });
  return rowsPayload(response.data);
}

export async function createTeamSavedView(payload: TeamSavedViewCreatePayload) {
  const response = await api.post<TeamSavedView>("/team/saved-views", payload);
  return response.data;
}

export async function updateTeamSavedView(viewId: number, payload: Partial<TeamSavedViewCreatePayload>) {
  const response = await api.put<{ view: TeamSavedView }>(`/team/saved-views/${viewId}`, payload);
  return response.data?.view;
}

export async function deleteTeamSavedView(viewId: number) {
  const response = await api.delete<{ detail: string }>(`/team/saved-views/${viewId}`);
  return response.data;
}

export async function setDefaultTeamSavedView(viewId: number, isDefault = true) {
  const response = await api.patch<{ detail: string; is_default: boolean }>(`/team/saved-views/${viewId}/default`, { is_default: isDefault });
  return response.data;
}

export async function getTeamShareLinks(clientId?: number | null) {
  const response = await api.get<{ rows: TeamShareLink[] }>("/team/share-links", {
    params: withClientParams(clientId),
  });
  return rowsPayload(response.data);
}

export async function createTeamShareLink(payload: TeamShareLinkCreatePayload) {
  const response = await api.post<TeamShareLink>("/team/share-links", payload);
  return response.data;
}

export async function revokeTeamShareLink(shareLinkId: number) {
  const response = await api.patch<{ detail: string }>(`/team/share-links/${shareLinkId}/revoke`);
  return response.data;
}

export async function updateTeamShareLinkExpiry(shareLinkId: number, expiresAt: string) {
  const response = await api.patch<{ detail: string; expires_at: string }>(`/team/share-links/${shareLinkId}/expiry`, { expires_at: expiresAt });
  return response.data;
}

export async function getTeamSearch(query: string, clientId?: number | null) {
  const response = await api.get<{ rows: TeamSearchResult[] }>("/team/search", {
    params: withClientParams(clientId, { q: query }),
  });
  return rowsPayload(response.data);
}

export async function getTeamRecentSearchItems() {
  const response = await api.get<{ rows: TeamSearchResult[] }>("/team/search/recent-items");
  return rowsPayload(response.data);
}

export async function getTeamPublicShareMeta(slug: string) {
  const response = await api.get<TeamPublicShareMeta>(`/public/team/share/${slug}/meta`);
  return response.data;
}

export async function unlockTeamPublicShare(slug: string, password: string) {
  const response = await api.post<{ unlocked: boolean }>(`/public/team/share/${slug}/unlock`, { password });
  return response.data;
}

export async function getTeamPublicShareTasks(slug: string, password?: string) {
  const response = await api.post<{ rows: Array<Record<string, unknown>> }>(`/public/team/share/${slug}/tasks`, { password: password || null });
  return rowsPayload(response.data);
}
