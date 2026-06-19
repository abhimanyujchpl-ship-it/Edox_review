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
import java.sql.Date;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.OffsetDateTime;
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

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final Map<String, Map<String, MasterDefinition>> masterDefinitions = buildMasterDefinitions();

    public PayrollService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public Map<String, String> health() {
        return Map.of("module", "Payroll", "status", "ready", "backend", "java-platform");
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
        try {
            List<Map<String, Object>> companies = jdbc().queryForList("""
                    SELECT id, display_name, tally_company_name, is_active, workspace_id, group_id, entity_code
                    FROM companies
                    WHERE workspace_id = ?
                    ORDER BY lower(display_name), id
                    """, workspaceId);
            if (isPlatformAdmin(user)) {
                return rowPayloads(companies);
            }
            List<Map<String, Object>> payrollUsers = payrollUserRows(user.email());
            if (payrollUsers.isEmpty()) {
                return List.of();
            }
            Set<Long> allowed = allowedEntityIds(payrollUsers);
            boolean allowAll = allowed.isEmpty();
            return rowPayloads(companies.stream()
                    .filter(row -> allowAll || allowed.contains(asLong(row.get("id"))))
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
            if (isPlatformAdmin(user)) {
                return envelope(adminAccessContext(user));
            }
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

    public Map<String, Object> operationShell(Authentication authentication, String key, Long entityId) {
        requirePayrollAccess(authentication, entityId);
        return envelope(map("key", key, "records", List.of(), "summary", map()));
    }

    private long requirePayrollAdmin(Authentication authentication, Long entityId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long normalizedEntityId = requireEntityId(entityId);
        try {
            ensureEntityExists(normalizedEntityId);
            if (isPlatformAdmin(user)) {
                return normalizedEntityId;
            }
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
            if (isPlatformAdmin(user)) {
                return normalizedEntityId;
            }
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
        if (email.isBlank()) {
            return map("tracked", false, "role_category", "unmapped", "permissions", permissions("user"));
        }
        List<Map<String, Object>> rows = payrollUserRows(email);
        for (Map<String, Object> row : rows) {
            Map<String, Object> payload = jsonMap(row.get("payload"));
            if (inactiveStatus(payload.get("status"))) {
                continue;
            }
            Set<Long> entityIds = allowedEntityIds(List.of(row));
            if (!entityIds.isEmpty() && !entityIds.contains(entityId)) {
                continue;
            }
            String role = clean(first(payload, "payroll_role", "role", "role_name"));
            String category = isAdminRole(role) ? "admin" : isApproverRole(role) ? "approver" : "user";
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
        return map("tracked", false, "email", email, "username", user.username(), "role_category", "unmapped", "permissions", permissions("user"));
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

    private Map<String, Object> adminAccessContext(AuthenticatedUser user) {
        Map<String, Object> permissions = permissions("admin");
        return map(
                "user_id", user.id(),
                "username", user.username(),
                "email", user.email(),
                "role_category", "admin",
                "payroll_role", "Payroll Admin",
                "employee_id", null,
                "employee_code", null,
                "employee_name", user.fullName(),
                "department_id", null,
                "designation_id", null,
                "reporting_manager_id", null,
                "allowed_permissions", permissions,
                "is_payroll_admin", true,
                "is_payroll_user", false,
                "permissions", permissions,
                "employee", null,
                "user", map("id", user.id(), "user_name", user.username(), "email", user.email(), "status", user.active() ? "active" : "inactive")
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

    private boolean isPlatformAdmin(AuthenticatedUser user) {
        return user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role());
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
