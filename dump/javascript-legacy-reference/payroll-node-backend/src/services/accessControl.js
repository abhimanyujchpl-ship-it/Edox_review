import { pool } from "../config/db.js";

function parseJsonish(value) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text || (!text.startsWith("[") && !text.startsWith("{"))) return value;
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

function normalizeStringList(value) {
  const parsed = parseJsonish(value);
  const rawItems = Array.isArray(parsed) ? parsed : String(parsed ?? "").split(",");
  const values = [];
  for (const item of rawItems) {
    const text = String(item ?? "").trim();
    if (text && !values.includes(text)) values.push(text);
  }
  return values;
}

function normalizeIntList(value) {
  return normalizeStringList(value)
    .map((item) => Number.parseInt(item, 10))
    .filter((item, index, list) => Number.isInteger(item) && item > 0 && list.indexOf(item) === index);
}

function normalizeToken(value) {
  return String(value ?? "").trim().toLowerCase();
}

function parsePositiveInteger(value) {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isAllAccessValue(value) {
  const token = normalizeToken(value);
  return token === "all" || token === "*" || token === "__all__" || token === "select_all";
}

function collectPayrollRoleValues(payload = {}) {
  return [
    payload.payroll_role,
    payload.payroll_role_name,
    payload.role,
    payload.role_name,
    payload.user_role,
    payload.access_role
  ];
}

export function isPayrollFullAdminRole(value) {
  const role = normalizeToken(value);
  if (!role) return false;
  return role.includes("owner") || role.includes("admin") || role.includes("hr");
}

export function isPayrollApproverRole(value) {
  const role = normalizeToken(value);
  if (!role) return false;
  return isPayrollFullAdminRole(role) || role.includes("manager") || role.includes("approver") || role.includes("reviewer") || role.includes("head");
}

function isAdminLikePayrollRole(payload = {}) {
  return collectPayrollRoleValues(payload)
    .map(normalizeToken)
    .some(isPayrollFullAdminRole);
}

function isApproverLikePayrollRole(payload = {}) {
  return collectPayrollRoleValues(payload)
    .map(normalizeToken)
    .some(isPayrollApproverRole);
}

function isInactiveStatus(value) {
  return ["inactive", "disabled", "terminated", "resigned", "relieved", "deleted"].includes(normalizeToken(value));
}

function isActivePayrollUserRow(row) {
  return row?.is_active !== false && !isInactiveStatus(row?.payload?.status);
}

function isActiveEmployeeRow(row) {
  return row?.is_active !== false && !isInactiveStatus(row?.payload?.employee_status);
}

function payrollUserAppliesToEntity(row, entityId) {
  const entityIds = normalizeIntList(row.payload?.entity_access);
  return !entityIds.length || entityIds.includes(Number(entityId));
}

function employeeMatchesRequestUser(row, email, username) {
  const payload = row.payload || {};
  const emailCandidates = [
    payload.linked_user_email,
    payload.user_account_email,
    payload.mapped_user_email,
    payload.work_email,
    payload.personal_email,
    payload.email,
    payload.user_email,
    payload.login_email
  ].map(normalizeToken).filter(Boolean);
  if (email && emailCandidates.includes(email)) return true;

  const userCandidates = [
    payload.user_name,
    payload.username,
    payload.linked_username,
    payload.login_user_name,
    payload.login_username
  ].map(normalizeToken).filter(Boolean);
  return Boolean(username && userCandidates.includes(username));
}

function employeeFromMasterRow(row) {
  if (!row) return null;
  const payload = row.payload || {};
  return {
    id: row.id,
    employeeCode: String(payload.employee_code || row.record_code || "").trim().toUpperCase() || null,
    employeeName: String(payload.display_name || payload.employee_name || row.display_name || "").trim() || null,
    departmentId: parsePositiveInteger(payload.department_id || payload.department),
    designationId: parsePositiveInteger(payload.designation_id || payload.designation),
    reportingManagerId: parsePositiveInteger(payload.reporting_manager_id || payload.reporting_manager),
    department: String(payload.department || payload.department_name || "").trim() || null,
    designation: String(payload.designation || payload.designation_name || "").trim() || null,
    reportingManager: String(payload.reporting_manager || payload.reporting_manager_name || "").trim() || null,
    workEmail: String(payload.work_email || "").trim() || null,
    personalEmail: String(payload.personal_email || "").trim() || null,
    linkedUserEmail: String(payload.linked_user_email || payload.user_email || payload.login_email || "").trim() || null,
    payrollRole: String(payload.payroll_role || "").trim() || null,
    isLoginEnabled: payload.is_login_enabled === undefined || payload.is_login_enabled === null ? null : Boolean(payload.is_login_enabled)
  };
}

function employeeFromPayrollUserPayload(payload = {}) {
  const employeeId = parsePositiveInteger(payload.linked_employee_id || payload.employee_id);
  const employeeCode = String(payload.employee_code || "").trim().toUpperCase();
  const employeeName = String(payload.employee_name || payload.linked_employee || "").trim();
  if (!employeeId && !employeeCode && !employeeName) return null;
  return {
    id: employeeId,
    employeeCode: employeeCode || null,
    employeeName: employeeName || null,
    departmentId: parsePositiveInteger(payload.department_id || payload.department),
    designationId: parsePositiveInteger(payload.designation_id || payload.designation),
    reportingManagerId: parsePositiveInteger(payload.reporting_manager_id || payload.reporting_manager),
    department: String(payload.department || payload.department_name || "").trim() || null,
    designation: String(payload.designation || payload.designation_name || "").trim() || null,
    reportingManager: String(payload.reporting_manager || payload.reporting_manager_name || "").trim() || null,
    workEmail: String(payload.email || payload.work_email || "").trim() || null,
    personalEmail: null,
    linkedUserEmail: String(payload.email || payload.linked_user_email || "").trim() || null,
    payrollRole: String(payload.payroll_role || "").trim() || null,
    isLoginEnabled: payload.is_login_enabled === undefined || payload.is_login_enabled === null ? null : Boolean(payload.is_login_enabled)
  };
}

async function findEmployeeByPayrollUserMapping(entityId, payrollUser) {
  const payload = payrollUser?.payload || {};
  const employeeId = parsePositiveInteger(payload.linked_employee_id || payload.employee_id);
  if (employeeId) {
    const { rows } = await pool.query(
      `
        SELECT id, record_code, display_name, payload, is_active
        FROM payroll_master_records
        WHERE id = $1
          AND entity_id = $2
          AND master_type = 'employee'
          AND deleted_at IS NULL
        LIMIT 1
      `,
      [employeeId, entityId]
    );
    if (isActiveEmployeeRow(rows[0])) return employeeFromMasterRow(rows[0]);
  }
  return employeeFromPayrollUserPayload(payload);
}

export function payrollRowMatchesEmployee(row, employee) {
  if (!row || !employee) return false;
  const rowEmployeeId = String(row.employee_id || row.payload?.employee_id || row.id || "").trim();
  const rowEmployeeCode = String(row.employee_code || row.payload?.employee_code || row.record_code || "").trim().toUpperCase();
  const rowEmployeeName = normalizeToken(row.employee_name || row.payload?.employee_name || row.payload?.display_name || row.display_name);
  const employeeId = String(employee.id || "").trim();
  const employeeCode = String(employee.employeeCode || "").trim().toUpperCase();
  const employeeName = normalizeToken(employee.employeeName);

  return Boolean(
    (employeeId && rowEmployeeId === employeeId) ||
      (employeeCode && rowEmployeeCode === employeeCode) ||
      (employeeName && rowEmployeeName === employeeName)
  );
}

async function findMappedEmployeeForRequestUser(entityId, email, username) {
  if (!entityId || (!email && !username)) return null;
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'employee'
        AND deleted_at IS NULL
      ORDER BY updated_at DESC, id DESC
    `,
    [entityId]
  );

  const matched = rows
    .filter(isActiveEmployeeRow)
    .find((row) => employeeMatchesRequestUser(row, email, username));
  return employeeFromMasterRow(matched);
}

function buildPermissions(roleCategory) {
  const isAdmin = roleCategory === "admin";
  const isApprover = roleCategory === "approver";
  return {
    can_view: true,
    can_create: isAdmin,
    can_edit: isAdmin,
    can_delete: isAdmin,
    can_approve: isAdmin || isApprover,
    can_export: isAdmin,
    can_manage: isAdmin,
    can_self_service: !isAdmin
  };
}

export async function getPayrollAccessContext(req, entityId) {
  const email = String(req.header("x-payroll-user-email") || "").trim().toLowerCase();
  const username = String(req.header("x-payroll-username") || "").trim().toLowerCase();
  const empty = {
    tracked: false,
    email,
    username,
    payrollUser: null,
    employee: null,
    roleCategory: "unmapped",
    permissions: buildPermissions("user")
  };

  if (!email || !entityId) return empty;

  const { rows } = await pool.query(
    `
      SELECT id, entity_id, record_code, display_name, payload, is_active
      FROM payroll_master_records
      WHERE master_type = 'payroll_user'
        AND deleted_at IS NULL
        AND lower(payload->>'email') = lower($1)
      ORDER BY updated_at DESC, id DESC
    `,
    [email]
  );

  const applicablePayrollUsers = rows
    .filter(isActivePayrollUserRow)
    .filter((row) => payrollUserAppliesToEntity(row, entityId));
  const payrollUser = applicablePayrollUsers.find((row) => Number(row.entity_id) === Number(entityId)) || applicablePayrollUsers[0];

  if (!payrollUser) return empty;

  const roleCategory = isAdminLikePayrollRole(payrollUser.payload || {})
    ? "admin"
    : isApproverLikePayrollRole(payrollUser.payload || {})
      ? "approver"
      : "user";

  const employee = await findEmployeeByPayrollUserMapping(entityId, payrollUser) || await findMappedEmployeeForRequestUser(entityId, email, username);
  return {
    tracked: true,
    email,
    username,
    payrollUser,
    employee,
    roleCategory,
    permissions: buildPermissions(roleCategory)
  };
}

export function isPayrollAdminContext(context) {
  return context?.roleCategory === "admin";
}

export function isPayrollApproverContext(context) {
  return context?.roleCategory === "admin" || context?.roleCategory === "approver";
}

export function serializePayrollAccessContext(context) {
  const payload = context?.payrollUser?.payload || {};
  const employee = context?.employee || null;
  const permissions = context?.permissions || buildPermissions("user");
  const payrollUserId = context?.payrollUser?.id || null;
  const userName = payload.user_name || context?.payrollUser?.display_name || context?.username || null;
  const email = payload.email || context?.email || null;
  const roleCategory = context?.roleCategory || "unmapped";
  return {
    user_id: payrollUserId,
    username: userName,
    email,
    role_category: roleCategory,
    payroll_role: payload.payroll_role || payload.role || null,
    employee_id: employee?.id || null,
    employee_code: employee?.employeeCode || null,
    employee_name: employee?.employeeName || null,
    department_id: employee?.departmentId || null,
    designation_id: employee?.designationId || null,
    reporting_manager_id: employee?.reportingManagerId || null,
    allowed_permissions: permissions,
    is_payroll_admin: roleCategory === "admin",
    is_payroll_user: roleCategory === "user",
    permissions,
    employee,
    user: context?.payrollUser
      ? {
          id: context.payrollUser.id,
          user_name: payload.user_name || context.payrollUser.display_name || null,
          email: payload.email || null,
          status: payload.status || null
        }
      : null
  };
}

function isReadMethod(method) {
  return ["GET", "HEAD", "OPTIONS"].includes(String(method || "").toUpperCase());
}

function isWriteMethod(method) {
  return !isReadMethod(method);
}

function cleanPayrollPath(path) {
  const raw = String(path || "/").split("?")[0].replace(/\/+$/, "");
  return raw || "/";
}

const SELF_SERVICE_APPROVAL_PATH_PREFIXES = [
  "/approvals/reimbursements",
  "/approvals/missed-punch",
  "/approvals/comp-off-request",
  "/approvals/wfh-approval"
];

function isSelfServiceApprovalPath(path) {
  return SELF_SERVICE_APPROVAL_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function payrollUnauthorizedMessage(path) {
  return path.startsWith("/approvals")
    ? "You do not have permission to access this payroll approval resource."
    : "You do not have permission to access this payroll resource.";
}

function isSelfServiceReadPath(path) {
  return (
    path === "/dashboard" ||
    path === "/access-context" ||
    path === "/leave-approvers" ||
    path === "/attendance" ||
    path.startsWith("/attendance/") ||
    path === "/leave-applications" ||
    path.startsWith("/leave-applications/") ||
    path === "/leave-balances" ||
    path.startsWith("/leave-balances/") ||
    path === "/leave-ledger" ||
    path.startsWith("/leave-ledger/") ||
    path === "/leave-dashboard" ||
    path === "/employee-management/employees" ||
    path.startsWith("/employee-management/employees/") ||
    path === "/leave-management/leave-templates" ||
    path.startsWith("/leave-management/leave-templates/") ||
    path === "/leave-management/weekly-off-rules" ||
    path.startsWith("/leave-management/weekly-off-rules/") ||
    path === "/leave-management/leave-types" ||
    path.startsWith("/leave-management/leave-types/") ||
    path === "/leave-management/holiday-settings" ||
    path.startsWith("/leave-management/holiday-settings/") ||
    path === "/attendance-management/general-settings" ||
    path.startsWith("/attendance-management/general-settings/") ||
    path === "/attendance-management/shifts" ||
    path.startsWith("/attendance-management/shifts/") ||
    isSelfServiceApprovalPath(path)
  );
}

function isSelfServiceWritePath(path, method, body = {}) {
  const upperMethod = String(method || "").toUpperCase();
  if ((path === "/checkin/self" || path === "/checkout/self") && upperMethod === "POST") return true;
  if (path === "/leave-applications" && upperMethod === "POST") return true;
  if (path.startsWith("/leave-applications/") && upperMethod === "PUT") return true;
  if (path.startsWith("/leave-applications/") && path.endsWith("/status") && upperMethod === "PATCH") {
    return normalizeToken(body.status) === "cancelled";
  }
  if (isSelfServiceApprovalPath(path)) {
    if (SELF_SERVICE_APPROVAL_PATH_PREFIXES.includes(path) && upperMethod === "POST") return true;
    if (upperMethod === "PUT" && !path.endsWith("/status")) return true;
    if (upperMethod === "PATCH" && path.endsWith("/status")) {
      return normalizeToken(body.status) === "cancelled";
    }
  }
  return false;
}

export async function authorizePayrollRequest(req, res, next) {
  try {
    const path = cleanPayrollPath(req.path);
    if (path === "/health" || path === "/menu" || path === "/overview") {
      next();
      return;
    }

    const entityId = Number.parseInt(String(req.query.entity_id ?? req.body?.entity_id ?? "").trim(), 10);
    if (!Number.isInteger(entityId) || entityId <= 0) {
      next();
      return;
    }

    const context = await getPayrollAccessContext(req, entityId);
    req.payrollAccess = context;

    if (!context.tracked) {
      res.status(403).json({ detail: payrollUnauthorizedMessage(path) });
      return;
    }

    if (isPayrollAdminContext(context)) {
      next();
      return;
    }

    if (isReadMethod(req.method) && isSelfServiceReadPath(path)) {
      next();
      return;
    }

    if (isWriteMethod(req.method) && isSelfServiceWritePath(path, req.method, req.body || {})) {
      next();
      return;
    }

    res.status(403).json({ detail: payrollUnauthorizedMessage(path) });
  } catch (error) {
    next(error);
  }
}

function addToken(tokens, value) {
  const token = normalizeToken(value);
  if (token) tokens.add(token);
}

function collectDepartmentValuesFromPayload(payload = {}) {
  const values = [];
  for (const field of [
    "department",
    "department_id",
    "department_name",
    "department_code",
    "department_mapping",
    "employee_department",
    "department_access"
  ]) {
    const raw = payload[field];
    if (Array.isArray(raw)) values.push(...raw);
    else if (raw !== null && raw !== undefined && raw !== "") values.push(raw);
  }
  return values;
}

function collectDepartmentValuesFromEmployeeRecord(record) {
  if (!record) return [];
  return collectDepartmentValuesFromPayload(record.payload || {});
}

async function loadEmployeeDepartmentMap(entityId) {
  const { rows } = await pool.query(
    `
      SELECT id, record_code, display_name, payload
      FROM payroll_master_records
      WHERE entity_id = $1
        AND master_type = 'employee'
        AND deleted_at IS NULL
    `,
    [entityId]
  );

  const byId = new Map();
  const byCode = new Map();
  const byName = new Map();

  for (const row of rows) {
    const values = collectDepartmentValuesFromEmployeeRecord(row);
    if (!values.length) continue;
    if (row.id) byId.set(String(row.id), values);
    if (row.record_code) byCode.set(normalizeToken(row.record_code), values);
    if (row.display_name) byName.set(normalizeToken(row.display_name), values);
    if (row.payload?.employee_code) byCode.set(normalizeToken(row.payload.employee_code), values);
    if (row.payload?.display_name) byName.set(normalizeToken(row.payload.display_name), values);
    if (row.payload?.employee_name) byName.set(normalizeToken(row.payload.employee_name), values);
  }

  return { byId, byCode, byName };
}

async function expandDepartmentTokens(entityId, rawDepartmentValues) {
  const tokens = new Set();
  const ids = [];

  for (const value of rawDepartmentValues) {
    if (isAllAccessValue(value)) return null;
    addToken(tokens, value);
    const id = Number.parseInt(String(value).trim(), 10);
    if (Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
  }

  if (ids.length) {
    const { rows } = await pool.query(
      `
        SELECT id, record_code, display_name, payload
        FROM payroll_master_records
        WHERE entity_id = $1
          AND master_type = 'payroll_department'
          AND id = ANY($2::int[])
          AND deleted_at IS NULL
      `,
      [entityId, ids]
    );

    for (const row of rows) {
      addToken(tokens, row.id);
      addToken(tokens, row.record_code);
      addToken(tokens, row.display_name);
      addToken(tokens, row.payload?.department_name);
      addToken(tokens, row.payload?.department_code);
    }
  }

  return tokens;
}

export async function getPayrollDepartmentScope(req, entityId) {
  const email = String(req.header("x-payroll-user-email") || "").trim().toLowerCase();
  if (!email || !entityId) return { restricted: false, tokens: null };

  const { rows } = await pool.query(
    `
      SELECT payload
      FROM payroll_master_records
      WHERE master_type = 'payroll_user'
        AND deleted_at IS NULL
        AND is_active = TRUE
        AND lower(payload->>'email') = lower($1)
      ORDER BY updated_at DESC, id DESC
    `,
    [email]
  );

  if (!rows.length) return { restricted: false, tokens: null };

  const departmentValues = [];
  let hasMatchingEntityAssignment = false;

  for (const row of rows) {
    const payload = row.payload || {};
    const entityIds = normalizeIntList(payload.entity_access);
    if (entityIds.length && !entityIds.includes(Number(entityId))) continue;
    hasMatchingEntityAssignment = true;
    if (isAdminLikePayrollRole(payload)) return { restricted: false, tokens: null };
    const values = normalizeStringList(payload.department_access);
    if (values.some(isAllAccessValue)) return { restricted: false, tokens: null };
    departmentValues.push(...values);
  }

  if (!hasMatchingEntityAssignment) {
    return { restricted: true, tokens: new Set() };
  }

  const tokens = await expandDepartmentTokens(entityId, departmentValues);
  if (tokens === null) return { restricted: false, tokens: null };
  return { restricted: true, tokens };
}

function rowDepartmentValues(row, employeeMap) {
  const values = [
    ...collectDepartmentValuesFromPayload(row.payload || {}),
    row.department,
    row.department_id,
    row.department_name,
    row.department_code
  ];

  const employeeId = row.employee_id || row.payload?.employee_id;
  const employeeCode = row.employee_code || row.payload?.employee_code;
  const employeeName = row.employee_name || row.payload?.employee_name || row.payload?.display_name;

  if (employeeId && employeeMap.byId.has(String(employeeId))) values.push(...employeeMap.byId.get(String(employeeId)));
  const codeToken = normalizeToken(employeeCode);
  if (codeToken && employeeMap.byCode.has(codeToken)) values.push(...employeeMap.byCode.get(codeToken));
  const nameToken = normalizeToken(employeeName);
  if (nameToken && employeeMap.byName.has(nameToken)) values.push(...employeeMap.byName.get(nameToken));

  return values;
}

export async function filterRowsByDepartmentAccess(req, entityId, rows) {
  const scope = await getPayrollDepartmentScope(req, entityId);
  if (!scope.restricted) return rows;
  if (!scope.tokens?.size) return [];

  const employeeMap = await loadEmployeeDepartmentMap(entityId);
  return rows.filter((row) => rowDepartmentValues(row, employeeMap).some((value) => scope.tokens.has(normalizeToken(value))));
}

export async function filterRowsByPayrollEmployeeAccess(req, entityId, rows) {
  const context = req.payrollAccess || await getPayrollAccessContext(req, entityId);
  if (!context.tracked || isPayrollAdminContext(context)) return rows;
  if (!context.employee) return [];
  return rows.filter((row) => payrollRowMatchesEmployee(row, context.employee));
}

export async function applyPayrollEmployeeToPayload(req, entityId, payload = {}) {
  const context = req.payrollAccess || await getPayrollAccessContext(req, entityId);
  if (!context.tracked || isPayrollAdminContext(context)) return { payload, error: null };
  if (!context.employee) {
    return { payload, error: "No employee record is mapped to this user. Please contact Payroll Admin." };
  }

  payload.employee_id = context.employee.id;
  payload.employee_code = context.employee.employeeCode;
  payload.employee_name = context.employee.employeeName;
  payload.department = context.employee.department;
  payload.designation = context.employee.designation;
  payload.reporting_manager = context.employee.reportingManager;
  payload.reporting_to = payload.reporting_to || context.employee.reportingManager || context.employee.reportingManagerId || null;
  payload.email = context.employee.workEmail || context.email;
  payload.employee_email = context.employee.workEmail || context.employee.personalEmail || context.email;
  return { payload, error: null };
}

export async function payloadMatchesDepartmentAccess(req, entityId, payload = {}) {
  const scope = await getPayrollDepartmentScope(req, entityId);
  if (!scope.restricted) return true;
  if (!scope.tokens?.size) return false;

  const employeeMap = await loadEmployeeDepartmentMap(entityId);
  const values = rowDepartmentValues({ payload }, employeeMap);
  return values.some((value) => scope.tokens.has(normalizeToken(value)));
}
