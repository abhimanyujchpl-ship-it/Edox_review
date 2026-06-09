import api from "../../../lib/api";

export type PayrollRoleCategory = "admin" | "approver" | "user" | "unmapped";

export type PayrollAccessPermissions = {
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
  can_export: boolean;
  can_manage: boolean;
  can_self_service: boolean;
};

export type PayrollAccessContextData = {
  user_id: number | null;
  username: string | null;
  email: string | null;
  role_category: PayrollRoleCategory;
  payroll_role: string | null;
  employee_id: number | null;
  employee_code: string | null;
  employee_name: string | null;
  department_id: number | null;
  designation_id: number | null;
  reporting_manager_id: number | null;
  allowed_permissions: PayrollAccessPermissions;
  is_payroll_admin: boolean;
  is_payroll_user: boolean;
  permissions: PayrollAccessPermissions;
  employee: {
    id: number;
    employeeCode: string | null;
    employeeName: string | null;
    department: string | null;
    designation: string | null;
    reportingManager?: string | null;
    reportingManagerId?: number | null;
    workEmail: string | null;
    personalEmail: string | null;
  } | null;
  user: {
    id: number;
    user_name: string | null;
    email: string | null;
    status: string | null;
  } | null;
};

type PayrollAccessEnvelope = {
  success: boolean;
  data: PayrollAccessContextData;
};

export async function fetchPayrollAccessContext(entityId: number): Promise<PayrollAccessContextData> {
  const response = await api.get<PayrollAccessEnvelope>("/payroll/access-context", {
    params: { entity_id: entityId },
  });
  return response.data.data;
}
