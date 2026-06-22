package com.jnb.edox.platform;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import com.jnb.edox.auth.AuthService;
import com.jnb.edox.auth.AuthenticatedUser;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;

import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class CorePlatformService {

    private static final List<String> MODULE_KEYS = List.of(
            "admin",
            "external_connectors",
            "connectors",
            "compliance",
            "gst_portal",
            "finance_reporting",
            "books_closure",
            "payroll",
            "kyc",
            "tracker",
            "team",
            "books",
            "debtors_followup"
    );
    private static final Set<String> ASSIGNMENT_SEAT_STATUSES = Set.of("pending", "active", "invited");
    private static final Set<String> ASSIGNMENT_STATUSES = Set.of("pending", "active", "invited", "disabled", "removed");
    private static final String LICENSE_LIMIT_REACHED_MESSAGE =
            "Your license user limit has been reached. Please extend your license or upgrade your plan to add more users.";
    private static final List<String> VOUCHER_CATEGORIES = List.of(
            "Sales",
            "Purchase",
            "Sales Return",
            "Purchase Return",
            "Payment",
            "Receipt",
            "Contra",
            "Journal",
            "Debit Note",
            "Credit Note",
            "Other"
    );
    private static final List<String> LEDGER_TAX_TAGS = List.of(
            "taxable_sales",
            "exempt_sales",
            "zero_rated_sales",
            "igst_output",
            "cgst_output",
            "sgst_output",
            "igst_input",
            "cgst_input",
            "sgst_input",
            "tds",
            "tcs",
            "round_off",
            "other"
    );
    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final AuthService authService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public CorePlatformService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, AuthService authService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.authService = authService;
    }

    public AuthenticatedUser requireAuthenticated(Authentication authentication) {
        return authService.requireAuthenticated(authentication);
    }

    public long currentWorkspaceId(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        return resolveWorkspace(user, workspaceHint).id();
    }

    public AuthenticatedUser requireWorkspaceAdmin(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        if (user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role())) {
            return user;
        }
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        String role = workspaceRole(user.id(), workspace.id());
        if (Set.of("owner", "admin", "business_owner").contains(role)) {
            return user;
        }
        throw new ApiException(HttpStatus.FORBIDDEN, "Only workspace owner/admin can manage admin actions.");
    }

    public Map<String, Object> license(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        return licensePayload(workspace.row());
    }

    public List<Map<String, Object>> listGroups(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT id, workspace_id, name, series_code, is_active, created_at, updated_at
                    FROM tenant_groups
                    WHERE workspace_id = ?
                    ORDER BY name ASC, id ASC
                    """,
                    workspace.id()
            );
            return rows.stream().map(row -> groupPayload(row, groupDeleteMetadata(asLong(row.get("id"))))).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createGroup(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint != null ? workspaceHint : asLong(payload.get("workspace_id")));
        String name = requireText(payload.get("name"), "Group name and series code are required", 1);
        String seriesCode = requireText(payload.get("series_code"), "Group name and series code are required", 1).toUpperCase(Locale.ROOT);
        boolean active = asBoolean(payload.get("is_active"), true);
        try {
            if (exists("SELECT 1 FROM tenant_groups WHERE workspace_id = ? AND lower(name) = lower(?) LIMIT 1", workspace.id(), name)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Group name already exists for this license");
            }
            if (exists("SELECT 1 FROM tenant_groups WHERE workspace_id = ? AND lower(series_code) = lower(?) LIMIT 1", workspace.id(), seriesCode)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Series code already exists for this license");
            }
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO tenant_groups (workspace_id, name, series_code, is_active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    workspace.id(),
                    name,
                    seriesCode,
                    active
            );
            return groupById(Objects.requireNonNull(id), workspace.id());
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateGroup(Authentication authentication, Long groupId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        Map<String, Object> existing = groupRow(groupId, workspace.id());
        List<Object> params = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE tenant_groups SET updated_at = now()");
        if (payload.containsKey("name")) {
            String name = requireText(payload.get("name"), "Group name cannot be empty", 1);
            if (exists("SELECT 1 FROM tenant_groups WHERE workspace_id = ? AND lower(name) = lower(?) AND id <> ? LIMIT 1", workspace.id(), name, groupId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Group name already exists for this license");
            }
            sql.append(", name = ?");
            params.add(name);
        }
        if (payload.containsKey("series_code")) {
            String seriesCode = requireText(payload.get("series_code"), "Series code cannot be empty", 1).toUpperCase(Locale.ROOT);
            if (exists("SELECT 1 FROM tenant_groups WHERE workspace_id = ? AND lower(series_code) = lower(?) AND id <> ? LIMIT 1", workspace.id(), seriesCode, groupId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Series code already exists for this license");
            }
            sql.append(", series_code = ?");
            params.add(seriesCode);
        }
        if (payload.containsKey("is_active")) {
            sql.append(", is_active = ?");
            params.add(asBoolean(payload.get("is_active"), true));
        }
        params.add(existing.get("id"));
        jdbc().update(sql + " WHERE id = ?", params.toArray());
        return groupById(groupId, workspace.id());
    }

    public Map<String, Object> deleteGroup(Authentication authentication, Long groupId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        groupRow(groupId, workspace.id());
        Map<String, Object> metadata = groupDeleteMetadata(groupId);
        if (!asBoolean(metadata.get("can_delete"), true)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, metadata.get("delete_blocked_reason"));
        }
        try {
            jdbc().update("DELETE FROM tenant_groups WHERE id = ? AND workspace_id = ?", groupId, workspace.id());
            return map("detail", "Group deleted");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> hierarchy(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        List<Map<String, Object>> groups = listGroups(authentication, workspace.id());
        List<Map<String, Object>> companies = listCompanies(authentication, workspace.id(), null);
        Map<Long, List<Map<String, Object>>> entitiesByGroup = new LinkedHashMap<>();
        for (Map<String, Object> company : companies) {
            Long groupId = asLong(company.get("group_id"));
            if (groupId != null) {
                entitiesByGroup.computeIfAbsent(groupId, ignored -> new ArrayList<>()).add(company);
            }
        }
        List<Map<String, Object>> groupPayloads = new ArrayList<>();
        for (Map<String, Object> group : groups) {
            Long groupId = asLong(group.get("id"));
            List<Map<String, Object>> entities = new ArrayList<>();
            for (Map<String, Object> company : entitiesByGroup.getOrDefault(groupId, List.of())) {
                entities.add(map("entity", company, "branches", listBranches(authentication, asLong(company.get("id")))));
            }
            groupPayloads.add(map("group", group, "entities", entities));
        }
        return map("license", licensePayload(workspace.row()), "groups", groupPayloads);
    }

    public List<Map<String, Object>> listCompanies(Authentication authentication, Long workspaceHint, Long groupId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        try {
            List<Object> params = new ArrayList<>();
            params.add(workspace.id());
            String where = "WHERE c.workspace_id = ?";
            if (groupId != null && groupId > 0) {
                where += " AND c.group_id = ?";
                params.add(groupId);
            }
            String sql = """
                    SELECT c.*, wl.license_name AS workspace_name, tg.name AS group_name, tg.series_code AS group_series_code
                    FROM companies c
                    LEFT JOIN workspace_licenses wl ON wl.id = c.workspace_id
                    LEFT JOIN tenant_groups tg ON tg.id = c.group_id
                    """ + where + " ORDER BY c.id ASC";
            List<Map<String, Object>> rows = jdbc().queryForList(sql, params.toArray());
            Map<Long, Map<String, Object>> deleteMetadataByCompany = companyDeleteMetadataByCompany(rows.stream()
                    .map(row -> asLong(row.get("id")))
                    .filter(Objects::nonNull)
                    .toList());
            return rows.stream()
                    .map(row -> companyPayload(row, deleteMetadataByCompany.getOrDefault(asLong(row.get("id")), unavailableDeleteMetadata())))
                    .toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createCompany(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint != null ? workspaceHint : asLong(payload.get("workspace_id")));
        Long groupId = resolveGroupId(workspace.id(), asLong(payload.get("group_id")));
        String displayName = requireText(payload.get("display_name"), "Display name is required", 1);
        String tallyCompanyName = textOr(payload.get("tally_company_name"), displayName);
        String gstin = normalizeUpper(payload.get("gstin"));
        String pan = normalizeUpper(payload.get("pan"));
        if (pan == null && gstin != null && gstin.length() >= 12) {
            pan = gstin.substring(2, 12);
        }
        String branchName = textOr(payload.get("branch_name"), "Main Branch");
        try {
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO companies (
                        workspace_id, group_id, entity_code, has_multiple_branches, display_name, tally_company_name,
                        tally_host, tally_port, is_active, sync_frequency_minutes, sync_from_date, default_timezone,
                        voucher_types_include, voucher_types_exclude, voucher_type_category_map, ledger_tax_tag_map,
                        raw_xml_retention_days, enable_einvoice, enable_ewaybill, enable_stock, enable_cost_centre_extraction,
                        pan, gstin, branch_name, notes, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS json), CAST(? AS json), CAST(? AS json), CAST(? AS json),
                            ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    workspace.id(),
                    groupId,
                    normalizeUpper(payload.get("entity_code")),
                    asBoolean(payload.get("has_multiple_branches"), false),
                    displayName,
                    tallyCompanyName,
                    textOr(payload.get("tally_host"), "localhost"),
                    asInteger(payload.get("tally_port"), 9000),
                    asBoolean(payload.get("is_active"), true),
                    asInteger(payload.get("sync_frequency_minutes"), 30),
                    trimToNull(payload.get("sync_from_date")),
                    textOr(payload.get("default_timezone"), "Asia/Kolkata"),
                    json(payload.get("voucher_types_include")),
                    json(payload.get("voucher_types_exclude")),
                    json(payload.get("voucher_type_category_map")),
                    json(payload.get("ledger_tax_tag_map")),
                    asInteger(payload.get("raw_xml_retention_days"), 90),
                    asBoolean(payload.get("enable_einvoice"), true),
                    asBoolean(payload.get("enable_ewaybill"), true),
                    asBoolean(payload.get("enable_stock"), true),
                    asBoolean(payload.get("enable_cost_centre_extraction"), false),
                    pan,
                    gstin,
                    branchName,
                    trimToNull(payload.get("notes"))
            );
            long companyId = Objects.requireNonNull(id);
            ensureCompanyScaffolding(companyId, workspace.id(), branchName, tallyCompanyName, payload);
            if (gstin != null) {
                createGstinRow(workspace.id(), companyId, gstin, pan, payload);
            }
            return getCompany(authentication, companyId);
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getCompany(Authentication authentication, Long companyId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        return companyPayload(companyRow(companyId, workspace.id()), companyDeleteMetadata(companyId));
    }

    public Map<String, Object> updateCompany(Authentication authentication, Long companyId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        List<Object> params = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE companies SET updated_at = now()");
        Map<String, String> scalarFields = Map.ofEntries(
                Map.entry("entity_code", "entity_code"),
                Map.entry("has_multiple_branches", "has_multiple_branches"),
                Map.entry("display_name", "display_name"),
                Map.entry("tally_company_name", "tally_company_name"),
                Map.entry("tally_host", "tally_host"),
                Map.entry("tally_port", "tally_port"),
                Map.entry("is_active", "is_active"),
                Map.entry("sync_frequency_minutes", "sync_frequency_minutes"),
                Map.entry("sync_from_date", "sync_from_date"),
                Map.entry("raw_xml_retention_days", "raw_xml_retention_days"),
                Map.entry("enable_einvoice", "enable_einvoice"),
                Map.entry("enable_ewaybill", "enable_ewaybill"),
                Map.entry("enable_stock", "enable_stock"),
                Map.entry("enable_cost_centre_extraction", "enable_cost_centre_extraction"),
                Map.entry("pan", "pan"),
                Map.entry("gstin", "gstin"),
                Map.entry("branch_name", "branch_name"),
                Map.entry("notes", "notes")
        );
        if (payload.containsKey("group_id")) {
            sql.append(", group_id = ?");
            params.add(resolveGroupId(workspace.id(), asLong(payload.get("group_id"))));
        }
        for (Map.Entry<String, String> entry : scalarFields.entrySet()) {
            if (payload.containsKey(entry.getKey())) {
                sql.append(", ").append(entry.getValue()).append(" = ?");
                params.add(coerceCompanyValue(entry.getKey(), payload.get(entry.getKey())));
            }
        }
        for (String jsonField : List.of("voucher_types_include", "voucher_types_exclude", "voucher_type_category_map", "ledger_tax_tag_map")) {
            if (payload.containsKey(jsonField)) {
                sql.append(", ").append(jsonField).append(" = CAST(? AS json)");
                params.add(json(payload.get(jsonField)));
            }
        }
        params.add(companyId);
        params.add(workspace.id());
        jdbc().update(sql + " WHERE id = ? AND workspace_id = ?", params.toArray());
        if (payload.containsKey("branch_name") && trimToNull(payload.get("branch_name")) != null) {
            jdbc().update(
                    "UPDATE entity_branches SET branch_name = ?, updated_at = now() WHERE entity_id = ? AND is_primary IS TRUE",
                    trimToNull(payload.get("branch_name")),
                    companyId
            );
        }
        return getCompany(authentication, companyId);
    }

    public Map<String, Object> deleteCompany(Authentication authentication, Long companyId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        Map<String, Object> metadata = companyDeleteMetadata(companyId);
        if (!asBoolean(metadata.get("can_delete"), true)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, metadata.get("delete_blocked_reason"));
        }
        jdbc().update("DELETE FROM companies WHERE id = ? AND workspace_id = ?", companyId, workspace.id());
        return map("detail", "Company deleted");
    }

    public List<Map<String, Object>> listBranches(Authentication authentication, Long companyId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT id, entity_id, branch_name, branch_code, is_primary, is_active, created_at, updated_at
                    FROM entity_branches
                    WHERE entity_id = ?
                    ORDER BY is_primary DESC, id ASC
                    """,
                    companyId
            );
            return rows.stream().map(row -> rowPayload(row, List.of(
                    "id", "entity_id", "branch_name", "branch_code", "is_primary", "is_active", "created_at", "updated_at"
            ), deleteMetadata(Map.of()))).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createBranch(Authentication authentication, Long companyId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        String branchName = requireText(payload.get("branch_name"), "Branch name is required", 1);
        try {
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO entity_branches (entity_id, branch_name, branch_code, is_primary, is_active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    companyId,
                    branchName,
                    normalizeUpper(payload.get("branch_code")),
                    asBoolean(payload.get("is_primary"), false),
                    asBoolean(payload.get("is_active"), true)
            );
            if (asBoolean(payload.get("is_primary"), false)) {
                jdbc().update("UPDATE entity_branches SET is_primary = FALSE WHERE entity_id = ? AND id <> ?", companyId, id);
            }
            return branchById(companyId, Objects.requireNonNull(id));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateBranch(Authentication authentication, Long companyId, Long branchId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        branchById(companyId, branchId);
        List<Object> params = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE entity_branches SET updated_at = now()");
        updateIfPresent(sql, params, payload, "branch_name", "branch_name");
        if (payload.containsKey("branch_code")) {
            sql.append(", branch_code = ?");
            params.add(normalizeUpper(payload.get("branch_code")));
        }
        updateBooleanIfPresent(sql, params, payload, "is_primary", "is_primary");
        updateBooleanIfPresent(sql, params, payload, "is_active", "is_active");
        params.add(branchId);
        params.add(companyId);
        jdbc().update(sql + " WHERE id = ? AND entity_id = ?", params.toArray());
        if (asBoolean(payload.get("is_primary"), false)) {
            jdbc().update("UPDATE entity_branches SET is_primary = FALSE WHERE entity_id = ? AND id <> ?", companyId, branchId);
        }
        return branchById(companyId, branchId);
    }

    public Map<String, Object> deleteBranch(Authentication authentication, Long companyId, Long branchId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        branchById(companyId, branchId);
        jdbc().update("DELETE FROM entity_branches WHERE id = ? AND entity_id = ?", branchId, companyId);
        return map("detail", "Branch deleted");
    }

    public List<Map<String, Object>> listGstins(Authentication authentication, Long companyId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, entity_id, book_id, gstin, pan, state_code, state_name, registration_type, gstn_username,
                       gstn_password_encrypted, e_invoice_applicable, is_active, created_at, updated_at
                FROM entity_gstins
                WHERE entity_id = ?
                ORDER BY id ASC
                """,
                companyId
        );
        return rows.stream().map(this::gstinPayload).toList();
    }

    public Map<String, Object> createGstin(Authentication authentication, Long companyId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        String gstin = requireText(normalizeUpper(payload.get("gstin")), "GSTIN is required", 1);
        String pan = gstin.length() >= 12 ? gstin.substring(2, 12) : normalizeUpper(payload.get("pan"));
        Long id = createGstinRow(workspace.id(), companyId, gstin, pan, payload);
        return gstinPayload(gstinRow(companyId, id));
    }

    public Map<String, Object> updateGstin(Authentication authentication, Long companyId, Long gstinId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        gstinRow(companyId, gstinId);
        List<Object> params = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE entity_gstins SET updated_at = now()");
        updateLongIfPresent(sql, params, payload, "book_id", "book_id");
        updateIfPresent(sql, params, payload, "state_name", "state_name");
        updateIfPresent(sql, params, payload, "registration_type", "registration_type");
        updateIfPresent(sql, params, payload, "gstn_username", "gstn_username");
        updateBooleanIfPresent(sql, params, payload, "e_invoice_applicable", "e_invoice_applicable");
        updateBooleanIfPresent(sql, params, payload, "is_active", "is_active");
        if (payload.containsKey("clear_gstn_password") && asBoolean(payload.get("clear_gstn_password"), false)) {
            sql.append(", gstn_password_encrypted = NULL");
        }
        params.add(gstinId);
        params.add(companyId);
        jdbc().update(sql + " WHERE id = ? AND entity_id = ?", params.toArray());
        return gstinPayload(gstinRow(companyId, gstinId));
    }

    public Map<String, Object> deleteGstin(Authentication authentication, Long companyId, Long gstinId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        gstinRow(companyId, gstinId);
        jdbc().update("DELETE FROM entity_gstins WHERE id = ? AND entity_id = ?", gstinId, companyId);
        return map("detail", "GSTIN deleted");
    }

    public List<Map<String, Object>> listBooks(Authentication authentication, Long companyId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, entity_id, book_name, source_type, tally_company_name, tally_host, tally_port,
                       zoho_client_id, zoho_accounts_domain, zoho_api_domain, zoho_organization_id, zoho_organization_name,
                       zoho_token_status, zoho_last_token_verified_at, zoho_client_secret_encrypted, zoho_refresh_token_encrypted,
                       is_primary, is_active, notes, created_at, updated_at
                FROM entity_books
                WHERE entity_id = ?
                ORDER BY is_primary DESC, id ASC
                """,
                companyId
        );
        return rows.stream().map(this::bookPayload).toList();
    }

    public Map<String, Object> createBook(Authentication authentication, Long companyId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        String bookName = requireText(payload.get("book_name"), "Book name is required", 1);
        Long id = jdbc().queryForObject(
                """
                INSERT INTO entity_books (
                    entity_id, book_name, source_type, tally_company_name, tally_host, tally_port,
                    zoho_client_id, zoho_accounts_domain, zoho_api_domain, zoho_organization_id, zoho_organization_name,
                    is_primary, is_active, notes, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                RETURNING id
                """,
                Long.class,
                companyId,
                bookName,
                textOr(payload.get("source_type"), "tally"),
                trimToNull(payload.get("tally_company_name")),
                textOr(payload.get("tally_host"), "localhost"),
                asInteger(payload.get("tally_port"), 9000),
                trimToNull(payload.get("zoho_client_id")),
                trimToNull(payload.get("zoho_accounts_domain")),
                trimToNull(payload.get("zoho_api_domain")),
                trimToNull(payload.get("zoho_organization_id")),
                trimToNull(payload.get("zoho_organization_name")),
                asBoolean(payload.get("is_primary"), false),
                asBoolean(payload.get("is_active"), true),
                trimToNull(payload.get("notes"))
        );
        if (asBoolean(payload.get("is_primary"), false)) {
            jdbc().update("UPDATE entity_books SET is_primary = FALSE WHERE entity_id = ? AND id <> ?", companyId, id);
        }
        return bookPayload(bookRow(companyId, Objects.requireNonNull(id)));
    }

    public Map<String, Object> updateBook(Authentication authentication, Long companyId, Long bookId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        bookRow(companyId, bookId);
        List<Object> params = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE entity_books SET updated_at = now()");
        for (String field : List.of("book_name", "source_type", "tally_company_name", "tally_host", "zoho_client_id", "zoho_accounts_domain", "zoho_api_domain", "zoho_organization_id", "zoho_organization_name", "notes")) {
            updateIfPresent(sql, params, payload, field, field);
        }
        updateIntegerIfPresent(sql, params, payload, "tally_port", "tally_port");
        updateBooleanIfPresent(sql, params, payload, "is_primary", "is_primary");
        updateBooleanIfPresent(sql, params, payload, "is_active", "is_active");
        if (payload.containsKey("clear_zoho_token") && asBoolean(payload.get("clear_zoho_token"), false)) {
            sql.append(", zoho_client_secret_encrypted = NULL, zoho_refresh_token_encrypted = NULL, zoho_token_status = NULL");
        }
        params.add(bookId);
        params.add(companyId);
        jdbc().update(sql + " WHERE id = ? AND entity_id = ?", params.toArray());
        if (asBoolean(payload.get("is_primary"), false)) {
            jdbc().update("UPDATE entity_books SET is_primary = FALSE WHERE entity_id = ? AND id <> ?", companyId, bookId);
        }
        return bookPayload(bookRow(companyId, bookId));
    }

    public Map<String, Object> deleteBook(Authentication authentication, Long companyId, Long bookId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        bookRow(companyId, bookId);
        jdbc().update("DELETE FROM entity_books WHERE id = ? AND entity_id = ?", bookId, companyId);
        return map("detail", "Book deleted");
    }

    public List<Map<String, Object>> branchGstinMaps(Authentication authentication, Long companyId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT b.id AS branch_id, b.branch_name, g.id AS gstin_id, g.gstin, g.state_name,
                       m.effective_from, m.effective_to, COALESCE(m.is_active, FALSE) AS is_active
                FROM entity_branches b
                LEFT JOIN branch_gstin_mappings m ON m.branch_id = b.id AND m.is_active IS TRUE
                LEFT JOIN entity_gstins g ON g.id = m.gstin_id
                WHERE b.entity_id = ?
                ORDER BY b.is_primary DESC, b.id ASC
                """,
                companyId
        );
        return rows.stream().map(row -> rowPayload(row, List.of(
                "branch_id", "branch_name", "gstin_id", "gstin", "state_name", "effective_from", "effective_to", "is_active"
        ), null)).toList();
    }

    public List<Map<String, Object>> branchBookMaps(Authentication authentication, Long companyId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT b.id AS branch_id, b.branch_name, eb.id AS book_id, eb.book_name, eb.tally_company_name,
                       m.effective_from, m.effective_to, COALESCE(m.is_active, FALSE) AS is_active
                FROM entity_branches b
                LEFT JOIN branch_book_mappings m ON m.branch_id = b.id AND m.is_active IS TRUE
                LEFT JOIN entity_books eb ON eb.id = m.book_id
                WHERE b.entity_id = ?
                ORDER BY b.is_primary DESC, b.id ASC
                """,
                companyId
        );
        return rows.stream().map(row -> rowPayload(row, List.of(
                "branch_id", "branch_name", "book_id", "book_name", "tally_company_name", "effective_from", "effective_to", "is_active"
        ), null)).toList();
    }

    public Map<String, Object> assignBranchGstin(Authentication authentication, Long companyId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        long branchId = requireLong(payload.get("branch_id"), "branch_id is required");
        long gstinId = requireLong(payload.get("gstin_id"), "gstin_id is required");
        branchById(companyId, branchId);
        gstinRow(companyId, gstinId);
        jdbc().update("UPDATE branch_gstin_mappings SET is_active = FALSE, effective_to = CURRENT_DATE, updated_at = now() WHERE entity_id = ? AND branch_id = ? AND is_active IS TRUE", companyId, branchId);
        jdbc().update(
                """
                INSERT INTO branch_gstin_mappings (entity_id, branch_id, gstin_id, effective_from, is_active, notes, created_at, updated_at)
                VALUES (?, ?, ?, ?, TRUE, ?, now(), now())
                """,
                companyId,
                branchId,
                gstinId,
                localDate(payload.get("effective_from"), LocalDate.now()),
                trimToNull(payload.get("notes"))
        );
        return branchGstinMaps(authentication, companyId).stream()
                .filter(row -> Objects.equals(asLong(row.get("branch_id")), branchId))
                .findFirst()
                .orElseGet(() -> map("branch_id", branchId, "is_active", true));
    }

    public Map<String, Object> assignBranchBook(Authentication authentication, Long companyId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        companyRow(companyId, workspace.id());
        long branchId = requireLong(payload.get("branch_id"), "branch_id is required");
        long bookId = requireLong(payload.get("book_id"), "book_id is required");
        branchById(companyId, branchId);
        bookRow(companyId, bookId);
        jdbc().update("UPDATE branch_book_mappings SET is_active = FALSE, effective_to = CURRENT_DATE, updated_at = now() WHERE entity_id = ? AND branch_id = ? AND is_active IS TRUE", companyId, branchId);
        jdbc().update(
                """
                INSERT INTO branch_book_mappings (entity_id, branch_id, book_id, effective_from, is_active, notes, created_at, updated_at)
                VALUES (?, ?, ?, ?, TRUE, ?, now(), now())
                """,
                companyId,
                branchId,
                bookId,
                localDate(payload.get("effective_from"), LocalDate.now()),
                trimToNull(payload.get("notes"))
        );
        return branchBookMaps(authentication, companyId).stream()
                .filter(row -> Objects.equals(asLong(row.get("branch_id")), branchId))
                .findFirst()
                .orElseGet(() -> map("branch_id", branchId, "is_active", true));
    }

    public Map<String, Object> assignBranchMaps(Authentication authentication, Long companyId, Map<String, Object> payload) {
        Map<String, Object> gstin = assignBranchGstin(authentication, companyId, payload);
        Map<String, Object> book = assignBranchBook(authentication, companyId, payload);
        return map("gstin_mapping", gstin, "book_mapping", book);
    }

    public Map<String, Object> voucherTypeMapping(Authentication authentication, Long companyId) {
        Map<String, Object> company = getCompany(authentication, companyId);
        Map<String, Object> mapping = accessMap(company.get("voucher_type_category_map"));
        return map("company_id", companyId, "categories", VOUCHER_CATEGORIES, "items", List.of(), "mapping", mapping, "updated_at", company.get("updated_at"));
    }

    public Map<String, Object> updateVoucherTypeMapping(Authentication authentication, Long companyId, Map<String, Object> payload) {
        Map<String, Object> mapping = accessMap(payload.get("mapping"));
        updateCompany(authentication, companyId, Map.of("voucher_type_category_map", mapping));
        return voucherTypeMapping(authentication, companyId);
    }

    public Map<String, Object> ledgerTaxMapping(Authentication authentication, Long companyId) {
        Map<String, Object> company = getCompany(authentication, companyId);
        Map<String, Object> mapping = accessMap(company.get("ledger_tax_tag_map"));
        return map("company_id", companyId, "tags", LEDGER_TAX_TAGS, "items", List.of(), "mapping", mapping, "updated_at", company.get("updated_at"));
    }

    public Map<String, Object> updateLedgerTaxMapping(Authentication authentication, Long companyId, Map<String, Object> payload) {
        Map<String, Object> mapping = accessMap(payload.get("mapping"));
        updateCompany(authentication, companyId, Map.of("ledger_tax_tag_map", mapping));
        return ledgerTaxMapping(authentication, companyId);
    }

    public List<Map<String, Object>> listFinancialYears(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, workspaceHint);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, workspace_id, name, fy_year, start_date, end_date, is_active, created_at, updated_at
                FROM admin_financial_years
                WHERE workspace_id = ?
                ORDER BY start_date DESC, id DESC
                """,
                workspace.id()
        );
        return rows.stream().map(row -> rowPayload(row, List.of(
                "id", "workspace_id", "name", "fy_year", "start_date", "end_date", "is_active", "created_at", "updated_at"
        ), null)).toList();
    }

    public Map<String, Object> createFinancialYear(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, workspaceHint);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        String name = requireText(payload.get("name"), "Name is required.", 1);
        LocalDate startDate = requireDate(payload.get("start_date"), "start_date is required.");
        LocalDate endDate = requireDate(payload.get("end_date"), "end_date is required.");
        if (endDate.isBefore(startDate)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "To date must be on or after From date.");
        }
        String fyYear = "FY " + startDate.getYear() + "-" + endDate.getYear();
        if (exists("SELECT 1 FROM admin_financial_years WHERE workspace_id = ? AND lower(fy_year) = lower(?) LIMIT 1", workspace.id(), fyYear)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, fyYear + " already exists.");
        }
        Long id = jdbc().queryForObject(
                """
                INSERT INTO admin_financial_years (workspace_id, name, fy_year, start_date, end_date, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, FALSE, now(), now())
                RETURNING id
                """,
                Long.class,
                workspace.id(),
                name,
                fyYear,
                startDate,
                endDate
        );
        return financialYearById(Objects.requireNonNull(id), workspace.id());
    }

    public Map<String, Object> updateFinancialYear(Authentication authentication, Long financialYearId, Map<String, Object> payload) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, null);
        Workspace workspace = resolveWorkspace(user, null);
        financialYearById(financialYearId, workspace.id());
        if (!payload.containsKey("is_active")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "is_active is required.");
        }
        jdbc().update(
                "UPDATE admin_financial_years SET is_active = ?, updated_at = now() WHERE id = ? AND workspace_id = ?",
                asBoolean(payload.get("is_active"), false),
                financialYearId,
                workspace.id()
        );
        return financialYearById(financialYearId, workspace.id());
    }

    public void deleteFinancialYear(Authentication authentication, Long financialYearId) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, null);
        Workspace workspace = resolveWorkspace(user, null);
        financialYearById(financialYearId, workspace.id());
        jdbc().update("DELETE FROM admin_financial_years WHERE id = ? AND workspace_id = ?", financialYearId, workspace.id());
    }

    public Map<String, Object> currentLicense(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, workspaceHint);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        return currentLicensePayload(workspace.id(), user);
    }

    public Map<String, Object> assignableAccess(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, workspaceHint);
        Map<String, Object> current = currentLicense(authentication, workspaceHint);
        List<String> modules = stringList(current.get("modules"));
        Map<String, Object> entities = accessMap(current.get("entities"));
        Map<String, Object> assignable = map("modules", modules, "entities", entities);
        return map(
                "license_id", current.get("license_id"),
                "workspace_id", current.get("workspace_id"),
                "license_status", current.get("status"),
                "license_expiry", current.get("expires_at"),
                "assignable_features", modules,
                "assignable_access", assignable,
                "modules", modules,
                "entities", entities,
                "current_active_users", current.get("current_active_users"),
                "total_allowed_users", current.get("total_allowed_users"),
                "available_slots", current.get("available_slots")
        );
    }

    public Map<String, Object> listAssignments(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, workspaceHint);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        Map<String, Object> current = currentLicensePayload(workspace.id(), user);
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT bua.*, wl.license_name, gu.last_login_at
                FROM business_user_assignments bua
                JOIN workspace_licenses wl ON wl.id = bua.workspace_id
                LEFT JOIN global_users gu ON gu.id = bua.assigned_user_id
                WHERE bua.workspace_id = ?
                ORDER BY bua.updated_at DESC NULLS LAST, bua.id DESC
                """,
                workspace.id()
        );
        List<Map<String, Object>> assignments = rows.stream().map(this::assignmentPayload).toList();
        return map("current_license", current, "assignments", assignments);
    }

    public Map<String, Object> createAssignment(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, asLong(payload.get("workspace_id")));
        Workspace workspace = resolveWorkspace(user, asLong(payload.get("workspace_id")));
        long licenseId = resolveBusinessLicenseId(workspace.id(), asLong(payload.get("license_id")));
        String email = requireText(payload.get("email"), "Email is required.", 3).toLowerCase(Locale.ROOT);
        String role = textOr(payload.get("role"), "viewer").toLowerCase(Locale.ROOT);
        AssignmentAccess access = validatedAssignmentAccess(licenseId, workspace.id(), payload);
        ensureAssignmentUnique(workspace.id(), email, null);
        ensureAssignmentSeatAvailable(licenseId, workspace.id());
        Long assignedUserId = userIdByEmail(email);
        String status = assignedUserId == null ? "pending" : "active";
        Long id = jdbc().queryForObject(
                """
                INSERT INTO business_user_assignments (
                    admin_user_id, license_id, workspace_id, assigned_email, assigned_name, assigned_user_id, status, workspace_role,
                    module_keys, module_entities, group_ids, entity_ids, permissions, created_by, activated_at, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS json), CAST(? AS json), CAST(? AS json), CAST(? AS json), CAST(? AS json), ?, CASE WHEN ? = 'active' THEN now() ELSE NULL END, now(), now())
                RETURNING id
                """,
                Long.class,
                user.id(),
                licenseId,
                workspace.id(),
                email,
                trimToNull(payload.get("name")),
                assignedUserId,
                status,
                role,
                json(access.moduleKeys()),
                json(access.moduleEntities()),
                json(payload.get("group_ids")),
                json(payload.get("entity_ids")),
                json(payload.get("permissions")),
                user.id(),
                status
        );
        if (assignedUserId != null) {
            ensureWorkspaceUserAccess(assignedUserId, workspace.id());
        }
        return map("id", id, "detail", "Assignment saved.", "email_status", "skipped");
    }

    public Map<String, Object> updateAssignment(Authentication authentication, Long assignmentId, Map<String, Object> payload) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, null);
        Workspace workspace = resolveWorkspace(user, null);
        Map<String, Object> existing = assignmentRow(assignmentId, workspace.id());
        AssignmentAccess access = null;
        if (payload.containsKey("module_keys") || payload.containsKey("module_entities")) {
            Map<String, Object> accessPayload = new LinkedHashMap<>();
            accessPayload.put("module_keys", payload.containsKey("module_keys") ? payload.get("module_keys") : existing.get("module_keys"));
            accessPayload.put("module_entities", payload.containsKey("module_entities") ? payload.get("module_entities") : existing.get("module_entities"));
            access = validatedAssignmentAccess(asLong(existing.get("license_id")), workspace.id(), accessPayload);
        }
        List<Object> params = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE business_user_assignments SET updated_at = now()");
        if (payload.containsKey("name")) {
            sql.append(", assigned_name = ?");
            params.add(trimToNull(payload.get("name")));
        }
        if (payload.containsKey("role")) {
            sql.append(", workspace_role = ?");
            params.add(textOr(payload.get("role"), "viewer").toLowerCase(Locale.ROOT));
        }
        if (access != null) {
            sql.append(", module_keys = CAST(? AS json), module_entities = CAST(? AS json)");
            params.add(json(access.moduleKeys()));
            params.add(json(access.moduleEntities()));
        }
        for (String field : List.of("group_ids", "entity_ids", "permissions")) {
            if (payload.containsKey(field)) {
                sql.append(", ").append(field).append(" = CAST(? AS json)");
                params.add(json(payload.get(field)));
            }
        }
        if (payload.containsKey("status")) {
            String status = normalizeAssignmentStatus(payload.get("status"), textOr(existing.get("status"), "pending"));
            if (consumesAssignmentSeat(status) && !consumesAssignmentSeat(textOr(existing.get("status"), "pending"))) {
                ensureAssignmentSeatAvailable(asLong(existing.get("license_id")), workspace.id());
            }
            sql.append(", status = ?, activated_at = CASE WHEN ? = 'active' THEN COALESCE(activated_at, now()) ELSE activated_at END, disabled_at = CASE WHEN ? = 'disabled' THEN now() ELSE disabled_at END");
            params.add(status);
            params.add(status);
            params.add(status);
        }
        params.add(assignmentId);
        params.add(workspace.id());
        jdbc().update(sql + " WHERE id = ? AND workspace_id = ?", params.toArray());
        return map("id", assignmentId, "detail", "Assignment updated.");
    }

    public Map<String, Object> updateAssignmentStatus(Authentication authentication, Long assignmentId, Map<String, Object> payload) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, null);
        Workspace workspace = resolveWorkspace(user, null);
        Map<String, Object> existing = assignmentRow(assignmentId, workspace.id());
        String status = normalizeAssignmentStatus(payload.get("status"), null);
        if (consumesAssignmentSeat(status) && !consumesAssignmentSeat(textOr(existing.get("status"), "pending"))) {
            ensureAssignmentSeatAvailable(asLong(existing.get("license_id")), workspace.id());
        }
        jdbc().update(
                """
                UPDATE business_user_assignments
                SET status = ?, activated_at = CASE WHEN ? = 'active' THEN COALESCE(activated_at, now()) ELSE activated_at END,
                    disabled_at = CASE WHEN ? = 'disabled' THEN now() ELSE disabled_at END, updated_at = now()
                WHERE id = ? AND workspace_id = ?
                """,
                status,
                status,
                status,
                assignmentId,
                workspace.id()
        );
        return map("detail", "Assignment status updated.", "status", status);
    }

    public Map<String, Object> deleteAssignment(Authentication authentication, Long assignmentId) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, null);
        Workspace workspace = resolveWorkspace(user, null);
        assignmentRow(assignmentId, workspace.id());
        jdbc().update("DELETE FROM business_user_assignments WHERE id = ? AND workspace_id = ?", assignmentId, workspace.id());
        return map("detail", "Assignment removed.");
    }

    public Map<String, Object> smtpStatus() {
        return map(
                "configured", false,
                "host_present", false,
                "username_present", false,
                "password_present", false,
                "host", null,
                "port", null,
                "from_email", null,
                "from_name", null,
                "use_tls", true,
                "use_ssl", false,
                "timeout_seconds", 20
        );
    }

    public Map<String, Object> legacyLicenseAccess(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, workspaceHint);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        List<Map<String, Object>> licenses = jdbc().queryForList(
                """
                SELECT l.id, wl.license_name, wl.owner_username, l.is_active, l.max_collaborators
                FROM licenses l
                JOIN workspace_licenses wl ON wl.id = l.workspace_id
                WHERE l.workspace_id = ?
                ORDER BY l.id DESC
                """,
                workspace.id()
        ).stream().map(row -> map(
                "id", asLong(row.get("id")),
                "license_name", row.get("license_name"),
                "owner_username", row.get("owner_username"),
                "is_active", asBoolean(row.get("is_active"), true),
                "user_count", activeWorkspaceUserCount(workspace.id()),
                "owner_included", true,
                "max_additional_users", Math.max(asInteger(row.get("max_collaborators"), 1) - 1, 0),
                "total_allowed_users", Math.max(asInteger(row.get("max_collaborators"), 1), 1),
                "current_active_users", activeWorkspaceUserCount(workspace.id()),
                "available_slots", Math.max(asInteger(row.get("max_collaborators"), 1) - activeWorkspaceUserCount(workspace.id()), 0)
        )).toList();
        List<Map<String, Object>> users = jdbc().queryForList(
                """
                SELECT gu.id, gu.username, gu.email, gu.full_name, gu.phone, gu.role, gu.is_active
                FROM global_users gu
                JOIN workspace_user_access wua ON wua.user_id = gu.id
                WHERE wua.workspace_id = ?
                ORDER BY gu.full_name ASC, gu.id ASC
                """,
                workspace.id()
        ).stream().map(row -> map(
                "id", asLong(row.get("id")),
                "username", row.get("username"),
                "email", row.get("email"),
                "full_name", row.get("full_name"),
                "phone", row.get("phone"),
                "role", row.get("role"),
                "is_active", asBoolean(row.get("is_active"), true),
                "assigned_license_ids", licenses.stream().map(item -> asLong(item.get("id"))).toList()
        )).toList();
        return map("licenses", licenses, "users", users);
    }

    public Map<String, Object> assignLegacyLicenseAccess(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, null);
        Workspace workspace = resolveWorkspace(user, null);
        String email = requireText(payload.get("user_email"), "Email is required.", 3).toLowerCase(Locale.ROOT);
        Long userId = userIdByEmail(email);
        if (userId == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "User not found.");
        }
        ensureWorkspaceUserAccess(userId, workspace.id());
        return map("detail", "License access assigned.");
    }

    public void deleteLegacyLicenseAccess(Authentication authentication, Long licenseId, Long userId) {
        AuthenticatedUser user = requireWorkspaceAdmin(authentication, null);
        Workspace workspace = resolveWorkspace(user, null);
        jdbc().update("DELETE FROM workspace_user_access WHERE user_id = ? AND workspace_id = ?", userId, workspace.id());
    }

    public Map<String, Object> teamHealth(Authentication authentication) {
        requireAuthenticated(authentication);
        return map("status", "ok", "module", "team", "runtime", "java-spring-boot");
    }

    public List<Map<String, Object>> teamClients(Authentication authentication, Long workspaceHint, String search) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        String query = trim(search).toLowerCase(Locale.ROOT);
        List<Object> params = new ArrayList<>();
        params.add(workspace.id());
        String where = "WHERE tc.workspace_id = ? AND tc.deleted_at IS NULL";
        if (!query.isBlank()) {
            where += " AND (lower(tc.client_name) LIKE ? OR lower(COALESCE(tc.legal_name, '')) LIKE ? OR lower(COALESCE(tc.gstin, '')) LIKE ?)";
            String like = "%" + query + "%";
            params.add(like);
            params.add(like);
            params.add(like);
        }
        String sql = """
                SELECT tc.*, c.display_name AS company_name, gu.full_name AS owner_name
                FROM team_clients tc
                LEFT JOIN companies c ON c.id = tc.company_id
                LEFT JOIN global_users gu ON gu.id = tc.owner_user_id
                """ + where + " ORDER BY tc.client_name ASC, tc.id ASC LIMIT 500";
        List<Map<String, Object>> rows = jdbc().queryForList(sql, params.toArray());
        return rows.stream().map(this::teamClientPayload).toList();
    }

    public List<Map<String, Object>> teamClientDropdown(Authentication authentication, Long workspaceHint, String search) {
        return teamClients(authentication, workspaceHint, search).stream().map(client -> map(
                "id", client.get("id"),
                "team_client_id", client.get("id"),
                "company_id", client.get("company_id"),
                "label", client.get("display_name"),
                "client_code", client.get("client_code")
        )).toList();
    }

    public Map<String, Object> createTeamClient(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        String clientName = requireText(payload.get("client_name"), "Client name is required.", 1);
        Long id = jdbc().queryForObject(
                """
                INSERT INTO team_clients (
                    workspace_id, company_id, client_code, client_name, legal_name, gstin, pan, email, phone,
                    billing_address, shipping_address, payment_terms, client_group, series_no, tags,
                    owner_user_id, status, notes, created_by, updated_by, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS json), ?, ?, ?, ?, ?, now(), now())
                RETURNING id
                """,
                Long.class,
                workspace.id(),
                asLong(payload.get("company_id")),
                trimToNull(payload.get("client_code")),
                clientName,
                trimToNull(payload.get("legal_name")),
                normalizeUpper(payload.get("gstin")),
                normalizeUpper(payload.get("pan")),
                trimToNull(payload.get("email")),
                trimToNull(payload.get("phone")),
                trimToNull(payload.get("billing_address")),
                trimToNull(payload.get("shipping_address")),
                trimToNull(payload.get("payment_terms")),
                trimToNull(payload.get("client_group")),
                asInteger(payload.get("series_no")),
                json(payload.get("tags")),
                asLong(payload.get("owner_user_id")),
                textOr(payload.get("status"), "active"),
                trimToNull(payload.get("notes")),
                user.id(),
                user.id()
        );
        return map("client", teamClientById(Objects.requireNonNull(id), workspace.id()));
    }

    public Map<String, Object> teamDashboard(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        long clients = count("team_clients", "workspace_id = ? AND deleted_at IS NULL", List.of(workspace.id()));
        long projects = count("team_projects", "workspace_id = ? AND deleted_at IS NULL", List.of(workspace.id()));
        long activeProjects = count("team_projects", "workspace_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND status NOT IN ('completed', 'cancelled')", List.of(workspace.id()));
        long tasks = count("team_tasks", "workspace_id = ? AND deleted_at IS NULL", List.of(workspace.id()));
        long openTasks = count("team_tasks", "workspace_id = ? AND deleted_at IS NULL AND status NOT IN ('completed', 'done', 'cancelled')", List.of(workspace.id()));
        long overdueTasks = count("team_tasks", "workspace_id = ? AND deleted_at IS NULL AND due_date < CURRENT_DATE AND status NOT IN ('completed', 'done', 'cancelled')", List.of(workspace.id()));
        long dueToday = count("team_tasks", "workspace_id = ? AND deleted_at IS NULL AND due_date = CURRENT_DATE", List.of(workspace.id()));
        long pendingApprovals = tableExists("team_approvals") ? count("team_approvals", "workspace_id = ? AND status = 'pending'", List.of(workspace.id())) : 0;
        long notifications = tableExists("team_notifications") ? count("team_notifications", "workspace_id = ? AND is_read IS FALSE", List.of(workspace.id())) : 0;
        Map<String, Object> cards = map(
                "clients", clients,
                "projects", projects,
                "active_projects", activeProjects,
                "tasks", tasks,
                "open_tasks", openTasks,
                "overdue_tasks", overdueTasks,
                "due_today", dueToday,
                "pending_approvals", pendingApprovals,
                "completed_tasks", count("team_tasks", "workspace_id = ? AND deleted_at IS NULL AND status IN ('completed', 'done')", List.of(workspace.id())),
                "recurring_tasks", tableExists("team_recurring_series") ? count("team_recurring_series", "workspace_id = ? AND deleted_at IS NULL", List.of(workspace.id())) : 0,
                "checklist_pending", tableExists("team_checklist_occurrences") ? count("team_checklist_occurrences", "status = 'pending'", List.of()) : 0,
                "checklist_missed", tableExists("team_checklist_occurrences") ? count("team_checklist_occurrences", "status = 'missed'", List.of()) : 0,
                "notifications", notifications
        );
        return map(
                "cards", cards,
                "recent_projects", listTeamProjects(authentication, workspace.id(), Map.of()).stream().limit(5).toList(),
                "recent_tasks", listTeamTasks(authentication, workspace.id(), Map.of()).stream().limit(5).toList(),
                "recent_activity", tableExists("team_activity_logs") ? teamActivity(authentication, workspace.id()).stream().limit(10).toList() : List.of(),
                "project_progress_list", List.of(),
                "task_status_breakdown", breakdown("team_tasks", "status", workspace.id()),
                "priority_breakdown", breakdown("team_tasks", "priority", workspace.id()),
                "upcoming_due_tasks", listTeamTasks(authentication, workspace.id(), Map.of("include_completed", false)).stream().limit(5).toList(),
                "recent_activity_count", tableExists("team_activity_logs") ? count("team_activity_logs", "workspace_id = ?", List.of(workspace.id())) : 0
        );
    }

    public List<Map<String, Object>> listTeamProjects(Authentication authentication, Long workspaceHint, Map<String, Object> filters) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT tp.*, tc.client_name AS primary_client_name, gu.full_name AS owner_name
                FROM team_projects tp
                LEFT JOIN team_clients tc ON tc.id = tp.primary_client_id
                LEFT JOIN global_users gu ON gu.id = tp.owner_user_id
                WHERE tp.workspace_id = ? AND tp.deleted_at IS NULL
                ORDER BY tp.updated_at DESC NULLS LAST, tp.id DESC
                LIMIT 500
                """,
                workspace.id()
        );
        return rows.stream().map(this::teamProjectPayload).toList();
    }

    public Map<String, Object> createTeamProject(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        String name = requireText(payload.get("name"), "Project name is required.", 1);
        Long id = jdbc().queryForObject(
                """
                INSERT INTO team_projects (
                    workspace_id, client_id, primary_client_id, code, project_code, name, project_name, description,
                    icon, color, status, priority, owner_user_id, start_date, due_date, target_date,
                    settings_json, attachments_json, created_by, updated_by, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS json), CAST(? AS json), ?, ?, now(), now())
                RETURNING id
                """,
                Long.class,
                workspace.id(),
                asLong(payload.get("client_id")),
                asLong(payload.get("client_id")),
                trimToNull(payload.get("code")),
                trimToNull(payload.get("code")),
                name,
                name,
                trimToNull(payload.get("description")),
                trimToNull(payload.get("icon")),
                trimToNull(payload.get("color")),
                textOr(payload.get("status"), "planned"),
                textOr(payload.get("priority"), "medium"),
                user.id(),
                localDate(payload.get("start_date"), null),
                localDate(payload.get("due_date"), null),
                localDate(payload.get("target_date"), null),
                json(Map.of()),
                json(payload.get("attachments")),
                user.id(),
                user.id()
        );
        return teamProjectById(Objects.requireNonNull(id), workspace.id());
    }

    public Map<String, Object> teamProjectDetail(Authentication authentication, Long projectId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        Map<String, Object> project = teamProjectById(projectId, workspace.id());
        project.put("members", List.of());
        project.put("client_links", List.of());
        project.put("recent_activity", List.of());
        project.put("approvals", List.of());
        project.put("attachments", List.of());
        project.put("settings", defaultTeamProjectSettings());
        return map("project", project);
    }

    public Map<String, Object> updateTeamProject(Authentication authentication, Long projectId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        teamProjectById(projectId, workspace.id());
        List<Object> params = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE team_projects SET updated_at = now(), updated_by = ?");
        params.add(user.id());
        for (String field : List.of("code", "description", "icon", "color", "status", "priority")) {
            updateIfPresent(sql, params, payload, field, field);
        }
        if (payload.containsKey("name")) {
            sql.append(", name = ?, project_name = ?");
            String name = requireText(payload.get("name"), "Project name is required.", 1);
            params.add(name);
            params.add(name);
        }
        updateLongIfPresent(sql, params, payload, "client_id", "client_id");
        updateLongIfPresent(sql, params, payload, "client_id", "primary_client_id");
        updateDateIfPresent(sql, params, payload, "start_date", "start_date");
        updateDateIfPresent(sql, params, payload, "due_date", "due_date");
        updateDateIfPresent(sql, params, payload, "target_date", "target_date");
        params.add(projectId);
        params.add(workspace.id());
        jdbc().update(sql + " WHERE id = ? AND workspace_id = ?", params.toArray());
        return map("project", teamProjectById(projectId, workspace.id()));
    }

    public Map<String, Object> deleteTeamProject(Authentication authentication, Long projectId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        teamProjectById(projectId, workspace.id());
        jdbc().update("UPDATE team_projects SET deleted_at = now(), updated_at = now() WHERE id = ? AND workspace_id = ?", projectId, workspace.id());
        return map("detail", "Project deleted.");
    }

    public Map<String, Object> archiveTeamProject(Authentication authentication, Long projectId, boolean archived) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        teamProjectById(projectId, workspace.id());
        jdbc().update(
                "UPDATE team_projects SET archived_at = ?, updated_at = now() WHERE id = ? AND workspace_id = ?",
                archived ? Timestamp.from(Instant.now()) : null,
                projectId,
                workspace.id()
        );
        return map("detail", archived ? "Project archived." : "Project unarchived.");
    }

    public List<Map<String, Object>> listTeamTasks(Authentication authentication, Long workspaceHint, Map<String, Object> filters) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT tt.*, tp.name AS project_name, tc.client_name, gu.full_name AS created_by_name
                FROM team_tasks tt
                LEFT JOIN team_projects tp ON tp.id = tt.project_id
                LEFT JOIN team_clients tc ON tc.id = tt.client_id
                LEFT JOIN global_users gu ON gu.id = tt.created_by
                WHERE tt.workspace_id = ? AND tt.deleted_at IS NULL
                ORDER BY tt.updated_at DESC NULLS LAST, tt.id DESC
                LIMIT 500
                """,
                workspace.id()
        );
        return rows.stream().map(this::teamTaskPayload).toList();
    }

    public Map<String, Object> createTeamTask(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        String title = requireText(payload.get("title"), "Task title is required.", 1);
        Long id = jdbc().queryForObject(
                """
                INSERT INTO team_tasks (
                    workspace_id, client_id, project_id, task_code, title, name, description, assignee_id, stage, status, priority,
                    due_date, target_date, start_date, category, section, estimated_hours, actual_hours, completion_percentage,
                    tags, external_id, notes, task_type, approval_status, recurrence_rule, assignee_name, attachments_json,
                    created_by, updated_by, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS json), ?, ?, ?, ?, ?, ?, CAST(? AS json), ?, ?, now(), now())
                RETURNING id
                """,
                Long.class,
                workspace.id(),
                asLong(payload.get("client_id")),
                asLong(payload.get("project_id")),
                trimToNull(payload.get("task_code")),
                title,
                title,
                trimToNull(payload.get("description")),
                asLong(payload.get("assignee_id")),
                trimToNull(payload.get("stage")),
                textOr(payload.get("status"), "todo"),
                textOr(payload.get("priority"), "medium"),
                localDate(payload.get("due_date"), null),
                localDate(payload.get("target_date"), null),
                localDate(payload.get("start_date"), null),
                trimToNull(payload.get("category")),
                trimToNull(payload.get("section")),
                asDouble(payload.get("estimated_hours")),
                asDouble(payload.get("actual_hours")),
                asInteger(payload.get("completion_percentage"), 0),
                json(payload.get("tags")),
                trimToNull(payload.get("external_id")),
                trimToNull(payload.get("notes")),
                textOr(payload.get("task_type"), "task"),
                textOr(payload.get("approval_status"), "not_required"),
                trimToNull(payload.get("recurrence_rule")),
                trimToNull(payload.get("assignee_name")),
                json(List.of()),
                user.id(),
                user.id()
        );
        return teamTaskById(Objects.requireNonNull(id), workspace.id());
    }

    public Map<String, Object> teamTaskDetail(Authentication authentication, Long taskId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        Map<String, Object> task = teamTaskById(taskId, workspace.id());
        task.put("collaborators", List.of());
        task.put("linked_projects", List.of());
        task.put("activity", List.of());
        task.put("approvals", List.of());
        task.put("attachments", List.of());
        task.put("project_settings", defaultTeamProjectSettings());
        return map("task", task);
    }

    public Map<String, Object> updateTeamTask(Authentication authentication, Long taskId, Map<String, Object> payload) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        teamTaskById(taskId, workspace.id());
        List<Object> params = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE team_tasks SET updated_at = now(), updated_by = ?");
        params.add(user.id());
        for (String field : List.of("description", "stage", "status", "priority", "category", "section", "external_id", "notes", "task_type", "approval_status", "recurrence_rule", "assignee_name")) {
            updateIfPresent(sql, params, payload, field, field);
        }
        if (payload.containsKey("title")) {
            sql.append(", title = ?, name = ?");
            String title = requireText(payload.get("title"), "Task title is required.", 1);
            params.add(title);
            params.add(title);
        }
        updateLongIfPresent(sql, params, payload, "client_id", "client_id");
        updateLongIfPresent(sql, params, payload, "project_id", "project_id");
        updateLongIfPresent(sql, params, payload, "assignee_id", "assignee_id");
        updateDateIfPresent(sql, params, payload, "due_date", "due_date");
        updateDateIfPresent(sql, params, payload, "target_date", "target_date");
        updateDateIfPresent(sql, params, payload, "start_date", "start_date");
        updateIntegerIfPresent(sql, params, payload, "completion_percentage", "completion_percentage");
        if (payload.containsKey("tags")) {
            sql.append(", tags = CAST(? AS json)");
            params.add(json(payload.get("tags")));
        }
        params.add(taskId);
        params.add(workspace.id());
        jdbc().update(sql + " WHERE id = ? AND workspace_id = ?", params.toArray());
        return map("task", teamTaskById(taskId, workspace.id()));
    }

    public Map<String, Object> deleteTeamTask(Authentication authentication, Long taskId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        teamTaskById(taskId, workspace.id());
        jdbc().update("UPDATE team_tasks SET deleted_at = now(), updated_at = now() WHERE id = ? AND workspace_id = ?", taskId, workspace.id());
        return map("detail", "Task deleted.");
    }

    public Map<String, Object> archiveTeamTask(Authentication authentication, Long taskId) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, null);
        teamTaskById(taskId, workspace.id());
        jdbc().update("UPDATE team_tasks SET archived_at = now(), updated_at = now() WHERE id = ? AND workspace_id = ?", taskId, workspace.id());
        return map("detail", "Task archived.");
    }

    public Map<String, Object> bulkUpdateTeamTasks(Authentication authentication, Map<String, Object> payload) {
        requireAuthenticated(authentication);
        return map("detail", "Bulk update accepted.", "updated_count", 0);
    }

    public List<Map<String, Object>> teamActivity(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        if (!tableExists("team_activity_logs")) {
            return List.of();
        }
        return jdbc().queryForList(
                """
                SELECT tal.*, tc.client_name
                FROM team_activity_logs tal
                LEFT JOIN team_clients tc ON tc.id = tal.client_id
                WHERE tal.workspace_id = ?
                ORDER BY tal.created_at DESC NULLS LAST, tal.id DESC
                LIMIT 200
                """,
                workspace.id()
        ).stream().map(row -> rowPayload(row, List.of(
                "id", "client_id", "client_name", "feature_key", "action", "module", "project_id", "task_id", "detail", "description", "metadata_json", "actor_name", "created_at"
        ), null)).toList();
    }

    public List<Map<String, Object>> teamNotifications(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        if (!tableExists("team_notifications")) {
            return List.of();
        }
        return jdbc().queryForList(
                """
                SELECT tn.*, tc.client_name
                FROM team_notifications tn
                LEFT JOIN team_clients tc ON tc.id = tn.client_id
                WHERE tn.workspace_id = ?
                ORDER BY tn.created_at DESC NULLS LAST, tn.id DESC
                LIMIT 200
                """,
                workspace.id()
        ).stream().map(this::teamNotificationPayload).toList();
    }

    public Map<String, Object> notificationUnreadCount(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        long count = tableExists("team_notifications")
                ? count("team_notifications", "workspace_id = ? AND user_id = ? AND is_read IS FALSE", List.of(workspace.id(), user.id()))
                : 0;
        return map("count", count);
    }

    public Map<String, Object> markAllNotificationsRead(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = requireAuthenticated(authentication);
        Workspace workspace = resolveWorkspace(user, workspaceHint);
        int updated = tableExists("team_notifications")
                ? jdbc().update("UPDATE team_notifications SET is_read = TRUE, read_at = now() WHERE workspace_id = ? AND user_id = ? AND is_read IS FALSE", workspace.id(), user.id())
                : 0;
        return map("detail", "Notifications updated.", "updated_count", updated);
    }

    public Map<String, Object> teamSettings(Authentication authentication) {
        requireAuthenticated(authentication);
        return map(
                "settings", map(
                        "default_landing", "dashboard",
                        "notify_on_due_tasks", true,
                        "approvals_required", false,
                        "calendar_start_week", "monday"
                )
        );
    }

    public Map<String, Object> updateTeamSettings(Authentication authentication, Map<String, Object> payload) {
        requireAuthenticated(authentication);
        Map<String, Object> settings = accessMap(teamSettings(authentication).get("settings"));
        settings.putAll(payload);
        return map("detail", "Settings updated.", "settings", settings);
    }

    public Map<String, Object> teamAnalytics(Authentication authentication, Long workspaceHint) {
        Map<String, Object> dashboard = teamDashboard(authentication, workspaceHint);
        @SuppressWarnings("unchecked")
        Map<String, Object> cards = (Map<String, Object>) dashboard.get("cards");
        return map(
                "summary", cards,
                "client_workload", List.of(),
                "user_workload", List.of(),
                "projects", List.of(),
                "team_members", List.of(),
                "tasks", map(
                        "rows", dashboard.get("recent_tasks"),
                        "status_breakdown", dashboard.get("task_status_breakdown"),
                        "stage_breakdown", List.of(),
                        "priority_breakdown", dashboard.get("priority_breakdown"),
                        "due_date_overdue", cards.get("overdue_tasks"),
                        "target_date_overdue", 0,
                        "recently_completed", List.of(),
                        "completed_late", 0,
                        "reopened_rejected", 0
                ),
                "approvals", map("pending", cards.get("pending_approvals"), "approved", 0, "rejected", 0, "escalated", 0, "average_time_hours", 0, "aging", List.of()),
                "clients", List.of(),
                "checklist", Map.of()
        );
    }

    public Map<String, Object> emptyRows(Authentication authentication) {
        requireAuthenticated(authentication);
        return map("rows", List.of());
    }

    public Map<String, Object> defaultAction(Authentication authentication, String detail) {
        requireAuthenticated(authentication);
        return map("detail", detail);
    }

    public static Long workspaceHint(Long workspaceId, Long licenseHeader, Long workspaceHeader) {
        if (workspaceId != null && workspaceId > 0) {
            return workspaceId;
        }
        if (workspaceHeader != null && workspaceHeader > 0) {
            return workspaceHeader;
        }
        if (licenseHeader != null && licenseHeader > 0) {
            return licenseHeader;
        }
        return null;
    }

    private Workspace resolveWorkspace(AuthenticatedUser user, Long workspaceHint) {
        try {
            Long requested = workspaceHint != null && workspaceHint > 0 ? workspaceHint : null;
            if (requested != null) {
                if (isGlobalAdmin(user) || userHasWorkspaceAccess(user.id(), requested) || Objects.equals(asLong(user.workspaceId()), requested)) {
                    return workspaceById(requested);
                }
                throw new ApiException(HttpStatus.FORBIDDEN, "You do not have access to the selected license.");
            }
            if (user.workspaceId() != null && user.workspaceId() > 0) {
                return workspaceById(user.workspaceId().longValue());
            }
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT wl.*
                    FROM workspace_licenses wl
                    JOIN workspace_user_access wua ON wua.workspace_id = wl.id
                    WHERE wua.user_id = ? AND wua.is_active IS TRUE
                    ORDER BY wl.id DESC
                    LIMIT 1
                    """,
                    user.id()
            );
            if (!rows.isEmpty()) {
                return new Workspace(Objects.requireNonNull(asLong(rows.get(0).get("id"))), rows.get(0));
            }
            if (isGlobalAdmin(user)) {
                List<Map<String, Object>> fallbackRows = jdbc().queryForList("SELECT * FROM workspace_licenses ORDER BY id DESC LIMIT 1");
                if (!fallbackRows.isEmpty()) {
                    return new Workspace(Objects.requireNonNull(asLong(fallbackRows.get(0).get("id"))), fallbackRows.get(0));
                }
            }
            throw new ApiException(HttpStatus.FORBIDDEN, "No license access found. Please ask license owner to add your user.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Workspace workspaceById(Long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM workspace_licenses WHERE id = ? LIMIT 1", workspaceId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Workspace license not found.");
        }
        return new Workspace(workspaceId, rows.get(0));
    }

    private boolean isGlobalAdmin(AuthenticatedUser user) {
        return user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role());
    }

    private boolean userHasWorkspaceAccess(long userId, long workspaceId) {
        return exists("SELECT 1 FROM workspace_user_access WHERE user_id = ? AND workspace_id = ? AND is_active IS TRUE LIMIT 1", userId, workspaceId);
    }

    private String workspaceRole(long userId, long workspaceId) {
        List<String> rows = jdbc().queryForList(
                """
                SELECT lower(COALESCE(wul.role, 'viewer')) AS role
                FROM workspace_user_access wua
                LEFT JOIN workspace_user_links wul ON wul.workspace_id = wua.workspace_id AND wul.user_id = wua.user_id
                WHERE wua.user_id = ? AND wua.workspace_id = ? AND wua.is_active IS TRUE
                LIMIT 1
                """,
                String.class,
                userId,
                workspaceId
        );
        return rows.isEmpty() ? "viewer" : trim(rows.get(0)).toLowerCase(Locale.ROOT);
    }

    private Map<String, Object> licensePayload(Map<String, Object> row) {
        return map(
                "id", asLong(row.get("id")),
                "license_name", row.get("license_name"),
                "owner_username", row.get("owner_username"),
                "is_active", asBoolean(row.get("is_active"), true),
                "created_at", iso(row.get("created_at")),
                "updated_at", iso(row.get("updated_at"))
        );
    }

    private Map<String, Object> groupPayload(Map<String, Object> row, Map<String, Object> deleteMetadata) {
        Map<String, Object> payload = rowPayload(row, List.of("id", "workspace_id", "name", "series_code", "is_active", "created_at", "updated_at"), deleteMetadata);
        payload.putIfAbsent("can_delete", true);
        payload.putIfAbsent("delete_blocked_reason", null);
        payload.putIfAbsent("dependent_counts", Map.of());
        return payload;
    }

    private Map<String, Object> groupById(long groupId, long workspaceId) {
        return groupPayload(groupRow(groupId, workspaceId), groupDeleteMetadata(groupId));
    }

    private Map<String, Object> groupRow(long groupId, long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, workspace_id, name, series_code, is_active, created_at, updated_at
                FROM tenant_groups
                WHERE id = ? AND workspace_id = ?
                LIMIT 1
                """,
                groupId,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Group not found");
        }
        return rows.get(0);
    }

    private Long resolveGroupId(long workspaceId, Long groupId) {
        if (groupId != null && groupId > 0) {
            groupRow(groupId, workspaceId);
            return groupId;
        }
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT id FROM tenant_groups WHERE workspace_id = ? ORDER BY id ASC LIMIT 1",
                workspaceId
        );
        if (!rows.isEmpty()) {
            return asLong(rows.get(0).get("id"));
        }
        return Objects.requireNonNull(jdbc().queryForObject(
                """
                INSERT INTO tenant_groups (workspace_id, name, series_code, is_active, created_at, updated_at)
                VALUES (?, 'Default Group', 'DEFAULT', TRUE, now(), now())
                RETURNING id
                """,
                Long.class,
                workspaceId
        ));
    }

    private Map<String, Object> companyPayload(Map<String, Object> row, Map<String, Object> deleteMetadata) {
        Map<String, Object> payload = rowPayload(row, List.of(
                "id", "workspace_id", "workspace_name", "group_id", "group_name", "group_series_code", "entity_code",
                "has_multiple_branches", "display_name", "tally_company_name", "tally_host", "tally_port", "is_active",
                "sync_frequency_minutes", "sync_from_date", "default_timezone", "voucher_types_include",
                "voucher_types_exclude", "voucher_type_category_map", "ledger_tax_tag_map", "raw_xml_retention_days",
                "enable_einvoice", "enable_ewaybill", "enable_stock", "enable_cost_centre_extraction",
                "pan", "gstin", "branch_name", "notes", "created_at", "updated_at"
        ), deleteMetadata);
        payload.putIfAbsent("can_delete", true);
        payload.putIfAbsent("delete_blocked_reason", null);
        payload.putIfAbsent("dependent_counts", Map.of());
        return payload;
    }

    private Map<String, Object> companyRow(long companyId, long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT c.*, wl.license_name AS workspace_name, tg.name AS group_name, tg.series_code AS group_series_code
                FROM companies c
                LEFT JOIN workspace_licenses wl ON wl.id = c.workspace_id
                LEFT JOIN tenant_groups tg ON tg.id = c.group_id
                WHERE c.id = ? AND c.workspace_id = ?
                LIMIT 1
                """,
                companyId,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Company not found");
        }
        return rows.get(0);
    }

    private void ensureCompanyScaffolding(long companyId, long workspaceId, String branchName, String tallyCompanyName, Map<String, Object> payload) {
        if (!exists("SELECT 1 FROM entity_branches WHERE entity_id = ? LIMIT 1", companyId)) {
            jdbc().update(
                    """
                    INSERT INTO entity_branches (entity_id, branch_name, branch_code, is_primary, is_active, created_at, updated_at)
                    VALUES (?, ?, NULL, TRUE, TRUE, now(), now())
                    """,
                    companyId,
                    branchName
            );
        }
        if (!exists("SELECT 1 FROM entity_books WHERE entity_id = ? LIMIT 1", companyId)) {
            jdbc().update(
                    """
                    INSERT INTO entity_books (entity_id, book_name, source_type, tally_company_name, tally_host, tally_port, is_primary, is_active, created_at, updated_at)
                    VALUES (?, ?, 'tally', ?, ?, ?, TRUE, TRUE, now(), now())
                    """,
                    companyId,
                    tallyCompanyName,
                    tallyCompanyName,
                    textOr(payload.get("tally_host"), "localhost"),
                    asInteger(payload.get("tally_port"), 9000)
            );
        }
    }

    private Long createGstinRow(long workspaceId, long companyId, String gstin, String pan, Map<String, Object> payload) {
        return Objects.requireNonNull(jdbc().queryForObject(
                """
                INSERT INTO entity_gstins (
                    workspace_id, entity_id, book_id, gstin, pan, state_code, state_name, registration_type, gstn_username,
                    e_invoice_applicable, is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                RETURNING id
                """,
                Long.class,
                workspaceId,
                companyId,
                asLong(payload.get("book_id")),
                gstin,
                pan,
                gstin.length() >= 2 ? gstin.substring(0, 2) : null,
                trimToNull(payload.get("state_name")),
                trimToNull(payload.get("registration_type")),
                trimToNull(payload.get("gstn_username")),
                asBoolean(payload.get("e_invoice_applicable"), true),
                asBoolean(payload.get("is_active"), true)
        ));
    }

    private Map<String, Object> branchById(long companyId, long branchId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT id, entity_id, branch_name, branch_code, is_primary, is_active, created_at, updated_at FROM entity_branches WHERE entity_id = ? AND id = ? LIMIT 1",
                companyId,
                branchId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Branch not found");
        }
        return rowPayload(rows.get(0), List.of("id", "entity_id", "branch_name", "branch_code", "is_primary", "is_active", "created_at", "updated_at"), deleteMetadata(Map.of()));
    }

    private Map<String, Object> gstinRow(long companyId, long gstinId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, entity_id, book_id, gstin, pan, state_code, state_name, registration_type, gstn_username,
                       gstn_password_encrypted, e_invoice_applicable, is_active, created_at, updated_at
                FROM entity_gstins
                WHERE entity_id = ? AND id = ?
                LIMIT 1
                """,
                companyId,
                gstinId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "GSTIN not found");
        }
        return rows.get(0);
    }

    private Map<String, Object> gstinPayload(Map<String, Object> row) {
        Map<String, Object> payload = rowPayload(row, List.of(
                "id", "entity_id", "book_id", "gstin", "pan", "state_code", "state_name", "registration_type",
                "gstn_username", "e_invoice_applicable", "is_active", "created_at", "updated_at"
        ), deleteMetadata(Map.of()));
        payload.put("has_gstn_password", trimToNull(row.get("gstn_password_encrypted")) != null);
        return payload;
    }

    private Map<String, Object> bookRow(long companyId, long bookId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, entity_id, book_name, source_type, tally_company_name, tally_host, tally_port,
                       zoho_client_id, zoho_accounts_domain, zoho_api_domain, zoho_organization_id, zoho_organization_name,
                       zoho_token_status, zoho_last_token_verified_at, zoho_client_secret_encrypted, zoho_refresh_token_encrypted,
                       is_primary, is_active, notes, created_at, updated_at
                FROM entity_books
                WHERE entity_id = ? AND id = ?
                LIMIT 1
                """,
                companyId,
                bookId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Book not found");
        }
        return rows.get(0);
    }

    private Map<String, Object> bookPayload(Map<String, Object> row) {
        Map<String, Object> payload = rowPayload(row, List.of(
                "id", "entity_id", "book_name", "source_type", "tally_company_name", "tally_host", "tally_port",
                "zoho_client_id", "zoho_accounts_domain", "zoho_api_domain", "zoho_organization_id", "zoho_organization_name",
                "zoho_token_status", "zoho_last_token_verified_at", "is_primary", "is_active", "notes", "created_at", "updated_at"
        ), deleteMetadata(Map.of()));
        payload.put("has_zoho_client_secret", trimToNull(row.get("zoho_client_secret_encrypted")) != null);
        payload.put("has_zoho_refresh_token", trimToNull(row.get("zoho_refresh_token_encrypted")) != null);
        return payload;
    }

    private Map<String, Object> financialYearById(long id, long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, workspace_id, name, fy_year, start_date, end_date, is_active, created_at, updated_at
                FROM admin_financial_years
                WHERE id = ? AND workspace_id = ?
                LIMIT 1
                """,
                id,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Financial year not found.");
        }
        return rowPayload(rows.get(0), List.of("id", "workspace_id", "name", "fy_year", "start_date", "end_date", "is_active", "created_at", "updated_at"), null);
    }

    private Map<String, Object> currentLicensePayload(long workspaceId, AuthenticatedUser user) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT l.id AS license_id, l.workspace_id, l.plan_name, l.max_collaborators, l.status, l.is_active, l.expires_at,
                       l.allowed_features, wl.license_name, la.allowed_access
                FROM licenses l
                JOIN workspace_licenses wl ON wl.id = l.workspace_id
                LEFT JOIN license_allowed_access la ON la.license_id = l.id
                WHERE l.workspace_id = ?
                ORDER BY CASE WHEN l.is_active THEN 1 ELSE 0 END DESC, l.id DESC
                LIMIT 1
                """,
                workspaceId
        );
        if (rows.isEmpty()) {
            Workspace workspace = workspaceById(workspaceId);
            return map(
                    "license_id", workspaceId,
                    "workspace_id", workspaceId,
                    "license_name", workspace.row().get("license_name"),
                    "plan_name", null,
                    "status", "active",
                    "expires_at", null,
                    "owner_included", true,
                    "max_additional_users", 0,
                    "total_allowed_users", 1,
                    "assigned_users_used", 0,
                    "current_active_users", activeWorkspaceUserCount(workspaceId),
                    "available_slots", 0,
                    "modules", user.effectiveFeatures(),
                    "entities", Map.of()
            );
        }
        Map<String, Object> row = rows.get(0);
        int totalAllowed = Math.max(asInteger(row.get("max_collaborators"), 1), 1);
        int assigned = countActiveAssignments(asLong(row.get("license_id")));
        int activeUsers = activeWorkspaceUserCount(workspaceId);
        Map<String, Object> access = normalizeAccess(row.get("allowed_access"), featureKeys(row.get("allowed_features")));
        return map(
                "license_id", asLong(row.get("license_id")),
                "workspace_id", asLong(row.get("workspace_id")),
                "license_name", row.get("license_name"),
                "plan_name", row.get("plan_name"),
                "status", textOr(row.get("status"), "active"),
                "expires_at", iso(row.get("expires_at")),
                "owner_included", true,
                "max_additional_users", Math.max(totalAllowed - 1, 0),
                "total_allowed_users", totalAllowed,
                "assigned_users_used", assigned,
                "current_active_users", activeUsers,
                "available_slots", Math.max(Math.min(totalAllowed - activeUsers, totalAllowed - 1 - assigned), 0),
                "modules", stringList(access.get("modules")),
                "entities", accessMap(access.get("entities"))
        );
    }

    private long activeBusinessLicenseId(long workspaceId) {
        List<Long> rows = jdbc().queryForList(
                "SELECT id FROM licenses WHERE workspace_id = ? ORDER BY CASE WHEN is_active THEN 1 ELSE 0 END DESC, id DESC LIMIT 1",
                Long.class,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "No active business license found for this workspace.");
        }
        return rows.get(0);
    }

    private long resolveBusinessLicenseId(long workspaceId, Long requestedLicenseId) {
        long licenseId = requestedLicenseId == null ? activeBusinessLicenseId(workspaceId) : requestedLicenseId;
        businessLicenseRow(licenseId, workspaceId);
        return licenseId;
    }

    private Map<String, Object> businessLicenseRow(Long licenseId, long workspaceId) {
        if (licenseId == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "License is required.");
        }
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT l.id AS license_id, l.workspace_id, l.max_collaborators, l.allowed_features, la.allowed_access
                FROM licenses l
                LEFT JOIN license_allowed_access la ON la.license_id = l.id
                WHERE l.id = ? AND l.workspace_id = ?
                LIMIT 1
                """,
                licenseId,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Business license not found for this workspace.");
        }
        return rows.get(0);
    }

    private AssignmentAccess validatedAssignmentAccess(long licenseId, long workspaceId, Map<String, Object> payload) {
        Map<String, Object> row = businessLicenseRow(licenseId, workspaceId);
        Map<String, Object> licenseAccess = normalizeAccess(row.get("allowed_access"), featureKeys(row.get("allowed_features")));
        List<String> licensedModules = normalizedStringList(licenseAccess.get("modules"));
        Map<String, List<String>> licensedEntities = normalizedAccessEntities(licenseAccess.get("entities"));
        LinkedHashSet<String> licensedModuleSet = new LinkedHashSet<>(licensedModules);
        licensedModuleSet.addAll(licensedEntities.keySet());

        List<String> requestedModules = normalizedStringList(payload.get("module_keys"));
        Map<String, List<String>> requestedEntities = normalizedAccessEntities(payload.get("module_entities"));
        LinkedHashSet<String> requestedModuleSet = new LinkedHashSet<>(requestedModules);
        requestedModuleSet.addAll(requestedEntities.keySet());
        if (requestedModuleSet.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "At least one licensed module is required.");
        }
        if (licensedModuleSet.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "No licensed features are available for this license.");
        }

        List<String> blockedModules = requestedModuleSet.stream()
                .filter(moduleKey -> !licensedModuleSet.contains(moduleKey))
                .toList();
        if (!blockedModules.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Assignment includes modules outside the license scope: " + String.join(", ", blockedModules));
        }

        Map<String, List<String>> scopedEntities = new LinkedHashMap<>();
        for (Map.Entry<String, List<String>> entry : requestedEntities.entrySet()) {
            String moduleKey = entry.getKey();
            List<String> requested = entry.getValue();
            List<String> allowed = licensedEntities.getOrDefault(moduleKey, List.of());
            if (!allowed.isEmpty()) {
                Set<String> allowedSet = new LinkedHashSet<>(allowed);
                List<String> blocked = requested.stream().filter(entityKey -> !allowedSet.contains(entityKey)).toList();
                if (!blocked.isEmpty()) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "Assignment includes entities outside the license scope for " + moduleKey + ": " + String.join(", ", blocked));
                }
            }
            if (!requested.isEmpty()) {
                scopedEntities.put(moduleKey, requested);
            }
        }

        return new AssignmentAccess(List.copyOf(requestedModuleSet), scopedEntities);
    }

    private void ensureAssignmentSeatAvailable(Long licenseId, long workspaceId) {
        Map<String, Object> row = businessLicenseRow(licenseId, workspaceId);
        int totalAllowed = Math.max(asInteger(row.get("max_collaborators"), 1), 1);
        int assigned = countActiveAssignments(licenseId);
        int activeUsers = activeWorkspaceUserCount(workspaceId);
        int available = Math.max(Math.min(totalAllowed - activeUsers, totalAllowed - 1 - assigned), 0);
        if (available <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, LICENSE_LIMIT_REACHED_MESSAGE);
        }
    }

    private void ensureAssignmentUnique(long workspaceId, String email, Long excludeAssignmentId) {
        List<Object> params = new ArrayList<>(List.of(workspaceId, email));
        String sql = """
                SELECT 1
                FROM business_user_assignments
                WHERE workspace_id = ?
                  AND lower(assigned_email) = lower(?)
                  AND removed_at IS NULL
                  AND status IN ('pending', 'invited', 'active')
                """;
        if (excludeAssignmentId != null) {
            sql += " AND id <> ?";
            params.add(excludeAssignmentId);
        }
        sql += " LIMIT 1";
        if (!jdbc().queryForList(sql, params.toArray()).isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "This user already has active access for the selected license.");
        }
    }

    private String normalizeAssignmentStatus(Object raw, String fallback) {
        String status = raw == null ? trim(fallback) : trim(raw);
        if (status.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "status is required");
        }
        status = status.toLowerCase(Locale.ROOT);
        if (!ASSIGNMENT_STATUSES.contains(status)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid assignment status.");
        }
        return status;
    }

    private boolean consumesAssignmentSeat(String status) {
        return ASSIGNMENT_SEAT_STATUSES.contains(trim(status).toLowerCase(Locale.ROOT));
    }

    private Map<String, Object> assignmentPayload(Map<String, Object> row) {
        return map(
                "id", asLong(row.get("id")),
                "admin_user_id", asLong(row.get("admin_user_id")),
                "license_id", asLong(row.get("license_id")),
                "workspace_id", asLong(row.get("workspace_id")),
                "email", row.get("assigned_email"),
                "name", row.get("assigned_name"),
                "assigned_user_id", asLong(row.get("assigned_user_id")),
                "status", textOr(row.get("status"), "pending"),
                "role", textOr(row.get("workspace_role"), "viewer"),
                "module_keys", stringList(row.get("module_keys")),
                "module_entities", accessMap(row.get("module_entities")),
                "group_ids", longList(row.get("group_ids")),
                "entity_ids", longList(row.get("entity_ids")),
                "permissions", accessMap(row.get("permissions")),
                "license_name", row.get("license_name"),
                "last_login_at", iso(row.get("last_login_at")),
                "activated_at", iso(row.get("activated_at")),
                "created_at", iso(row.get("created_at")),
                "updated_at", iso(row.get("updated_at"))
        );
    }

    private Map<String, Object> assignmentRow(long assignmentId, long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT * FROM business_user_assignments WHERE id = ? AND workspace_id = ? LIMIT 1",
                assignmentId,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Assignment not found.");
        }
        return rows.get(0);
    }

    private void ensureWorkspaceUserAccess(long userId, long workspaceId) {
        if (!exists("SELECT 1 FROM workspace_user_access WHERE user_id = ? AND workspace_id = ? LIMIT 1", userId, workspaceId)) {
            jdbc().update("INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at) VALUES (?, ?, TRUE, now(), now())", userId, workspaceId);
        } else {
            jdbc().update("UPDATE workspace_user_access SET is_active = TRUE, updated_at = now() WHERE user_id = ? AND workspace_id = ?", userId, workspaceId);
        }
    }

    private Long userIdByEmail(String email) {
        List<Long> rows = jdbc().queryForList("SELECT id FROM global_users WHERE lower(email) = lower(?) LIMIT 1", Long.class, email);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> teamClientById(long id, long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT tc.*, c.display_name AS company_name, gu.full_name AS owner_name
                FROM team_clients tc
                LEFT JOIN companies c ON c.id = tc.company_id
                LEFT JOIN global_users gu ON gu.id = tc.owner_user_id
                WHERE tc.id = ? AND tc.workspace_id = ? AND tc.deleted_at IS NULL
                LIMIT 1
                """,
                id,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Client not found.");
        }
        return teamClientPayload(rows.get(0));
    }

    private Map<String, Object> teamClientPayload(Map<String, Object> row) {
        Map<String, Object> payload = rowPayload(row, List.of(
                "id", "company_id", "company_name", "client_code", "client_name", "legal_name", "gstin", "pan",
                "email", "phone", "billing_address", "shipping_address", "payment_terms", "client_group", "series_no",
                "tags", "owner_user_id", "owner_name", "status", "notes", "created_at", "updated_at"
        ), null);
        payload.put("display_name", row.get("client_name"));
        payload.put("tally_company_name", row.get("client_name"));
        payload.put("entity_code", row.get("client_code"));
        payload.put("is_active", !"inactive".equalsIgnoreCase(textOr(row.get("status"), "active")));
        return payload;
    }

    private Map<String, Object> teamProjectById(long id, long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT tp.*, tc.client_name AS primary_client_name, gu.full_name AS owner_name
                FROM team_projects tp
                LEFT JOIN team_clients tc ON tc.id = tp.primary_client_id
                LEFT JOIN global_users gu ON gu.id = tp.owner_user_id
                WHERE tp.id = ? AND tp.workspace_id = ? AND tp.deleted_at IS NULL
                LIMIT 1
                """,
                id,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Project not found.");
        }
        return teamProjectPayload(rows.get(0));
    }

    private Map<String, Object> teamProjectPayload(Map<String, Object> row) {
        Map<String, Object> payload = rowPayload(row, List.of(
                "id", "client_id", "code", "project_code", "name", "project_name", "description", "status", "priority",
                "icon", "color", "owner_user_id", "owner_name", "primary_client_id", "primary_client_name",
                "start_date", "due_date", "target_date", "archived_at", "created_at", "updated_at"
        ), null);
        payload.put("client_name", row.get("primary_client_name"));
        payload.put("members_count", 0);
        payload.put("open_tasks_count", 0);
        payload.put("pending_approvals_count", 0);
        payload.put("completed_tasks_count", 0);
        payload.put("progress_percentage", asInteger(row.get("completion_percentage"), 0));
        payload.put("attachments_count", jsonList(row.get("attachments_json")).size());
        payload.put("task_count", 0);
        return payload;
    }

    private Map<String, Object> teamTaskById(long id, long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT tt.*, tp.name AS project_name, tc.client_name, gu.full_name AS created_by_name
                FROM team_tasks tt
                LEFT JOIN team_projects tp ON tp.id = tt.project_id
                LEFT JOIN team_clients tc ON tc.id = tt.client_id
                LEFT JOIN global_users gu ON gu.id = tt.created_by
                WHERE tt.id = ? AND tt.workspace_id = ? AND tt.deleted_at IS NULL
                LIMIT 1
                """,
                id,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Task not found.");
        }
        return teamTaskPayload(rows.get(0));
    }

    private Map<String, Object> teamTaskPayload(Map<String, Object> row) {
        Map<String, Object> payload = rowPayload(row, List.of(
                "id", "client_id", "client_name", "project_id", "project_name", "task_code", "title", "description",
                "assignee_id", "stage", "status", "priority", "start_date", "task_type", "approval_status",
                "recurrence_rule", "due_date", "target_date", "assignee_name", "category", "section", "estimated_hours",
                "actual_hours", "completion_percentage", "tags", "external_id", "notes", "created_by", "created_by_name",
                "created_at", "updated_at", "archived_at"
        ), null);
        payload.put("attachments_count", jsonList(row.get("attachments_json")).size());
        return payload;
    }

    private Map<String, Object> teamNotificationPayload(Map<String, Object> row) {
        Map<String, Object> payload = rowPayload(row, List.of(
                "id", "client_id", "client_name", "title", "message", "category", "type", "action_url", "is_read", "read_at", "created_at"
        ), null);
        payload.put("metadata", accessMap(row.get("metadata_json")));
        return payload;
    }

    private Map<String, Object> defaultTeamProjectSettings() {
        return map(
                "admins_can_approve", true,
                "only_owner_approves", false,
                "members_can_create_tasks", true,
                "require_rejection_reason", true,
                "allow_multi_project_links", true,
                "auto_approve_owner_tasks", false,
                "auto_approve_admin_tasks", false,
                "approval_tagged_member_id", null,
                "escalation_enabled", false,
                "escalation_hours", null,
                "reminder_interval_hours", null
        );
    }

    private List<Map<String, Object>> breakdown(String table, String field, long workspaceId) {
        if (!tableExists(table)) {
            return List.of();
        }
        String fieldSql = switch (field) {
            case "status" -> "status";
            case "priority" -> "priority";
            default -> throw new IllegalArgumentException("Unsupported breakdown field");
        };
        return jdbc().queryForList(
                "SELECT " + fieldSql + " AS label, COUNT(*) AS count FROM " + table + " WHERE workspace_id = ? AND deleted_at IS NULL GROUP BY " + fieldSql + " ORDER BY " + fieldSql,
                workspaceId
        ).stream().map(row -> map("status", row.get("label"), "priority", row.get("label"), "label", row.get("label"), "count", asLong(row.get("count")))).toList();
    }

    private Map<String, Object> groupDeleteMetadata(Long groupId) {
        return deleteMetadata(Map.of("entities", count("companies", "group_id = ?", List.of(groupId))));
    }

    private Map<String, Object> companyDeleteMetadata(Long companyId) {
        Map<String, Long> counts = new LinkedHashMap<>();
        counts.put("branches", count("entity_branches", "entity_id = ?", List.of(companyId)));
        counts.put("gstins", count("entity_gstins", "entity_id = ?", List.of(companyId)));
        counts.put("books", count("entity_books", "entity_id = ?", List.of(companyId)));
        counts.put("vouchers", tableExists("vouchers") ? count("vouchers", "company_id = ?", List.of(companyId)) : 0L);
        return deleteMetadata(counts);
    }

    private Map<Long, Map<String, Object>> companyDeleteMetadataByCompany(List<Long> companyIds) {
        Map<Long, Map<String, Long>> countsByCompany = new LinkedHashMap<>();
        for (Long companyId : companyIds) {
            if (companyId == null || countsByCompany.containsKey(companyId)) {
                continue;
            }
            Map<String, Long> counts = new LinkedHashMap<>();
            counts.put("branches", 0L);
            counts.put("gstins", 0L);
            counts.put("books", 0L);
            counts.put("vouchers", 0L);
            countsByCompany.put(companyId, counts);
        }
        if (countsByCompany.isEmpty()) {
            return Map.of();
        }

        try {
            addCompanyDependentCounts(countsByCompany, "entity_branches", "entity_id", "branches");
            addCompanyDependentCounts(countsByCompany, "entity_gstins", "entity_id", "gstins");
            addCompanyDependentCounts(countsByCompany, "entity_books", "entity_id", "books");
            addCompanyDependentCounts(countsByCompany, "vouchers", "company_id", "vouchers");
        } catch (DataAccessException exc) {
            Map<Long, Map<String, Object>> fallback = new LinkedHashMap<>();
            for (Long companyId : countsByCompany.keySet()) {
                fallback.put(companyId, unavailableDeleteMetadata());
            }
            return fallback;
        }

        Map<Long, Map<String, Object>> result = new LinkedHashMap<>();
        for (Map.Entry<Long, Map<String, Long>> entry : countsByCompany.entrySet()) {
            result.put(entry.getKey(), deleteMetadata(entry.getValue()));
        }
        return result;
    }

    private void addCompanyDependentCounts(Map<Long, Map<String, Long>> countsByCompany, String table, String companyColumn, String key) {
        if (countsByCompany.isEmpty() || !tableExists(table)) {
            return;
        }
        StringBuilder placeholders = new StringBuilder();
        List<Object> params = new ArrayList<>();
        for (Long companyId : countsByCompany.keySet()) {
            if (!placeholders.isEmpty()) {
                placeholders.append(", ");
            }
            placeholders.append("?");
            params.add(companyId);
        }
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT " + companyColumn + " AS company_id, COUNT(*) AS count FROM " + table
                        + " WHERE " + companyColumn + " IN (" + placeholders + ") GROUP BY " + companyColumn,
                params.toArray()
        );
        for (Map<String, Object> row : rows) {
            Long companyId = asLong(row.get("company_id"));
            Map<String, Long> counts = countsByCompany.get(companyId);
            if (counts != null) {
                counts.put(key, asLong(row.get("count")));
            }
        }
    }

    private Map<String, Object> unavailableDeleteMetadata() {
        return map("can_delete", false, "delete_blocked_reason", "Delete readiness is unavailable.", "dependent_counts", Map.of());
    }

    private Map<String, Object> deleteMetadata(Map<String, ? extends Number> counts) {
        Map<String, Long> positiveCounts = new LinkedHashMap<>();
        for (Map.Entry<String, ? extends Number> entry : counts.entrySet()) {
            long value = entry.getValue() == null ? 0 : entry.getValue().longValue();
            if (value > 0) {
                positiveCounts.put(entry.getKey(), value);
            }
        }
        String reason = positiveCounts.isEmpty() ? null : "Cannot delete while dependent records exist.";
        return map("can_delete", reason == null, "delete_blocked_reason", reason, "dependent_counts", counts);
    }

    private Map<String, Object> normalizeAccess(Object raw, List<String> fallbackModules) {
        Map<String, Object> access = accessMap(raw);
        List<String> modules = stringList(access.get("modules"));
        if (modules.isEmpty()) {
            modules = fallbackModules;
        }
        return map("modules", modules, "entities", accessMap(access.get("entities")));
    }

    private Map<String, List<String>> normalizedAccessEntities(Object raw) {
        Map<String, Object> rawEntities = accessMap(raw);
        Map<String, List<String>> result = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : rawEntities.entrySet()) {
            String moduleKey = normalizeAccessKey(entry.getKey());
            if (moduleKey.isBlank()) {
                continue;
            }
            List<String> entities = normalizedStringList(entry.getValue());
            if (!entities.isEmpty()) {
                result.put(moduleKey, entities);
            }
        }
        return result;
    }

    private List<String> normalizedStringList(Object raw) {
        Object parsed = parseJson(raw);
        List<String> values = new ArrayList<>();
        if (parsed instanceof Collection<?> collection) {
            for (Object item : collection) {
                String value = normalizeAccessKey(item);
                if (!value.isBlank()) {
                    values.add(value);
                }
            }
        } else if (parsed instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (Boolean.TRUE.equals(entry.getValue())) {
                    String value = normalizeAccessKey(entry.getKey());
                    if (!value.isBlank()) {
                        values.add(value);
                    }
                }
            }
        } else {
            String text = trim(parsed);
            if (!text.isBlank()) {
                for (String item : text.split(",")) {
                    String value = normalizeAccessKey(item);
                    if (!value.isBlank()) {
                        values.add(value);
                    }
                }
            }
        }
        return List.copyOf(new LinkedHashSet<>(values));
    }

    private String normalizeAccessKey(Object raw) {
        return trim(raw).toLowerCase(Locale.ROOT).replace("-", "_");
    }

    private List<String> featureKeys(Object raw) {
        List<String> keys = stringList(raw);
        if (!keys.isEmpty()) {
            return keys;
        }
        return MODULE_KEYS;
    }

    private Object coerceCompanyValue(String field, Object value) {
        return switch (field) {
            case "entity_code", "pan", "gstin" -> normalizeUpper(value);
            case "has_multiple_branches", "is_active", "enable_einvoice", "enable_ewaybill", "enable_stock", "enable_cost_centre_extraction" -> asBoolean(value, false);
            case "tally_port", "sync_frequency_minutes", "raw_xml_retention_days" -> asInteger(value);
            default -> trimToNull(value);
        };
    }

    private void updateIfPresent(StringBuilder sql, List<Object> params, Map<String, Object> payload, String payloadKey, String column) {
        if (payload.containsKey(payloadKey)) {
            sql.append(", ").append(column).append(" = ?");
            params.add(trimToNull(payload.get(payloadKey)));
        }
    }

    private void updateBooleanIfPresent(StringBuilder sql, List<Object> params, Map<String, Object> payload, String payloadKey, String column) {
        if (payload.containsKey(payloadKey)) {
            sql.append(", ").append(column).append(" = ?");
            params.add(asBoolean(payload.get(payloadKey), false));
        }
    }

    private void updateLongIfPresent(StringBuilder sql, List<Object> params, Map<String, Object> payload, String payloadKey, String column) {
        if (payload.containsKey(payloadKey)) {
            sql.append(", ").append(column).append(" = ?");
            params.add(asLong(payload.get(payloadKey)));
        }
    }

    private void updateIntegerIfPresent(StringBuilder sql, List<Object> params, Map<String, Object> payload, String payloadKey, String column) {
        if (payload.containsKey(payloadKey)) {
            sql.append(", ").append(column).append(" = ?");
            params.add(asInteger(payload.get(payloadKey)));
        }
    }

    private void updateDateIfPresent(StringBuilder sql, List<Object> params, Map<String, Object> payload, String payloadKey, String column) {
        if (payload.containsKey(payloadKey)) {
            sql.append(", ").append(column).append(" = ?");
            params.add(localDate(payload.get(payloadKey), null));
        }
    }

    private boolean exists(String sql, Object... params) {
        return !jdbc().queryForList(sql, params).isEmpty();
    }

    private long count(String table, String where, List<?> params) {
        String sql = "SELECT COUNT(*) FROM " + table + (where == null || where.isBlank() ? "" : " WHERE " + where);
        Long count = jdbc().queryForObject(sql, Long.class, params.toArray());
        return count == null ? 0 : count;
    }

    private boolean tableExists(String tableName) {
        try {
            Boolean exists = jdbc().queryForObject("SELECT to_regclass(?) IS NOT NULL", Boolean.class, tableName);
            return Boolean.TRUE.equals(exists);
        } catch (DataAccessException exc) {
            return false;
        }
    }

    private int activeWorkspaceUserCount(long workspaceId) {
        return (int) count(
                "workspace_user_access wua JOIN global_users gu ON gu.id = wua.user_id",
                "wua.workspace_id = ? AND wua.is_active IS TRUE AND gu.is_active IS TRUE",
                List.of(workspaceId)
        );
    }

    private int countActiveAssignments(Long licenseId) {
        if (licenseId == null || !tableExists("business_user_assignments")) {
            return 0;
        }
        return (int) count("business_user_assignments", "license_id = ? AND status IN ('pending', 'active', 'invited')", List.of(licenseId));
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Java database profile is not configured.");
        }
        return jdbcTemplate;
    }

    private ApiException databaseUnavailable(Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is unavailable for the Java backend.");
    }

    private Map<String, Object> rowPayload(Map<String, Object> row, List<String> keys, Map<String, Object> extra) {
        Map<String, Object> payload = new LinkedHashMap<>();
        for (String key : keys) {
            Object value = row.get(key);
            if (key.endsWith("_at") || key.endsWith("_date") || "effective_from".equals(key) || "effective_to".equals(key)) {
                value = isoOrDate(value);
            } else if (key.endsWith("_json") || key.endsWith("_map") || "tags".equals(key) || key.endsWith("_include") || key.endsWith("_exclude")) {
                value = parseJson(value);
            }
            payload.put(key, value);
        }
        if (extra != null) {
            payload.putAll(extra);
        }
        return payload;
    }

    private Map<String, Object> map(Object... values) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < values.length; i += 2) {
            result.put(String.valueOf(values[i]), values[i + 1]);
        }
        return result;
    }

    private Object parseJson(Object raw) {
        if (raw == null) {
            return null;
        }
        if ("org.postgresql.util.PGobject".equals(raw.getClass().getName())) {
            try {
                Object value = raw.getClass().getMethod("getValue").invoke(raw);
                return parseJson(value);
            } catch (ReflectiveOperationException ignored) {
                return raw;
            }
        }
        if (raw instanceof String text) {
            String trimmed = text.trim();
            if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
                try {
                    return objectMapper.readValue(trimmed, JSON_VALUE);
                } catch (JsonProcessingException ignored) {
                    return raw;
                }
            }
        }
        return raw;
    }

    private Map<String, Object> accessMap(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                result.put(String.valueOf(entry.getKey()), entry.getValue());
            }
            return result;
        }
        return new LinkedHashMap<>();
    }

    private List<Object> jsonList(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Collection<?> collection) {
            return new ArrayList<>(collection);
        }
        return List.of();
    }

    private List<String> stringList(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Collection<?> collection) {
            List<String> values = new ArrayList<>();
            for (Object item : collection) {
                String value = trim(item);
                if (!value.isBlank()) {
                    values.add(value);
                }
            }
            return List.copyOf(new LinkedHashSet<>(values));
        }
        if (parsed instanceof String text && !text.isBlank()) {
            return List.of(text);
        }
        return List.of();
    }

    private List<Long> longList(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Collection<?> collection) {
            List<Long> values = new ArrayList<>();
            for (Object item : collection) {
                Long value = asLong(item);
                if (value != null) {
                    values.add(value);
                }
            }
            return values;
        }
        Long value = asLong(parsed);
        return value == null ? List.of() : List.of(value);
    }

    private String json(Object value) {
        Object normalized = value == null ? (List.of()) : value;
        try {
            return objectMapper.writeValueAsString(normalized);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private String requireText(Object value, String message, int minLength) {
        String text = trim(value);
        if (text.length() < minLength) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        return text;
    }

    private long requireLong(Object value, String message) {
        Long parsed = asLong(value);
        if (parsed == null || parsed <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        return parsed;
    }

    private LocalDate requireDate(Object value, String message) {
        LocalDate date = localDate(value, null);
        if (date == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        return date;
    }

    private LocalDate localDate(Object value, LocalDate fallback) {
        if (value == null) {
            return fallback;
        }
        if (value instanceof LocalDate date) {
            return date;
        }
        if (value instanceof Date date) {
            return date.toLocalDate();
        }
        String text = trim(value);
        if (text.isBlank()) {
            return fallback;
        }
        return LocalDate.parse(text);
    }

    private String textOr(Object value, String fallback) {
        String text = trim(value);
        return text.isBlank() ? fallback : text;
    }

    private String normalizeUpper(Object value) {
        String text = trim(value).replaceAll("[^0-9A-Za-z]", "").toUpperCase(Locale.ROOT);
        return text.isBlank() ? null : text;
    }

    private String trimToNull(Object value) {
        String text = trim(value);
        return text.isBlank() ? null : text;
    }

    private String trim(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    private Long asLong(Object raw) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof Number number) {
            return number.longValue();
        }
        try {
            String text = trim(raw);
            return text.isBlank() ? null : Long.parseLong(text);
        } catch (NumberFormatException exc) {
            return null;
        }
    }

    private Integer asInteger(Object raw) {
        Long value = asLong(raw);
        return value == null ? null : value.intValue();
    }

    private int asInteger(Object raw, int fallback) {
        Integer value = asInteger(raw);
        return value == null ? fallback : value;
    }

    private Double asDouble(Object raw) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof Number number) {
            return number.doubleValue();
        }
        try {
            String text = trim(raw);
            return text.isBlank() ? null : Double.parseDouble(text);
        } catch (NumberFormatException exc) {
            return null;
        }
    }

    private boolean asBoolean(Object raw, boolean fallback) {
        if (raw == null) {
            return fallback;
        }
        if (raw instanceof Boolean bool) {
            return bool;
        }
        String text = trim(raw).toLowerCase(Locale.ROOT);
        if (text.isBlank()) {
            return fallback;
        }
        return Set.of("true", "1", "yes", "y", "on").contains(text);
    }

    private String isoOrDate(Object raw) {
        if (raw instanceof Date date) {
            return date.toLocalDate().toString();
        }
        return iso(raw);
    }

    private String iso(Object raw) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof Timestamp timestamp) {
            return timestamp.toInstant().atOffset(ZoneOffset.UTC).toString();
        }
        if (raw instanceof java.util.Date date) {
            return date.toInstant().atOffset(ZoneOffset.UTC).toString();
        }
        if (raw instanceof Instant instant) {
            return instant.atOffset(ZoneOffset.UTC).toString();
        }
        if (raw instanceof OffsetDateTime offsetDateTime) {
            return offsetDateTime.toString();
        }
        if (raw instanceof LocalDate date) {
            return date.toString();
        }
        return String.valueOf(raw);
    }

    private record AssignmentAccess(List<String> moduleKeys, Map<String, List<String>> moduleEntities) {
    }

    private record Workspace(long id, Map<String, Object> row) {
    }
}
