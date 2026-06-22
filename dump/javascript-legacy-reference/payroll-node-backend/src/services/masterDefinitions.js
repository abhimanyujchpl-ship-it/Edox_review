export const BUSINESS_SETTINGS_MASTER_DEFINITIONS = [
  {
    route: "/compliance-details",
    masterType: "compliance_details",
    label: "Compliance Details",
    singleton: true,
    nameField: "state_applicability",
    codeField: null,
    requiredFields: ["state_applicability"]
  },
  {
    route: "/organization-units",
    masterType: "organization_unit",
    label: "Organization Unit",
    nameField: "unit_name",
    codeField: "unit_code",
    requiredFields: ["unit_type", "unit_name", "unit_code"]
  },
  {
    route: "/users",
    masterType: "payroll_user",
    label: "Payroll User",
    nameField: "user_name",
    codeField: "email",
    requiredFields: ["linked_employee_id", "user_name", "email", "payroll_role", "entity_access", "department_access", "status"]
  },
  {
    route: "/roles",
    masterType: "payroll_role",
    label: "Payroll Role",
    nameField: "role_name",
    codeField: "role_code",
    requiredFields: ["role_name", "role_code"],
    defaultRecords: [
      { role_name: "Payroll Admin", role_code: "PAY_ADMIN", view_payroll: true, edit_masters: true, approve_requests: true, process_payroll: true, view_reports: true, manage_settings: true },
      { role_name: "Payroll User", role_code: "PAY_USER", view_payroll: true, edit_masters: false, approve_requests: false, process_payroll: false, view_reports: false, manage_settings: false },
      { role_name: "Payroll Approver", role_code: "PAY_APPROVER", view_payroll: true, edit_masters: false, approve_requests: true, process_payroll: false, view_reports: false, manage_settings: false },
      { role_name: "Payroll Manager", role_code: "PAY_MANAGER", view_payroll: true, edit_masters: false, approve_requests: true, process_payroll: false, view_reports: true, manage_settings: false }
    ]
  },
  {
    route: "/departments",
    masterType: "payroll_department",
    label: "Payroll Department",
    nameField: "department_name",
    codeField: "department_code",
    requiredFields: ["department_name", "department_code"]
  },
  {
    route: "/designations",
    masterType: "payroll_designation",
    label: "Payroll Designation",
    nameField: "designation_name",
    codeField: "designation_code",
    requiredFields: ["designation_name", "designation_code", "department_mapping", "grade_level"]
  },
  {
    route: "/function-roles",
    masterType: "payroll_function_role",
    label: "Payroll Function Role",
    nameField: "function_role_name",
    codeField: "function_role_code",
    requiredFields: ["function_role_name", "function_role_code"]
  }
];

export const EMPLOYEE_MANAGEMENT_MASTER_DEFINITIONS = [
  {
    route: "/employees",
    masterType: "employee",
    label: "Employee",
    nameField: "display_name",
    codeField: "employee_code",
    requiredFields: ["employee_code", "first_name", "last_name", "display_name", "date_of_joining", "employment_type", "employee_category", "employee_status"]
  },
  {
    route: "/tds",
    masterType: "employee_tds",
    label: "Employee TDS Profile",
    nameField: "employee_name",
    codeField: "tds_profile_code",
    requiredFields: ["tds_profile_code", "employee_name", "tax_regime", "declaration_year"]
  },
  {
    route: "/asset-master",
    masterType: "employee_asset_master",
    label: "Asset Master",
    nameField: "asset_name",
    codeField: "asset_code",
    requiredFields: ["asset_name", "asset_code", "asset_category"]
  },
  {
    route: "/document-master",
    masterType: "employee_document_master",
    label: "Document Master",
    nameField: "document_name",
    codeField: "document_code",
    requiredFields: ["document_name", "document_code"]
  },
  {
    route: "/policies",
    masterType: "employee_policy",
    label: "Policy",
    nameField: "policy_name",
    codeField: "policy_code",
    requiredFields: ["policy_name", "policy_code", "policy_type", "effective_from"]
  }
];

export const LEAVE_MANAGEMENT_MASTER_DEFINITIONS = [
  {
    route: "/leave-templates",
    masterType: "leave_template",
    label: "Leave Template",
    nameField: "template_name",
    codeField: "template_code",
    requiredFields: ["template_name", "template_code", "leave_year_type"]
  },
  {
    route: "/general-settings",
    masterType: "leave_general_settings",
    label: "Leave General Settings",
    singleton: true,
    nameField: "settings_name",
    codeField: null,
    requiredFields: ["settings_name"]
  },
  {
    route: "/holiday-settings",
    masterType: "holiday",
    label: "Holiday",
    nameField: "holiday_name",
    codeField: "holiday_code",
    requiredFields: ["holiday_name", "holiday_code", "holiday_date", "holiday_type"]
  },
  {
    route: "/leave-types",
    masterType: "leave_type",
    label: "Leave Type",
    nameField: "leave_type_name",
    codeField: "leave_type_code",
    requiredFields: ["leave_type_name", "leave_type_code", "paid_unpaid"]
  },
  {
    route: "/weekly-off-rules",
    masterType: "weekly_off_rule",
    label: "Weekly Off Rule",
    nameField: "rule_name",
    codeField: "rule_code",
    requiredFields: ["rule_name", "rule_code"],
    defaultRecords: [
      { rule_name: "Saturday & Sunday", rule_code: "SAT_SUN", description: "Weekly off on Saturday and Sunday." },
      { rule_name: "Sunday Only", rule_code: "SUN_ONLY", description: "Weekly off on Sunday only." },
      { rule_name: "Friday & Saturday", rule_code: "FRI_SAT", description: "Weekly off on Friday and Saturday." },
      { rule_name: "Rotational Shift", rule_code: "ROTATIONAL", description: "Weekly off changes based on roster or shift rotation." },
      { rule_name: "Alternate Saturdays", rule_code: "ALT_SAT", description: "Weekly off on Sunday and alternate Saturdays." },
      { rule_name: "No Fixed Weekly Off", rule_code: "NO_FIXED", description: "No fixed weekly off rule." }
    ]
  },
  {
    route: "/employee-categories",
    masterType: "employee_category",
    label: "Employee Category",
    nameField: "category_name",
    codeField: "category_code",
    requiredFields: ["category_name", "category_code"],
    defaultRecords: [
      { category_name: "Permanent Employee", category_code: "PERMANENT_EMPLOYEE", description: "Permanent employees." },
      { category_name: "Contract Employee", category_code: "CONTRACT_EMPLOYEE", description: "Contract employees." },
      { category_name: "Consultant", category_code: "CONSULTANT", description: "Consultants." },
      { category_name: "Intern", category_code: "INTERN", description: "Interns." },
      { category_name: "Trainee", category_code: "TRAINEE", description: "Trainees." },
      { category_name: "Worker", category_code: "WORKER", description: "Workers." }
    ]
  },
  {
    route: "/states",
    masterType: "state_master",
    label: "State",
    nameField: "state_name",
    codeField: "state_code",
    requiredFields: ["state_name", "state_code"],
    defaultRecords: [
      { state_name: "Karnataka", state_code: "KA", description: "Karnataka" },
      { state_name: "Tamil Nadu", state_code: "TN", description: "Tamil Nadu" },
      { state_name: "Maharashtra", state_code: "MH", description: "Maharashtra" },
      { state_name: "Telangana", state_code: "TS", description: "Telangana" },
      { state_name: "Kerala", state_code: "KL", description: "Kerala" },
      { state_name: "Andhra Pradesh", state_code: "AP", description: "Andhra Pradesh" }
    ]
  }
];

export const ATTENDANCE_MANAGEMENT_MASTER_DEFINITIONS = [
  {
    route: "/devices",
    masterType: "attendance_device",
    label: "Attendance Device",
    nameField: "device_name",
    codeField: "device_code",
    requiredFields: ["device_name", "device_code", "device_type", "status"]
  },
  {
    route: "/general-settings",
    masterType: "attendance_general_settings",
    label: "Attendance General Settings",
    singleton: true,
    nameField: "settings_name",
    codeField: null,
    requiredFields: ["settings_name"]
  },
  {
    route: "/shifts",
    masterType: "attendance_shift",
    label: "Shift",
    nameField: "shift_name",
    codeField: "shift_code",
    requiredFields: ["shift_name", "shift_code", "start_time", "end_time"]
  },
  {
    route: "/employee-shift-mappings",
    masterType: "employee_shift_mapping",
    label: "Employee Shift Mapping",
    nameField: "employee_name",
    codeField: "mapping_code",
    requiredFields: ["mapping_code", "employee_name", "shift", "effective_from"]
  },
  {
    route: "/user-shift-specific-settings",
    masterType: "user_shift_specific_settings",
    label: "User Shift Specific Settings",
    nameField: "employee_name",
    codeField: "settings_code",
    requiredFields: ["settings_code", "employee_name", "effective_from"]
  },
  {
    route: "/geofence-settings",
    masterType: "geofence_setting",
    label: "Geofence Setting",
    nameField: "location_name",
    codeField: "location_code",
    requiredFields: ["location_name", "location_code", "latitude", "longitude", "radius_meters"]
  },
  {
    route: "/ot-rules",
    masterType: "ot_rule",
    label: "OT Rule",
    nameField: "ot_rule_name",
    codeField: "ot_rule_code",
    requiredFields: ["ot_rule_name", "ot_rule_code", "ot_applicable_after_hours", "ot_multiplier"]
  },
  {
    route: "/rosters",
    masterType: "roster",
    label: "Roster",
    nameField: "roster_name",
    codeField: "roster_code",
    requiredFields: ["roster_name", "roster_code", "employee_group", "shift", "from_date", "to_date"]
  },
  {
    route: "/attendance-color-settings",
    masterType: "attendance_color_setting",
    label: "Attendance Color Setting",
    nameField: "status_name",
    codeField: "status_code",
    requiredFields: ["status_name", "status_code", "color_value"]
  }
];
