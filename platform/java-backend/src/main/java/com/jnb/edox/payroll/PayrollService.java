package com.jnb.edox.payroll;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.platform.CorePlatformService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class PayrollService {

    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };
    private static final ZoneId INDIA_ZONE = ZoneId.of("Asia/Kolkata");
    private static final Set<String> PAYMENT_STATUS_VALUES = Set.of("pending", "processed", "failed", "hold");
    private static final List<String> MENU_ITEMS = List.of(
            "Onboarding Assistant",
            "Dashboard",
            "Employee Management",
            "Attendance Management",
            "Approvals",
            "Payouts",
            "Leave Management",
            "Broadcast",
            "Business Settings",
            "Reports",
            "Help & Support"
    );
    private static final List<String> COMPANY_FIELDS = List.of(
            "company_name", "payroll_display_name", "legal_name", "company_code", "company_type",
            "date_of_incorporation", "payroll_start_month", "address_line_1", "address_line_2",
            "city", "state", "country", "pin_code", "contact_person", "contact_email", "contact_mobile",
            "alternate_email", "website", "pan", "tan", "gstin", "cin_or_llpin", "pf_establishment_code",
            "esic_employer_code", "professional_tax_registration_number", "labour_welfare_fund_registration_number",
            "logo_url", "payslip_footer_text", "authorized_signatory_name", "authorized_signatory_designation",
            "is_active"
    );
    private static final List<String> PAYOUT_FIELDS = List.of(
            "configuration_name", "payroll_frequency", "effective_from_month", "effective_to_month", "is_default",
            "is_active", "payroll_cycle_type", "cycle_start_day", "cycle_end_day", "payout_month",
            "payout_date_type", "fixed_payout_day", "missing_day_handling", "weekend_holiday_adjustment",
            "holiday_calendar_source", "attendance_cutoff_type", "attendance_cutoff_day",
            "leave_approval_cutoff_type", "leave_approval_cutoff_day", "reimbursement_cutoff_type",
            "reimbursement_cutoff_day", "variable_pay_cutoff_type", "variable_pay_cutoff_day",
            "payroll_approval_deadline_type", "payroll_approval_deadline_day", "auto_release_payslip",
            "payslip_release_timing", "release_days_after_payout", "send_payslip_email_notification",
            "send_employee_app_notification", "allow_salary_hold", "allow_payroll_reopen_after_lock",
            "auto_lock_payroll_after_payout", "lock_after_days", "require_approval_before_payout",
            "approval_levels", "enable_payroll_reminders", "reminder_days_before_payout",
            "reminder_recipients", "reminder_message"
    );
    private static final List<String> SALARY_STRUCTURE_FIELDS = List.of(
            "structure_name", "structure_code", "description", "employee_category", "salary_frequency",
            "salary_input_basis", "fixed_monthly_salary", "annual_ctc_reference", "payable_days_basis",
            "default_monthly_days", "round_off_rule", "decimal_precision", "effective_from_month",
            "effective_to_month", "is_default", "is_active", "show_ctc_in_payslip",
            "show_employer_contributions_in_payslip", "show_ytd_values_in_payslip",
            "show_leave_balance_in_payslip", "show_attendance_days_in_payslip", "payslip_component_grouping"
    );
    private static final List<String> SALARY_COMPONENT_FIELDS = List.of(
            "component_name", "component_code", "component_type", "calculation_method", "calculation_value",
            "statutory_mapping", "taxable", "included_in_gross", "included_in_ctc", "affect_pf_wages",
            "affect_esi_wages", "deduct_from_net_pay", "show_in_payslip", "display_order", "is_active"
    );
    private static final List<String> STATUTORY_FIELDS = List.of(
            "pf_applicable", "existing_pf_member", "pf_wage_limit", "pf_deduct_on", "pf_employee_rate",
            "pf_employer_rate", "esi_applicable", "esi_wage_limit", "esi_disabled_wage_limit",
            "esi_employee_rate", "esi_employer_rate", "esi_continue_until_period_end", "pt_applicable",
            "pt_work_state", "pt_salary_slab", "pt_deduction_amount", "tds_applicable", "tds_pan_available",
            "tds_tax_regime", "tds_annual_salary_estimate", "tds_previous_employer_income",
            "tds_previous_tax_paid", "tds_monthly_override"
    );
    private static final List<String> ASSIGNMENT_FIELDS = List.of(
            "employee_id", "employee_code", "employee_name", "department_id", "department_name",
            "designation_id", "designation_name", "salary_structure_id", "salary_structure_name",
            "fixed_monthly_salary", "annual_ctc", "pf_applicable", "existing_pf_member", "pf_deduct_on",
            "esi_applicable", "disabled_employee", "pt_applicable", "work_state", "tds_applicable",
            "tax_regime", "pan_available", "ot_applicable", "payroll_start_month", "effective_from",
            "effective_to", "status"
    );
    private static final Set<String> PAYROLL_DATE_FIELDS = Set.of(
            "operation_date", "attendance_date", "check_date", "claim_date", "punch_date", "worked_date",
            "from_date", "to_date", "requested_date", "payment_date", "effective_from", "effective_to"
    );
    private static final List<String> MONTHLY_PROCESSING_UPDATE_FIELDS = List.of(
            "employee_code", "employee_name", "department_id", "department_name", "designation_id", "designation_name",
            "salary_structure_id", "salary_structure_name", "employee_category", "calendar_days", "working_days",
            "present_days", "half_day_count", "leave_days", "paid_leave_days", "unpaid_leave_days", "lop_days",
            "holiday_days", "week_off_days", "absent_days", "missed_punch_days", "not_recorded_days", "payable_days",
            "ot_hours", "fixed_monthly_salary", "gross_salary", "basic", "basic_da", "hra", "medical_allowance",
            "travel_allowance", "conveyance", "special_allowance", "bonus_incentive", "ot_amount", "gross_earnings",
            "worked_days", "basic_da_earned", "basic_da_for_pf", "per_day_salary", "gross_earned", "lop_deduction",
            "pf_employee", "pf_employer", "employee_pf", "employer_pf", "esi_employee", "esi_employer",
            "professional_tax", "tds", "food_other_deduction", "advance_deduction", "loan_recovery",
            "other_deduction", "total_deductions", "payable_after_deduction", "total_earnings", "net_payable",
            "payment_status", "processing_status", "lop_calculation_basis", "remarks"
    );
    private static final List<String> MONTHLY_PROCESSING_WRITE_FIELDS = List.of(
            "entity_id", "payroll_month", "employee_id",
            "employee_code", "employee_name", "department_id", "department_name", "designation_id", "designation_name",
            "salary_structure_id", "salary_structure_name", "employee_category", "calendar_days", "working_days",
            "present_days", "half_day_count", "leave_days", "paid_leave_days", "unpaid_leave_days", "lop_days",
            "holiday_days", "week_off_days", "absent_days", "missed_punch_days", "not_recorded_days", "payable_days",
            "ot_hours", "fixed_monthly_salary", "gross_salary", "basic", "basic_da", "hra", "medical_allowance",
            "travel_allowance", "conveyance", "special_allowance", "bonus_incentive", "ot_amount", "gross_earnings",
            "worked_days", "basic_da_earned", "basic_da_for_pf", "per_day_salary", "gross_earned", "lop_deduction",
            "pf_employee", "pf_employer", "employee_pf", "employer_pf", "esi_employee", "esi_employer",
            "professional_tax", "tds", "food_other_deduction", "advance_deduction", "loan_recovery",
            "other_deduction", "total_deductions", "payable_after_deduction", "total_earnings", "net_payable",
            "payment_status", "processing_status", "lop_calculation_basis", "remarks", "payload"
    );

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final Map<String, Map<String, MasterDefinition>> masterDefinitions = buildMasterDefinitions();

    public PayrollService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public Map<String, String> health() {
        return Map.of("module", "Payroll", "status", "ready", "backend", "platform");
    }

    public Map<String, Object> menu() {
        return map("module", "Payroll", "primary", MENU_ITEMS);
    }

    public Map<String, Object> overview(Authentication authentication, Long entityId) {
        corePlatformService.requireAuthenticated(authentication);
        return map(
                "entity_id", entityId,
                "module", "Payroll",
                "status", "shell_ready",
                "message", "Payroll module shell is ready in Java. Business logic is moving phase by phase."
        );
    }

    public List<Map<String, Object>> entities(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long workspaceId = workspaceId(authentication, workspaceHint);
        if (!hasEffectivePayrollModule(user)) {
            return List.of();
        }
        try {
            List<Map<String, Object>> companies = jdbc().queryForList("""
                    SELECT id, display_name, tally_company_name, is_active, workspace_id, group_id, entity_code
                    FROM companies
                    WHERE workspace_id = ?
                    ORDER BY lower(display_name), id
                    """, workspaceId);
            boolean unrestrictedPayrollAdmin = user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role());
            List<Map<String, Object>> payrollUsers = unrestrictedPayrollAdmin ? List.of() : activePayrollUserRows(user.email());
            Set<Long> allowed = unrestrictedPayrollAdmin ? Set.of() : allowedEntityIds(payrollUsers);
            BusinessAssignmentScope assignmentScope = businessAssignmentScope(user, workspaceId);
            boolean allowAll = unrestrictedPayrollAdmin || payrollUsers.isEmpty() || allowed.isEmpty();
            return rowPayloads(companies.stream()
                    .filter(row -> {
                        Long companyId = asLong(row.get("id"));
                        return companyId != null
                                && (allowAll || allowed.contains(companyId))
                                && businessAssignmentAllowsCompany(assignmentScope, row);
                    })
                    .toList());
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> accessContext(Authentication authentication, Long entityId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requireEntityId(entityId);
        try {
            ensureEntityExists(normalizedEntityId);
            Map<String, Object> context = payrollAccessContext(user, normalizedEntityId);
            if (!Boolean.TRUE.equals(context.get("tracked"))) {
                throw new ApiException(HttpStatus.FORBIDDEN, "You do not have permission to access this payroll resource.");
            }
            return envelope(serializeAccessContext(context));
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> leaveApprovers(Authentication authentication, Long entityId) {
        requirePayrollAccess(authentication, entityId);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT id, record_code, display_name, payload, is_active
                    FROM payroll_master_records
                    WHERE entity_id = ?
                      AND master_type = 'payroll_user'
                      AND deleted_at IS NULL
                      AND is_active IS TRUE
                    ORDER BY display_name ASC, id ASC
                    """, entityId);
            List<Map<String, Object>> approvers = new ArrayList<>();
            for (Map<String, Object> row : rows) {
                Map<String, Object> payload = jsonMap(row.get("payload"));
                String role = clean(first(payload, "payroll_role", "role"));
                if (!isApproverRole(role) || inactiveStatus(payload.get("status"))) {
                    continue;
                }
                String name = clean(first(payload, "user_name", "username", "name"));
                approvers.add(map(
                        "id", row.get("id"),
                        "record_code", row.get("record_code"),
                        "display_name", name.isBlank() ? row.get("display_name") : name,
                        "is_active", row.get("is_active"),
                        "payload", map("user_name", name, "email", clean(payload.get("email")), "payroll_role", role)
                ));
            }
            return envelope(approvers);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> dashboard(Authentication authentication, Long entityId, String month) {
        requirePayrollAccess(authentication, entityId);
        String payrollMonth = clean(month).isBlank() ? currentMonth() : clean(month);
        try {
            Map<String, Object> cards = map(
                    "employees", count("payroll_master_records", "entity_id = ? AND master_type = 'employee' AND deleted_at IS NULL", entityId),
                    "active_employees", count("payroll_master_records", "entity_id = ? AND master_type = 'employee' AND is_active IS TRUE AND deleted_at IS NULL", entityId),
                    "salary_structures", count("payroll_salary_structures", "entity_id = ? AND deleted_at IS NULL", entityId),
                    "salary_assignments", count("payroll_employee_salary_assignments", "entity_id = ? AND deleted_at IS NULL", entityId),
                    "monthly_rows", count("payroll_monthly_processing", "entity_id = ? AND payroll_month = ?", entityId, payrollMonth)
            );
            return envelope(map(
                    "payroll_month", payrollMonth,
                    "cards", cards,
                    "charts", map(
                            "headcount", List.of(map("label", "Active", "value", cards.get("active_employees"))),
                            "processing", List.of(map("label", "Rows", "value", cards.get("monthly_rows")))
                    )
            ));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> onboardingStatus(Authentication authentication, Long entityId) {
        requirePayrollAccess(authentication, entityId);
        try {
            List<Map<String, Object>> items = List.of(
                    onboardingItem("company_details", "Company Details", "/module/payroll/business-settings/company-details",
                            exists("SELECT 1 FROM payroll_company_details WHERE entity_id = ? AND setup_status = 'completed' LIMIT 1", entityId)),
                    onboardingItem("payout_date", "Payout Date", "/module/payroll/business-settings/payout-date",
                            exists("SELECT 1 FROM payroll_payout_settings WHERE entity_id = ? AND setup_status = 'completed' LIMIT 1", entityId)),
                    onboardingItem("salary_structure", "Salary Structure", "/module/payroll/business-settings/salary-structure",
                            exists("SELECT 1 FROM payroll_salary_structures WHERE entity_id = ? AND setup_status = 'completed' AND deleted_at IS NULL LIMIT 1", entityId)),
                    onboardingItem("employees", "Employees", "/module/payroll/employee-management/employees",
                            exists("SELECT 1 FROM payroll_master_records WHERE entity_id = ? AND master_type = 'employee' AND deleted_at IS NULL LIMIT 1", entityId)),
                    onboardingItem("payroll_roles", "Payroll Roles", "/module/payroll/business-settings/user-management/roles",
                            exists("SELECT 1 FROM payroll_master_records WHERE entity_id = ? AND master_type = 'payroll_role' AND deleted_at IS NULL LIMIT 1", entityId))
            );
            long completed = items.stream().filter(item -> Boolean.TRUE.equals(item.get("completed"))).count();
            return envelope(map(
                    "items", items,
                    "completed", completed,
                    "total", items.size(),
                    "percentage", items.isEmpty() ? 0 : Math.round((completed * 100.0) / items.size())
            ));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> companyDetails(Authentication authentication, Long entityId) {
        requirePayrollAdmin(authentication, entityId);
        return singletonByEntity("payroll_company_details", entityId, "Company details not configured for this entity.");
    }

    public Map<String, Object> saveCompanyDetails(Authentication authentication, Map<String, Object> payload, Long recordId) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        return saveSingleton(authentication, "payroll_company_details", COMPANY_FIELDS, payload, recordId, entityId, "Company details saved successfully.");
    }

    public Map<String, Object> payoutDate(Authentication authentication, Long entityId) {
        requirePayrollAdmin(authentication, entityId);
        return singletonByEntity("payroll_payout_settings", entityId, "Payout date settings are not configured for this entity.");
    }

    public Map<String, Object> savePayoutDate(Authentication authentication, Map<String, Object> payload, Long recordId) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        return saveSingleton(authentication, "payroll_payout_settings", PAYOUT_FIELDS, payload, recordId, entityId, "Payout date settings saved successfully.");
    }

    public Map<String, Object> listMasterRecords(Authentication authentication, String group, String route, Long entityId) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        MasterDefinition definition = masterDefinition(group, route);
        ensureDefaultRecords(definition, normalizedEntityId);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_master_records
                    WHERE entity_id = ?
                      AND master_type = ?
                      AND deleted_at IS NULL
                    ORDER BY is_active DESC, updated_at DESC, id DESC
                    """, normalizedEntityId, definition.masterType());
            return envelope(rowPayloads(rows));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getMasterRecord(Authentication authentication, String group, String route, Long entityId, Long recordId) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        MasterDefinition definition = masterDefinition(group, route);
        return envelope(masterRecord(definition, normalizedEntityId, recordId));
    }

    public Map<String, Object> saveMasterRecord(Authentication authentication, String group, String route, Map<String, Object> payload, Long recordId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        MasterDefinition definition = masterDefinition(group, route);
        Map<String, Object> masterPayload = sanitizedPayload(payload);
        String recordCode = clean(masterPayload.get(definition.codeField()));
        String displayName = clean(masterPayload.get(definition.nameField()));
        String setupStatus = completedMode(payload) && requiredFieldsPresent(definition, masterPayload) ? "completed" : "draft";
        boolean active = asBoolean(payload.get("is_active"), true);
        try {
            Long targetId = recordId;
            if (targetId == null && definition.singleton()) {
                List<Long> existing = jdbc().queryForList("""
                        SELECT id
                        FROM payroll_master_records
                        WHERE entity_id = ? AND master_type = ? AND deleted_at IS NULL
                        ORDER BY id ASC
                        LIMIT 1
                        """, Long.class, entityId, definition.masterType());
                if (!existing.isEmpty()) {
                    targetId = existing.get(0);
                }
            }
            Long savedId;
            if (targetId == null) {
                savedId = jdbc().queryForObject("""
                        INSERT INTO payroll_master_records (
                            entity_id, master_type, record_code, display_name, payload, setup_status,
                            is_active, created_by, updated_by, created_at, updated_at
                        )
                        VALUES (?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, ?, now(), now())
                        RETURNING id
                        """, Long.class, entityId, definition.masterType(), blankToNull(recordCode), blankToNull(displayName),
                        json(masterPayload), setupStatus, active, user.id(), user.id());
            } else {
                jdbc().update("""
                        UPDATE payroll_master_records
                        SET record_code = ?, display_name = ?, payload = CAST(? AS jsonb), setup_status = ?,
                            is_active = ?, updated_by = ?, updated_at = now()
                        WHERE id = ? AND entity_id = ? AND master_type = ? AND deleted_at IS NULL
                        """, blankToNull(recordCode), blankToNull(displayName), json(masterPayload), setupStatus, active,
                        user.id(), targetId, entityId, definition.masterType());
                savedId = targetId;
            }
            return map("success", true, "data", masterRecord(definition, entityId, Objects.requireNonNull(savedId)),
                    "message", definition.label() + " saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateMasterStatus(Authentication authentication, String group, String route, Long recordId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        MasterDefinition definition = masterDefinition(group, route);
        try {
            jdbc().update("""
                    UPDATE payroll_master_records
                    SET is_active = ?, updated_by = ?, updated_at = now()
                    WHERE id = ? AND entity_id = ? AND master_type = ? AND deleted_at IS NULL
                    """, asBoolean(payload.get("is_active"), true), user.id(), recordId, entityId, definition.masterType());
            return map("success", true, "data", masterRecord(definition, entityId, recordId), "message", definition.label() + " status updated successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteMasterRecord(Authentication authentication, String group, String route, Long entityId, Long recordId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        MasterDefinition definition = masterDefinition(group, route);
        masterRecord(definition, normalizedEntityId, recordId);
        try {
            jdbc().update("""
                    UPDATE payroll_master_records
                    SET deleted_at = now(), is_active = FALSE, updated_by = ?, updated_at = now()
                    WHERE id = ? AND entity_id = ? AND master_type = ?
                    """, user.id(), recordId, normalizedEntityId, definition.masterType());
            return map("success", true, "data", null, "message", definition.label() + " deleted successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listSalaryStructures(Authentication authentication, Long entityId) {
        requirePayrollAdmin(authentication, entityId);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_salary_structures
                    WHERE entity_id = ? AND deleted_at IS NULL
                    ORDER BY is_default DESC, is_active DESC, updated_at DESC, id DESC
                    """, entityId);
            return envelope(rowPayloads(rows));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getSalaryStructure(Authentication authentication, Long entityId, Long recordId) {
        requirePayrollAdmin(authentication, entityId);
        return envelope(salaryStructure(entityId, recordId, true));
    }

    public Map<String, Object> saveSalaryStructure(Authentication authentication, Map<String, Object> payload, Long recordId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        try {
            Long savedId;
            if (recordId == null) {
                savedId = insertSalaryStructure(user, entityId, payload);
            } else {
                updateSalaryStructure(user, entityId, recordId, payload);
                savedId = recordId;
            }
            if (payload.containsKey("components") || payload.containsKey("salary_components")) {
                replaceComponents(entityId, savedId, listOfMaps(first(payload, "components", "salary_components")));
            }
            if (payload.containsKey("statutory_rules") || payload.containsKey("statutoryRules")) {
                saveStatutoryRules(user, entityId, savedId, mapValue(first(payload, "statutory_rules", "statutoryRules")));
            }
            return map("success", true, "data", salaryStructure(entityId, savedId, true), "message", "Salary structure saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> salaryStructurePreview(Authentication authentication, Map<String, Object> payload) {
        corePlatformService.requireAuthenticated(authentication);
        List<Map<String, Object>> components = listOfMaps(first(payload, "components", "salary_components"));
        BigDecimal earnings = BigDecimal.ZERO;
        BigDecimal deductions = BigDecimal.ZERO;
        BigDecimal employer = BigDecimal.ZERO;
        for (Map<String, Object> component : components) {
            BigDecimal value = number(component.get("calculation_value"));
            String type = clean(component.get("component_type")).toLowerCase(Locale.ROOT);
            if ("deduction".equals(type)) {
                deductions = deductions.add(value);
            } else if ("employer_contribution".equals(type)) {
                employer = employer.add(value);
            } else {
                earnings = earnings.add(value);
            }
        }
        BigDecimal net = earnings.subtract(deductions);
        return envelope(map(
                "earnings", earnings,
                "deductions", deductions,
                "employer_contributions", employer,
                "gross_salary", earnings,
                "net_payable", net,
                "components", components
        ));
    }

    public Map<String, Object> salaryStructureExport(Authentication authentication, Long entityId, String scope, Long structureId) {
        requirePayrollAdmin(authentication, entityId);
        List<Map<String, Object>> rows;
        if (structureId != null) {
            rows = List.of(salaryStructure(entityId, structureId, true));
        } else {
            rows = castList(listSalaryStructures(authentication, entityId).get("data"));
        }
        return envelope(map(
                "scope", clean(scope).isBlank() ? "list" : scope,
                "columns", List.of("Structure Code", "Structure Name", "Status", "Default"),
                "rows", rows,
                "generated_at", OffsetDateTime.now(ZoneOffset.UTC).toString()
        ));
    }

    public Map<String, Object> salaryStructureImport(Authentication authentication, Map<String, Object> payload) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        List<Map<String, Object>> rows = listOfMaps(payload.get("rows"));
        boolean commit = asBoolean(payload.get("commit"), false);
        int imported = 0;
        if (commit) {
            for (Map<String, Object> row : rows) {
                Map<String, Object> merged = new LinkedHashMap<>(row);
                merged.put("entity_id", entityId);
                saveSalaryStructure(authentication, merged, null);
                imported++;
            }
        }
        return map("success", true, "data", map(
                "total_rows", rows.size(),
                "valid_rows", rows.size(),
                "error_rows", 0,
                "imported_rows", imported,
                "errors", List.of()
        ));
    }

    public Map<String, Object> addSalaryComponent(Authentication authentication, Long structureId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        salaryStructure(entityId, structureId, false);
        insertComponent(user, entityId, structureId, payload);
        return envelope(salaryStructure(entityId, structureId, true));
    }

    public Map<String, Object> updateSalaryComponent(Authentication authentication, Long structureId, Long componentId, Map<String, Object> payload) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        salaryStructure(entityId, structureId, false);
        updateComponent(entityId, structureId, componentId, payload);
        return envelope(salaryStructure(entityId, structureId, true));
    }

    public Map<String, Object> deleteSalaryComponent(Authentication authentication, Long structureId, Long componentId, Long entityId) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        salaryStructure(normalizedEntityId, structureId, false);
        jdbc().update("DELETE FROM payroll_salary_components WHERE id = ? AND salary_structure_id = ? AND entity_id = ?", componentId, structureId, normalizedEntityId);
        return envelope(salaryStructure(normalizedEntityId, structureId, true));
    }

    public Map<String, Object> duplicateSalaryComponent(Authentication authentication, Long structureId, Long componentId, Long entityId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        Map<String, Object> current = component(normalizedEntityId, structureId, componentId);
        Map<String, Object> copy = new LinkedHashMap<>(current);
        copy.put("component_name", clean(current.get("component_name")) + " Copy");
        copy.put("component_code", clean(current.get("component_code")) + "_COPY");
        insertComponent(user, normalizedEntityId, structureId, copy);
        return envelope(salaryStructure(normalizedEntityId, structureId, true));
    }

    public Map<String, Object> duplicateSalaryStructure(Authentication authentication, Long recordId, Map<String, Object> payload) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        Map<String, Object> current = salaryStructure(entityId, recordId, true);
        Map<String, Object> copy = new LinkedHashMap<>(current);
        copy.remove("id");
        copy.put("structure_name", clean(current.get("structure_name")) + " Copy");
        copy.put("structure_code", clean(current.get("structure_code")) + "_COPY");
        copy.put("is_default", false);
        copy.put("entity_id", entityId);
        return saveSalaryStructure(authentication, copy, null);
    }

    public Map<String, Object> setDefaultSalaryStructure(Authentication authentication, Long recordId, Map<String, Object> payload) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        salaryStructure(entityId, recordId, false);
        jdbc().update("UPDATE payroll_salary_structures SET is_default = FALSE, updated_at = now() WHERE entity_id = ? AND deleted_at IS NULL", entityId);
        jdbc().update("UPDATE payroll_salary_structures SET is_default = TRUE, updated_at = now() WHERE id = ? AND entity_id = ?", recordId, entityId);
        return envelope(salaryStructure(entityId, recordId, true));
    }

    public Map<String, Object> updateSalaryStructureStatus(Authentication authentication, Long recordId, Map<String, Object> payload) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        salaryStructure(entityId, recordId, false);
        jdbc().update("UPDATE payroll_salary_structures SET is_active = ?, updated_at = now() WHERE id = ? AND entity_id = ?",
                asBoolean(payload.get("is_active"), true), recordId, entityId);
        return envelope(salaryStructure(entityId, recordId, true));
    }

    public Map<String, Object> deleteSalaryStructure(Authentication authentication, Long recordId, Long entityId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        salaryStructure(normalizedEntityId, recordId, false);
        jdbc().update("UPDATE payroll_salary_structures SET deleted_at = now(), is_active = FALSE, updated_by = ?, updated_at = now() WHERE id = ? AND entity_id = ?",
                user.id(), recordId, normalizedEntityId);
        return map("success", true, "data", null, "message", "Salary structure deleted successfully.");
    }

    public Map<String, Object> salaryAssignmentOptions(Authentication authentication, Long entityId) {
        requirePayrollAdmin(authentication, entityId);
        try {
            List<Map<String, Object>> employees = jdbc().queryForList("""
                    SELECT id, record_code, display_name, payload, is_active
                    FROM payroll_master_records
                    WHERE entity_id = ? AND master_type = 'employee' AND deleted_at IS NULL
                    ORDER BY display_name ASC, id ASC
                    """, entityId);
            List<Map<String, Object>> structures = jdbc().queryForList("""
                    SELECT id, structure_code, structure_name, fixed_monthly_salary, annual_ctc_reference, is_default
                    FROM payroll_salary_structures
                    WHERE entity_id = ? AND deleted_at IS NULL AND is_active IS TRUE
                    ORDER BY is_default DESC, structure_name ASC, id ASC
                    """, entityId);
            return envelope(map("employees", rowPayloads(employees), "salary_structures", rowPayloads(structures)));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listSalaryAssignments(Authentication authentication, Long entityId) {
        requirePayrollAdmin(authentication, entityId);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_employee_salary_assignments
                    WHERE entity_id = ? AND deleted_at IS NULL
                    ORDER BY updated_at DESC, id DESC
                    """, entityId);
            return envelope(rowPayloads(rows));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getSalaryAssignment(Authentication authentication, Long entityId, Long recordId) {
        requirePayrollAdmin(authentication, entityId);
        return envelope(salaryAssignment(entityId, recordId));
    }

    public Map<String, Object> saveSalaryAssignment(Authentication authentication, Map<String, Object> payload, Long recordId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        try {
            Long savedId;
            if (recordId == null) {
                savedId = insertAssignment(user, entityId, payload);
            } else {
                updateAssignment(user, entityId, recordId, payload);
                savedId = recordId;
            }
            return map("success", true, "data", salaryAssignment(entityId, savedId), "message", "Salary assignment saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteSalaryAssignment(Authentication authentication, Long entityId, Long recordId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        salaryAssignment(normalizedEntityId, recordId);
        jdbc().update("UPDATE payroll_employee_salary_assignments SET deleted_at = now(), status = 'inactive', updated_by = ?, updated_at = now() WHERE id = ? AND entity_id = ?",
                user.id(), recordId, normalizedEntityId);
        return map("success", true, "data", null, "message", "Salary assignment deleted successfully.");
    }

    public Map<String, Object> salaryAssignmentImport(Authentication authentication, Map<String, Object> payload) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        List<Map<String, Object>> rows = listOfMaps(payload.get("rows"));
        boolean commit = asBoolean(payload.get("commit"), false);
        int imported = 0;
        if (commit) {
            for (Map<String, Object> row : rows) {
                Map<String, Object> merged = new LinkedHashMap<>(row);
                merged.put("entity_id", entityId);
                saveSalaryAssignment(authentication, merged, null);
                imported++;
            }
        }
        return map("success", true, "data", map("total_rows", rows.size(), "valid_rows", rows.size(), "error_rows", 0, "imported_rows", imported, "errors", List.of()));
    }

    public Map<String, Object> salaryAssignmentExport(Authentication authentication, Long entityId) {
        return envelope(map(
                "columns", List.of("Employee Code", "Employee Name", "Salary Structure", "Fixed Monthly Salary", "Status"),
                "rows", listSalaryAssignments(authentication, entityId).get("data"),
                "generated_at", OffsetDateTime.now(ZoneOffset.UTC).toString()
        ));
    }

    public Map<String, Object> payrollProcessingSettings(Authentication authentication, Long entityId) {
        requirePayrollAdmin(authentication, entityId);
        MasterDefinition definition = new MasterDefinition("processing-settings", "payroll_processing_settings", "Payroll Processing Settings", "settings_name", null, true, List.of("settings_name"), List.of());
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_master_records
                    WHERE entity_id = ? AND master_type = ? AND record_code = 'DEFAULT' AND deleted_at IS NULL
                    ORDER BY id ASC
                    LIMIT 1
                    """, entityId, definition.masterType());
            if (rows.isEmpty()) {
                return envelope(map("lop_calculation_basis", "calendar_days", "missed_punch_payroll_treatment", "hold"));
            }
            return envelope(jsonMap(rows.get(0).get("payload")));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> savePayrollProcessingSettings(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> body = new LinkedHashMap<>(payload);
        body.put("settings_name", "Default Payroll Processing Settings");
        body.put("record_code", "DEFAULT");
        return saveMasterRecord(authentication, "salary-advice", "processing-settings", body, null);
    }

    public Map<String, Object> listLeaveBalances(Authentication authentication, Long entityId, Long employeeId, Integer year) {
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        List<Object> params = new ArrayList<>(List.of(normalizedEntityId));
        StringBuilder where = new StringBuilder("entity_id = ? AND is_active IS TRUE");
        if (employeeId != null) {
            where.append(" AND employee_id = ?");
            params.add(employeeId);
        }
        if (year != null) {
            where.append(" AND balance_year = ?");
            params.add(year);
        }
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_leave_balances
                    WHERE %s
                    ORDER BY employee_name ASC, leave_type_name ASC, id ASC
                    """.formatted(where), params.toArray());
            return envelope(rowPayloads(rows));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listLeaveLedger(Authentication authentication, Long entityId, Long employeeId, String year) {
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        List<Object> params = new ArrayList<>(List.of(normalizedEntityId));
        StringBuilder where = new StringBuilder("entity_id = ?");
        if (employeeId != null) {
            where.append(" AND employee_id = ?");
            params.add(employeeId);
        }
        if (!clean(year).isBlank()) {
            where.append(" AND to_char(transaction_date, 'YYYY') = ?");
            params.add(clean(year));
        }
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_leave_ledger
                    WHERE %s
                    ORDER BY transaction_date DESC, id DESC
                    """.formatted(where), params.toArray());
            return envelope(rowPayloads(rows));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> leaveDashboard(Authentication authentication, Long entityId, Long employeeId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        String role = clean(payrollAccessContext(user, normalizedEntityId).get("role_category"));
        Map<String, Object> balancesEnvelope = listLeaveBalances(authentication, normalizedEntityId, employeeId, null);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> balances = (List<Map<String, Object>>) balancesEnvelope.getOrDefault("data", List.of());
        try {
            long pendingRequests = count("payroll_leave_applications", "entity_id = ? AND status = 'pending' AND deleted_at IS NULL", normalizedEntityId);
            long approvedRequests = count("payroll_leave_applications", "entity_id = ? AND status = 'approved' AND deleted_at IS NULL", normalizedEntityId);
            long rejectedRequests = count("payroll_leave_applications", "entity_id = ? AND status = 'rejected' AND deleted_at IS NULL", normalizedEntityId);
            long cancelledRequests = count("payroll_leave_applications", "entity_id = ? AND status = 'cancelled' AND deleted_at IS NULL", normalizedEntityId);
            BigDecimal available = balances.stream().map(row -> number(row.get("available_balance"))).reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal pending = balances.stream().map(row -> number(row.get("pending_leave"))).reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal used = balances.stream().map(row -> number(row.get("used_leave"))).reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal lop = balances.stream().map(row -> number(row.get("lop_days"))).reduce(BigDecimal.ZERO, BigDecimal::add);
            return envelope(map(
                    "role", role.isBlank() ? "user" : role,
                    "cards", map(
                            "available_leave", available,
                            "pending_leave", pending,
                            "used_leave", used,
                            "lop_days", lop,
                            "total_leave_requests", pendingRequests + approvedRequests + rejectedRequests + cancelledRequests,
                            "pending_requests", pendingRequests,
                            "approved_requests", approvedRequests,
                            "rejected_requests", rejectedRequests,
                            "cancelled_requests", cancelledRequests
                    ),
                    "balances", balances
            ));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listOperationRecords(Authentication authentication, String key, Long entityId, Map<String, String> filters) {
        OperationDefinition definition = operationDefinition(key);
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        try {
            List<Object> params = new ArrayList<>(List.of(normalizedEntityId));
            StringBuilder where = new StringBuilder("entity_id = ? AND deleted_at IS NULL");
            String month = clean(firstString(filters, "month", "payroll_month"));
            String dateValue = clean(firstString(filters, "date", "operation_date"));
            String status = clean(firstString(filters, "status"));
            if (!month.isBlank()) {
                if (definition.attendanceRecord()) {
                    where.append(" AND left(COALESCE(to_char(attendance_date, 'YYYY-MM-DD'), payload->>'attendance_date', payload->>'check_date', to_char(operation_date, 'YYYY-MM-DD')), 7) = ?");
                } else {
                    where.append(" AND payroll_month = ?");
                }
                params.add(month);
            }
            if (!dateValue.isBlank()) {
                if (definition.attendanceRecord() && dateValue.length() == 7) {
                    where.append(" AND left(COALESCE(to_char(attendance_date, 'YYYY-MM-DD'), payload->>'attendance_date', payload->>'check_date', to_char(operation_date, 'YYYY-MM-DD')), 7) = ?");
                } else if (definition.attendanceRecord()) {
                    where.append(" AND COALESCE(to_char(attendance_date, 'YYYY-MM-DD'), payload->>'attendance_date', payload->>'check_date', to_char(operation_date, 'YYYY-MM-DD')) = ?");
                } else {
                    where.append(" AND operation_date = ?");
                }
                params.add(dateValue);
            }
            if (!status.isBlank()) {
                where.append(" AND lower(status) = lower(?)");
                params.add(status);
            }
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM %s
                    WHERE %s
                    ORDER BY updated_at DESC, id DESC
                    """.formatted(definition.table(), where), params.toArray());
            List<Map<String, Object>> data = rows.stream().map(this::operationPayload).toList();
            Map<String, Object> response = map("success", true, "data", data);
            if (definition.attendanceRecord()) {
                response.put("summary", attendanceSummary(normalizedEntityId, data, dateValue));
            }
            return response;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getOperationRecord(Authentication authentication, String key, Long entityId, Long recordId) {
        OperationDefinition definition = operationDefinition(key);
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        return envelope(operationRow(definition, normalizedEntityId, recordId));
    }

    public Map<String, Object> saveOperationRecord(Authentication authentication, String key, Map<String, Object> payload, Long recordId) {
        OperationDefinition definition = operationDefinition(key);
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAccess(authentication, asLong(payload.get("entity_id")));
        Map<String, Object> workingPayload = new LinkedHashMap<>(payload);
        try {
            recordId = resolveAttendanceDuplicateTarget(definition, entityId, recordId, workingPayload);
            Long savedId;
            if (recordId == null) {
                savedId = insertOperationRecord(definition, user, entityId, workingPayload);
            } else {
                operationRow(definition, entityId, recordId);
                updateOperationRecord(definition, user, entityId, recordId, workingPayload);
                savedId = recordId;
            }
            Map<String, Object> data = operationRow(definition, entityId, Objects.requireNonNull(savedId));
            syncApprovedOperationSideEffects(definition, user, entityId, savedId, data);
            return map("success", true, "data", data, "message", definition.label() + " saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateOperationStatus(Authentication authentication, String key, Long recordId, Map<String, Object> payload) {
        OperationDefinition definition = operationDefinition(key);
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAccess(authentication, asLong(payload.get("entity_id")));
        operationRow(definition, entityId, recordId);
        String status = clean(payload.get("status"));
        if (status.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Status is required.");
        }
        try {
            jdbc().update("""
                    UPDATE %s
                    SET status = ?, payload = payload || CAST(? AS jsonb), updated_by = ?, updated_at = now()
                    WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                    """.formatted(definition.table()), status, json(map("status", status, "remarks", payload.get("remarks"), "approver_remarks", first(payload, "approver_remarks", "remarks"))), user.id(), recordId, entityId);
            Map<String, Object> data = operationRow(definition, entityId, recordId);
            syncApprovedOperationSideEffects(definition, user, entityId, recordId, data);
            return map("success", true, "data", data, "message", definition.label() + " status updated successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteOperationRecord(Authentication authentication, String key, Long entityId, Long recordId) {
        OperationDefinition definition = operationDefinition(key);
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        operationRow(definition, normalizedEntityId, recordId);
        try {
            jdbc().update("""
                    UPDATE %s
                    SET deleted_at = now(), status = 'cancelled', updated_by = ?, updated_at = now()
                    WHERE id = ? AND entity_id = ?
                    """.formatted(definition.table()), user.id(), recordId, normalizedEntityId);
            return map("success", true, "data", null, "message", definition.label() + " deleted successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listAttendanceImportBatches(Authentication authentication, Long entityId, Map<String, String> filters) {
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        try {
            List<Object> params = new ArrayList<>(List.of(normalizedEntityId));
            StringBuilder where = new StringBuilder("entity_id = ? AND deleted_at IS NULL");
            String month = clean(firstString(filters, "month", "payroll_month"));
            String status = clean(firstString(filters, "status"));
            if (!month.isBlank()) {
                where.append(" AND payroll_month = ?");
                params.add(month);
            }
            if (!status.isBlank()) {
                where.append(" AND lower(status) = lower(?)");
                params.add(status);
            }
            return map("success", true, "data", rowPayloads(jdbc().queryForList("""
                    SELECT *
                    FROM payroll_attendance_import_batches
                    WHERE %s
                    ORDER BY updated_at DESC, id DESC
                    """.formatted(where), params.toArray())));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> saveAttendanceImportBatch(Authentication authentication, Map<String, Object> payload, Long recordId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAccess(authentication, asLong(payload.get("entity_id")));
        Map<String, Object> body = sanitizedPayload(payload);
        try {
            Long savedId;
            if (recordId == null) {
                savedId = jdbc().queryForObject("""
                        INSERT INTO payroll_attendance_import_batches (
                          entity_id, batch_name, payroll_month, upload_file_name, total_rows, valid_rows, error_rows,
                          status, payload, created_by, updated_by
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?)
                        RETURNING id
                        """, Long.class, entityId, blankToNull(clean(payload.get("batch_name"))), blankToNull(clean(payload.get("payroll_month"))),
                        blankToNull(clean(payload.get("upload_file_name"))), longOrZero(payload.get("total_rows")), longOrZero(payload.get("valid_rows")),
                        longOrZero(payload.get("error_rows")), defaultText(payload.get("status"), "draft"), json(body), user.id(), user.id());
            } else {
                jdbc().update("""
                        UPDATE payroll_attendance_import_batches
                        SET batch_name = ?, payroll_month = ?, upload_file_name = ?, total_rows = ?, valid_rows = ?,
                            error_rows = ?, status = ?, payload = CAST(? AS jsonb), updated_by = ?, updated_at = now()
                        WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                        """, blankToNull(clean(payload.get("batch_name"))), blankToNull(clean(payload.get("payroll_month"))),
                        blankToNull(clean(payload.get("upload_file_name"))), longOrZero(payload.get("total_rows")), longOrZero(payload.get("valid_rows")),
                        longOrZero(payload.get("error_rows")), defaultText(payload.get("status"), "draft"), json(body), user.id(), recordId, entityId);
                savedId = recordId;
            }
            return map("success", true, "data", rowById("payroll_attendance_import_batches", Objects.requireNonNull(savedId)), "message", "Attendance import batch saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateAttendanceImportBatchStatus(Authentication authentication, Long recordId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAccess(authentication, asLong(payload.get("entity_id")));
        String status = defaultText(payload.get("status"), "draft");
        try {
            jdbc().update("""
                    UPDATE payroll_attendance_import_batches
                    SET status = ?, payload = payload || CAST(? AS jsonb), updated_by = ?, updated_at = now()
                    WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                    """, status, json(map("status", status, "remarks", payload.get("remarks"))), user.id(), recordId, entityId);
            return map("success", true, "data", rowById("payroll_attendance_import_batches", recordId), "message", "Attendance import batch status updated successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> selfCheck(Authentication authentication, Map<String, Object> payload, boolean checkout) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAccess(authentication, asLong(payload.get("entity_id")));
        Map<String, Object> context = payrollAccessContext(user, entityId);
        Map<String, Object> employee = mapValue(context.get("employee"));
        Long employeeId = asLong(first(employee, "id", "employee_id"));
        String employeeCode = clean(first(employee, "employeeCode", "employee_code"));
        String employeeName = clean(first(employee, "employeeName", "employee_name"));
        if (employeeId == null && employeeCode.isBlank() && employeeName.isBlank()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You do not have permission to perform this payroll action.");
        }
        LocalDate today = LocalDate.now(INDIA_ZONE);
        String payrollMonth = today.format(DateTimeFormatter.ofPattern("yyyy-MM"));
        String time = LocalTime.now(INDIA_ZONE).format(DateTimeFormatter.ofPattern("HH:mm:ss"));
        String status = checkout ? "checked_out" : "checked_in";
        String currentStatus = checkout ? "Checked Out" : "Checked In";
        String operationKey = selfCheckOperationKey(employeeId, employeeCode, employeeName, today);
        Map<String, Object> body = map(
                "source", "self_checkin",
                "employee_id", employeeId,
                "employee_code", employeeCode,
                "employee_name", employeeName,
                "department_id", first(employee, "departmentId", "department_id"),
                "designation_id", first(employee, "designationId", "designation_id"),
                "department", first(employee, "department", "department_name"),
                "designation", first(employee, "designation", "designation_name"),
                "payroll_month", payrollMonth,
                "attendance_date", today.toString(),
                "check_date", today.toString(),
                "checkin_key", operationKey,
                "check_time", time,
                "action_type", checkout ? "check_out" : "check_in",
                "current_status", currentStatus,
                "status", status,
                "activity_status", status,
                "attendance_status", status,
                "final_attendance_status", status,
                "location", first(payload, "location", "location_name"),
                "location_placeholder", first(payload, "location", "location_name"),
                "location_address", payload.get("location_address"),
                "latitude", payload.get("latitude"),
                "longitude", payload.get("longitude"),
                "remarks", first(payload, "remark", "remarks")
        );
        body.put(checkout ? "check_out_time" : "check_in_time", time);
        body.put(checkout ? "check_out_location" : "check_in_location", first(payload, "location", "location_name"));
        body.put(checkout ? "check_out_location_address" : "check_in_location_address", payload.get("location_address"));
        body.put(checkout ? "check_out_latitude" : "check_in_latitude", payload.get("latitude"));
        body.put(checkout ? "check_out_longitude" : "check_in_longitude", payload.get("longitude"));
        body.put(checkout ? "check_out_remark" : "check_in_remark", first(payload, "remark", "remarks"));
        try {
            List<Map<String, Object>> existing = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_attendance_records
                    WHERE entity_id = ?
                      AND operation_date = ?
                      AND deleted_at IS NULL
                      AND payload->>'source' = 'self_checkin'
                      AND (
                        (? IS NOT NULL AND employee_id = ?)
                        OR (? <> '' AND upper(coalesce(employee_code, payload->>'employee_code', '')) = upper(?))
                        OR (? <> '' AND lower(coalesce(employee_name, payload->>'employee_name', '')) = lower(?))
                      )
                    ORDER BY id DESC
                    LIMIT 1
                    """, entityId, Date.valueOf(today), employeeId, employeeId, employeeCode, employeeCode, employeeName, employeeName);
            Long recordId;
            if (existing.isEmpty()) {
                if (checkout) {
                    throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Please check in first before check out.");
                }
                Map<String, Object> duplicate = findDuplicateAttendance(entityId, today, body);
                if (!duplicate.isEmpty()) {
                    throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, duplicateAttendanceMessage(body, duplicate));
                }
                Map<String, Object> merged = new LinkedHashMap<>(body);
                merged.put("entity_id", entityId);
                recordId = insertOperationRecord(operationDefinition("attendance/checkins"), user, entityId, merged);
            } else {
                Map<String, Object> existingRow = existing.get(0);
                if (!checkout) {
                    throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Check-in already completed for today.");
                }
                if (selfCheckIsCheckedOut(existingRow)) {
                    throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Check-out already completed for today.");
                }
                recordId = asLong(existingRow.get("id"));
                Map<String, Object> merged = new LinkedHashMap<>(jsonMap(existingRow.get("payload")));
                merged.putAll(body);
                jdbc().update("""
                        UPDATE payroll_attendance_records
                        SET status = ?, check_out_time = COALESCE(?, check_out_time), check_in_time = COALESCE(check_in_time, ?),
                            activity_status = ?, attendance_status = ?, final_attendance_status = ?,
                            payload = CAST(? AS jsonb), updated_by = ?, updated_at = now()
                        WHERE id = ? AND entity_id = ?
                        """, status, time, null, status, status, status, json(merged), user.id(), recordId, entityId);
            }
            return map("success", true, "data", operationRow(operationDefinition("attendance/checkins"), entityId, recordId), "message", checkout ? "Check-out saved successfully." : "Check-in saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Long resolveAttendanceDuplicateTarget(OperationDefinition definition, long entityId, Long recordId, Map<String, Object> payload) {
        if (!definition.attendanceRecord()) {
            return recordId;
        }
        Date operationDate = operationDateFor(definition, payload);
        if (operationDate == null) {
            return recordId;
        }
        Map<String, Object> duplicate = findDuplicateAttendance(entityId, operationDate.toLocalDate(), payload, recordId);
        if (duplicate.isEmpty()) {
            return recordId;
        }
        if (recordId != null) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, duplicateAttendanceMessage(payload, duplicate));
        }
        Map<String, Object> merged = mergeManualAttendancePayload(definition, payload, duplicate);
        payload.clear();
        payload.putAll(merged);
        return asLong(duplicate.get("id"));
    }

    private Map<String, Object> mergeManualAttendancePayload(OperationDefinition definition, Map<String, Object> payload, Map<String, Object> duplicate) {
        Map<String, Object> duplicatePayload = jsonMap(duplicate.get("payload"));
        Map<String, Object> merged = new LinkedHashMap<>(duplicatePayload);
        merged.putAll(payload);
        merged.put("source", clean(payload.get("source")).isBlank() ? "manual_attendance" : payload.get("source"));
        Object existingKey = first(payload, definition.keyField(), "operation_key", "request_code", "record_code");
        if (clean(existingKey).isBlank()) {
            existingKey = first(duplicatePayload, definition.keyField(), "operation_key", "request_code", "record_code");
        }
        if (clean(existingKey).isBlank()) {
            existingKey = duplicate.get("operation_key");
        }
        if (!clean(existingKey).isBlank() && !clean(existingKey).toUpperCase(Locale.ROOT).startsWith("AUTO-ABSENT-")) {
            merged.put(definition.keyField(), existingKey);
        } else {
            merged.remove(definition.keyField());
        }
        if (clean(merged.get("payroll_month")).isBlank()) {
            merged.put("payroll_month", first(duplicate, "payroll_month"));
        }
        return merged;
    }

    private String duplicateAttendanceMessage(Map<String, Object> payload, Map<String, Object> row) {
        String employeeName = defaultText(first(payload, "employee_name", "employeeName", "display_name"), defaultText(row.get("employee_name"), "this employee"));
        Object attendanceDate = first(payload, "attendance_date", "check_date", "date", "operation_date");
        if (attendanceDate == null) {
            attendanceDate = first(row, "attendance_date", "operation_date");
        }
        return "Attendance already exists for " + employeeName + " on " + defaultText(attendanceDate, "this date") + ". Please edit the existing row instead of creating a duplicate.";
    }

    private String selfCheckOperationKey(Long employeeId, String employeeCode, String employeeName, LocalDate attendanceDate) {
        String employeeKey = !clean(employeeCode).isBlank() ? employeeCode : employeeId != null ? String.valueOf(employeeId) : defaultText(employeeName, "EMPLOYEE");
        return "SELF-CHECKIN-" + employeeKey + "-" + attendanceDate;
    }

    private boolean selfCheckIsCheckedOut(Map<String, Object> row) {
        Map<String, Object> payload = jsonMap(row.get("payload"));
        String rowStatus = clean(row.get("status")).toLowerCase(Locale.ROOT).replace(' ', '_');
        String currentStatus = clean(payload.get("current_status")).toLowerCase(Locale.ROOT).replace(' ', '_');
        return "checked_out".equals(rowStatus)
                || !clean(payload.get("check_out_time")).isBlank()
                || "checked_out".equals(currentStatus);
    }

    public Map<String, Object> listSalaryAdvice(Authentication authentication, Long entityId, String month) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        try {
            List<Object> params = new ArrayList<>(List.of(normalizedEntityId));
            StringBuilder where = new StringBuilder("entity_id = ? AND deleted_at IS NULL");
            if (!clean(month).isBlank()) {
                where.append(" AND payroll_month = ?");
                params.add(clean(month));
            }
            List<Map<String, Object>> batches = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_salary_advice_batches
                    WHERE %s
                    ORDER BY updated_at DESC, id DESC
                    """.formatted(where), params.toArray());
            List<Map<String, Object>> serialized = new ArrayList<>();
            for (Map<String, Object> batch : batches) {
                serialized.add(salaryAdviceBatch(normalizedEntityId, asLong(batch.get("id"))));
            }
            return envelope(map("batches", serialized, "active_batch", serialized.isEmpty() ? null : serialized.get(0)));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> generateSalaryAdviceDraft(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        String payrollMonth = defaultText(payload.get("payroll_month"), currentMonth());
        payrollYearMonth(payrollMonth);
        try {
            Long batchId = jdbc().queryForObject("""
                    INSERT INTO payroll_salary_advice_batches (
                      entity_id, payroll_month, department, employee_group, status, payload, created_by, updated_by
                    )
                    VALUES (?, ?, ?, ?, 'draft', CAST(? AS jsonb), ?, ?)
                    RETURNING id
                    """, Long.class, entityId, payrollMonth, blankToNull(clean(payload.get("department"))),
                    blankToNull(clean(payload.get("employee_group"))), json(map("generated_from", "java_payroll_foundation")), user.id(), user.id());
            List<Map<String, Object>> employees = jdbc().queryForList("""
                    SELECT id, record_code, display_name, payload
                    FROM payroll_master_records
                    WHERE entity_id = ? AND master_type = 'employee' AND deleted_at IS NULL AND is_active IS TRUE
                    ORDER BY display_name ASC, id ASC
                    """, entityId);
            for (Map<String, Object> employee : employees) {
                Map<String, Object> employeePayload = jsonMap(employee.get("payload"));
                jdbc().update("""
                        INSERT INTO payroll_salary_advice_lines (
                          batch_id, entity_id, employee_id, employee_code, employee_name, department, designation,
                          pay_days, lop_days, earnings_placeholder, deductions_placeholder, reimbursements,
                          loan_advance_recovery_placeholder, draft_net_payable_placeholder, status, payload
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 'draft_advice', CAST(? AS jsonb))
                        """, batchId, entityId, employee.get("id"), employee.get("record_code"),
                        first(employeePayload, "employee_name", "display_name", "name") == null ? employee.get("display_name") : first(employeePayload, "employee_name", "display_name", "name"),
                        first(employeePayload, "department", "department_name"), first(employeePayload, "designation", "designation_name"), json(employeePayload));
            }
            return map("success", true, "data", salaryAdviceBatch(entityId, Objects.requireNonNull(batchId)), "message", "Salary advice draft generated successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> saveSalaryAdviceDraft(Authentication authentication, Long batchId, Map<String, Object> payload, boolean lock) {
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        salaryAdviceBatch(entityId, batchId);
        try {
            if (payload.containsKey("lines")) {
                for (Map<String, Object> line : listOfMaps(payload.get("lines"))) {
                    saveSalaryAdviceLine(batchId, entityId, line);
                }
            }
            jdbc().update("""
                    UPDATE payroll_salary_advice_batches
                    SET status = ?, updated_at = now()
                    WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                    """, lock ? "locked" : "draft", batchId, entityId);
            return map("success", true, "data", salaryAdviceBatch(entityId, batchId), "message", lock ? "Salary advice draft locked successfully." : "Salary advice draft saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listMonthlyProcessing(Authentication authentication, Long entityId, Map<String, String> filters) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        try {
            List<Object> params = new ArrayList<>(List.of(normalizedEntityId));
            String month = validateRequiredPayrollMonth(firstString(filters, "payroll_month", "month"));
            StringBuilder where = new StringBuilder("entity_id = ? AND payroll_month = ?");
            params.add(month);
            String department = clean(firstString(filters, "department"));
            if (!department.isBlank()) {
                where.append(" AND lower(coalesce(department_name, '')) = lower(?)");
                params.add(department);
            }
            String employeeCategory = clean(firstString(filters, "employee_category"));
            if (!employeeCategory.isBlank()) {
                where.append(" AND lower(coalesce(employee_category, '')) = lower(?)");
                params.add(employeeCategory);
            }
            String paymentStatus = clean(firstString(filters, "payment_status"));
            if (!paymentStatus.isBlank()) {
                validatePaymentStatus(paymentStatus);
                where.append(" AND lower(payment_status) = lower(?)");
                params.add(paymentStatus);
            }
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_monthly_processing
                    WHERE %s
                    ORDER BY employee_name ASC, id ASC
                    """.formatted(where), params.toArray());
            return map("success", true, "data", rowPayloads(rows), "settings", payrollProcessingSettings(authentication, normalizedEntityId).get("data"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getMonthlyProcessingRow(Authentication authentication, Long entityId, Long rowId) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        return envelope(monthlyProcessingRow(normalizedEntityId, rowId));
    }

    public Map<String, Object> generateMonthlyPayroll(Authentication authentication, Map<String, Object> payload, boolean regenerate) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        String payrollMonth = defaultText(payload.get("payroll_month"), currentMonth());
        try {
            Map<String, Object> settings = payrollGenerationSettings(entityId, payload);
            String lopBasis = clean(settings.get("lop_calculation_basis"));
            String missedPunchTreatment = clean(settings.get("missed_punch_payroll_treatment"));
            List<Map<String, Object>> assignments = loadActivePayrollAssignments(
                    entityId,
                    payrollMonth,
                    clean(payload.get("department")),
                    clean(first(payload, "employee_category", "employee_group"))
            );
            Map<Long, List<Map<String, Object>>> componentsByStructure = loadPayrollComponentsByStructure(entityId, assignments.stream().map(row -> asLong(row.get("salary_structure_id"))).toList());
            Map<Long, Map<String, BigDecimal>> recoveryByEmployee = loadPayrollRecoverySummary(entityId, payrollMonth);
            Map<Long, List<Map<String, Object>>> attendanceByEmployee = loadPayrollAttendanceByEmployee(entityId, payrollMonth);
            List<Map<String, Object>> generated = new ArrayList<>();
            int skipped = 0;
            for (Map<String, Object> assignment : assignments) {
                Long employeeId = asLong(assignment.get("employee_id"));
                Long structureId = asLong(assignment.get("salary_structure_id"));
                Map<String, Object> row = buildGeneratedMonthlyProcessingRow(
                        entityId,
                        payrollMonth,
                        assignment,
                        componentsByStructure.getOrDefault(structureId == null ? 0L : structureId, List.of()),
                        recoveryByEmployee.getOrDefault(employeeId == null ? 0L : employeeId, Map.of("advance", BigDecimal.ZERO, "loan", BigDecimal.ZERO)),
                        attendanceByEmployee.getOrDefault(employeeId == null ? 0L : employeeId, List.of()),
                        lopBasis,
                        missedPunchTreatment
                );
                Long rowId = upsertMonthlyProcessingRow(user, row, regenerate);
                if (rowId == null) {
                    skipped++;
                } else {
                    Map<String, Object> saved = monthlyProcessingRow(entityId, rowId);
                    generated.add(saved);
                    insertMonthlyProcessingAudit(user, entityId, payrollMonth, rowId, employeeId, "generate_payroll", saved, "Payroll row generated or regenerated.");
                }
            }
            return map("success", true, "data", map("generated", generated, "skipped_processed", skipped, "total_assignments", assignments.size()),
                    "message", regenerate ? "Payroll regenerated successfully." : "Payroll generated successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateMonthlyProcessingRow(Authentication authentication, Long rowId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        monthlyProcessingRow(entityId, rowId);
        try {
            List<Object> values = new ArrayList<>();
            List<String> assignments = new ArrayList<>();
            for (String field : MONTHLY_PROCESSING_UPDATE_FIELDS) {
                if (!payload.containsKey(field)) {
                    continue;
                }
                assignments.add(field + " = ?");
                values.add(monthlyValue(field, payload.get(field)));
            }
            if (!assignments.isEmpty()) {
                values.add(user.id());
                values.add(rowId);
                values.add(entityId);
                jdbc().update("""
                        UPDATE payroll_monthly_processing
                        SET %s, updated_by = ?, updated_at = now()
                        WHERE id = ? AND entity_id = ?
                        """.formatted(String.join(", ", assignments)), values.toArray());
            }
            recalculateMonthlyRow(entityId, rowId);
            return map("success", true, "data", monthlyProcessingRow(entityId, rowId), "message", "Payroll row updated successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateMonthlyPaymentStatus(Authentication authentication, Long rowId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        monthlyProcessingRow(entityId, rowId);
        try {
            jdbc().update("""
                    UPDATE payroll_monthly_processing
                    SET payment_status = ?, updated_by = ?, updated_at = now()
                    WHERE id = ? AND entity_id = ?
                    """, defaultText(payload.get("payment_status"), "pending"), user.id(), rowId, entityId);
            return map("success", true, "data", monthlyProcessingRow(entityId, rowId), "message", "Payment status updated successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteMonthlyProcessingRow(Authentication authentication, Long entityId, Long rowId) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        monthlyProcessingRow(normalizedEntityId, rowId);
        try {
            jdbc().update("DELETE FROM payroll_monthly_processing WHERE id = ? AND entity_id = ?", rowId, normalizedEntityId);
            return map("success", true, "data", null, "message", "Payroll row deleted successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> importMonthlyProcessing(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        List<Map<String, Object>> rows = listOfMaps(payload.get("rows"));
        boolean commit = asBoolean(payload.get("commit"), false);
        List<Map<String, Object>> imported = new ArrayList<>();
        List<Map<String, Object>> errors = new ArrayList<>();
        if (commit) {
            int rowNumber = 1;
            for (Map<String, Object> row : rows) {
                try {
                    Long id = importMonthlyProcessingRow(user, entityId, row);
                    imported.add(monthlyProcessingRow(entityId, id));
                } catch (RuntimeException exc) {
                    errors.add(map("row_number", rowNumber, "employee_code", clean(row.get("employee_code")), "errors", List.of(exc.getMessage())));
                }
                rowNumber++;
            }
        }
        return map("success", true, "data", map(
                "total_rows", rows.size(),
                "valid_rows", rows.size() - errors.size(),
                "error_rows", errors.size(),
                "row_errors", errors,
                "imported", imported
        ), "message", commit ? "Payroll import completed." : "Payroll import preview completed.");
    }

    public Map<String, Object> exportMonthlyProcessing(Authentication authentication, Long entityId, Map<String, String> filters) {
        return envelope(map(
                "columns", List.of("Employee Code", "Employee Name", "Payroll Month", "Net Payable", "Payment Status"),
                "rows", listMonthlyProcessing(authentication, entityId, filters).get("data")
        ));
    }

    public Map<String, Object> listPayoutBatches(Authentication authentication, Long entityId, String month) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        try {
            List<Object> params = new ArrayList<>(List.of(normalizedEntityId));
            StringBuilder where = new StringBuilder("entity_id = ? AND deleted_at IS NULL");
            if (!clean(month).isBlank()) {
                where.append(" AND payroll_month = ?");
                params.add(clean(month));
            }
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_payout_batches
                    WHERE %s
                    ORDER BY updated_at DESC, id DESC
                    """.formatted(where), params.toArray());
            List<Map<String, Object>> batches = new ArrayList<>();
            for (Map<String, Object> row : rows) {
                batches.add(payoutBatch(normalizedEntityId, asLong(row.get("id"))));
            }
            return envelope(map("batches", batches, "active_batch", batches.isEmpty() ? null : batches.get(0)));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createPayoutFromSalaryAdvice(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        String payrollMonth = defaultText(payload.get("payroll_month"), currentMonth());
        try {
            Long adviceBatchId = firstSalaryAdviceBatchId(entityId, payrollMonth);
            Long batchId = jdbc().queryForObject("""
                    INSERT INTO payroll_payout_batches (
                      entity_id, salary_advice_batch_id, payroll_month, status, payload, created_by, updated_by
                    )
                    VALUES (?, ?, ?, 'draft', CAST(? AS jsonb), ?, ?)
                    RETURNING id
                    """, Long.class, entityId, adviceBatchId, payrollMonth, json(map("source", "salary_advice")), user.id(), user.id());
            int inserted = insertPayoutLinesFromSalaryAdvice(user, entityId, Objects.requireNonNull(batchId), adviceBatchId);
            if (inserted == 0) {
                inserted = insertPayoutLinesFromMonthlyProcessing(user, entityId, batchId, payrollMonth);
            }
            updatePayoutBatchTotals(entityId, batchId);
            return map("success", true, "data", payoutBatch(entityId, batchId), "message", "Payout batch created successfully with " + inserted + " lines.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> approvePayout(Authentication authentication, Long batchId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        payoutBatch(entityId, batchId);
        try {
            jdbc().update("UPDATE payroll_payout_batches SET status = 'approved', updated_by = ?, updated_at = now() WHERE id = ? AND entity_id = ?", user.id(), batchId, entityId);
            jdbc().update("UPDATE payroll_payout_lines SET status = 'approved', updated_by = ?, updated_at = now() WHERE payout_batch_id = ? AND entity_id = ? AND status <> 'hold'", user.id(), batchId, entityId);
            return map("success", true, "data", payoutBatch(entityId, batchId), "message", "Payout batch approved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> holdPayout(Authentication authentication, Long batchId, Map<String, Object> payload, boolean release) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        payoutBatch(entityId, batchId);
        Long lineId = asLong(payload.get("line_id"));
        String status = release ? "approved" : "hold";
        try {
            if (lineId == null) {
                jdbc().update("UPDATE payroll_payout_lines SET status = ?, payment_remarks = ?, updated_by = ?, updated_at = now() WHERE payout_batch_id = ? AND entity_id = ?",
                        status, clean(payload.get("remarks")), user.id(), batchId, entityId);
            } else {
                jdbc().update("UPDATE payroll_payout_lines SET status = ?, payment_remarks = ?, updated_by = ?, updated_at = now() WHERE id = ? AND payout_batch_id = ? AND entity_id = ?",
                        status, clean(payload.get("remarks")), user.id(), lineId, batchId, entityId);
            }
            jdbc().update("UPDATE payroll_payout_batches SET status = ?, updated_by = ?, updated_at = now() WHERE id = ? AND entity_id = ?",
                    release ? "approved" : "hold", user.id(), batchId, entityId);
            return map("success", true, "data", payoutBatch(entityId, batchId), "message", release ? "Payout hold released successfully." : "Payout held successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> recordPayoutPayment(Authentication authentication, Long batchId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        Map<String, Object> batch = payoutBatch(entityId, batchId);
        String mode = defaultText(payload.get("payment_mode"), "manual");
        Date paymentDate = date(payload.get("payment_date"));
        if (paymentDate == null) {
            paymentDate = Date.valueOf(LocalDate.now());
        }
            List<Long> lineIds = listValue(payload.get("line_ids")).stream().map(this::asLong).filter(Objects::nonNull).toList();
        try {
            List<Map<String, Object>> lines;
            if (lineIds.isEmpty()) {
                lines = jdbc().queryForList("SELECT * FROM payroll_payout_lines WHERE payout_batch_id = ? AND entity_id = ?", batchId, entityId);
            } else {
                String placeholders = String.join(", ", java.util.Collections.nCopies(lineIds.size(), "?"));
                List<Object> params = new ArrayList<>();
                params.add(batchId);
                params.add(entityId);
                params.addAll(lineIds);
                lines = jdbc().queryForList("SELECT * FROM payroll_payout_lines WHERE payout_batch_id = ? AND entity_id = ? AND id IN (" + placeholders + ")", params.toArray());
            }
            for (Map<String, Object> line : lines) {
                Long lineId = asLong(line.get("id"));
                jdbc().update("""
                        UPDATE payroll_payout_lines
                        SET status = 'paid', payment_mode = ?, payment_date = ?, payment_reference = ?, payment_remarks = ?,
                            updated_by = ?, updated_at = now()
                        WHERE id = ? AND payout_batch_id = ? AND entity_id = ?
                        """, mode, paymentDate, blankToNull(clean(payload.get("payment_reference"))), blankToNull(clean(payload.get("payment_remarks"))),
                        user.id(), lineId, batchId, entityId);
                jdbc().update("""
                        INSERT INTO payroll_payment_records (
                          entity_id, payout_batch_id, payout_line_id, employee_id, employee_code, employee_name,
                          payroll_month, payment_mode, payment_date, payment_reference, amount, status, payload, created_by, updated_by
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', CAST(? AS jsonb), ?, ?)
                        """, entityId, batchId, lineId, line.get("employee_id"), line.get("employee_code"), line.get("employee_name"),
                        batch.get("payroll_month"), mode, paymentDate, blankToNull(clean(payload.get("payment_reference"))),
                        number(line.get("net_payable")), json(payload), user.id(), user.id());
            }
            jdbc().update("UPDATE payroll_payout_batches SET status = 'paid', updated_by = ?, updated_at = now() WHERE id = ? AND entity_id = ?", user.id(), batchId, entityId);
            return map("success", true, "data", payoutBatch(entityId, batchId), "message", "Payment recorded successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> payrollReport(Authentication authentication, String reportKey, Long entityId, Map<String, String> filters) {
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        String key = clean(reportKey);
        try {
            List<Map<String, Object>> rows = reportRows(normalizedEntityId, key, filters);
            return envelope(map(
                    "report_key", key,
                    "title", titleFromKey(key),
                    "filters", new LinkedHashMap<>(filters),
                    "columns", rows.isEmpty() ? List.of() : new ArrayList<>(rows.get(0).keySet()),
                    "rows", rows,
                    "totals", map("row_count", rows.size()),
                    "generated_at", OffsetDateTime.now(ZoneOffset.UTC).toString(),
                    "disclaimer", "Java report foundation returns table-backed rows; statutory output formatting remains a parity verification item."
            ));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listPayrollNotifications(Authentication authentication, Long entityId) {
        long normalizedEntityId = requirePayrollAdmin(authentication, entityId);
        try {
            return envelope(rowPayloads(jdbc().queryForList("""
                    SELECT *
                    FROM payroll_notifications
                    WHERE entity_id = ? AND deleted_at IS NULL
                    ORDER BY updated_at DESC, id DESC
                    """, normalizedEntityId)));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> savePayrollNotification(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        try {
            Long id = jdbc().queryForObject("""
                    INSERT INTO payroll_notifications (
                      entity_id, audience, notification_type, title, message, scheduled_at, status, payload, created_by, updated_by
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?)
                    RETURNING id
                    """, Long.class, entityId, blankToNull(clean(payload.get("audience"))), blankToNull(clean(payload.get("notification_type"))),
                    defaultText(payload.get("title"), "Payroll Notification"), defaultText(payload.get("message"), ""), timestamp(payload.get("scheduled_at")),
                    defaultText(payload.get("status"), "draft"), json(sanitizedPayload(payload)), user.id(), user.id());
            return map("success", true, "data", rowById("payroll_notifications", Objects.requireNonNull(id)), "message", "Notification saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updatePayrollNotificationStatus(Authentication authentication, Long notificationId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAdmin(authentication, asLong(payload.get("entity_id")));
        try {
            jdbc().update("""
                    UPDATE payroll_notifications
                    SET status = ?, updated_by = ?, updated_at = now()
                    WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                    """, defaultText(payload.get("status"), "draft"), user.id(), notificationId, entityId);
            return map("success", true, "data", rowById("payroll_notifications", notificationId), "message", "Notification status updated successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listPayrollTickets(Authentication authentication, Long entityId) {
        long normalizedEntityId = requirePayrollAccess(authentication, entityId);
        try {
            List<Map<String, Object>> rows = rowPayloads(jdbc().queryForList("""
                    SELECT *
                    FROM payroll_tickets
                    WHERE entity_id = ? AND deleted_at IS NULL
                    ORDER BY updated_at DESC, id DESC
                    """, normalizedEntityId));
            for (Map<String, Object> row : rows) {
                row.put("comments", rowPayloads(jdbc().queryForList("""
                        SELECT *
                        FROM payroll_ticket_comments
                        WHERE entity_id = ? AND ticket_id = ?
                        ORDER BY created_at ASC, id ASC
                        """, normalizedEntityId, row.get("id"))));
            }
            return envelope(rows);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> savePayrollTicket(Authentication authentication, Map<String, Object> payload, Long ticketId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAccess(authentication, asLong(payload.get("entity_id")));
        try {
            Long savedId;
            if (ticketId == null) {
                savedId = jdbc().queryForObject("""
                        INSERT INTO payroll_tickets (
                          entity_id, employee_id, employee_code, employee_name, category, priority, description,
                          assigned_to, status, payload, created_by, updated_by
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?)
                        RETURNING id
                        """, Long.class, entityId, asLong(payload.get("employee_id")), blankToNull(clean(payload.get("employee_code"))),
                        blankToNull(clean(payload.get("employee_name"))), defaultText(payload.get("category"), "General"),
                        defaultText(payload.get("priority"), "medium"), defaultText(payload.get("description"), ""),
                        blankToNull(clean(payload.get("assigned_to"))), defaultText(payload.get("status"), "open"), json(sanitizedPayload(payload)), user.id(), user.id());
            } else {
                jdbc().update("""
                        UPDATE payroll_tickets
                        SET employee_id = ?, employee_code = ?, employee_name = ?, category = ?, priority = ?, description = ?,
                            assigned_to = ?, status = ?, payload = CAST(? AS jsonb), updated_by = ?, updated_at = now()
                        WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                        """, asLong(payload.get("employee_id")), blankToNull(clean(payload.get("employee_code"))),
                        blankToNull(clean(payload.get("employee_name"))), defaultText(payload.get("category"), "General"),
                        defaultText(payload.get("priority"), "medium"), defaultText(payload.get("description"), ""),
                        blankToNull(clean(payload.get("assigned_to"))), defaultText(payload.get("status"), "open"),
                        json(sanitizedPayload(payload)), user.id(), ticketId, entityId);
                savedId = ticketId;
            }
            return map("success", true, "data", payrollTicket(entityId, Objects.requireNonNull(savedId)), "message", "Ticket saved successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> addPayrollTicketComment(Authentication authentication, Long ticketId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long entityId = requirePayrollAccess(authentication, asLong(payload.get("entity_id")));
        payrollTicket(entityId, ticketId);
        try {
            Long id = jdbc().queryForObject("""
                    INSERT INTO payroll_ticket_comments (entity_id, ticket_id, comment_text, payload, created_by, updated_by)
                    VALUES (?, ?, ?, CAST(? AS jsonb), ?, ?)
                    RETURNING id
                    """, Long.class, entityId, ticketId, defaultText(payload.get("comment_text"), ""), json(sanitizedPayload(payload)), user.id(), user.id());
            jdbc().update("UPDATE payroll_tickets SET updated_by = ?, updated_at = now() WHERE id = ? AND entity_id = ?", user.id(), ticketId, entityId);
            return map("success", true, "data", rowById("payroll_ticket_comments", Objects.requireNonNull(id)), "message", "Ticket comment added successfully.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> operationShell(Authentication authentication, String key, Long entityId) {
        requirePayrollAccess(authentication, entityId);
        return envelope(map("key", key, "records", List.of(), "summary", map()));
    }

    private OperationDefinition operationDefinition(String key) {
        String normalized = clean(key);
        return switch (normalized) {
            case "attendance" -> new OperationDefinition(normalized, "payroll_attendance_records", "Attendance", "present", "attendance_date", "attendance_key", "amount", true);
            case "attendance/daily" -> new OperationDefinition(normalized, "payroll_attendance_records", "Daily Attendance", "present", "attendance_date", "daily_attendance_key", "amount", true);
            case "attendance/checkins" -> new OperationDefinition(normalized, "payroll_attendance_records", "Check-in", "checked_in", "check_date", "checkin_key", "amount", true);
            case "attendance/reprocess" -> new OperationDefinition(normalized, "payroll_approval_requests", "Attendance Re-process", "draft", "from_date", "reprocess_code", "amount", false);
            case "attendance/advanced-shifts" -> new OperationDefinition(normalized, "payroll_approval_requests", "Advanced Shift Management", "pending", "effective_from", "shift_request_code", "amount", false);
            case "leave-applications" -> new OperationDefinition(normalized, "payroll_leave_applications", "Leave Application", "pending", "from_date", "leave_application_code", "leave_days", false);
            case "approvals/vouchers" -> new OperationDefinition(normalized, "payroll_vouchers", "Voucher", "pending", "operation_date", "voucher_code", "amount", false);
            case "approvals/reimbursements" -> new OperationDefinition(normalized, "payroll_reimbursements", "Reimbursement", "pending", "claim_date", "claim_code", "amount", false);
            case "approvals/missed-punch" -> new OperationDefinition(normalized, "payroll_missed_punch_requests", "Missed Punch", "pending", "punch_date", "missed_punch_code", "amount", false);
            case "approvals/comp-off-request" -> new OperationDefinition(normalized, "payroll_comp_off_requests", "Comp-off Request", "pending", "worked_date", "comp_off_code", "amount", false);
            case "approvals/wfh-approval" -> new OperationDefinition(normalized, "payroll_wfh_requests", "WFH Approval", "pending", "from_date", "wfh_request_code", "amount", false);
            case "advances-loans" -> new OperationDefinition(normalized, "payroll_employee_loans_advances", "Advances and Loans", "pending_disbursement", "requested_date", "request_code", "amount", false);
            case "payouts/reimbursements" -> new OperationDefinition(normalized, "payroll_reimbursements", "Payout Reimbursement", "pending_payment", "claim_date", "claim_code", "approved_amount", false);
            default -> throw new ApiException(HttpStatus.NOT_FOUND, "Payroll operation route not found.");
        };
    }

    private void syncApprovedOperationSideEffects(OperationDefinition definition, AuthenticatedUser user, long entityId, long recordId, Map<String, Object> operationData) {
        Map<String, Object> payload = operationPayloadForSideEffect(operationData);
        if ("leave-applications".equals(definition.route())) {
            if ("approved".equalsIgnoreCase(clean(operationData.get("status")))) {
                syncApprovedLeaveAttendance(entityId, user, recordId, payload);
            }
            syncLeaveBalancesForApplication(entityId, user, payload);
            return;
        }
        if (!"approved".equalsIgnoreCase(clean(operationData.get("status")))) {
            return;
        }
        switch (definition.route()) {
            case "approvals/missed-punch" -> syncApprovedMissedPunchAttendance(entityId, user, recordId, payload);
            case "approvals/wfh-approval" -> syncApprovedWfhAttendance(entityId, user, recordId, payload);
            default -> {
            }
        }
    }

    private Map<String, Object> operationPayloadForSideEffect(Map<String, Object> operationData) {
        Map<String, Object> payload = new LinkedHashMap<>(jsonMap(operationData.get("payload")));
        for (String key : List.of("employee_id", "employee_code", "employee_name", "payroll_month", "operation_date", "status", "amount")) {
            if (operationData.containsKey(key) && operationData.get(key) != null) {
                payload.putIfAbsent(key, operationData.get(key));
            }
        }
        return payload;
    }

    private void syncApprovedLeaveAttendance(long entityId, AuthenticatedUser user, long recordId, Map<String, Object> payload) {
        List<LocalDate> dates = dateRange(first(payload, "from_date", "operation_date"), first(payload, "to_date", "operation_date", "from_date"));
        if (dates.isEmpty()) {
            return;
        }
        String attendanceStatus = leaveAttendanceStatus(payload);
        softDeleteGeneratedAttendance(entityId, user, "LEAVE-" + recordId + "-%", "leave_application");
        for (LocalDate date : dates) {
            String dateText = date.toString();
            Map<String, Object> attendancePayload = map(
                    "source", "leave_application",
                    "leave_application_id", recordId,
                    "employee_id", payload.get("employee_id"),
                    "employee_code", first(payload, "employee_code", "employeeCode"),
                    "employee_name", first(payload, "employee_name", "employeeName"),
                    "attendance_date", dateText,
                    "check_date", dateText,
                    "payroll_month", payrollMonthFromPayloadOrDate(payload, date),
                    "status", attendanceStatus,
                    "final_status", attendanceStatus,
                    "final_attendance_status", attendanceStatus,
                    "attendance_status", attendanceStatus,
                    "check_in_time", null,
                    "check_out_time", null,
                    "in_time", null,
                    "out_time", null,
                    "work_hours", "00:00",
                    "ot_hours", "00:00",
                    "late_by", "-",
                    "early_exit", "-",
                    "remarks", "lop".equals(attendanceStatus) ? "Approved unpaid leave marked as LOP." : "Approved paid leave marked as Leave."
            );
            upsertSideEffectAttendance(entityId, user, "LEAVE-" + recordId + "-" + dateText, date, attendanceStatus, attendancePayload);
        }
    }

    private void syncLeaveBalancesForApplication(long entityId, AuthenticatedUser user, Map<String, Object> payload) {
        Map<String, Object> employeeRow = loadLeaveBalanceEmployee(entityId, payload);
        if (employeeRow.isEmpty() || !isActiveEmployeeMasterRow(employeeRow)) {
            return;
        }
        Map<String, Object> employee = leaveBalanceEmployee(employeeRow);
        if (employee.get("id") == null) {
            return;
        }
        recalculateLeaveBalancesForEmployee(entityId, user, employee);
    }

    private List<Map<String, Object>> recalculateLeaveBalancesForEmployee(long entityId, AuthenticatedUser user, Map<String, Object> employee) {
        int year = LocalDate.now(INDIA_ZONE).getYear();
        int monthNumber = LocalDate.now(INDIA_ZONE).getMonthValue();
        List<Map<String, Object>> leaveTypes = loadActiveLeaveTypes(entityId);
        List<Map<String, Object>> applications = loadEmployeeLeaveApplications(entityId, employee, year);
        Map<String, BigDecimal> quotaMap = loadLeaveTemplateQuotaMap(entityId, clean(employee.get("leaveTemplate")));
        Set<String> holidayDates = loadHolidayDates(entityId);
        List<Map<String, Object>> balances = new ArrayList<>();

        for (Map<String, Object> leaveType : leaveTypes) {
            BigDecimal[] openingAndAccrual = resolveOpeningAndAccrual(leaveType, quotaMap, monthNumber);
            BigDecimal openingBalance = openingAndAccrual[0];
            BigDecimal accruedLeave = openingAndAccrual[1];
            BigDecimal usedLeave = BigDecimal.ZERO;
            BigDecimal pendingLeave = BigDecimal.ZERO;
            BigDecimal lopDays = BigDecimal.ZERO;
            List<Map<String, Object>> matchingApplications = applications.stream()
                    .filter(row -> leaveTypeMatchesApplication(row, leaveType))
                    .toList();

            for (Map<String, Object> row : matchingApplications) {
                Map<String, Object> rowPayload = jsonMap(row.get("payload"));
                BigDecimal days = numberOrFallback(rowPayload.get("leave_days"), calculateLeaveDays(rowPayload, holidayDates));
                String status = clean(first(row, "status")).toLowerCase(Locale.ROOT);
                if (status.isBlank()) {
                    status = clean(rowPayload.get("status")).toLowerCase(Locale.ROOT);
                }
                boolean unpaid = unpaidLeave(rowPayload, leaveType);
                BigDecimal rowLopDays = numberOrFallback(rowPayload.get("lop_days"), unpaid ? days : BigDecimal.ZERO);
                if ("pending".equals(status) && !unpaid) {
                    pendingLeave = pendingLeave.add(days);
                }
                if ("approved".equals(status)) {
                    lopDays = lopDays.add(rowLopDays);
                    if (!unpaid) {
                        usedLeave = usedLeave.add(days.subtract(rowLopDays).max(BigDecimal.ZERO));
                    }
                }
            }

            BigDecimal availableBalance = openingBalance.add(accruedLeave).subtract(usedLeave).subtract(pendingLeave).max(BigDecimal.ZERO);
            Map<String, Object> balancePayload = map(
                    "formula", "Opening + Accrued - Approved Used - Pending Blocked",
                    "leave_template", employee.get("leaveTemplate")
            );
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    INSERT INTO payroll_leave_balances (
                      entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
                      leave_type_name, balance_year, opening_balance, accrued_leave, used_leave, pending_leave,
                      available_balance, lop_days, payload, is_active, created_by, updated_by
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), TRUE, ?, ?)
                    ON CONFLICT (entity_id, employee_id, lower(leave_type_code), balance_year)
                    WHERE leave_type_code IS NOT NULL
                    DO UPDATE SET
                      employee_code = EXCLUDED.employee_code,
                      employee_name = EXCLUDED.employee_name,
                      leave_type_id = EXCLUDED.leave_type_id,
                      leave_type_name = EXCLUDED.leave_type_name,
                      opening_balance = EXCLUDED.opening_balance,
                      accrued_leave = EXCLUDED.accrued_leave,
                      used_leave = EXCLUDED.used_leave,
                      pending_leave = EXCLUDED.pending_leave,
                      available_balance = EXCLUDED.available_balance,
                      lop_days = EXCLUDED.lop_days,
                      payload = EXCLUDED.payload,
                      is_active = TRUE,
                      updated_by = EXCLUDED.updated_by,
                      updated_at = now()
                    RETURNING *
                    """,
                    entityId,
                    asLong(employee.get("id")),
                    blankToNull(clean(employee.get("employeeCode"))),
                    blankToNull(clean(employee.get("employeeName"))),
                    asLong(leaveType.get("id")),
                    blankToNull(clean(leaveType.get("leaveTypeCode"))),
                    blankToNull(clean(leaveType.get("leaveTypeName"))),
                    year,
                    openingBalance,
                    accruedLeave,
                    usedLeave,
                    pendingLeave,
                    availableBalance,
                    lopDays,
                    json(balancePayload),
                    user.id(),
                    user.id());
            if (rows.isEmpty()) {
                continue;
            }
            Map<String, Object> balanceRow = rowPayload(rows.get(0));
            balances.add(balanceRow);
            BigDecimal currentBalance = number(balanceRow.get("available_balance"));
            upsertOpeningLeaveLedger(entityId, user, employee, leaveType, openingBalance, currentBalance);
            for (Map<String, Object> row : matchingApplications) {
                Map<String, Object> rowPayload = jsonMap(row.get("payload"));
                BigDecimal days = numberOrFallback(rowPayload.get("leave_days"), calculateLeaveDays(rowPayload, holidayDates));
                writeLeaveApplicationLedger(entityId, user, employee, leaveType, row, days, currentBalance);
            }
        }
        return balances;
    }

    private Map<String, Object> loadLeaveBalanceEmployee(long entityId, Map<String, Object> payload) {
        Long employeeId = asLong(payload.get("employee_id"));
        String employeeCode = clean(first(payload, "employee_code", "employeeCode"));
        String employeeName = clean(first(payload, "employee_name", "employeeName"));
        if (employeeId == null && employeeCode.isBlank() && employeeName.isBlank()) {
            return Map.of();
        }
        List<Map<String, Object>> rows;
        if (employeeId != null) {
            rows = jdbc().queryForList("""
                    SELECT id, record_code, display_name, payload, is_active
                    FROM payroll_master_records
                    WHERE id = ? AND entity_id = ? AND master_type = 'employee' AND deleted_at IS NULL
                    ORDER BY updated_at DESC, id DESC
                    LIMIT 1
                    """, employeeId, entityId);
        } else if (!employeeCode.isBlank()) {
            rows = jdbc().queryForList("""
                    SELECT id, record_code, display_name, payload, is_active
                    FROM payroll_master_records
                    WHERE entity_id = ? AND master_type = 'employee' AND deleted_at IS NULL
                      AND upper(coalesce(payload->>'employee_code', record_code, '')) = upper(?)
                    ORDER BY updated_at DESC, id DESC
                    LIMIT 1
                    """, entityId, employeeCode);
        } else {
            rows = jdbc().queryForList("""
                    SELECT id, record_code, display_name, payload, is_active
                    FROM payroll_master_records
                    WHERE entity_id = ? AND master_type = 'employee' AND deleted_at IS NULL
                      AND lower(coalesce(payload->>'display_name', payload->>'employee_name', display_name, '')) = lower(?)
                    ORDER BY updated_at DESC, id DESC
                    LIMIT 1
                    """, entityId, employeeName);
        }
        return rows.isEmpty() ? Map.of() : rowPayload(rows.get(0));
    }

    private Map<String, Object> leaveBalanceEmployee(Map<String, Object> row) {
        Map<String, Object> payload = jsonMap(row.get("payload"));
        String employeeCode = clean(first(payload, "employee_code", "employeeCode"));
        if (employeeCode.isBlank()) {
            employeeCode = clean(row.get("record_code"));
        }
        String employeeName = clean(first(payload, "display_name", "employee_name", "employeeName"));
        if (employeeName.isBlank()) {
            employeeName = clean(row.get("display_name"));
        }
        return map(
                "id", asLong(row.get("id")),
                "employeeCode", employeeCode.isBlank() ? null : employeeCode.toUpperCase(Locale.ROOT),
                "employeeName", blankToNull(employeeName),
                "leaveTemplate", blankToNull(clean(first(payload, "leave_template_mapping", "leave_template", "leave_template_name")))
        );
    }

    private boolean isActiveEmployeeMasterRow(Map<String, Object> row) {
        if (Boolean.FALSE.equals(row.get("is_active"))) {
            return false;
        }
        return !inactiveStatus(jsonMap(row.get("payload")).get("employee_status"));
    }

    private List<Map<String, Object>> loadActiveLeaveTypes(long entityId) {
        List<Map<String, Object>> rows = rowPayloads(jdbc().queryForList("""
                SELECT id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE entity_id = ? AND master_type = 'leave_type' AND deleted_at IS NULL
                ORDER BY display_name ASC, id ASC
                """, entityId));
        List<Map<String, Object>> leaveTypes = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            if (!isActiveLeaveTypeRow(row)) {
                continue;
            }
            Map<String, Object> leaveType = leaveTypeFromRow(row);
            if (!leaveType.isEmpty()) {
                leaveTypes.add(leaveType);
            }
        }
        return leaveTypes;
    }

    private boolean isActiveLeaveTypeRow(Map<String, Object> row) {
        if (Boolean.FALSE.equals(row.get("is_active"))) {
            return false;
        }
        return !inactiveStatus(jsonMap(row.get("payload")).get("status"));
    }

    private Map<String, Object> leaveTypeFromRow(Map<String, Object> row) {
        Map<String, Object> payload = jsonMap(row.get("payload"));
        String leaveTypeName = clean(first(payload, "leave_type_name", "leaveTypeName"));
        if (leaveTypeName.isBlank()) {
            leaveTypeName = clean(row.get("display_name"));
        }
        String leaveTypeCode = clean(first(payload, "leave_type_code", "leaveTypeCode"));
        if (leaveTypeCode.isBlank()) {
            leaveTypeCode = clean(row.get("record_code"));
        }
        if (leaveTypeName.isBlank() && leaveTypeCode.isBlank()) {
            return Map.of();
        }
        return map(
                "id", asLong(row.get("id")),
                "leaveTypeName", blankToNull(leaveTypeName),
                "leaveTypeCode", leaveTypeCode.isBlank() ? null : leaveTypeCode.toUpperCase(Locale.ROOT),
                "paidUnpaid", defaultText(first(payload, "paid_unpaid", "paidUnpaid"), "Paid"),
                "annualQuota", number(first(payload, "annual_quota", "annualQuota")),
                "monthlyAccrual", number(first(payload, "monthly_accrual", "monthlyAccrual")),
                "payload", payload
        );
    }

    private Set<String> loadHolidayDates(long entityId) {
        Set<String> dates = new java.util.LinkedHashSet<>();
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT payload
                FROM payroll_master_records
                WHERE entity_id = ? AND master_type = 'holiday' AND is_active IS TRUE AND deleted_at IS NULL
                """, entityId);
        for (Map<String, Object> row : rows) {
            String holidayDate = clean(jsonMap(row.get("payload")).get("holiday_date"));
            if (holidayDate.length() >= 10) {
                dates.add(holidayDate.substring(0, 10));
            }
        }
        return dates;
    }

    private Map<String, BigDecimal> loadLeaveTemplateQuotaMap(long entityId, String templateValue) {
        if (templateValue.isBlank()) {
            return Map.of();
        }
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT payload
                FROM payroll_master_records
                WHERE entity_id = ? AND master_type = 'leave_template' AND deleted_at IS NULL
                  AND (
                    lower(display_name) = lower(?)
                    OR lower(record_code) = lower(?)
                    OR lower(payload->>'template_name') = lower(?)
                    OR lower(payload->>'template_code') = lower(?)
                  )
                ORDER BY is_active DESC, updated_at DESC, id DESC
                LIMIT 1
                """, entityId, templateValue, templateValue, templateValue, templateValue);
        if (rows.isEmpty()) {
            return Map.of();
        }
        Map<String, Object> payload = jsonMap(rows.get(0).get("payload"));
        Object quotas = first(payload, "leave_type_quotas", "leave_types");
        Object parsed = quotas instanceof String string ? parseJson(string) : quotas;
        Map<String, BigDecimal> quotaMap = new LinkedHashMap<>();
        if (parsed instanceof List<?> list) {
            for (Object item : list) {
                Map<String, Object> quota = jsonMap(item);
                putLeaveQuota(quotaMap, first(quota, "leave_type", "leave_type_code", "code", "name"), first(quota, "quota", "annual_quota", "days"));
            }
        } else if (parsed instanceof Map<?, ?> raw) {
            raw.forEach((key, value) -> putLeaveQuota(quotaMap, key, value));
        }
        return quotaMap;
    }

    private void putLeaveQuota(Map<String, BigDecimal> quotaMap, Object key, Object value) {
        String token = leaveBalanceToken(key);
        if (!token.isBlank()) {
            quotaMap.put(token, number(value));
        }
    }

    private BigDecimal[] resolveOpeningAndAccrual(Map<String, Object> leaveType, Map<String, BigDecimal> quotaMap, int monthNumber) {
        BigDecimal templateQuota = quotaMap.get(leaveBalanceToken(leaveType.get("leaveTypeCode")));
        if (templateQuota == null) {
            templateQuota = quotaMap.get(leaveBalanceToken(leaveType.get("leaveTypeName")));
        }
        if (templateQuota != null) {
            return new BigDecimal[]{templateQuota, BigDecimal.ZERO};
        }
        BigDecimal annualQuota = number(leaveType.get("annualQuota"));
        if (annualQuota.signum() > 0) {
            return new BigDecimal[]{annualQuota, BigDecimal.ZERO};
        }
        BigDecimal monthlyAccrual = number(leaveType.get("monthlyAccrual"));
        if (monthlyAccrual.signum() > 0) {
            return new BigDecimal[]{BigDecimal.ZERO, monthlyAccrual.multiply(BigDecimal.valueOf(monthNumber))};
        }
        return new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO};
    }

    private List<Map<String, Object>> loadEmployeeLeaveApplications(long entityId, Map<String, Object> employee, int year) {
        Long employeeId = asLong(employee.get("id"));
        String employeeCode = clean(employee.get("employeeCode"));
        String employeeName = clean(employee.get("employeeName"));
        if (employeeId == null && employeeCode.isBlank() && employeeName.isBlank()) {
            return List.of();
        }
        return rowPayloads(jdbc().queryForList("""
                SELECT *
                FROM payroll_leave_applications
                WHERE entity_id = ?
                  AND deleted_at IS NULL
                  AND (
                    (? IS NOT NULL AND employee_id = ?)
                    OR (? <> '' AND upper(coalesce(employee_code, payload->>'employee_code', '')) = upper(?))
                    OR (? <> '' AND lower(coalesce(employee_name, payload->>'employee_name', '')) = lower(?))
                  )
                  AND coalesce(payload->>'from_date', to_char(operation_date, 'YYYY-MM-DD'), '') LIKE ?
                ORDER BY created_at ASC, id ASC
                """, entityId, employeeId, employeeId, employeeCode, employeeCode, employeeName, employeeName, year + "-%"));
    }

    private boolean leaveTypeMatchesApplication(Map<String, Object> row, Map<String, Object> leaveType) {
        Map<String, Object> payload = jsonMap(row.get("payload"));
        String token = leaveBalanceToken(payload.get("leave_type"));
        String code = leaveBalanceToken(leaveType.get("leaveTypeCode"));
        String name = leaveBalanceToken(leaveType.get("leaveTypeName"));
        return !token.isBlank() && (token.equals(code) || token.equals(name) || (!code.isBlank() && token.contains(code)) || (!name.isBlank() && token.contains(name)));
    }

    private boolean unpaidLeave(Map<String, Object> payload, Map<String, Object> leaveType) {
        String text = String.join(" ",
                leaveBalanceToken(payload.get("leave_type")),
                leaveBalanceToken(payload.get("paid_unpaid")),
                leaveBalanceToken(payload.get("leave_payment_type")),
                leaveBalanceToken(leaveType.get("paidUnpaid")),
                leaveBalanceToken(leaveType.get("leaveTypeName")),
                leaveBalanceToken(leaveType.get("leaveTypeCode"))
        );
        List<String> tokens = List.of(text.split("\\s+"));
        return text.contains("unpaid") || text.contains("loss of pay") || tokens.contains("lop") || tokens.contains("lwp");
    }

    private BigDecimal calculateLeaveDays(Map<String, Object> payload, Set<String> holidayDates) {
        List<LocalDate> dates = dateRange(payload.get("from_date"), payload.get("to_date"));
        if (dates.isEmpty()) {
            return BigDecimal.ZERO;
        }
        if (asBoolean(payload.get("half_day"), false) && Objects.equals(clean(payload.get("from_date")), clean(payload.get("to_date")))) {
            return BigDecimal.valueOf(0.5);
        }
        long days = dates.stream()
                .filter(date -> date.getDayOfWeek().getValue() != 7)
                .filter(date -> !holidayDates.contains(date.toString()))
                .count();
        return BigDecimal.valueOf(days);
    }

    private BigDecimal numberOrFallback(Object value, BigDecimal fallback) {
        if (value == null || clean(value).isBlank()) {
            return fallback;
        }
        return number(value);
    }

    private void upsertOpeningLeaveLedger(long entityId, AuthenticatedUser user, Map<String, Object> employee, Map<String, Object> leaveType, BigDecimal openingBalance, BigDecimal balance) {
        if (openingBalance.signum() <= 0) {
            return;
        }
        Long employeeId = asLong(employee.get("id"));
        if (employeeId == null) {
            return;
        }
        String leaveTypeCode = clean(leaveType.get("leaveTypeCode"));
        boolean exists = exists("""
                SELECT 1
                FROM payroll_leave_ledger
                WHERE entity_id = ?
                  AND employee_id = ?
                  AND lower(coalesce(leave_type_code, '')) = lower(?)
                  AND transaction_type = 'Opening Balance'
                  AND reference_type = 'leave_balance'
                LIMIT 1
                """, entityId, employeeId, leaveTypeCode);
        if (exists) {
            return;
        }
        jdbc().update("""
                INSERT INTO payroll_leave_ledger (
                  entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
                  leave_type_name, transaction_type, credit, debit, balance, reference_type, remarks, created_by, updated_by
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, 'Opening Balance', ?, 0, ?, 'leave_balance', 'Opening balance initialized from leave setup.', ?, ?)
                """,
                entityId,
                employeeId,
                blankToNull(clean(employee.get("employeeCode"))),
                blankToNull(clean(employee.get("employeeName"))),
                asLong(leaveType.get("id")),
                blankToNull(leaveTypeCode),
                blankToNull(clean(leaveType.get("leaveTypeName"))),
                openingBalance,
                balance,
                user.id(),
                user.id());
    }

    private void writeLeaveApplicationLedger(long entityId, AuthenticatedUser user, Map<String, Object> employee, Map<String, Object> leaveType, Map<String, Object> applicationRow, BigDecimal days, BigDecimal balance) {
        String status = clean(first(applicationRow, "status")).toLowerCase(Locale.ROOT);
        Map<String, Object> payload = jsonMap(applicationRow.get("payload"));
        if (status.isBlank()) {
            status = clean(payload.get("status")).toLowerCase(Locale.ROOT);
        }
        String transactionType = switch (status) {
            case "pending" -> "Leave Applied";
            case "approved" -> "Leave Approved";
            case "rejected" -> "Leave Rejected";
            case "cancelled" -> "Leave Cancelled";
            default -> "";
        };
        Long applicationId = asLong(applicationRow.get("id"));
        if (transactionType.isBlank() || applicationId == null) {
            return;
        }
        boolean exists = exists("""
                SELECT 1
                FROM payroll_leave_ledger
                WHERE entity_id = ?
                  AND reference_type = 'leave_application'
                  AND reference_id = ?
                  AND transaction_type = ?
                LIMIT 1
                """, entityId, applicationId, transactionType);
        if (exists) {
            return;
        }
        BigDecimal credit = Set.of("rejected", "cancelled").contains(status) ? days : BigDecimal.ZERO;
        BigDecimal debit = Set.of("pending", "approved").contains(status) ? days : BigDecimal.ZERO;
        jdbc().update("""
                INSERT INTO payroll_leave_ledger (
                  entity_id, employee_id, employee_code, employee_name, leave_type_id, leave_type_code,
                  leave_type_name, transaction_type, credit, debit, balance, reference_type, reference_id,
                  remarks, created_by, updated_by
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'leave_application', ?, ?, ?, ?)
                """,
                entityId,
                asLong(employee.get("id")),
                blankToNull(clean(employee.get("employeeCode"))),
                blankToNull(clean(employee.get("employeeName"))),
                asLong(leaveType.get("id")),
                blankToNull(clean(leaveType.get("leaveTypeCode"))),
                blankToNull(clean(leaveType.get("leaveTypeName"))),
                transactionType,
                credit,
                debit,
                balance,
                applicationId,
                transactionType + " for " + leaveDaysText(days) + " day(s).",
                user.id(),
                user.id());
    }

    private String leaveDaysText(BigDecimal days) {
        return days.stripTrailingZeros().toPlainString();
    }

    private String leaveBalanceToken(Object value) {
        return clean(value).toLowerCase(Locale.ROOT);
    }

    private void syncApprovedMissedPunchAttendance(long entityId, AuthenticatedUser user, long recordId, Map<String, Object> payload) {
        LocalDate punchDate = parseLocalDate(first(payload, "punch_date", "operation_date", "date"));
        if (punchDate == null) {
            return;
        }
        String dateText = punchDate.toString();
        Object inTime = first(payload, "requested_in_time", "check_in_time", "in_time");
        Object outTime = first(payload, "requested_out_time", "check_out_time", "out_time");
        Map<String, Object> attendancePayload = map(
                "source", "missed_punch_approval",
                "correction_source", "missed_punch_approval",
                "missed_punch_request_id", recordId,
                "missed_punch_status", "approved",
                "employee_id", payload.get("employee_id"),
                "employee_code", first(payload, "employee_code", "employeeCode"),
                "employee_name", first(payload, "employee_name", "employeeName"),
                "attendance_date", dateText,
                "check_date", dateText,
                "payroll_month", payrollMonthFromPayloadOrDate(payload, punchDate),
                "check_in_time", inTime,
                "in_time", inTime,
                "check_out_time", outTime,
                "out_time", outTime,
                "requested_in_time", inTime,
                "requested_out_time", outTime,
                "status", "present",
                "final_status", "present",
                "final_attendance_status", "present",
                "attendance_status", "present",
                "remarks", first(payload, "approver_remarks", "remarks")
        );
        upsertSideEffectAttendance(entityId, user, "MISSED-PUNCH-" + recordId + "-" + dateText, punchDate, "present", attendancePayload);
    }

    private void syncApprovedWfhAttendance(long entityId, AuthenticatedUser user, long recordId, Map<String, Object> payload) {
        List<LocalDate> dates = dateRange(first(payload, "from_date", "operation_date"), first(payload, "to_date", "operation_date", "from_date"));
        if (dates.isEmpty()) {
            return;
        }
        softDeleteGeneratedAttendance(entityId, user, "WFH-" + recordId + "-%", "wfh_approval");
        for (LocalDate date : dates) {
            String dateText = date.toString();
            Map<String, Object> attendancePayload = map(
                    "source", "wfh_approval",
                    "wfh_request_id", recordId,
                    "employee_id", payload.get("employee_id"),
                    "employee_code", first(payload, "employee_code", "employeeCode"),
                    "employee_name", first(payload, "employee_name", "employeeName"),
                    "attendance_date", dateText,
                    "check_date", dateText,
                    "payroll_month", payrollMonthFromPayloadOrDate(payload, date),
                    "status", "wfh",
                    "final_status", "wfh",
                    "final_attendance_status", "wfh",
                    "attendance_status", "wfh",
                    "remarks", "Approved work-from-home request marked as WFH."
            );
            upsertSideEffectAttendance(entityId, user, "WFH-" + recordId + "-" + dateText, date, "wfh", attendancePayload);
        }
    }

    private void upsertSideEffectAttendance(long entityId, AuthenticatedUser user, String operationKey, LocalDate attendanceDate, String status, Map<String, Object> payload) {
        Map<String, Object> duplicate = findDuplicateAttendance(entityId, attendanceDate, payload);
        if (duplicate.isEmpty()) {
            jdbc().update("""
                    INSERT INTO payroll_attendance_records (
                      entity_id, employee_id, employee_code, employee_name, operation_key, payroll_month, operation_date,
                      attendance_date, check_in_time, check_out_time, work_hours, ot_hours, late_by_minutes,
                      early_exit_minutes, status, attendance_status, activity_status, final_attendance_status,
                      payload, created_by, updated_by
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?)
                    """,
                    entityId,
                    asLong(payload.get("employee_id")),
                    blankToNull(clean(first(payload, "employee_code", "employeeCode"))),
                    blankToNull(clean(first(payload, "employee_name", "employeeName"))),
                    operationKey,
                    payrollMonthFromPayloadOrDate(payload, attendanceDate),
                    Date.valueOf(attendanceDate),
                    Date.valueOf(attendanceDate),
                    blankToNull(clean(first(payload, "check_in_time", "in_time"))),
                    blankToNull(clean(first(payload, "check_out_time", "out_time"))),
                    defaultText(first(payload, "work_hours", "total_hours"), "00:00"),
                    defaultText(payload.get("ot_hours"), "00:00"),
                    sideEffectMinuteValue(first(payload, "late_by_minutes", "late_by")),
                    sideEffectMinuteValue(first(payload, "early_exit_minutes", "early_exit")),
                    status,
                    status,
                    status,
                    status,
                    json(payload),
                    user.id(),
                    user.id());
            return;
        }
        Map<String, Object> merged = new LinkedHashMap<>(jsonMap(duplicate.get("payload")));
        merged.putAll(payload);
        jdbc().update("""
                UPDATE payroll_attendance_records
                SET employee_id = COALESCE(?, employee_id),
                    employee_code = COALESCE(?, employee_code),
                    employee_name = COALESCE(?, employee_name),
                    payroll_month = ?,
                    operation_date = ?,
                    attendance_date = ?,
                    check_in_time = ?,
                    check_out_time = ?,
                    work_hours = ?,
                    ot_hours = ?,
                    late_by_minutes = ?,
                    early_exit_minutes = ?,
                    status = ?,
                    attendance_status = ?,
                    activity_status = ?,
                    final_attendance_status = ?,
                    payload = CAST(? AS jsonb),
                    updated_by = ?,
                    updated_at = now()
                WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                """,
                asLong(merged.get("employee_id")),
                blankToNull(clean(first(merged, "employee_code", "employeeCode"))),
                blankToNull(clean(first(merged, "employee_name", "employeeName"))),
                payrollMonthFromPayloadOrDate(merged, attendanceDate),
                Date.valueOf(attendanceDate),
                Date.valueOf(attendanceDate),
                blankToNull(clean(first(merged, "check_in_time", "in_time"))),
                blankToNull(clean(first(merged, "check_out_time", "out_time"))),
                defaultText(first(merged, "work_hours", "total_hours"), "00:00"),
                defaultText(merged.get("ot_hours"), "00:00"),
                sideEffectMinuteValue(first(merged, "late_by_minutes", "late_by")),
                sideEffectMinuteValue(first(merged, "early_exit_minutes", "early_exit")),
                status,
                status,
                status,
                status,
                json(merged),
                user.id(),
                duplicate.get("id"),
                entityId);
    }

    private Map<String, Object> findDuplicateAttendance(long entityId, LocalDate attendanceDate, Map<String, Object> payload) {
        return findDuplicateAttendance(entityId, attendanceDate, payload, null);
    }

    private Map<String, Object> findDuplicateAttendance(long entityId, LocalDate attendanceDate, Map<String, Object> payload, Long excludeRecordId) {
        Long employeeId = asLong(payload.get("employee_id"));
        String employeeCode = clean(first(payload, "employee_code", "employeeCode"));
        String employeeName = clean(first(payload, "employee_name", "employeeName"));
        if (employeeId == null && employeeCode.isBlank() && employeeName.isBlank()) {
            return Map.of();
        }
        List<Object> params = new ArrayList<>();
        params.add(entityId);
        params.add(Date.valueOf(attendanceDate));
        params.add(employeeId);
        params.add(employeeId);
        params.add(employeeCode);
        params.add(employeeCode);
        params.add(employeeName);
        params.add(employeeName);
        if (excludeRecordId != null) {
            params.add(excludeRecordId);
        }
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT *
                FROM payroll_attendance_records
                WHERE entity_id = ?
                  AND COALESCE(attendance_date, operation_date) = ?
                  AND deleted_at IS NULL
                  AND (
                    (? IS NOT NULL AND employee_id = ?)
                    OR (? <> '' AND upper(coalesce(employee_code, payload->>'employee_code', '')) = upper(?))
                    OR (? <> '' AND lower(coalesce(employee_name, payload->>'employee_name', '')) = lower(?))
                  )
                  %s
                ORDER BY updated_at DESC, id DESC
                LIMIT 1
                """.formatted(excludeRecordId == null ? "" : "AND id <> ?"), params.toArray());
        return rows.isEmpty() ? Map.of() : rowPayload(rows.get(0));
    }

    private void softDeleteGeneratedAttendance(long entityId, AuthenticatedUser user, String operationKeyLike, String source) {
        jdbc().update("""
                UPDATE payroll_attendance_records
                SET deleted_at = now(), updated_by = ?, updated_at = now()
                WHERE entity_id = ?
                  AND operation_key LIKE ?
                  AND payload->>'source' = ?
                  AND deleted_at IS NULL
                """, user.id(), entityId, operationKeyLike, source);
    }

    private String leaveAttendanceStatus(Map<String, Object> payload) {
        String leaveType = clean(payload.get("leave_type")).toLowerCase(Locale.ROOT);
        String paymentType = clean(first(payload, "paid_unpaid", "leave_payment_type")).toLowerCase(Locale.ROOT);
        return leaveType.contains("lop") || leaveType.contains("unpaid") || paymentType.contains("unpaid") ? "lop" : "leave";
    }

    private int sideEffectMinuteValue(Object value) {
        if ("-".equals(clean(value))) {
            return 0;
        }
        Long number = asLong(value);
        return number == null ? 0 : Math.toIntExact(number);
    }

    private String payrollMonthFromPayloadOrDate(Map<String, Object> payload, LocalDate date) {
        String payrollMonth = clean(first(payload, "payroll_month", "month"));
        return payrollMonth.isBlank() ? date.format(DateTimeFormatter.ofPattern("yyyy-MM")) : payrollMonth.substring(0, Math.min(7, payrollMonth.length()));
    }

    private List<LocalDate> dateRange(Object start, Object end) {
        LocalDate startDate = parseLocalDate(start);
        LocalDate endDate = parseLocalDate(end);
        if (startDate == null) {
            return List.of();
        }
        if (endDate == null || endDate.isBefore(startDate)) {
            endDate = startDate;
        }
        List<LocalDate> dates = new ArrayList<>();
        LocalDate current = startDate;
        while (!current.isAfter(endDate) && dates.size() < 370) {
            dates.add(current);
            current = current.plusDays(1);
        }
        return dates;
    }

    private LocalDate parseLocalDate(Object value) {
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        if (text.length() < 10) {
            return null;
        }
        try {
            return LocalDate.parse(text.substring(0, 10));
        } catch (java.time.format.DateTimeParseException exc) {
            return null;
        }
    }

    private Long insertOperationRecord(OperationDefinition definition, AuthenticatedUser user, long entityId, Map<String, Object> payload) {
        Map<String, Object> body = operationBody(definition, payload);
        List<String> columns = operationColumns(definition);
        List<Object> values = operationValues(definition, user, entityId, payload, body, columns);
        return jdbc().queryForObject("""
                INSERT INTO %s (%s)
                VALUES (%s)
                RETURNING id
                """.formatted(definition.table(), String.join(", ", columns), sqlPlaceholders(columns)), Long.class, values.toArray());
    }

    private void updateOperationRecord(OperationDefinition definition, AuthenticatedUser user, long entityId, long recordId, Map<String, Object> payload) {
        Map<String, Object> body = operationBody(definition, payload);
        List<String> columns = operationColumns(definition).stream()
                .filter(column -> !"entity_id".equals(column) && !"created_by".equals(column))
                .toList();
        List<Object> values = operationValues(definition, user, entityId, payload, body, columns);
        values.add(recordId);
        values.add(entityId);
        jdbc().update("""
                UPDATE %s
                SET %s, updated_at = now()
                WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                """.formatted(definition.table(), updateSql(columns)), values.toArray());
    }

    private List<String> operationColumns(OperationDefinition definition) {
        List<String> columns = new ArrayList<>(List.of(
                "entity_id", "employee_id", "employee_code", "employee_name", "operation_key",
                "payroll_month", "operation_date", "amount", "status", "payload", "created_by", "updated_by"
        ));
        if (definition.attendanceRecord()) {
            columns.addAll(List.of(
                    "department_id", "shift_id", "attendance_date", "check_in_time", "check_out_time",
                    "work_hours", "ot_hours", "late_by_minutes", "early_exit_minutes", "location_name",
                    "latitude", "longitude", "attendance_status", "activity_status", "final_attendance_status"
            ));
        }
        return columns;
    }

    private List<Object> operationValues(OperationDefinition definition, AuthenticatedUser user, long entityId, Map<String, Object> payload, Map<String, Object> body, List<String> columns) {
        List<Object> values = new ArrayList<>();
        for (String column : columns) {
            switch (column) {
                case "entity_id" -> values.add(entityId);
                case "employee_id" -> values.add(asLong(first(payload, "employee_id", "id")));
                case "employee_code" -> values.add(blankToNull(clean(first(payload, "employee_code", "employeeCode"))));
                case "employee_name" -> values.add(blankToNull(clean(first(payload, "employee_name", "employeeName", "display_name"))));
                case "operation_key" -> values.add(blankToNull(clean(first(payload, definition.keyField(), "operation_key", "request_code", "record_code"))));
                case "payroll_month" -> values.add(payrollMonthFor(definition, payload));
                case "operation_date" -> values.add(operationDateFor(definition, payload));
                case "amount" -> values.add(number(first(payload, definition.amountField(), "amount", "approved_amount", "leave_days")));
                case "status" -> values.add(defaultText(first(payload, "status", "payment_status"), definition.defaultStatus()));
                case "payload" -> values.add(json(body));
                case "created_by", "updated_by" -> values.add(user.id());
                case "department_id" -> values.add(asLong(first(payload, "department_id", "departmentId")));
                case "shift_id" -> values.add(asLong(first(payload, "shift_id", "shiftId")));
                case "attendance_date" -> values.add(date(first(payload, "attendance_date", "check_date", definition.dateField())));
                case "check_in_time" -> values.add(blankToNull(clean(checkInValue(payload))));
                case "check_out_time" -> values.add(blankToNull(clean(checkOutValue(payload))));
                case "work_hours" -> values.add(blankToNull(clean(first(payload, "work_hours", "total_hours"))));
                case "ot_hours" -> values.add(blankToNull(clean(first(payload, "ot_hours"))));
                case "late_by_minutes" -> values.add(longOrZero(first(payload, "late_by_minutes", "late_by")));
                case "early_exit_minutes" -> values.add(longOrZero(first(payload, "early_exit_minutes", "early_exit")));
                case "location_name" -> values.add(blankToNull(clean(first(payload, "location_name", "location", "location_placeholder"))));
                case "latitude" -> values.add(number(payload.get("latitude")));
                case "longitude" -> values.add(number(payload.get("longitude")));
                case "attendance_status" -> values.add(defaultText(first(payload, "attendance_status", "status"), definition.defaultStatus()));
                case "activity_status" -> values.add(defaultText(first(payload, "activity_status", "status"), definition.defaultStatus()));
                case "final_attendance_status" -> values.add(defaultText(first(payload, "final_attendance_status", "final_status", "status"), definition.defaultStatus()));
                default -> values.add(payload.get(column));
            }
        }
        return values;
    }

    private Map<String, Object> operationBody(OperationDefinition definition, Map<String, Object> payload) {
        Map<String, Object> body = sanitizedPayload(payload);
        body.put("_java_route", definition.route());
        for (String field : PAYROLL_DATE_FIELDS) {
            if (body.containsKey(field) && body.get(field) != null) {
                body.put(field, clean(body.get(field)));
            }
        }
        if (definition.attendanceRecord()) {
            Object attendanceDate = first(payload, "attendance_date", "check_date", definition.dateField());
            if (attendanceDate != null) {
                body.putIfAbsent("attendance_date", clean(attendanceDate));
                body.putIfAbsent("check_date", clean(attendanceDate));
            }
            body.putIfAbsent("in_time", checkInValue(payload));
            body.putIfAbsent("out_time", checkOutValue(payload));
        }
        return body;
    }

    private Object checkInValue(Map<String, Object> payload) {
        if ("check_out".equalsIgnoreCase(clean(payload.get("action_type")))) {
            return first(payload, "check_in_time", "in_time");
        }
        return first(payload, "check_in_time", "in_time", "check_time");
    }

    private Object checkOutValue(Map<String, Object> payload) {
        if ("check_out".equalsIgnoreCase(clean(payload.get("action_type")))) {
            return first(payload, "check_out_time", "out_time", "check_time");
        }
        return first(payload, "check_out_time", "out_time");
    }

    private String payrollMonthFor(OperationDefinition definition, Map<String, Object> payload) {
        String month = clean(first(payload, "payroll_month", "month", "repayment_start_month"));
        if (!month.isBlank()) {
            return month.length() >= 7 ? month.substring(0, 7) : month;
        }
        Date operationDate = operationDateFor(definition, payload);
        if (operationDate != null) {
            return operationDate.toLocalDate().format(DateTimeFormatter.ofPattern("yyyy-MM"));
        }
        return currentMonth();
    }

    private Date operationDateFor(OperationDefinition definition, Map<String, Object> payload) {
        Object value = first(payload, definition.dateField(), "operation_date", "attendance_date", "check_date", "claim_date", "from_date", "requested_date");
        return date(value);
    }

    private Map<String, Object> operationRow(OperationDefinition definition, long entityId, Long recordId) {
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT *
                FROM %s
                WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                LIMIT 1
                """.formatted(definition.table()), recordId, entityId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, definition.label() + " record not found.");
        }
        return operationPayload(rows.get(0));
    }

    private Map<String, Object> operationPayload(Map<String, Object> row) {
        Map<String, Object> data = rowPayload(row);
        Map<String, Object> payload = jsonMap(data.get("payload"));
        data.put("payload", payload);
        for (Map.Entry<String, Object> entry : payload.entrySet()) {
            data.putIfAbsent(entry.getKey(), normalizeValue(entry.getValue()));
            if (data.get(entry.getKey()) == null) {
                data.put(entry.getKey(), normalizeValue(entry.getValue()));
            }
        }
        data.putIfAbsent("check_date", first(data, "attendance_date", "operation_date"));
        if (!data.containsKey("in_time") || data.get("in_time") == null) {
            data.put("in_time", data.get("check_in_time"));
        }
        if (!data.containsKey("out_time") || data.get("out_time") == null) {
            data.put("out_time", data.get("check_out_time"));
        }
        data.putIfAbsent("late_by", data.get("late_by_minutes"));
        data.putIfAbsent("early_exit", data.get("early_exit_minutes"));
        data.putIfAbsent("final_status", first(data, "final_attendance_status", "attendance_status", "status"));
        return data;
    }

    private Map<String, Object> attendanceSummary(long entityId, List<Map<String, Object>> rows, String dateFilter) {
        long activeEmployees = count("payroll_master_records", "entity_id = ? AND master_type = 'employee' AND is_active IS TRUE AND deleted_at IS NULL", entityId);
        long present = rows.stream().filter(row -> Set.of("present", "checked_in", "checked_out", "late", "wfh", "half_day").contains(clean(first(row, "final_attendance_status", "attendance_status", "status")).toLowerCase(Locale.ROOT))).count();
        long absent = rows.stream().filter(row -> "absent".equals(clean(row.get("status")).toLowerCase(Locale.ROOT))).count();
        long leave = rows.stream().filter(row -> Set.of("leave", "lop").contains(clean(row.get("status")).toLowerCase(Locale.ROOT))).count();
        long checkedIn = rows.stream().filter(row -> "checked_in".equals(clean(row.get("status")).toLowerCase(Locale.ROOT))).count();
        long checkedOut = rows.stream().filter(row -> "checked_out".equals(clean(row.get("status")).toLowerCase(Locale.ROOT))).count();
        long late = rows.stream().filter(row -> number(row.get("late_by_minutes")).compareTo(BigDecimal.ZERO) > 0 || "late".equals(clean(row.get("status")).toLowerCase(Locale.ROOT))).count();
        long early = rows.stream().filter(row -> number(row.get("early_exit_minutes")).compareTo(BigDecimal.ZERO) > 0).count();
        long denominator = rows.isEmpty() ? activeEmployees : rows.size();
        return map(
                "date", clean(dateFilter).isBlank() ? null : dateFilter,
                "present_today", present,
                "absent_today", absent,
                "on_leave", leave,
                "checked_in", checkedIn,
                "checked_out", checkedOut,
                "late_arrivals", late,
                "early_exit", early,
                "total_work_minutes", 0,
                "total_work_hours", "00:00",
                "total_ot_minutes", 0,
                "total_ot_hours", "00:00",
                "active_employees", activeEmployees,
                "attendance_percentage", denominator == 0 ? 0 : Math.round((present * 100.0) / denominator)
        );
    }

    private String sqlPlaceholders(List<String> columns) {
        return String.join(", ", columns.stream().map(column -> "payload".equals(column) ? "CAST(? AS jsonb)" : "?").toList());
    }

    private String updateSql(List<String> columns) {
        return String.join(", ", columns.stream().map(column -> column + " = " + ("payload".equals(column) ? "CAST(? AS jsonb)" : "?")).toList());
    }

    private Map<String, Object> salaryAdviceBatch(long entityId, Long batchId) {
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT *
                FROM payroll_salary_advice_batches
                WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                LIMIT 1
                """, batchId, entityId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Salary advice batch not found.");
        }
        Map<String, Object> batch = rowPayload(rows.get(0));
        batch.put("lines", rowPayloads(jdbc().queryForList("""
                SELECT *
                FROM payroll_salary_advice_lines
                WHERE batch_id = ? AND entity_id = ?
                ORDER BY employee_name ASC, id ASC
                """, batchId, entityId)));
        return batch;
    }

    private void saveSalaryAdviceLine(Long batchId, long entityId, Map<String, Object> line) {
        Long lineId = asLong(line.get("id"));
        if (lineId == null) {
            jdbc().update("""
                    INSERT INTO payroll_salary_advice_lines (
                      batch_id, entity_id, employee_id, employee_code, employee_name, department, designation,
                      pay_days, lop_days, earnings_placeholder, deductions_placeholder, reimbursements,
                      loan_advance_recovery_placeholder, draft_net_payable_placeholder, status, payload
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb))
                    """, batchId, entityId, asLong(line.get("employee_id")), blankToNull(clean(line.get("employee_code"))),
                    blankToNull(clean(line.get("employee_name"))), blankToNull(clean(line.get("department"))), blankToNull(clean(line.get("designation"))),
                    number(line.get("pay_days")), number(line.get("lop_days")), number(line.get("earnings_placeholder")),
                    number(line.get("deductions_placeholder")), number(line.get("reimbursements")), number(line.get("loan_advance_recovery_placeholder")),
                    number(line.get("draft_net_payable_placeholder")), defaultText(line.get("status"), "draft_advice"), json(line));
            return;
        }
        jdbc().update("""
                UPDATE payroll_salary_advice_lines
                SET employee_id = ?, employee_code = ?, employee_name = ?, department = ?, designation = ?,
                    pay_days = ?, lop_days = ?, earnings_placeholder = ?, deductions_placeholder = ?,
                    reimbursements = ?, loan_advance_recovery_placeholder = ?, draft_net_payable_placeholder = ?,
                    status = ?, payload = CAST(? AS jsonb), updated_at = now()
                WHERE id = ? AND batch_id = ? AND entity_id = ?
                """, asLong(line.get("employee_id")), blankToNull(clean(line.get("employee_code"))),
                blankToNull(clean(line.get("employee_name"))), blankToNull(clean(line.get("department"))), blankToNull(clean(line.get("designation"))),
                number(line.get("pay_days")), number(line.get("lop_days")), number(line.get("earnings_placeholder")),
                number(line.get("deductions_placeholder")), number(line.get("reimbursements")), number(line.get("loan_advance_recovery_placeholder")),
                number(line.get("draft_net_payable_placeholder")), defaultText(line.get("status"), "draft_advice"), json(line), lineId, batchId, entityId);
    }

    private Map<String, Object> monthlyProcessingRow(long entityId, Long rowId) {
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT *
                FROM payroll_monthly_processing
                WHERE id = ? AND entity_id = ?
                LIMIT 1
                """, rowId, entityId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Payroll processing row not found.");
        }
        return rowPayload(rows.get(0));
    }

    private Map<String, Object> payrollGenerationSettings(long entityId, Map<String, Object> requestPayload) {
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT payload
                FROM payroll_master_records
                WHERE entity_id = ? AND master_type = 'payroll_processing_settings'
                  AND lower(record_code) = lower('DEFAULT') AND deleted_at IS NULL
                ORDER BY id DESC
                LIMIT 1
                """, entityId);
        Map<String, Object> stored = rows.isEmpty() ? Map.of() : jsonMap(rows.get(0).get("payload"));
        String basis = clean(requestPayload.get("lop_calculation_basis"));
        if (!Set.of("calendar_days", "working_days").contains(basis)) {
            basis = clean(stored.get("lop_calculation_basis"));
        }
        if (!Set.of("calendar_days", "working_days").contains(basis)) {
            basis = "calendar_days";
        }
        String treatment = clean(requestPayload.get("missed_punch_payroll_treatment"));
        if (!Set.of("treat_as_lop", "hold", "present_until_approval").contains(treatment)) {
            treatment = clean(stored.get("missed_punch_payroll_treatment"));
        }
        if (!Set.of("treat_as_lop", "hold", "present_until_approval").contains(treatment)) {
            treatment = "treat_as_lop";
        }
        return map("lop_calculation_basis", basis, "missed_punch_payroll_treatment", treatment);
    }

    private List<Map<String, Object>> loadActivePayrollAssignments(long entityId, String payrollMonth, String department, String employeeCategory) {
        List<Map<String, Object>> rows = rowPayloads(jdbc().queryForList("""
                SELECT a.*,
                       s.employee_category AS structure_employee_category,
                       s.round_off_rule,
                       s.decimal_precision,
                       e.payload AS employee_payload
                FROM payroll_employee_salary_assignments a
                JOIN payroll_master_records e
                  ON e.id = a.employee_id
                 AND e.entity_id = a.entity_id
                 AND e.master_type = 'employee'
                 AND e.deleted_at IS NULL
                 AND e.is_active IS TRUE
                LEFT JOIN payroll_salary_structures s
                  ON s.id = a.salary_structure_id
                 AND s.entity_id = a.entity_id
                 AND s.deleted_at IS NULL
                WHERE a.entity_id = ?
                  AND a.status = 'active'
                  AND a.deleted_at IS NULL
                  AND a.payroll_start_month <= ?
                  AND a.effective_from <= ?
                  AND COALESCE(a.effective_to, '9999-12') >= ?
                ORDER BY a.employee_name ASC, a.id ASC
                """, entityId, payrollMonth, payrollMonth, payrollMonth));
        List<Map<String, Object>> filtered = new ArrayList<>();
        String departmentToken = department.toLowerCase(Locale.ROOT);
        String categoryToken = employeeCategory.toLowerCase(Locale.ROOT);
        for (Map<String, Object> row : rows) {
            if (!departmentToken.isBlank() && !clean(row.get("department_name")).toLowerCase(Locale.ROOT).contains(departmentToken)) {
                continue;
            }
            Map<String, Object> employeePayload = jsonMap(row.get("employee_payload"));
            String category = clean(first(row, "structure_employee_category"));
            if (category.isBlank()) {
                category = clean(employeePayload.get("employee_category"));
            }
            if (!categoryToken.isBlank() && !category.toLowerCase(Locale.ROOT).equals(categoryToken)) {
                continue;
            }
            row.put("employee_payload", employeePayload);
            filtered.add(row);
        }
        return filtered;
    }

    private Map<Long, List<Map<String, Object>>> loadPayrollComponentsByStructure(long entityId, List<Long> structureIds) {
        List<Long> ids = structureIds.stream().filter(Objects::nonNull).distinct().sorted().toList();
        if (ids.isEmpty()) {
            return Map.of();
        }
        String placeholders = String.join(", ", java.util.Collections.nCopies(ids.size(), "?"));
        List<Object> params = new ArrayList<>();
        params.add(entityId);
        params.addAll(ids);
        List<Map<String, Object>> rows = rowPayloads(jdbc().queryForList("""
                SELECT *
                FROM payroll_salary_components
                WHERE entity_id = ?
                  AND salary_structure_id IN (%s)
                  AND is_active IS TRUE
                ORDER BY salary_structure_id ASC, display_order ASC, id ASC
                """.formatted(placeholders), params.toArray()));
        Map<Long, List<Map<String, Object>>> grouped = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            Long structureId = asLong(row.get("salary_structure_id"));
            if (structureId != null) {
                grouped.computeIfAbsent(structureId, ignored -> new ArrayList<>()).add(row);
            }
        }
        return grouped;
    }

    private Map<Long, Map<String, BigDecimal>> loadPayrollRecoverySummary(long entityId, String payrollMonth) {
        List<Map<String, Object>> rows = rowPayloads(jdbc().queryForList("""
                SELECT *
                FROM payroll_employee_loans_advances
                WHERE entity_id = ?
                  AND deleted_at IS NULL
                  AND lower(status) IN ('approved', 'disbursed', 'recovery_in_progress', 'pending_recovery')
                """, entityId));
        Map<Long, Map<String, BigDecimal>> result = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            Long employeeId = asLong(row.get("employee_id"));
            if (employeeId == null) {
                continue;
            }
            Map<String, Object> payload = jsonMap(row.get("payload"));
            String startMonth = clean(first(payload, "repayment_start_month", "recovery_start_month", "start_month"));
            if (startMonth.isBlank()) {
                startMonth = clean(row.get("payroll_month"));
            }
            String endMonth = clean(first(payload, "end_month", "repayment_end_month"));
            if (!startMonth.isBlank() && startMonth.compareTo(payrollMonth) > 0) {
                continue;
            }
            if (!endMonth.isBlank() && endMonth.compareTo(payrollMonth) < 0) {
                continue;
            }
            String type = clean(first(payload, "request_type", "type", "operation_key")).toLowerCase(Locale.ROOT);
            BigDecimal amount = number(first(payload, "monthly_recovery_amount", "emi_amount", "monthly_emi"));
            if (amount.signum() == 0) {
                amount = number(row.get("amount"));
            }
            Map<String, BigDecimal> current = result.computeIfAbsent(employeeId, ignored -> new LinkedHashMap<>(Map.of("advance", BigDecimal.ZERO, "loan", BigDecimal.ZERO)));
            if (type.contains("loan")) {
                current.put("loan", current.get("loan").add(amount));
            } else {
                current.put("advance", current.get("advance").add(amount));
            }
        }
        return result;
    }

    private Map<Long, List<Map<String, Object>>> loadPayrollAttendanceByEmployee(long entityId, String payrollMonth) {
        YearMonth month = payrollYearMonth(payrollMonth);
        List<Map<String, Object>> rows = rowPayloads(jdbc().queryForList("""
                SELECT *
                FROM payroll_attendance_records
                WHERE entity_id = ?
                  AND deleted_at IS NULL
                  AND (
                    payroll_month = ?
                    OR (attendance_date IS NOT NULL AND attendance_date BETWEEN ? AND ?)
                  )
                """, entityId, payrollMonth, Date.valueOf(month.atDay(1)), Date.valueOf(month.atEndOfMonth())));
        Map<Long, List<Map<String, Object>>> grouped = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            Long employeeId = asLong(row.get("employee_id"));
            if (employeeId == null) {
                continue;
            }
            Map<String, Object> payload = jsonMap(row.get("payload"));
            LocalDate attendanceDate = parseLocalDate(first(row, "attendance_date", "operation_date"));
            if (attendanceDate == null) {
                attendanceDate = parseLocalDate(first(payload, "attendance_date", "date"));
            }
            if (attendanceDate != null && (attendanceDate.isBefore(month.atDay(1)) || attendanceDate.isAfter(month.atEndOfMonth()))) {
                continue;
            }
            row.put("payload", payload);
            grouped.computeIfAbsent(employeeId, ignored -> new ArrayList<>()).add(row);
        }
        return grouped;
    }

    private Map<String, Object> buildGeneratedMonthlyProcessingRow(
            long entityId,
            String payrollMonth,
            Map<String, Object> assignment,
            List<Map<String, Object>> components,
            Map<String, BigDecimal> recovery,
            List<Map<String, Object>> attendanceRows,
            String lopBasis,
            String missedPunchTreatment
    ) {
        BigDecimal fixedMonthlySalary = money(number(assignment.get("fixed_monthly_salary")));
        Map<String, Object> summary = payrollAttendanceSummary(payrollMonth, lopBasis, missedPunchTreatment, fixedMonthlySalary, attendanceRows);
        Map<String, Object> earnings = payrollEarnings(assignment, components, number(summary.get("ot_hours")), number(summary.get("working_days")));
        BigDecimal divisor = "working_days".equals(lopBasis) ? number(summary.get("working_days")) : number(summary.get("calendar_days"));
        BigDecimal workedDays = money(divisor.subtract(number(summary.get("lop_days"))).max(BigDecimal.ZERO));
        BigDecimal grossEarned = divisor.signum() > 0 ? money(number(summary.get("per_day_salary")).multiply(workedDays)) : BigDecimal.ZERO;
        Map<String, Object> statutory = payrollStatutory(assignment, grossEarned, fixedMonthlySalary);
        Map<String, Object> employeePayload = jsonMap(assignment.get("employee_payload"));
        Map<String, Object> row = map(
                "entity_id", entityId,
                "payroll_month", payrollMonth,
                "employee_id", assignment.get("employee_id"),
                "employee_code", assignment.get("employee_code"),
                "employee_name", assignment.get("employee_name"),
                "department_id", assignment.get("department_id"),
                "department_name", assignment.get("department_name"),
                "designation_id", assignment.get("designation_id"),
                "designation_name", assignment.get("designation_name"),
                "salary_structure_id", assignment.get("salary_structure_id"),
                "salary_structure_name", assignment.get("salary_structure_name"),
                "employee_category", defaultText(first(assignment, "structure_employee_category"), clean(employeePayload.get("employee_category"))),
                "calendar_days", summary.get("calendar_days"),
                "working_days", summary.get("working_days"),
                "present_days", summary.get("present_days"),
                "half_day_count", summary.get("half_day_count"),
                "leave_days", summary.get("leave_days"),
                "paid_leave_days", summary.get("paid_leave_days"),
                "unpaid_leave_days", summary.get("unpaid_leave_days"),
                "lop_days", summary.get("lop_days"),
                "holiday_days", summary.get("holiday_days"),
                "week_off_days", summary.get("week_off_days"),
                "absent_days", summary.get("absent_days"),
                "missed_punch_days", summary.get("missed_punch_days"),
                "not_recorded_days", summary.get("not_recorded_days"),
                "payable_days", summary.get("payable_days"),
                "ot_hours", summary.get("ot_hours"),
                "fixed_monthly_salary", fixedMonthlySalary,
                "gross_salary", fixedMonthlySalary,
                "basic", earnings.get("basic"),
                "basic_da", earnings.get("basic_da"),
                "hra", earnings.get("hra"),
                "medical_allowance", earnings.get("medical_allowance"),
                "travel_allowance", earnings.get("travel_allowance"),
                "conveyance", earnings.get("conveyance"),
                "special_allowance", earnings.get("special_allowance"),
                "bonus_incentive", earnings.get("bonus_incentive"),
                "ot_amount", earnings.get("ot_amount"),
                "gross_earnings", BigDecimal.ZERO,
                "worked_days", workedDays,
                "basic_da_earned", BigDecimal.ZERO,
                "basic_da_for_pf", BigDecimal.ZERO,
                "per_day_salary", summary.get("per_day_salary"),
                "gross_earned", grossEarned,
                "lop_deduction", summary.get("lop_deduction"),
                "pf_employee", BigDecimal.ZERO,
                "pf_employer", BigDecimal.ZERO,
                "employee_pf", BigDecimal.ZERO,
                "employer_pf", BigDecimal.ZERO,
                "esi_employee", statutory.get("esi_employee"),
                "esi_employer", statutory.get("esi_employer"),
                "professional_tax", statutory.get("professional_tax"),
                "tds", statutory.get("tds"),
                "food_other_deduction", BigDecimal.ZERO,
                "advance_deduction", money(recovery.getOrDefault("advance", BigDecimal.ZERO)),
                "loan_recovery", money(recovery.getOrDefault("loan", BigDecimal.ZERO)),
                "other_deduction", BigDecimal.ZERO,
                "total_deductions", BigDecimal.ZERO,
                "payable_after_deduction", BigDecimal.ZERO,
                "total_earnings", BigDecimal.ZERO,
                "net_payable", BigDecimal.ZERO,
                "payment_status", summary.get("payment_status"),
                "processing_status", summary.get("processing_status"),
                "lop_calculation_basis", lopBasis,
                "remarks", Boolean.TRUE.equals(summary.get("requires_attention")) ? "Missed punch attendance requires payroll review." : null,
                "payload", map(
                        "calculation_method", "platform_native",
                        "source_assignment_id", assignment.get("id"),
                        "lop_basis", lopBasis,
                        "missed_punch_payroll_treatment", missedPunchTreatment,
                        "per_day_salary", summary.get("per_day_salary"),
                        "ot_rate", earnings.get("ot_rate"),
                        "pf_applicable", asBoolean(assignment.get("pf_applicable"), false),
                        "pf_deduct_on", defaultText(assignment.get("pf_deduct_on"), "wage_ceiling"),
                        "pf_wage_limit", BigDecimal.valueOf(15000),
                        "pf_employee_rate", BigDecimal.valueOf(12),
                        "pf_employer_rate", BigDecimal.valueOf(12),
                        "attendance_summary", summary,
                        "recovery_summary", recovery
                )
        );
        return recalculateMonthlyValues(row);
    }

    private Long upsertMonthlyProcessingRow(AuthenticatedUser user, Map<String, Object> row, boolean regenerate) {
        List<String> columns = new ArrayList<>(MONTHLY_PROCESSING_WRITE_FIELDS);
        columns.add("created_by");
        columns.add("updated_by");
        List<Object> values = new ArrayList<>();
        for (String column : MONTHLY_PROCESSING_WRITE_FIELDS) {
            values.add("payload".equals(column) ? json(row.get(column)) : monthlyValue(column, row.get(column)));
        }
        values.add(user.id());
        values.add(user.id());
        List<String> updateFields = MONTHLY_PROCESSING_WRITE_FIELDS.stream()
                .filter(field -> !Set.of("entity_id", "employee_id", "payroll_month").contains(field))
                .toList();
        String placeholders = columns.stream().map(column -> "payload".equals(column) ? "CAST(? AS jsonb)" : "?").reduce((left, right) -> left + ", " + right).orElse("");
        String updates = String.join(", ", updateFields.stream().map(field -> field + " = EXCLUDED." + field).toList());
        List<Map<String, Object>> rows = jdbc().queryForList("""
                INSERT INTO payroll_monthly_processing (%s)
                VALUES (%s)
                ON CONFLICT (entity_id, employee_id, payroll_month)
                DO UPDATE SET %s,
                  updated_by = EXCLUDED.updated_by,
                  updated_at = now()
                WHERE payroll_monthly_processing.payment_status <> 'processed'
                RETURNING id
                """.formatted(String.join(", ", columns), placeholders, updates), values.toArray());
        if (rows.isEmpty()) {
            return null;
        }
        return asLong(rows.get(0).get("id"));
    }

    private Map<String, Object> payrollAttendanceSummary(String payrollMonth, String lopBasis, String missedPunchTreatment, BigDecimal fixedMonthlySalary, List<Map<String, Object>> attendanceRows) {
        YearMonth month = payrollYearMonth(payrollMonth);
        BigDecimal calendarDays = BigDecimal.valueOf(month.lengthOfMonth());
        BigDecimal workingDays = BigDecimal.valueOf(defaultWorkingDays(month));
        BigDecimal weekOffDays = calendarDays.subtract(workingDays);
        BigDecimal presentDays = BigDecimal.ZERO;
        BigDecimal halfDayCount = BigDecimal.ZERO;
        BigDecimal leaveDays = BigDecimal.ZERO;
        BigDecimal paidLeaveDays = BigDecimal.ZERO;
        BigDecimal unpaidLeaveDays = BigDecimal.ZERO;
        BigDecimal lopDays = BigDecimal.ZERO;
        BigDecimal absentDays = BigDecimal.ZERO;
        BigDecimal missedPunchDays = BigDecimal.ZERO;
        BigDecimal otHours = BigDecimal.ZERO;
        Set<String> seenDates = new java.util.LinkedHashSet<>();
        if (attendanceRows.isEmpty()) {
            presentDays = workingDays;
        } else {
            for (Map<String, Object> row : attendanceRows) {
                Map<String, Object> payload = jsonMap(row.get("payload"));
                LocalDate attendanceDate = parseLocalDate(first(row, "attendance_date", "operation_date"));
                if (attendanceDate == null) {
                    attendanceDate = parseLocalDate(first(payload, "attendance_date", "date"));
                }
                if (attendanceDate != null) {
                    seenDates.add(attendanceDate.toString());
                }
                String status = normalizePayrollAttendanceStatus(first(row, "final_attendance_status", "attendance_status"));
                if (status.isBlank()) {
                    status = normalizePayrollAttendanceStatus(first(payload, "final_attendance_status", "attendance_status", "status"));
                }
                if (status.isBlank()) {
                    status = normalizePayrollAttendanceStatus(row.get("status"));
                }
                otHours = otHours.add(parsePayrollHours(row.get("ot_hours")).max(parsePayrollHours(payload.get("ot_hours"))).max(parsePayrollHours(payload.get("ot_minutes")).divide(BigDecimal.valueOf(60), 6, RoundingMode.HALF_UP)));
                switch (status) {
                    case "half_day" -> {
                        halfDayCount = halfDayCount.add(BigDecimal.ONE);
                        presentDays = presentDays.add(BigDecimal.valueOf(0.5));
                        lopDays = lopDays.add(BigDecimal.valueOf(0.5));
                    }
                    case "leave", "paid_leave" -> {
                        leaveDays = leaveDays.add(BigDecimal.ONE);
                        paidLeaveDays = paidLeaveDays.add(BigDecimal.ONE);
                    }
                    case "lop", "unpaid_leave" -> {
                        BigDecimal payloadLop = number(payload.get("lop_days"));
                        lopDays = lopDays.add(payloadLop.max(BigDecimal.ONE));
                        unpaidLeaveDays = unpaidLeaveDays.add(BigDecimal.ONE);
                    }
                    case "absent" -> {
                        absentDays = absentDays.add(BigDecimal.ONE);
                        lopDays = lopDays.add(number(payload.get("lop_days")));
                    }
                    case "missed_punch" -> {
                        missedPunchDays = missedPunchDays.add(BigDecimal.ONE);
                        if ("treat_as_lop".equals(missedPunchTreatment)) {
                            lopDays = lopDays.add(BigDecimal.ONE);
                        } else if ("present_until_approval".equals(missedPunchTreatment)) {
                            presentDays = presentDays.add(BigDecimal.ONE);
                        }
                    }
                    case "holiday", "weekly_off" -> {
                    }
                    default -> presentDays = presentDays.add(BigDecimal.ONE);
                }
            }
        }
        BigDecimal notRecordedDays = attendanceRows.isEmpty() ? BigDecimal.ZERO : workingDays.subtract(BigDecimal.valueOf(seenDates.size())).max(BigDecimal.ZERO);
        BigDecimal divisor = "working_days".equals(lopBasis) ? workingDays : calendarDays;
        BigDecimal perDaySalary = divisor.signum() > 0 ? money(fixedMonthlySalary.divide(divisor, 6, RoundingMode.HALF_UP)) : BigDecimal.ZERO;
        BigDecimal payableDays = workingDays.subtract(lopDays).max(BigDecimal.ZERO);
        if ("calendar_days".equals(lopBasis)) {
            payableDays = payableDays.add(weekOffDays);
        }
        if (payableDays.compareTo(calendarDays) > 0) {
            payableDays = calendarDays;
        }
        boolean requiresAttention = missedPunchDays.signum() > 0 && "hold".equals(missedPunchTreatment);
        return map(
                "calendar_days", money(calendarDays),
                "working_days", money(workingDays),
                "present_days", money(presentDays),
                "half_day_count", money(halfDayCount),
                "leave_days", money(leaveDays),
                "paid_leave_days", money(paidLeaveDays),
                "unpaid_leave_days", money(unpaidLeaveDays),
                "lop_days", money(lopDays),
                "holiday_days", BigDecimal.ZERO,
                "week_off_days", money(weekOffDays),
                "absent_days", money(absentDays),
                "missed_punch_days", money(missedPunchDays),
                "not_recorded_days", money(notRecordedDays),
                "payable_days", money(payableDays),
                "ot_hours", money(otHours),
                "per_day_salary", perDaySalary,
                "lop_deduction", money(perDaySalary.multiply(lopDays)),
                "payment_status", requiresAttention ? "hold" : "pending",
                "processing_status", requiresAttention ? "attention_required" : "generated",
                "requires_attention", requiresAttention
        );
    }

    private String normalizePayrollAttendanceStatus(Object raw) {
        String status = clean(raw).toLowerCase(Locale.ROOT);
        if (Set.of("checked_in", "checked_out", "late", "wfh").contains(status)) {
            return "present";
        }
        if (Set.of("halfday", "half_day_present").contains(status)) {
            return "half_day";
        }
        if ("unpaid_leave".equals(status)) {
            return "lop";
        }
        if ("week_off".equals(status)) {
            return "weekly_off";
        }
        return status;
    }

    private BigDecimal parsePayrollHours(Object raw) {
        String text = clean(raw);
        if (text.isBlank()) {
            return BigDecimal.ZERO;
        }
        if (text.matches("^\\d{1,3}:\\d{1,2}(:\\d{1,2})?$")) {
            String[] parts = text.split(":");
            return BigDecimal.valueOf(Long.parseLong(parts[0])).add(BigDecimal.valueOf(Long.parseLong(parts[1])).divide(BigDecimal.valueOf(60), 6, RoundingMode.HALF_UP));
        }
        return number(text);
    }

    private Map<String, Object> payrollEarnings(Map<String, Object> assignment, List<Map<String, Object>> components, BigDecimal otHours, BigDecimal workingDays) {
        BigDecimal fixedMonthlySalary = number(assignment.get("fixed_monthly_salary"));
        BigDecimal annualCtc = number(assignment.get("annual_ctc"));
        if (annualCtc.signum() == 0) {
            annualCtc = fixedMonthlySalary.multiply(BigDecimal.valueOf(12));
        }
        List<Map<String, Object>> earnings = components.stream()
                .filter(component -> "earning".equals(clean(component.get("component_type"))))
                .toList();
        Map<String, Object> context = new LinkedHashMap<>();
        context.put("fixed_monthly_salary", fixedMonthlySalary);
        context.put("annual_ctc", annualCtc);
        context.put("basic", BigDecimal.ZERO);
        context.put("gross_so_far", BigDecimal.ZERO);
        Map<String, Object> basicComponent = findEarningComponent(earnings, "basic");
        Map<String, Object> daComponent = findEarningComponent(earnings, "da", "dearness", "dearness_allowance");
        BigDecimal basic = basicComponent.isEmpty() ? fixedMonthlySalary.multiply(BigDecimal.valueOf(0.4)) : componentAmount(basicComponent, context);
        context.put("basic", basic);
        context.put("gross_so_far", number(context.get("gross_so_far")).add(basic));
        BigDecimal da = daComponent.isEmpty() ? BigDecimal.ZERO : componentAmount(daComponent, context);
        context.put("gross_so_far", number(context.get("gross_so_far")).add(da));
        BigDecimal hra = componentOrDefault(earnings, context, basic.multiply(BigDecimal.valueOf(0.4)), "hra");
        context.put("gross_so_far", number(context.get("gross_so_far")).add(hra));
        BigDecimal medical = componentOrDefault(earnings, context, BigDecimal.ZERO, "medical");
        context.put("gross_so_far", number(context.get("gross_so_far")).add(medical));
        BigDecimal travel = componentOrDefault(earnings, context, BigDecimal.ZERO, "travel", "travelling");
        context.put("gross_so_far", number(context.get("gross_so_far")).add(travel));
        BigDecimal conveyance = componentOrDefault(earnings, context, BigDecimal.ZERO, "conveyance");
        context.put("gross_so_far", number(context.get("gross_so_far")).add(conveyance));
        BigDecimal special = componentOrDefault(earnings, context, BigDecimal.ZERO, "special");
        context.put("gross_so_far", number(context.get("gross_so_far")).add(special));
        BigDecimal bonus = componentOrDefault(earnings, context, BigDecimal.ZERO, "bonus", "incentive");
        context.put("gross_so_far", number(context.get("gross_so_far")).add(bonus));
        Map<String, Object> otComponent = findEarningComponent(earnings, "overtime", "ot");
        BigDecimal baseWithoutSpecial = basic.add(da).add(hra).add(medical).add(travel).add(conveyance);
        if (baseWithoutSpecial.add(special).compareTo(fixedMonthlySalary) < 0) {
            special = special.add(fixedMonthlySalary.subtract(baseWithoutSpecial).subtract(special));
        }
        BigDecimal configuredOtRate = number(otComponent.get("calculation_value"));
        BigDecimal fallbackOtRate = workingDays.signum() > 0 ? fixedMonthlySalary.divide(workingDays.multiply(BigDecimal.valueOf(8)), 6, RoundingMode.HALF_UP) : BigDecimal.ZERO;
        BigDecimal otRate = configuredOtRate.signum() > 0 ? configuredOtRate : fallbackOtRate;
        BigDecimal otAmount = asBoolean(assignment.get("ot_applicable"), false) ? otHours.multiply(otRate) : BigDecimal.ZERO;
        return map(
                "basic", money(basic),
                "basic_da", money(basic.add(da)),
                "hra", money(hra),
                "medical_allowance", money(medical),
                "travel_allowance", money(travel),
                "conveyance", money(conveyance),
                "special_allowance", money(special),
                "bonus_incentive", money(bonus),
                "ot_amount", money(otAmount),
                "ot_rate", money(otRate)
        );
    }

    private BigDecimal componentOrDefault(List<Map<String, Object>> components, Map<String, Object> context, BigDecimal fallback, String... needles) {
        Map<String, Object> component = findEarningComponent(components, needles);
        return component.isEmpty() ? fallback : componentAmount(component, context);
    }

    private Map<String, Object> findEarningComponent(List<Map<String, Object>> components, String... needles) {
        for (Map<String, Object> component : components) {
            String token = componentToken(component);
            Set<String> parts = Set.of(token.split("_"));
            for (String needle : needles) {
                if (token.contains(needle) || parts.contains(needle)) {
                    return component;
                }
            }
        }
        return Map.of();
    }

    private String componentToken(Map<String, Object> component) {
        return clean(component.get("component_code") + " " + component.get("component_name")).toLowerCase(Locale.ROOT);
    }

    private BigDecimal componentAmount(Map<String, Object> component, Map<String, Object> context) {
        BigDecimal value = number(component.get("calculation_value"));
        String method = clean(component.get("calculation_method"));
        return switch (method) {
            case "fixed_amount" -> value;
            case "percentage_of_fixed_monthly_salary" -> number(context.get("fixed_monthly_salary")).multiply(value).divide(BigDecimal.valueOf(100), 6, RoundingMode.HALF_UP);
            case "percentage_of_basic" -> number(context.get("basic")).multiply(value).divide(BigDecimal.valueOf(100), 6, RoundingMode.HALF_UP);
            case "percentage_of_ctc" -> number(context.get("annual_ctc")).divide(BigDecimal.valueOf(12), 6, RoundingMode.HALF_UP).multiply(value).divide(BigDecimal.valueOf(100), 6, RoundingMode.HALF_UP);
            case "percentage_of_gross" -> {
                BigDecimal gross = number(context.get("gross_so_far"));
                yield (gross.signum() == 0 ? number(context.get("fixed_monthly_salary")) : gross).multiply(value).divide(BigDecimal.valueOf(100), 6, RoundingMode.HALF_UP);
            }
            default -> BigDecimal.ZERO;
        };
    }

    private Map<String, Object> payrollStatutory(Map<String, Object> assignment, BigDecimal grossEarned, BigDecimal fixedMonthlySalary) {
        BigDecimal grossForEsi = grossEarned.signum() == 0 ? fixedMonthlySalary : grossEarned;
        boolean esiAllowed = asBoolean(assignment.get("esi_applicable"), false) && grossForEsi.compareTo(BigDecimal.valueOf(21000)) <= 0;
        String workState = clean(assignment.get("work_state")).toLowerCase(Locale.ROOT);
        return map(
                "esi_employee", esiAllowed ? money(grossForEsi.multiply(BigDecimal.valueOf(0.0075))) : BigDecimal.ZERO,
                "esi_employer", esiAllowed ? money(grossForEsi.multiply(BigDecimal.valueOf(0.0325))) : BigDecimal.ZERO,
                "professional_tax", asBoolean(assignment.get("pt_applicable"), false) && "karnataka".equals(workState) && fixedMonthlySalary.compareTo(BigDecimal.valueOf(25000)) >= 0 ? BigDecimal.valueOf(200) : BigDecimal.ZERO,
                "tds", BigDecimal.ZERO
        );
    }

    private Map<String, Object> recalculateMonthlyValues(Map<String, Object> row) {
        Map<String, Object> payload = jsonMap(row.get("payload"));
        BigDecimal grossSalary = money(number(row.get("gross_salary")).signum() == 0 ? number(row.get("fixed_monthly_salary")) : number(row.get("gross_salary")));
        BigDecimal calendarDays = number(row.get("calendar_days"));
        BigDecimal workingDays = number(row.get("working_days"));
        BigDecimal lopDays = number(row.get("lop_days"));
        String lopBasis = "working_days".equals(row.get("lop_calculation_basis")) ? "working_days" : "calendar_days";
        BigDecimal divisor = "working_days".equals(lopBasis) ? workingDays : calendarDays;
        BigDecimal salaryWorkedDays = money(divisor.subtract(lopDays).max(BigDecimal.ZERO));
        BigDecimal payableDays = salaryRegisterPayableDays(row, lopBasis);
        BigDecimal basicDa = money(number(row.get("basic_da")).signum() == 0 ? number(row.get("basic")) : number(row.get("basic_da")));
        BigDecimal perDaySalary = divisor.signum() > 0 ? money(grossSalary.divide(divisor, 6, RoundingMode.HALF_UP)) : money(row.get("per_day_salary"));
        BigDecimal basicDaEarned = divisor.signum() > 0 ? money(basicDa.multiply(salaryWorkedDays).divide(divisor, 6, RoundingMode.HALF_UP)) : BigDecimal.ZERO;
        BigDecimal pfEmployeeRate = numberOrDefault(payload.get("pf_employee_rate"), BigDecimal.valueOf(12)).divide(BigDecimal.valueOf(100), 6, RoundingMode.HALF_UP);
        BigDecimal pfEmployerRate = numberOrDefault(payload.get("pf_employer_rate"), BigDecimal.valueOf(12)).divide(BigDecimal.valueOf(100), 6, RoundingMode.HALF_UP);
        BigDecimal pfWageLimit = numberOrDefault(payload.get("pf_wage_limit"), BigDecimal.valueOf(15000));
        String pfDeductOn = clean(first(payload, "pf_deduct_on"));
        if (pfDeductOn.isBlank()) {
            pfDeductOn = clean(row.get("pf_deduct_on"));
        }
        if (pfDeductOn.isBlank()) {
            pfDeductOn = "wage_ceiling";
        }
        Object explicitPfApplicable = payload.containsKey("pf_applicable") ? payload.get("pf_applicable") : row.get("pf_applicable");
        boolean pfApplicable = explicitPfApplicable == null ? number(first(row, "pf_employee", "employee_pf")).signum() > 0 : asBoolean(explicitPfApplicable, false);
        BigDecimal wageCeilingBase = divisor.signum() > 0 ? money(pfWageLimit.multiply(salaryWorkedDays).divide(divisor, 6, RoundingMode.HALF_UP)) : BigDecimal.ZERO;
        boolean actualSalaryPf = Set.of("actual_salary", "actual_basic_da").contains(pfDeductOn);
        BigDecimal basicDaForPf = pfApplicable ? money(actualSalaryPf ? basicDaEarned : wageCeilingBase) : BigDecimal.ZERO;
        BigDecimal employeePf = pfApplicable ? money(basicDaForPf.multiply(pfEmployeeRate)) : BigDecimal.ZERO;
        BigDecimal employerPf = pfApplicable ? money(basicDaForPf.multiply(pfEmployerRate)) : BigDecimal.ZERO;
        BigDecimal grossEarned = money(perDaySalary.multiply(salaryWorkedDays));
        BigDecimal bonus = money(row.get("bonus_incentive"));
        BigDecimal otAmount = money(row.get("ot_amount"));
        BigDecimal foodDeduction = money(row.get("food_other_deduction"));
        BigDecimal otherDeduction = money(row.get("other_deduction"));
        BigDecimal totalDeductions = money(employeePf
                .add(number(row.get("esi_employee")))
                .add(number(row.get("professional_tax")))
                .add(number(row.get("tds")))
                .add(foodDeduction)
                .add(number(row.get("advance_deduction")))
                .add(number(row.get("loan_recovery"))));
        BigDecimal payableAfterDeduction = money(grossEarned.subtract(totalDeductions));
        BigDecimal netPayable = money(payableAfterDeduction.add(bonus).add(otAmount).subtract(otherDeduction));
        Map<String, Object> data = new LinkedHashMap<>(row);
        data.put("gross_salary", grossSalary);
        data.put("basic_da", basicDa);
        data.put("worked_days", payableDays);
        data.put("basic_da_earned", basicDaEarned);
        data.put("basic_da_for_pf", basicDaForPf);
        data.put("per_day_salary", perDaySalary);
        data.put("gross_earned", grossEarned);
        data.put("gross_earnings", money(grossEarned.add(bonus).add(otAmount)));
        data.put("pf_employee", employeePf);
        data.put("pf_employer", employerPf);
        data.put("employee_pf", employeePf);
        data.put("employer_pf", employerPf);
        data.put("food_other_deduction", foodDeduction);
        data.put("other_deduction", otherDeduction);
        data.put("total_deductions", totalDeductions);
        data.put("payable_after_deduction", payableAfterDeduction);
        data.put("total_earnings", grossEarned);
        data.put("net_payable", netPayable);
        return data;
    }

    private BigDecimal salaryRegisterPayableDays(Map<String, Object> row, String lopBasis) {
        BigDecimal calendarDays = number(row.get("calendar_days"));
        BigDecimal workedDays = number(row.get("working_days")).subtract(number(row.get("lop_days"))).max(BigDecimal.ZERO);
        BigDecimal weekOffDays = number(row.get("week_off_days"));
        BigDecimal payableDays = "calendar_days".equals(lopBasis) ? workedDays.add(weekOffDays) : workedDays;
        return money(calendarDays.signum() > 0 ? payableDays.min(calendarDays) : payableDays);
    }

    private YearMonth payrollYearMonth(String payrollMonth) {
        try {
            return YearMonth.parse(payrollMonth);
        } catch (RuntimeException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Payroll month must be in YYYY-MM format.");
        }
    }

    private String validateRequiredPayrollMonth(Object rawMonth) {
        String payrollMonth = clean(rawMonth);
        if (payrollMonth.isBlank()) {
            throwPayrollMonthValidation("Payroll month is required.");
        }
        try {
            YearMonth.parse(payrollMonth);
        } catch (RuntimeException exc) {
            throwPayrollMonthValidation("Payroll month must be in YYYY-MM format.");
        }
        return payrollMonth;
    }

    private void throwPayrollMonthValidation(String message) {
        throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, map("message", message, "errors", map("payroll_month", message)));
    }

    private void validatePaymentStatus(String rawStatus) {
        String paymentStatus = clean(rawStatus);
        if (!paymentStatus.isBlank() && !PAYMENT_STATUS_VALUES.contains(paymentStatus)) {
            throw new ApiException(
                    HttpStatus.UNPROCESSABLE_CONTENT,
                    map("message", "Select a valid payment status.", "errors", map("payment_status", "Invalid payment status."))
            );
        }
    }

    private int defaultWorkingDays(YearMonth month) {
        int days = 0;
        for (int day = 1; day <= month.lengthOfMonth(); day++) {
            if (month.atDay(day).getDayOfWeek().getValue() != 7) {
                days++;
            }
        }
        return days;
    }

    private BigDecimal money(Object value) {
        return number(value).setScale(2, RoundingMode.HALF_UP);
    }

    private BigDecimal numberOrDefault(Object value, BigDecimal fallback) {
        if (value == null || clean(value).isBlank()) {
            return fallback;
        }
        return number(value);
    }

    private void insertMonthlyProcessingAudit(AuthenticatedUser user, long entityId, String payrollMonth, Long rowId, Long employeeId, String action, Map<String, Object> newValue, String remarks) {
        jdbc().update("""
                INSERT INTO payroll_processing_audit_logs (
                  entity_id, payroll_month, monthly_processing_id, employee_id, action, previous_value, new_value, remarks, created_by
                )
                VALUES (?, ?, ?, ?, ?, '{}'::jsonb, CAST(? AS jsonb), ?, ?)
                """, entityId, payrollMonth, rowId, employeeId, action, json(newValue), remarks, user.id());
    }

    private Object monthlyValue(String field, Object value) {
        if (field.endsWith("_id")) {
            return asLong(value);
        }
        if (field.contains("days") || field.contains("count") || field.contains("hours") || field.contains("salary")
                || field.contains("amount") || field.contains("deduction") || field.contains("earnings")
                || field.contains("payable") || field.contains("tax") || field.contains("tds") || field.contains("esi")
                || field.contains("pf") || "basic".equals(field) || "hra".equals(field) || "conveyance".equals(field)
                || "special_allowance".equals(field)) {
            return number(value);
        }
        return blankToNull(clean(value));
    }

    private void recalculateMonthlyRow(long entityId, long rowId) {
        Map<String, Object> recalculated = recalculateMonthlyValues(monthlyProcessingRow(entityId, rowId));
        List<String> fields = List.of(
                "gross_salary", "basic_da", "worked_days", "basic_da_earned", "basic_da_for_pf",
                "per_day_salary", "gross_earned", "gross_earnings", "pf_employee", "pf_employer",
                "employee_pf", "employer_pf", "food_other_deduction", "other_deduction",
                "total_deductions", "payable_after_deduction", "total_earnings", "net_payable"
        );
        List<Object> values = new ArrayList<>();
        for (String field : fields) {
            values.add(monthlyValue(field, recalculated.get(field)));
        }
        values.add(rowId);
        values.add(entityId);
        jdbc().update("""
                UPDATE payroll_monthly_processing
                SET %s, updated_at = now()
                WHERE id = ? AND entity_id = ?
                """.formatted(String.join(", ", fields.stream().map(field -> field + " = ?").toList())), values.toArray());
    }

    private Long importMonthlyProcessingRow(AuthenticatedUser user, long entityId, Map<String, Object> row) {
        String payrollMonth = defaultText(row.get("payroll_month"), currentMonth());
        Long employeeId = asLong(row.get("employee_id"));
        if (employeeId == null && !clean(row.get("employee_code")).isBlank()) {
            List<Long> ids = jdbc().queryForList("""
                    SELECT employee_id
                    FROM payroll_employee_salary_assignments
                    WHERE entity_id = ? AND upper(employee_code) = upper(?) AND deleted_at IS NULL
                    ORDER BY id DESC
                    LIMIT 1
                    """, Long.class, entityId, clean(row.get("employee_code")));
            if (!ids.isEmpty()) {
                employeeId = ids.get(0);
            }
        }
        if (employeeId == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Employee is required for payroll import row.");
        }
        Map<String, Object> imported = new LinkedHashMap<>();
        for (String field : MONTHLY_PROCESSING_WRITE_FIELDS) {
            imported.put(field, row.get(field));
        }
        imported.put("entity_id", entityId);
        imported.put("payroll_month", payrollMonth);
        imported.put("employee_id", employeeId);
        imported.putIfAbsent("fixed_monthly_salary", row.get("net_payable"));
        imported.putIfAbsent("gross_salary", row.get("fixed_monthly_salary"));
        imported.putIfAbsent("payment_status", defaultText(row.get("payment_status"), "pending"));
        imported.putIfAbsent("processing_status", defaultText(row.get("processing_status"), "imported"));
        imported.putIfAbsent("lop_calculation_basis", defaultText(row.get("lop_calculation_basis"), "calendar_days"));
        imported.put("payload", jsonMap(row.get("payload")));
        Long id = upsertMonthlyProcessingRow(user, recalculateMonthlyValues(imported), true);
        return Objects.requireNonNull(id);
    }

    private Long firstSalaryAdviceBatchId(long entityId, String payrollMonth) {
        List<Long> ids = jdbc().queryForList("""
                SELECT id
                FROM payroll_salary_advice_batches
                WHERE entity_id = ? AND payroll_month = ? AND deleted_at IS NULL
                ORDER BY updated_at DESC, id DESC
                LIMIT 1
                """, Long.class, entityId, payrollMonth);
        return ids.isEmpty() ? null : ids.get(0);
    }

    private int insertPayoutLinesFromSalaryAdvice(AuthenticatedUser user, long entityId, long batchId, Long adviceBatchId) {
        if (adviceBatchId == null) {
            return 0;
        }
        return jdbc().update("""
                INSERT INTO payroll_payout_lines (
                  payout_batch_id, entity_id, salary_advice_line_id, employee_id, employee_code, employee_name,
                  department, designation, net_payable, status, payload, created_by, updated_by
                )
                SELECT ?, entity_id, id, employee_id, employee_code, employee_name, department, designation,
                  draft_net_payable_placeholder, 'draft', payload, ?, ?
                FROM payroll_salary_advice_lines
                WHERE batch_id = ? AND entity_id = ?
                """, batchId, user.id(), user.id(), adviceBatchId, entityId);
    }

    private int insertPayoutLinesFromMonthlyProcessing(AuthenticatedUser user, long entityId, long batchId, String payrollMonth) {
        return jdbc().update("""
                INSERT INTO payroll_payout_lines (
                  payout_batch_id, entity_id, employee_id, employee_code, employee_name, department, designation,
                  net_payable, status, payload, created_by, updated_by
                )
                SELECT ?, entity_id, employee_id, employee_code, employee_name, department_name, designation_name,
                  net_payable, 'draft', payload, ?, ?
                FROM payroll_monthly_processing
                WHERE entity_id = ? AND payroll_month = ?
                """, batchId, user.id(), user.id(), entityId, payrollMonth);
    }

    private void updatePayoutBatchTotals(long entityId, long batchId) {
        jdbc().update("""
                UPDATE payroll_payout_batches batch
                SET total_employees = totals.total_employees,
                    total_net_payable = totals.total_net_payable,
                    updated_at = now()
                FROM (
                  SELECT COUNT(*)::integer AS total_employees, COALESCE(SUM(net_payable), 0) AS total_net_payable
                  FROM payroll_payout_lines
                  WHERE payout_batch_id = ? AND entity_id = ?
                ) totals
                WHERE batch.id = ? AND batch.entity_id = ?
                """, batchId, entityId, batchId, entityId);
    }

    private Map<String, Object> payoutBatch(long entityId, Long batchId) {
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT *
                FROM payroll_payout_batches
                WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                LIMIT 1
                """, batchId, entityId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Payout batch not found.");
        }
        Map<String, Object> batch = rowPayload(rows.get(0));
        batch.put("lines", rowPayloads(jdbc().queryForList("""
                SELECT *
                FROM payroll_payout_lines
                WHERE payout_batch_id = ? AND entity_id = ?
                ORDER BY employee_name ASC, id ASC
                """, batchId, entityId)));
        return batch;
    }

    private List<Map<String, Object>> reportRows(long entityId, String reportKey, Map<String, String> filters) {
        String key = reportKey.toLowerCase(Locale.ROOT);
        String month = clean(firstString(filters, "month", "payroll_month"));
        if (key.contains("leave") || key.contains("lop")) {
            return rowPayloads(jdbc().queryForList("""
                    SELECT *
                    FROM payroll_leave_applications
                    WHERE entity_id = ? AND deleted_at IS NULL
                    ORDER BY updated_at DESC, id DESC
                    LIMIT 500
                    """, entityId));
        }
        if (key.contains("attendance") || key.contains("check") || key.contains("punch") || key.contains("tracking")) {
            return rowPayloads(jdbc().queryForList("""
                    SELECT *
                    FROM payroll_attendance_records
                    WHERE entity_id = ? AND deleted_at IS NULL
                    ORDER BY updated_at DESC, id DESC
                    LIMIT 500
                    """, entityId));
        }
        if (key.contains("payout") || key.contains("payment") || key.contains("disbursement")) {
            return rowPayloads(jdbc().queryForList("""
                    SELECT *
                    FROM payroll_payout_lines
                    WHERE entity_id = ?
                    ORDER BY updated_at DESC, id DESC
                    LIMIT 500
                    """, entityId));
        }
        List<Object> params = new ArrayList<>(List.of(entityId));
        String where = "entity_id = ?";
        if (!month.isBlank()) {
            where += " AND payroll_month = ?";
            params.add(month);
        }
        return rowPayloads(jdbc().queryForList("""
                SELECT *
                FROM payroll_monthly_processing
                WHERE %s
                ORDER BY employee_name ASC, id ASC
                LIMIT 500
                """.formatted(where), params.toArray()));
    }

    private Map<String, Object> payrollTicket(long entityId, Long ticketId) {
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT *
                FROM payroll_tickets
                WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                LIMIT 1
                """, ticketId, entityId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Payroll ticket not found.");
        }
        Map<String, Object> ticket = rowPayload(rows.get(0));
        ticket.put("comments", rowPayloads(jdbc().queryForList("""
                SELECT *
                FROM payroll_ticket_comments
                WHERE entity_id = ? AND ticket_id = ?
                ORDER BY created_at ASC, id ASC
                """, entityId, ticketId)));
        return ticket;
    }

    private String titleFromKey(String key) {
        String text = clean(key).replace('-', ' ').replace('_', ' ');
        if (text.isBlank()) {
            return "Payroll Report";
        }
        StringBuilder result = new StringBuilder();
        for (String part : text.split(" ")) {
            if (!part.isBlank()) {
                result.append(part.substring(0, 1).toUpperCase(Locale.ROOT)).append(part.substring(1)).append(' ');
            }
        }
        return result.toString().trim();
    }

    private String firstString(Map<String, String> values, String... keys) {
        if (values == null) {
            return "";
        }
        for (String key : keys) {
            String value = values.get(key);
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return "";
    }

    private String defaultText(Object value, String fallback) {
        String text = clean(value);
        return text.isBlank() ? fallback : text;
    }

    private long longOrZero(Object value) {
        Long number = asLong(value);
        return number == null ? 0L : number;
    }

    private Timestamp timestamp(Object value) {
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        try {
            return Timestamp.from(OffsetDateTime.parse(text).toInstant());
        } catch (Exception ignored) {
            return Timestamp.valueOf(text.length() == 10 ? text + " 00:00:00" : text.replace('T', ' ').replace("Z", ""));
        }
    }

    private long requirePayrollAdmin(Authentication authentication, Long entityId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requireEntityId(entityId);
        try {
            ensureEntityExists(normalizedEntityId);
            Map<String, Object> context = payrollAccessContext(user, normalizedEntityId);
            if (!"admin".equals(context.get("role_category"))) {
                throw new ApiException(HttpStatus.FORBIDDEN, "You do not have permission to access this payroll resource.");
            }
            return normalizedEntityId;
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private long requirePayrollAccess(Authentication authentication, Long entityId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requireEntityId(entityId);
        try {
            ensureEntityExists(normalizedEntityId);
            Map<String, Object> context = payrollAccessContext(user, normalizedEntityId);
            if (!Boolean.TRUE.equals(context.get("tracked"))) {
                throw new ApiException(HttpStatus.FORBIDDEN, "You do not have permission to access this payroll resource.");
            }
            return normalizedEntityId;
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> payrollAccessContext(AuthenticatedUser user, long entityId) {
        String email = clean(user.email()).toLowerCase(Locale.ROOT);
        if (email.isBlank() || !hasEffectivePayrollModule(user)) {
            return map("tracked", false, "role_category", "unmapped", "permissions", permissions("user"));
        }
        boolean platformAdmin = user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role());
        if (!businessAssignmentAllowsEntity(user, entityId)) {
            return map("tracked", false, "email", email, "username", user.username(), "role_category", "unmapped", "permissions", permissions("user"));
        }
        List<Map<String, Object>> rows = activePayrollUserRows(email);
        for (Map<String, Object> row : rows) {
            Map<String, Object> payload = jsonMap(row.get("payload"));
            Set<Long> entityIds = allowedEntityIds(List.of(row));
            if (!entityIds.isEmpty() && !entityIds.contains(entityId)) {
                continue;
            }
            String role = clean(first(payload, "payroll_role", "role", "role_name"));
            String category = platformAdmin ? "admin" : isAdminRole(role) ? "admin" : isApproverRole(role) ? "approver" : "user";
            return map(
                    "tracked", true,
                    "email", email,
                    "username", user.username(),
                    "payroll_user", row,
                    "employee", employeeFromPayrollUser(entityId, payload),
                    "role_category", category,
                    "permissions", permissions(category)
            );
        }
        String category = "admin";
        return map(
                "tracked", true,
                "email", email,
                "username", user.username(),
                "role_category", category,
                "permissions", permissions(category)
        );
    }

    private Map<String, Object> serializeAccessContext(Map<String, Object> context) {
        Map<String, Object> payrollUser = mapValue(context.get("payroll_user"));
        Map<String, Object> payload = jsonMap(payrollUser.get("payload"));
        Map<String, Object> employee = mapValue(context.get("employee"));
        String roleCategory = clean(context.get("role_category"));
        Map<String, Object> permissions = mapValue(context.get("permissions"));
        return map(
                "user_id", payrollUser.get("id"),
                "username", first(payload, "user_name", "username"),
                "email", first(payload, "email", "user_email"),
                "role_category", roleCategory.isBlank() ? "unmapped" : roleCategory,
                "payroll_role", first(payload, "payroll_role", "role"),
                "employee_id", employee.get("id"),
                "employee_code", first(employee, "employeeCode", "employee_code"),
                "employee_name", first(employee, "employeeName", "employee_name"),
                "department_id", first(employee, "departmentId", "department_id"),
                "designation_id", first(employee, "designationId", "designation_id"),
                "reporting_manager_id", first(employee, "reportingManagerId", "reporting_manager_id"),
                "allowed_permissions", permissions,
                "is_payroll_admin", "admin".equals(roleCategory),
                "is_payroll_user", "user".equals(roleCategory),
                "permissions", permissions,
                "employee", employee.isEmpty() ? null : employee,
                "user", payrollUser.isEmpty() ? null : map("id", payrollUser.get("id"), "user_name", first(payload, "user_name", "username"), "email", payload.get("email"), "status", payload.get("status"))
        );
    }

    private Map<String, Object> employeeFromPayrollUser(long entityId, Map<String, Object> payload) {
        Long employeeId = asLong(first(payload, "linked_employee_id", "employee_id"));
        if (employeeId != null) {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT id, record_code, display_name, payload
                    FROM payroll_master_records
                    WHERE id = ? AND entity_id = ? AND master_type = 'employee' AND deleted_at IS NULL
                    LIMIT 1
                    """, employeeId, entityId);
            if (!rows.isEmpty()) {
                Map<String, Object> employeePayload = jsonMap(rows.get(0).get("payload"));
                return map(
                        "id", rows.get(0).get("id"),
                        "employeeCode", first(employeePayload, "employee_code", "employeeCode", "record_code"),
                        "employeeName", first(employeePayload, "display_name", "employee_name", "employeeName"),
                        "department", first(employeePayload, "department", "department_name"),
                        "designation", first(employeePayload, "designation", "designation_name"),
                        "workEmail", first(employeePayload, "work_email", "email"),
                        "personalEmail", employeePayload.get("personal_email")
                );
            }
        }
        return map(
                "id", employeeId,
                "employeeCode", first(payload, "employee_code", "employeeCode"),
                "employeeName", first(payload, "employee_name", "linked_employee"),
                "department", first(payload, "department", "department_name"),
                "designation", first(payload, "designation", "designation_name"),
                "workEmail", first(payload, "email", "work_email"),
                "personalEmail", null
        );
    }

    private List<Map<String, Object>> payrollUserRows(String email) {
        if (clean(email).isBlank()) {
            return List.of();
        }
        return rowPayloads(jdbc().queryForList("""
                SELECT id, entity_id, record_code, display_name, payload, is_active
                FROM payroll_master_records
                WHERE master_type = 'payroll_user'
                  AND deleted_at IS NULL
                  AND lower(payload->>'email') = lower(?)
                ORDER BY updated_at DESC, id DESC
                """, email));
    }

    private List<Map<String, Object>> activePayrollUserRows(String email) {
        return payrollUserRows(email).stream()
                .filter(row -> asBoolean(row.get("is_active"), false))
                .filter(row -> !inactiveStatus(jsonMap(row.get("payload")).get("status")))
                .toList();
    }

    private Set<Long> allowedEntityIds(List<Map<String, Object>> payrollUserRows) {
        java.util.LinkedHashSet<Long> ids = new java.util.LinkedHashSet<>();
        for (Map<String, Object> row : payrollUserRows) {
            Map<String, Object> payload = jsonMap(row.get("payload"));
            for (Object item : listValue(first(payload, "entity_access", "entity_ids"))) {
                Long id = asLong(item);
                if (id != null) {
                    ids.add(id);
                }
            }
        }
        return ids;
    }

    private BusinessAssignmentScope businessAssignmentScope(AuthenticatedUser user, long workspaceId) {
        if (user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role())) {
            return BusinessAssignmentScope.unrestricted();
        }
        String email = clean(user.email());
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT entity_ids, group_ids
                FROM business_user_assignments
                WHERE workspace_id = ?
                  AND status = 'active'
                  AND removed_at IS NULL
                  AND (assigned_user_id = ? OR lower(assigned_email) = lower(?))
                """, workspaceId, user.id(), email);
        if (rows.isEmpty()) {
            return BusinessAssignmentScope.unrestricted();
        }
        java.util.LinkedHashSet<Long> entityIds = new java.util.LinkedHashSet<>();
        java.util.LinkedHashSet<Long> groupIds = new java.util.LinkedHashSet<>();
        for (Map<String, Object> row : rows) {
            for (Object item : listValue(normalizeValue(row.get("entity_ids")))) {
                Long id = asLong(item);
                if (id != null) {
                    entityIds.add(id);
                }
            }
            for (Object item : listValue(normalizeValue(row.get("group_ids")))) {
                Long id = asLong(item);
                if (id != null) {
                    groupIds.add(id);
                }
            }
        }
        return new BusinessAssignmentScope(entityIds, groupIds);
    }

    private boolean businessAssignmentAllowsEntity(AuthenticatedUser user, long entityId) {
        if (user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role())) {
            return true;
        }
        Long workspaceId = entityWorkspaceId(entityId);
        if (workspaceId == null) {
            return false;
        }
        BusinessAssignmentScope scope = businessAssignmentScope(user, workspaceId);
        if (scope.isUnrestricted()) {
            return true;
        }
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT id, group_id
                FROM companies
                WHERE id = ?
                LIMIT 1
                """, entityId);
        return !rows.isEmpty() && businessAssignmentAllowsCompany(scope, rows.get(0));
    }

    private boolean businessAssignmentAllowsCompany(BusinessAssignmentScope scope, Map<String, Object> row) {
        if (scope.isUnrestricted()) {
            return true;
        }
        Long entityId = asLong(row.get("id"));
        Long groupId = asLong(row.get("group_id"));
        return entityId != null && scope.entityIds().contains(entityId)
                || groupId != null && scope.groupIds().contains(groupId);
    }

    private Map<String, Object> saveSingleton(Authentication authentication, String table, List<String> fields, Map<String, Object> payload, Long recordId, long entityId, String message) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        try {
            String setupStatus = completedMode(payload) ? "completed" : "draft";
            List<Object> values = new ArrayList<>();
            values.add(entityId);
            for (String field : fields) {
                values.add(valueForField(field, payload.get(field)));
            }
            values.add(setupStatus);
            values.add(user.id());
            values.add(user.id());

            Long id;
            if (recordId == null) {
                String columns = "entity_id, " + String.join(", ", fields) + ", setup_status, created_by, updated_by";
                String placeholders = String.join(", ", java.util.Collections.nCopies(fields.size() + 4, "?"));
                String updates = updateAssignments(fields, true);
                id = jdbc().queryForObject("""
                        INSERT INTO %s (%s)
                        VALUES (%s)
                        ON CONFLICT (entity_id)
                        DO UPDATE SET %s
                        RETURNING id
                        """.formatted(table, columns, placeholders, updates), Long.class, values.toArray());
            } else {
                List<Object> updateValues = new ArrayList<>();
                for (String field : fields) {
                    updateValues.add(valueForField(field, payload.get(field)));
                }
                updateValues.add(setupStatus);
                updateValues.add(user.id());
                updateValues.add(recordId);
                updateValues.add(entityId);
                jdbc().update("""
                        UPDATE %s
                        SET %s, setup_status = ?, updated_by = ?, updated_at = now()
                        WHERE id = ? AND entity_id = ?
                        """.formatted(table, updateAssignments(fields, false)), updateValues.toArray());
                id = recordId;
            }
            return map("success", true, "data", rowById(table, Objects.requireNonNull(id)), "message", message);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> singletonByEntity(String table, Long entityId, String emptyMessage) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM " + table + " WHERE entity_id = ? LIMIT 1", entityId);
            if (rows.isEmpty()) {
                return map("success", true, "data", null, "message", emptyMessage);
            }
            return envelope(rowPayload(rows.get(0)));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> masterRecord(MasterDefinition definition, long entityId, Long recordId) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_master_records
                    WHERE id = ? AND entity_id = ? AND master_type = ? AND deleted_at IS NULL
                    LIMIT 1
                    """, recordId, entityId, definition.masterType());
            if (rows.isEmpty()) {
                throw new ApiException(HttpStatus.NOT_FOUND, definition.label() + " record not found.");
            }
            return rowPayload(rows.get(0));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Long insertSalaryStructure(AuthenticatedUser user, long entityId, Map<String, Object> payload) {
        List<Object> values = new ArrayList<>();
        values.add(entityId);
        for (String field : SALARY_STRUCTURE_FIELDS) {
            values.add(valueForField(field, payload.get(field)));
        }
        values.add(completedMode(payload) ? "completed" : "draft");
        values.add(user.id());
        values.add(user.id());
        String columns = "entity_id, " + String.join(", ", SALARY_STRUCTURE_FIELDS) + ", setup_status, created_by, updated_by";
        String placeholders = String.join(", ", java.util.Collections.nCopies(SALARY_STRUCTURE_FIELDS.size() + 4, "?"));
        return jdbc().queryForObject("INSERT INTO payroll_salary_structures (" + columns + ") VALUES (" + placeholders + ") RETURNING id", Long.class, values.toArray());
    }

    private void updateSalaryStructure(AuthenticatedUser user, long entityId, long recordId, Map<String, Object> payload) {
        salaryStructure(entityId, recordId, false);
        List<Object> values = new ArrayList<>();
        for (String field : SALARY_STRUCTURE_FIELDS) {
            values.add(valueForField(field, payload.get(field)));
        }
        values.add(completedMode(payload) ? "completed" : "draft");
        values.add(user.id());
        values.add(recordId);
        values.add(entityId);
        jdbc().update("""
                UPDATE payroll_salary_structures
                SET %s, setup_status = ?, updated_by = ?, updated_at = now()
                WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                """.formatted(updateAssignments(SALARY_STRUCTURE_FIELDS, false)), values.toArray());
    }

    private Map<String, Object> salaryStructure(Long entityId, Long recordId, boolean withChildren) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_salary_structures
                    WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                    LIMIT 1
                    """, recordId, entityId);
            if (rows.isEmpty()) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Salary structure not found.");
            }
            Map<String, Object> data = rowPayload(rows.get(0));
            if (withChildren) {
                data.put("components", rowPayloads(jdbc().queryForList("""
                        SELECT *
                        FROM payroll_salary_components
                        WHERE salary_structure_id = ? AND entity_id = ?
                        ORDER BY display_order ASC, id ASC
                        """, recordId, entityId)));
                List<Map<String, Object>> statutory = jdbc().queryForList("""
                        SELECT *
                        FROM payroll_salary_statutory_rules
                        WHERE salary_structure_id = ? AND entity_id = ?
                        ORDER BY id DESC
                        LIMIT 1
                        """, recordId, entityId);
                data.put("statutory_rules", statutory.isEmpty() ? Map.of() : rowPayload(statutory.get(0)));
            }
            return data;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private void replaceComponents(long entityId, long structureId, List<Map<String, Object>> components) {
        jdbc().update("DELETE FROM payroll_salary_components WHERE salary_structure_id = ? AND entity_id = ?", structureId, entityId);
        AuthenticatedUser synthetic = new AuthenticatedUser(0, "system", "", "", "SYSTEM", true, null, null, List.of(), List.of(), Map.of());
        for (Map<String, Object> component : components) {
            insertComponent(synthetic, entityId, structureId, component);
        }
    }

    private void insertComponent(AuthenticatedUser user, long entityId, long structureId, Map<String, Object> payload) {
        List<Object> values = new ArrayList<>();
        values.add(structureId);
        values.add(entityId);
        for (String field : SALARY_COMPONENT_FIELDS) {
            values.add(valueForField(field, payload.get(field)));
        }
        String columns = "salary_structure_id, entity_id, " + String.join(", ", SALARY_COMPONENT_FIELDS);
        String placeholders = String.join(", ", java.util.Collections.nCopies(SALARY_COMPONENT_FIELDS.size() + 2, "?"));
        jdbc().update("INSERT INTO payroll_salary_components (" + columns + ") VALUES (" + placeholders + ")", values.toArray());
    }

    private void updateComponent(long entityId, long structureId, long componentId, Map<String, Object> payload) {
        component(entityId, structureId, componentId);
        List<Object> values = new ArrayList<>();
        for (String field : SALARY_COMPONENT_FIELDS) {
            values.add(valueForField(field, payload.get(field)));
        }
        values.add(componentId);
        values.add(structureId);
        values.add(entityId);
        jdbc().update("""
                UPDATE payroll_salary_components
                SET %s, updated_at = now()
                WHERE id = ? AND salary_structure_id = ? AND entity_id = ?
                """.formatted(updateAssignments(SALARY_COMPONENT_FIELDS, false)), values.toArray());
    }

    private Map<String, Object> component(long entityId, long structureId, long componentId) {
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT *
                FROM payroll_salary_components
                WHERE id = ? AND salary_structure_id = ? AND entity_id = ?
                LIMIT 1
                """, componentId, structureId, entityId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Salary component not found.");
        }
        return rowPayload(rows.get(0));
    }

    private void saveStatutoryRules(AuthenticatedUser user, long entityId, long structureId, Map<String, Object> payload) {
        List<Object> values = new ArrayList<>();
        values.add(structureId);
        values.add(entityId);
        for (String field : STATUTORY_FIELDS) {
            values.add(valueForField(field, payload.get(field)));
        }
        values.add(user.id());
        values.add(user.id());
        String columns = "salary_structure_id, entity_id, " + String.join(", ", STATUTORY_FIELDS) + ", created_by, updated_by";
        String placeholders = String.join(", ", java.util.Collections.nCopies(STATUTORY_FIELDS.size() + 4, "?"));
        List<String> updates = new ArrayList<>();
        for (String field : STATUTORY_FIELDS) {
            updates.add(field + " = EXCLUDED." + field);
        }
        updates.add("updated_by = EXCLUDED.updated_by");
        updates.add("updated_at = now()");
        jdbc().update("""
                INSERT INTO payroll_salary_statutory_rules (%s)
                VALUES (%s)
                ON CONFLICT (salary_structure_id)
                DO UPDATE SET %s
                """.formatted(columns, placeholders, String.join(", ", updates)), values.toArray());
    }

    private Long insertAssignment(AuthenticatedUser user, long entityId, Map<String, Object> payload) {
        List<Object> values = assignmentValues(user, entityId, payload);
        String columns = "entity_id, " + String.join(", ", ASSIGNMENT_FIELDS) + ", created_by, updated_by";
        String placeholders = String.join(", ", java.util.Collections.nCopies(ASSIGNMENT_FIELDS.size() + 3, "?"));
        return jdbc().queryForObject("INSERT INTO payroll_employee_salary_assignments (" + columns + ") VALUES (" + placeholders + ") RETURNING id", Long.class, values.toArray());
    }

    private void updateAssignment(AuthenticatedUser user, long entityId, long recordId, Map<String, Object> payload) {
        salaryAssignment(entityId, recordId);
        Map<String, Object> normalized = normalizedAssignmentPayload(payload);
        List<Object> values = new ArrayList<>();
        for (String field : ASSIGNMENT_FIELDS) {
            values.add(valueForField(field, normalized.get(field)));
        }
        values.add(user.id());
        values.add(recordId);
        values.add(entityId);
        jdbc().update("""
                UPDATE payroll_employee_salary_assignments
                SET %s, updated_by = ?, updated_at = now()
                WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                """.formatted(updateAssignments(ASSIGNMENT_FIELDS, false)), values.toArray());
    }

    private List<Object> assignmentValues(AuthenticatedUser user, long entityId, Map<String, Object> payload) {
        Map<String, Object> normalized = normalizedAssignmentPayload(payload);
        List<Object> values = new ArrayList<>();
        values.add(entityId);
        for (String field : ASSIGNMENT_FIELDS) {
            values.add(valueForField(field, normalized.get(field)));
        }
        values.add(user.id());
        values.add(user.id());
        return values;
    }

    private Map<String, Object> normalizedAssignmentPayload(Map<String, Object> payload) {
        Map<String, Object> normalized = new LinkedHashMap<>(payload);
        normalized.putIfAbsent("payroll_start_month", currentMonth());
        normalized.putIfAbsent("effective_from", normalized.get("payroll_start_month"));
        normalized.putIfAbsent("status", "active");
        return normalized;
    }

    private Map<String, Object> salaryAssignment(Long entityId, Long recordId) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM payroll_employee_salary_assignments
                    WHERE id = ? AND entity_id = ? AND deleted_at IS NULL
                    LIMIT 1
                    """, recordId, entityId);
            if (rows.isEmpty()) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Salary assignment not found.");
            }
            return rowPayload(rows.get(0));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> rowById(String table, long id) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM " + table + " WHERE id = ? LIMIT 1", id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Record not found.");
        }
        return rowPayload(rows.get(0));
    }

    private void ensureDefaultRecords(MasterDefinition definition, long entityId) {
        if (definition.defaultRecords().isEmpty()) {
            return;
        }
        for (Map<String, Object> defaultPayload : definition.defaultRecords()) {
            String code = clean(defaultPayload.get(definition.codeField()));
            if (code.isBlank() || exists("""
                    SELECT 1 FROM payroll_master_records
                    WHERE entity_id = ? AND master_type = ? AND lower(record_code) = lower(?) AND deleted_at IS NULL
                    LIMIT 1
                    """, entityId, definition.masterType(), code)) {
                continue;
            }
            jdbc().update("""
                    INSERT INTO payroll_master_records (
                        entity_id, master_type, record_code, display_name, payload, setup_status, is_active, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, CAST(? AS jsonb), 'completed', TRUE, now(), now())
                    """, entityId, definition.masterType(), code, clean(defaultPayload.get(definition.nameField())), json(defaultPayload));
        }
    }

    private MasterDefinition masterDefinition(String group, String route) {
        Map<String, MasterDefinition> groupDefinitions = masterDefinitions.get(clean(group));
        if (groupDefinitions == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Payroll route group not found.");
        }
        MasterDefinition definition = groupDefinitions.get(clean(route));
        if (definition == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Payroll master route not found.");
        }
        return definition;
    }

    private Map<String, Map<String, MasterDefinition>> buildMasterDefinitions() {
        Map<String, Map<String, MasterDefinition>> groups = new LinkedHashMap<>();
        groups.put("business-settings", definitions(
                def("compliance-details", "compliance_details", "Compliance Details", "state_applicability", null, true, List.of("state_applicability")),
                def("organization-units", "organization_unit", "Organization Unit", "unit_name", "unit_code", false, List.of("unit_type", "unit_name", "unit_code")),
                def("users", "payroll_user", "Payroll User", "user_name", "email", false, List.of("user_name", "email", "payroll_role")),
                def("roles", "payroll_role", "Payroll Role", "role_name", "role_code", false, List.of("role_name", "role_code"),
                        List.of(
                                map("role_name", "Payroll Admin", "role_code", "PAY_ADMIN", "view_payroll", true, "edit_masters", true, "approve_requests", true, "process_payroll", true, "view_reports", true, "manage_settings", true),
                                map("role_name", "Payroll User", "role_code", "PAY_USER", "view_payroll", true, "edit_masters", false, "approve_requests", false, "process_payroll", false, "view_reports", false, "manage_settings", false),
                                map("role_name", "Payroll Approver", "role_code", "PAY_APPROVER", "view_payroll", true, "edit_masters", false, "approve_requests", true, "process_payroll", false, "view_reports", false, "manage_settings", false)
                        )),
                def("departments", "payroll_department", "Payroll Department", "department_name", "department_code", false, List.of("department_name", "department_code")),
                def("designations", "payroll_designation", "Payroll Designation", "designation_name", "designation_code", false, List.of("designation_name", "designation_code")),
                def("function-roles", "payroll_function_role", "Payroll Function Role", "function_role_name", "function_role_code", false, List.of("function_role_name", "function_role_code"))
        ));
        groups.put("employee-management", definitions(
                def("employees", "employee", "Employee", "display_name", "employee_code", false, List.of("employee_code", "display_name")),
                def("tds", "employee_tds", "Employee TDS Profile", "employee_name", "tds_profile_code", false, List.of("tds_profile_code", "employee_name")),
                def("asset-master", "employee_asset_master", "Asset Master", "asset_name", "asset_code", false, List.of("asset_name", "asset_code")),
                def("document-master", "employee_document_master", "Document Master", "document_name", "document_code", false, List.of("document_name", "document_code")),
                def("policies", "employee_policy", "Policy", "policy_name", "policy_code", false, List.of("policy_name", "policy_code"))
        ));
        groups.put("leave-management", definitions(
                def("leave-templates", "leave_template", "Leave Template", "template_name", "template_code", false, List.of("template_name", "template_code")),
                def("general-settings", "leave_general_settings", "Leave General Settings", "settings_name", null, true, List.of("settings_name")),
                def("holiday-settings", "holiday", "Holiday", "holiday_name", "holiday_code", false, List.of("holiday_name", "holiday_code")),
                def("leave-types", "leave_type", "Leave Type", "leave_type_name", "leave_type_code", false, List.of("leave_type_name", "leave_type_code")),
                def("weekly-off-rules", "weekly_off_rule", "Weekly Off Rule", "rule_name", "rule_code", false, List.of("rule_name", "rule_code"),
                        List.of(map("rule_name", "Saturday & Sunday", "rule_code", "SAT_SUN"), map("rule_name", "Sunday Only", "rule_code", "SUN_ONLY"))),
                def("employee-categories", "employee_category", "Employee Category", "category_name", "category_code", false, List.of("category_name", "category_code"),
                        List.of(map("category_name", "Permanent Employee", "category_code", "PERMANENT_EMPLOYEE"), map("category_name", "Contract Employee", "category_code", "CONTRACT_EMPLOYEE"))),
                def("states", "state_master", "State", "state_name", "state_code", false, List.of("state_name", "state_code"),
                        List.of(map("state_name", "Karnataka", "state_code", "KA"), map("state_name", "Maharashtra", "state_code", "MH")))
        ));
        groups.put("attendance-management", definitions(
                def("devices", "attendance_device", "Attendance Device", "device_name", "device_code", false, List.of("device_name", "device_code")),
                def("general-settings", "attendance_general_settings", "Attendance General Settings", "settings_name", null, true, List.of("settings_name")),
                def("shifts", "attendance_shift", "Shift", "shift_name", "shift_code", false, List.of("shift_name", "shift_code")),
                def("employee-shift-mappings", "employee_shift_mapping", "Employee Shift Mapping", "employee_name", "mapping_code", false, List.of("mapping_code", "employee_name")),
                def("user-shift-specific-settings", "user_shift_specific_settings", "User Shift Specific Settings", "employee_name", "settings_code", false, List.of("settings_code", "employee_name")),
                def("geofence-settings", "geofence_setting", "Geofence Setting", "location_name", "location_code", false, List.of("location_name", "location_code")),
                def("ot-rules", "ot_rule", "OT Rule", "ot_rule_name", "ot_rule_code", false, List.of("ot_rule_name", "ot_rule_code")),
                def("rosters", "roster", "Roster", "roster_name", "roster_code", false, List.of("roster_name", "roster_code")),
                def("attendance-color-settings", "attendance_color_setting", "Attendance Color Setting", "status_name", "status_code", false, List.of("status_name", "status_code"))
        ));
        groups.put("salary-advice", definitions(
                def("processing-settings", "payroll_processing_settings", "Payroll Processing Settings", "settings_name", "record_code", true, List.of("settings_name"))
        ));
        return groups;
    }

    private static Map<String, MasterDefinition> definitions(MasterDefinition... definitions) {
        Map<String, MasterDefinition> result = new LinkedHashMap<>();
        for (MasterDefinition definition : definitions) {
            result.put(definition.route(), definition);
        }
        return result;
    }

    private static MasterDefinition def(String route, String type, String label, String nameField, String codeField, boolean singleton, List<String> requiredFields) {
        return new MasterDefinition(route, type, label, nameField, codeField, singleton, requiredFields, List.of());
    }

    private static MasterDefinition def(String route, String type, String label, String nameField, String codeField, boolean singleton, List<String> requiredFields, List<Map<String, Object>> defaultRecords) {
        return new MasterDefinition(route, type, label, nameField, codeField, singleton, requiredFields, defaultRecords);
    }

    private long workspaceId(Authentication authentication, Long workspaceHint) {
        return corePlatformService.currentWorkspaceId(authentication, workspaceHint);
    }

    private long requireEntityId(Long entityId) {
        if (entityId == null || entityId <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "entity_id is required.");
        }
        return entityId;
    }

    private void ensureEntityExists(long entityId) {
        if (!exists("SELECT 1 FROM companies WHERE id = ? LIMIT 1", entityId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Selected entity does not exist.");
        }
    }

    private Long entityWorkspaceId(long entityId) {
        List<Long> rows = jdbc().queryForList("SELECT workspace_id FROM companies WHERE id = ? LIMIT 1", Long.class, entityId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private boolean hasEffectivePayrollModule(AuthenticatedUser user) {
        if (user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role())) {
            return true;
        }
        for (String moduleKey : user.effectiveFeatures()) {
            if ("payroll".equals(accessKey(moduleKey))) {
                return true;
            }
        }
        Map<String, Object> effectiveAccess = mapValue(user.effectiveAccess());
        for (Object moduleKey : listValue(effectiveAccess.get("modules"))) {
            if ("payroll".equals(accessKey(moduleKey))) {
                return true;
            }
        }
        return false;
    }

    private ModuleEntityScope moduleEntityScope(AuthenticatedUser user, String moduleKey) {
        if (user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role())) {
            return ModuleEntityScope.unrestricted();
        }
        Map<String, Object> entitiesByModule = mapValue(mapValue(user.effectiveAccess()).get("entities"));
        String normalizedModuleKey = accessKey(moduleKey);
        for (Map.Entry<String, Object> entry : entitiesByModule.entrySet()) {
            if (!normalizedModuleKey.equals(accessKey(entry.getKey()))) {
                continue;
            }
            java.util.LinkedHashSet<String> keys = new java.util.LinkedHashSet<>();
            for (Object item : listValue(normalizeValue(entry.getValue()))) {
                String key = accessKey(item);
                if (!key.isBlank()) {
                    keys.add(key);
                }
            }
            return keys.isEmpty() ? ModuleEntityScope.unrestricted() : new ModuleEntityScope(keys);
        }
        return ModuleEntityScope.unrestricted();
    }

    private boolean moduleScopeAllowsEntity(ModuleEntityScope scope, long entityId) {
        if (scope.isUnrestricted()) {
            return true;
        }
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT id, entity_code, display_name, tally_company_name
                FROM companies
                WHERE id = ?
                LIMIT 1
                """, entityId);
        return !rows.isEmpty() && moduleScopeAllowsCompany(scope, rows.get(0));
    }

    private boolean moduleScopeAllowsCompany(ModuleEntityScope scope, Map<String, Object> row) {
        if (scope.isUnrestricted()) {
            return true;
        }
        Set<String> keys = scope.entityKeys();
        Long id = asLong(row.get("id"));
        if (id != null && (keys.contains(accessKey(id)) || keys.contains("entity_" + id) || keys.contains("company_" + id))) {
            return true;
        }
        return keys.contains(accessKey(row.get("entity_code")))
                || keys.contains(accessKey(row.get("display_name")))
                || keys.contains(accessKey(row.get("name")))
                || keys.contains(accessKey(row.get("tally_company_name")));
    }

    private record ModuleEntityScope(Set<String> entityKeys) {
        private static ModuleEntityScope unrestricted() {
            return new ModuleEntityScope(Set.of());
        }

        private boolean isUnrestricted() {
            return entityKeys.isEmpty();
        }
    }

    private record BusinessAssignmentScope(Set<Long> entityIds, Set<Long> groupIds) {
        private static BusinessAssignmentScope unrestricted() {
            return new BusinessAssignmentScope(Set.of(), Set.of());
        }

        private boolean isUnrestricted() {
            return entityIds.isEmpty() && groupIds.isEmpty();
        }
    }

    private String accessKey(Object raw) {
        return clean(raw).toLowerCase(Locale.ROOT).replace('-', '_');
    }

    private boolean isAdminRole(String raw) {
        String role = clean(raw).toLowerCase(Locale.ROOT);
        return role.contains("admin") || role.contains("owner") || role.contains("hr") || role.contains("manager");
    }

    private boolean isApproverRole(String raw) {
        String role = clean(raw).toLowerCase(Locale.ROOT);
        return isAdminRole(role) || role.contains("approver") || role.contains("reviewer") || role.contains("head");
    }

    private boolean inactiveStatus(Object raw) {
        String status = clean(raw).toLowerCase(Locale.ROOT);
        return Set.of("inactive", "disabled", "deleted", "terminated", "resigned", "relieved").contains(status);
    }

    private Map<String, Object> permissions(String roleCategory) {
        boolean admin = "admin".equals(roleCategory);
        boolean approver = "approver".equals(roleCategory);
        return map(
                "can_view", true,
                "can_create", admin,
                "can_edit", admin,
                "can_delete", admin,
                "can_approve", admin || approver,
                "can_export", admin,
                "can_manage", admin,
                "can_self_service", !admin
        );
    }

    private boolean completedMode(Map<String, Object> payload) {
        return "completed".equalsIgnoreCase(clean(first(payload, "save_mode", "setup_status")));
    }

    private boolean requiredFieldsPresent(MasterDefinition definition, Map<String, Object> payload) {
        for (String field : definition.requiredFields()) {
            if (clean(payload.get(field)).isBlank()) {
                return false;
            }
        }
        return true;
    }

    private Map<String, Object> sanitizedPayload(Map<String, Object> payload) {
        Map<String, Object> sanitized = new LinkedHashMap<>(payload);
        sanitized.remove("entity_id");
        sanitized.remove("save_mode");
        sanitized.remove("is_active");
        return sanitized;
    }

    private Object valueForField(String field, Object value) {
        if (field.endsWith("_id") || field.endsWith("_day") || field.endsWith("_days") || field.endsWith("_levels") || "decimal_precision".equals(field) || "display_order".equals(field)) {
            return asLong(value);
        }
        if (field.startsWith("is_") || field.endsWith("_applicable") || field.endsWith("_available") || field.endsWith("_member")
                || field.startsWith("show_") || field.startsWith("allow_") || field.startsWith("auto_") || field.startsWith("send_")
                || field.startsWith("require_") || field.startsWith("enable_") || field.startsWith("existing_") || field.startsWith("disabled_")
                || field.startsWith("taxable") || field.startsWith("included_") || field.startsWith("affect_") || field.startsWith("deduct_")) {
            return asBoolean(value, false);
        }
        if (field.contains("amount") || field.contains("salary") || field.contains("ctc") || field.contains("rate") || field.contains("limit") || field.contains("deduction") || field.contains("value")) {
            return number(value);
        }
        if (field.endsWith("_date") || "date_of_incorporation".equals(field)) {
            return date(value);
        }
        String text = clean(value);
        return text.isBlank() ? null : text;
    }

    private String updateAssignments(List<String> fields, boolean excluded) {
        List<String> assignments = new ArrayList<>();
        for (String field : fields) {
            assignments.add(field + " = " + (excluded ? "EXCLUDED." + field : "?"));
        }
        if (excluded) {
            assignments.add("setup_status = EXCLUDED.setup_status");
            assignments.add("updated_by = EXCLUDED.updated_by");
            assignments.add("updated_at = now()");
        }
        return String.join(", ", assignments);
    }

    private Map<String, Object> onboardingItem(String key, String label, String path, boolean completed) {
        return map("key", key, "label", label, "path", path, "completed", completed);
    }

    private boolean exists(String sql, Object... params) {
        Boolean exists = jdbc().queryForObject("SELECT EXISTS (" + sql + ")", Boolean.class, params);
        return Boolean.TRUE.equals(exists);
    }

    private long count(String table, String where, Object... params) {
        if (!tableExists(table)) {
            return 0L;
        }
        Long count = jdbc().queryForObject("SELECT COUNT(*) FROM " + table + " WHERE " + where, Long.class, params);
        return count == null ? 0L : count;
    }

    private boolean tableExists(String tableName) {
        Boolean exists = jdbc().queryForObject("SELECT to_regclass(?) IS NOT NULL", Boolean.class, tableName);
        return Boolean.TRUE.equals(exists);
    }

    private Map<String, Object> envelope(Object data) {
        return map("success", true, "data", data);
    }

    private Map<String, Object> rowPayload(Map<String, Object> row) {
        Map<String, Object> payload = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : row.entrySet()) {
            payload.put(entry.getKey(), normalizeValue(entry.getValue()));
        }
        return payload;
    }

    private List<Map<String, Object>> rowPayloads(List<Map<String, Object>> rows) {
        return rows.stream().map(this::rowPayload).toList();
    }

    private Object normalizeValue(Object value) {
        if (value instanceof Timestamp timestamp) {
            return timestamp.toInstant().atOffset(ZoneOffset.UTC).toString();
        }
        if (value instanceof Date date) {
            return date.toLocalDate().toString();
        }
        if (value instanceof java.util.Date date) {
            return date.toInstant().atOffset(ZoneOffset.UTC).toString();
        }
        if (value != null && "org.postgresql.util.PGobject".equals(value.getClass().getName())) {
            return parseJson(String.valueOf(value));
        }
        return value;
    }

    private Map<String, Object> mapValue(Object value) {
        if (value instanceof Map<?, ?> raw) {
            Map<String, Object> result = new LinkedHashMap<>();
            raw.forEach((key, item) -> result.put(String.valueOf(key), normalizeValue(item)));
            return result;
        }
        return Map.of();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> listOfMaps(Object value) {
        Object parsed = value instanceof String string ? parseJson(string) : value;
        if (!(parsed instanceof List<?> list)) {
            return List.of();
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (Object item : list) {
            if (item instanceof Map<?, ?> raw) {
                Map<String, Object> row = new LinkedHashMap<>();
                raw.forEach((key, entryValue) -> row.put(String.valueOf(key), entryValue));
                result.add(row);
            }
        }
        return result;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> castList(Object value) {
        if (value instanceof List<?> list) {
            return (List<Map<String, Object>>) list;
        }
        return List.of();
    }

    private List<Object> listValue(Object value) {
        Object parsed = value instanceof String string ? parseJson(string) : value;
        if (parsed instanceof List<?> list) {
            return new ArrayList<>(list);
        }
        String text = clean(parsed);
        if (text.isBlank()) {
            return List.of();
        }
        List<Object> values = new ArrayList<>();
        for (String token : text.split(",")) {
            if (!token.isBlank()) {
                values.add(token.trim());
            }
        }
        return values;
    }

    private Map<String, Object> jsonMap(Object value) {
        Object parsed = value instanceof String string ? parseJson(string) : normalizeValue(value);
        if (parsed instanceof Map<?, ?> raw) {
            Map<String, Object> result = new LinkedHashMap<>();
            raw.forEach((key, item) -> result.put(String.valueOf(key), normalizeValue(item)));
            return result;
        }
        return Map.of();
    }

    private Object parseJson(String raw) {
        try {
            return objectMapper.readValue(raw, JSON_VALUE);
        } catch (Exception exc) {
            return raw;
        }
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value == null ? Map.of() : value);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private Object first(Map<String, Object> payload, String... keys) {
        if (payload == null) {
            return null;
        }
        for (String key : keys) {
            if (payload.containsKey(key)) {
                return payload.get(key);
            }
        }
        return null;
    }

    private String clean(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim();
    }

    private String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private Long asLong(Object value) {
        if (value == null || clean(value).isBlank()) {
            return null;
        }
        if (value instanceof Number number) {
            return number.longValue();
        }
        try {
            return Long.parseLong(clean(value));
        } catch (NumberFormatException exc) {
            return null;
        }
    }

    private boolean asBoolean(Object value, boolean fallback) {
        if (value == null) {
            return fallback;
        }
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = clean(value).toLowerCase(Locale.ROOT);
        if (Set.of("true", "1", "yes", "y", "on").contains(text)) {
            return true;
        }
        if (Set.of("false", "0", "no", "n", "off").contains(text)) {
            return false;
        }
        return fallback;
    }

    private BigDecimal number(Object value) {
        if (value == null || clean(value).isBlank()) {
            return BigDecimal.ZERO;
        }
        if (value instanceof BigDecimal decimal) {
            return decimal;
        }
        if (value instanceof Number number) {
            return BigDecimal.valueOf(number.doubleValue());
        }
        try {
            return new BigDecimal(clean(value));
        } catch (NumberFormatException exc) {
            return BigDecimal.ZERO;
        }
    }

    private Date date(Object value) {
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        return Date.valueOf(LocalDate.parse(text.substring(0, Math.min(10, text.length()))));
    }

    private String currentMonth() {
        return LocalDate.now().format(DateTimeFormatter.ofPattern("yyyy-MM"));
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database profile is not active for Java backend.");
        }
        return jdbcTemplate;
    }

    private ApiException databaseUnavailable(Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is not available for Payroll Java routes: " + exc.getMessage());
    }

    private static Map<String, Object> map(Object... values) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < values.length - 1; i += 2) {
            map.put(String.valueOf(values[i]), values[i + 1]);
        }
        return map;
    }

    private record OperationDefinition(
            String route,
            String table,
            String label,
            String defaultStatus,
            String dateField,
            String keyField,
            String amountField,
            boolean attendanceRecord
    ) {
    }

    private record MasterDefinition(
            String route,
            String masterType,
            String label,
            String nameField,
            String codeField,
            boolean singleton,
            List<String> requiredFields,
            List<Map<String, Object>> defaultRecords
    ) {
    }
}
