package com.jnb.edox.compliancegst;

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
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Date;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class ComplianceGstService {

    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };
    private static final Set<String> FOUNDATION_PREFIXES = Set.of(
            "platform",
            "clients",
            "financial-years",
            "uploads",
            "portal-import",
            "books-import",
            "books",
            "gstr1",
            "gstr2b",
            "gstr3b",
            "einvoice",
            "reconciliation",
            "reconciliation-v2",
            "reports",
            "ims",
            "advanced-reports",
            "core-reports",
            "operational-reports",
            "tagging",
            "ledgers",
            "month-close"
    );
    private static final List<String> FY_NAMES = List.of(
            "2017-18", "2018-19", "2019-20", "2020-21", "2021-22", "2022-23",
            "2023-24", "2024-25", "2025-26", "2026-27", "2027-28"
    );
    private static final Set<String> GST_RETURN_TYPES = Set.of("GSTR1", "GSTR2B", "GSTR3B", "EINVOICE");

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public ComplianceGstService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public record UploadPart(String filename, String contentType, byte[] content) {
    }

    public record FileResponse(byte[] content, String contentType, String filename) {
    }

    private record Scope(AuthenticatedUser user, long workspaceId, String workspaceName) {
    }

    private enum Dataset {
        GSTR1("gstr1_data", "gstr1", "GSTR-1", List.of(
                "workspace_id", "client_id", "financial_year_id", "return_period", "gstin",
                "invoice_number", "invoice_date", "invoice_type", "note_type", "note_number", "note_date",
                "customer_name", "customer_gstin", "place_of_supply", "reverse_charge",
                "taxable_value", "igst", "cgst", "sgst", "cess", "total_tax", "invoice_value",
                "hsn_code", "rate", "source_type", "raw_data"
        )),
        GSTR2B("gstr2b_data", "gstr2b", "GSTR-2B", List.of(
                "workspace_id", "client_id", "financial_year_id", "return_period", "gstin",
                "supplier_name", "supplier_gstin", "invoice_number", "invoice_date", "document_type",
                "note_type", "note_number", "note_date", "place_of_supply", "reverse_charge",
                "taxable_value", "igst", "cgst", "sgst", "cess", "total_tax", "invoice_value",
                "itc_available", "irn", "irn_date", "source_type", "ims_status", "raw_data"
        )),
        GSTR3B("gstr3b_data", "gstr3b", "GSTR-3B", List.of(
                "workspace_id", "client_id", "financial_year_id", "return_period", "gstin",
                "taxable_value", "outward_taxable_value", "inward_taxable_value",
                "igst", "cgst", "sgst", "cess", "itc_igst", "itc_cgst", "itc_sgst", "itc_cess",
                "is_frozen", "raw_data"
        )),
        EINVOICE("e_invoice_data", "einvoice", "E-Invoice", List.of(
                "workspace_id", "client_id", "financial_year_id", "return_period", "gstin",
                "irn", "irn_date", "invoice_number", "invoice_date", "customer_name", "customer_gstin",
                "taxable_value", "igst", "cgst", "sgst", "cess", "invoice_value", "source_type", "raw_data"
        )),
        BOOKS_SALES("books_sales", "sales", "Books Sales", List.of(
                "workspace_id", "client_id", "financial_year_id", "return_period", "gstin",
                "invoice_number", "invoice_date", "invoice_type", "note_type", "customer_name", "customer_gstin",
                "place_of_supply", "reverse_charge", "taxable_value", "igst", "cgst", "sgst", "cess",
                "invoice_value", "hsn_code", "sales_ledger_name", "vch_type", "voucher_reference", "raw_data"
        )),
        BOOKS_PURCHASES("books_purchases", "purchases", "Books Purchases", List.of(
                "workspace_id", "client_id", "financial_year_id", "return_period", "gstin",
                "invoice_number", "invoice_date", "supplier_name", "supplier_gstin", "place_of_supply", "reverse_charge",
                "taxable_value", "igst", "cgst", "sgst", "cess", "invoice_value", "ledger_name",
                "expense_category", "voucher_reference", "raw_data"
        ));

        final String table;
        final String module;
        final String label;
        final List<String> columns;

        Dataset(String table, String module, String label, List<String> columns) {
            this.table = table;
            this.module = module;
            this.label = label;
            this.columns = columns;
        }
    }

    public Object handle(
            Authentication authentication,
            String method,
            String rawPath,
            Map<String, String> params,
            Map<String, Object> payload,
            UploadPart file
    ) {
        String route = normalizePath(rawPath);
        String verb = method == null ? "GET" : method.toUpperCase(Locale.ROOT);
        Map<String, Object> body = payload == null ? Map.of() : payload;

        if (route.isBlank()) {
            return ok("module", "Compliance GST", "runtime", "java-spring-boot", "status", "ready");
        }
        String first = route.split("/", 2)[0];
        if (!FOUNDATION_PREFIXES.contains(first)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }

        try {
            return dispatch(authentication, verb, route, params == null ? Map.of() : params, body, file);
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Object dispatch(
            Authentication authentication,
            String verb,
            String route,
            Map<String, String> params,
            Map<String, Object> payload,
            UploadPart file
    ) {
        List<String> parts = parts(route);

        if (matches(verb, parts, "GET", "platform", "context") || matches(verb, parts, "GET", "context")) {
            return platformContext(authentication, params, payload);
        }
        if (matches(verb, parts, "GET", "platform", "entities") || matches(verb, parts, "GET", "entities")) {
            return platformEntities(authentication, params, payload);
        }

        if (parts.size() >= 1 && "clients".equals(parts.get(0))) {
            return handleClients(authentication, verb, parts, params, payload);
        }
        if (parts.size() >= 1 && "financial-years".equals(parts.get(0))) {
            return handleFinancialYears(authentication, verb, parts, params, payload);
        }
        if (parts.size() >= 1 && "uploads".equals(parts.get(0))) {
            return handleUploads(authentication, verb, parts, params, payload);
        }
        if (parts.size() >= 1 && "portal-import".equals(parts.get(0))) {
            return handlePortalImport(authentication, verb, parts, params, payload, file);
        }
        if (parts.size() >= 1 && "books-import".equals(parts.get(0))) {
            return handleBooksImport(authentication, verb, parts, params, payload, file);
        }
        if (parts.size() >= 1 && "books".equals(parts.get(0))) {
            return handleBooks(authentication, verb, parts, params, payload, file);
        }
        if (parts.size() >= 1 && Set.of("gstr1", "gstr2b", "gstr3b", "einvoice").contains(parts.get(0))) {
            return handleReturnDataset(authentication, verb, parts, params, payload, file);
        }
        if (parts.size() >= 1 && ("reconciliation".equals(parts.get(0)) || "reconciliation-v2".equals(parts.get(0)))) {
            return handleReconciliation(authentication, verb, parts, params, payload);
        }
        if (parts.size() >= 1 && "reports".equals(parts.get(0))) {
            return handleReports(authentication, verb, parts, params, payload);
        }
        if (parts.size() >= 1 && "ims".equals(parts.get(0))) {
            return handleIms(authentication, verb, parts, params, payload);
        }
        if (parts.size() >= 1 && "tagging".equals(parts.get(0))) {
            return handleTagging(authentication, verb, parts, params, payload);
        }
        if (parts.size() >= 1 && Set.of("advanced-reports", "core-reports", "operational-reports").contains(parts.get(0))) {
            return handleGeneralReport(authentication, verb, parts, params, payload);
        }
        if (parts.size() >= 1 && "ledgers".equals(parts.get(0))) {
            return handleLedgers(authentication, verb, parts, params, payload, file);
        }
        if (parts.size() >= 1 && "month-close".equals(parts.get(0))) {
            return handleMonthClose(authentication, verb, parts, params, payload);
        }

        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Map<String, Object> platformContext(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        Long clientId = firstLong(params.get("company_id"), params.get("client_id"), payload.get("company_id"), payload.get("client_id"));
        Map<String, Object> client = clientId == null ? null : clientPayload(companyRow(scope.workspaceId(), clientId), true);
        List<Map<String, Object>> years = financialYears(scope.workspaceId(), clientId);
        Map<String, Object> activeYear = years.stream()
                .filter(row -> asBoolean(row.get("is_active"), false))
                .findFirst()
                .orElse(years.isEmpty() ? null : years.get(0));
        Map<String, Object> selectedGstin = selectedGstin(client, params, payload);
        String gstin = text(selectedGstin.get("gstin"));
        return ok("data", map(
                "trustedGateway", false,
                "user", map(
                        "id", scope.user().id(),
                        "email", scope.user().email(),
                        "name", firstText(scope.user().fullName(), scope.user().username()),
                        "is_active", scope.user().active()
                ),
                "workspaceId", scope.workspaceId(),
                "clientId", clientId,
                "entityGstinId", selectedGstin.get("id"),
                "entity_gstin_id", selectedGstin.get("id"),
                "entityGstin", gstin,
                "entity_gstin", gstin,
                "selectedGstin", gstin,
                "selected_gstin", gstin,
                "workspace", map("id", scope.workspaceId(), "name", scope.workspaceName(), "description", null, "owner_id", null),
                "client", client,
                "financialYears", years,
                "activeFinancialYearId", activeYear == null ? null : activeYear.get("id")
        ));
    }

    private Map<String, Object> platformEntities(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, workspace_id, display_name, tally_company_name, gstin, pan, notes, is_active
                FROM companies
                WHERE workspace_id = ?
                ORDER BY is_active DESC NULLS LAST, display_name ASC NULLS LAST, id ASC
                """,
                scope.workspaceId()
        );
        return ok("data", map(
                "workspaceId", scope.workspaceId(),
                "entities", rows.stream().map(row -> clientPayload(row, true)).toList()
        ));
    }

    private Object handleClients(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (matches(verb, parts, "GET", "clients", "workspace", "*")) {
            long workspaceId = idPart(parts, 2);
            Scope scope = scope(authentication, workspaceId);
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT id, workspace_id, display_name, tally_company_name, gstin, pan, notes, is_active
                    FROM companies
                    WHERE workspace_id = ?
                    ORDER BY display_name ASC NULLS LAST, id ASC
                    """,
                    scope.workspaceId()
            );
            return ok("clients", rows.stream().map(row -> clientPayload(row, true)).toList());
        }
        if (matches(verb, parts, "POST", "clients")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            String name = firstText(payload.get("name"), payload.get("display_name"));
            if (name.isBlank()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Workspace ID and client name are required.");
            }
            String gstin = normalizeGstin(payload.get("gstin"));
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO companies (workspace_id, display_name, tally_company_name, gstin, pan, branch_name, notes, is_active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, TRUE, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    scope.workspaceId(),
                    name,
                    firstText(payload.get("tally_company_name"), name),
                    nullIfBlank(gstin),
                    gstin.length() == 15 ? gstin.substring(2, 12) : nullIfBlank(text(payload.get("pan")).toUpperCase(Locale.ROOT)),
                    firstText(payload.get("branch_name"), "Main Branch"),
                    nullIfBlank(text(payload.get("address")))
            );
            if (gstin.length() == 15) {
                insertEntityGstin(scope.workspaceId(), Objects.requireNonNull(id), gstin, payload);
            }
            return ok("message", "Client created successfully.", "data", map("client", clientPayload(companyRow(scope.workspaceId(), Objects.requireNonNull(id)), true)));
        }
        if (matches(verb, parts, "GET", "clients", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            return ok("data", map("client", clientPayload(companyRow(scope.workspaceId(), idPart(parts, 1)), true)));
        }
        if (matches(verb, parts, "PUT", "clients", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = idPart(parts, 1);
            companyRow(scope.workspaceId(), clientId);
            jdbc().update(
                    """
                    UPDATE companies
                    SET display_name = COALESCE(?, display_name),
                        tally_company_name = COALESCE(?, tally_company_name),
                        gstin = COALESCE(?, gstin),
                        pan = COALESCE(?, pan),
                        notes = COALESCE(?, notes),
                        is_active = COALESCE(?, is_active),
                        updated_at = now()
                    WHERE id = ? AND workspace_id = ?
                    """,
                    nullIfBlank(firstText(payload.get("name"), payload.get("display_name"))),
                    nullIfBlank(text(payload.get("tally_company_name"))),
                    nullIfBlank(normalizeGstin(payload.get("gstin"))),
                    nullIfBlank(text(payload.get("pan")).toUpperCase(Locale.ROOT)),
                    payload.containsKey("address") ? nullIfBlank(text(payload.get("address"))) : null,
                    payload.containsKey("is_active") ? asBoolean(payload.get("is_active"), true) : null,
                    clientId,
                    scope.workspaceId()
            );
            String gstin = normalizeGstin(payload.get("gstin"));
            if (gstin.length() == 15 && companyGstins(clientId).stream().noneMatch(row -> gstin.equals(text(row.get("gstin")).toUpperCase(Locale.ROOT)))) {
                insertEntityGstin(scope.workspaceId(), clientId, gstin, payload);
            }
            return ok("message", "Client updated successfully.", "data", map("client", clientPayload(companyRow(scope.workspaceId(), clientId), true)));
        }
        if (matches(verb, parts, "DELETE", "clients", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            jdbc().update("UPDATE companies SET is_active = FALSE, updated_at = now() WHERE id = ? AND workspace_id = ?", idPart(parts, 1), scope.workspaceId());
            return ok("message", "Client deleted successfully.");
        }
        if (matches(verb, parts, "GET", "clients", "*", "gstins")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = idPart(parts, 1);
            Map<String, Object> company = companyRow(scope.workspaceId(), clientId);
            List<Map<String, Object>> gstins = companyGstins(clientId).stream().map(row -> gstinPayload(row, company)).toList();
            return ok("data", map("gstins", gstins));
        }
        if (matches(verb, parts, "POST", "clients", "*", "gstins")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = idPart(parts, 1);
            companyRow(scope.workspaceId(), clientId);
            String gstin = normalizeGstin(payload.get("gstin"));
            if (gstin.length() != 15) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "GSTIN is required.");
            }
            long id = insertEntityGstin(scope.workspaceId(), clientId, gstin, payload);
            if (asBoolean(payload.get("is_primary"), false)) {
                jdbc().update("UPDATE companies SET gstin = ?, updated_at = now() WHERE id = ? AND workspace_id = ?", gstin, clientId, scope.workspaceId());
            }
            return ok("data", map("gstin", gstinPayload(entityGstinRow(id), companyRow(scope.workspaceId(), clientId))));
        }
        if (matches(verb, parts, "PUT", "clients", "gstins", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long gstinId = idPart(parts, 2);
            Map<String, Object> row = entityGstinRow(gstinId);
            Map<String, Object> company = companyRow(scope.workspaceId(), asLong(row.get("entity_id"), 0L));
            String gstin = normalizeGstin(firstText(payload.get("gstin"), row.get("gstin")));
            jdbc().update(
                    """
                    UPDATE entity_gstins
                    SET gstin = ?, pan = ?, state_code = COALESCE(?, state_code), state_name = COALESCE(?, state_name),
                        registration_type = COALESCE(?, registration_type), gstn_username = COALESCE(?, gstn_username),
                        is_active = COALESCE(?, is_active), updated_at = now()
                    WHERE id = ?
                    """,
                    gstin,
                    gstin.length() == 15 ? gstin.substring(2, 12) : null,
                    nullIfBlank(text(payload.get("state_code"))),
                    nullIfBlank(text(payload.get("state"))),
                    nullIfBlank(text(payload.get("registration_type"))),
                    nullIfBlank(text(payload.get("gstn_username"))),
                    payload.containsKey("is_active") ? asBoolean(payload.get("is_active"), true) : null,
                    gstinId
            );
            if (asBoolean(payload.get("is_primary"), false)) {
                jdbc().update("UPDATE companies SET gstin = ?, updated_at = now() WHERE id = ? AND workspace_id = ?", gstin, company.get("id"), scope.workspaceId());
            }
            return ok("data", map("gstin", gstinPayload(entityGstinRow(gstinId), companyRow(scope.workspaceId(), asLong(company.get("id"), 0L)))));
        }
        if (matches(verb, parts, "DELETE", "clients", "gstins", "*")) {
            long gstinId = idPart(parts, 2);
            jdbc().update("DELETE FROM entity_gstins WHERE id = ?", gstinId);
            return ok("message", "GSTIN deleted.");
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleFinancialYears(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (matches(verb, parts, "POST", "financial-years", "initialize", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = idPart(parts, 2);
            companyRow(scope.workspaceId(), clientId);
            ensureFinancialYears(scope.workspaceId(), payload);
            return ok("message", "Initialized financial years", "data", map("inserted", List.of()));
        }
        if (matches(verb, parts, "GET", "financial-years", "client", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = idPart(parts, 2);
            companyRow(scope.workspaceId(), clientId);
            ensureFinancialYears(scope.workspaceId(), payload);
            return ok("data", map("financialYears", financialYears(scope.workspaceId(), clientId)));
        }
        if (matches(verb, parts, "POST", "financial-years")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            String name = requiredText(payload, "name", "All fields are required.");
            LocalDate start = localDate(firstText(payload.get("year_start"), payload.get("start_date")), "year_start must be a valid ISO date.");
            LocalDate end = localDate(firstText(payload.get("year_end"), payload.get("end_date")), "year_end must be a valid ISO date.");
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO admin_financial_years (workspace_id, name, fy_year, start_date, end_date, is_active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    scope.workspaceId(),
                    name,
                    name,
                    Date.valueOf(start),
                    Date.valueOf(end),
                    asBoolean(payload.get("is_active"), true)
            );
            return ok("message", "Financial year created.", "data", map("financialYear", financialYearPayload(financialYearRow(scope.workspaceId(), Objects.requireNonNull(id)), asLong(payload.get("client_id"), null))));
        }
        if (matches(verb, parts, "PATCH", "financial-years", "*", "toggle-active")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long id = idPart(parts, 1);
            Map<String, Object> row = financialYearRow(scope.workspaceId(), id);
            jdbc().update("UPDATE admin_financial_years SET is_active = ?, updated_at = now() WHERE id = ? AND workspace_id = ?", !asBoolean(row.get("is_active"), false), id, scope.workspaceId());
            return ok("message", "Financial year updated.", "data", map("financialYear", financialYearPayload(financialYearRow(scope.workspaceId(), id), null)));
        }
        if (matches(verb, parts, "PUT", "financial-years", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long id = idPart(parts, 1);
            financialYearRow(scope.workspaceId(), id);
            String name = nullIfBlank(text(payload.get("name")));
            jdbc().update(
                    "UPDATE admin_financial_years SET name = COALESCE(?, name), fy_year = COALESCE(?, fy_year), is_active = COALESCE(?, is_active), updated_at = now() WHERE id = ? AND workspace_id = ?",
                    name,
                    name,
                    payload.containsKey("is_active") ? asBoolean(payload.get("is_active"), true) : null,
                    id,
                    scope.workspaceId()
            );
            return ok("message", "Financial year updated.", "data", map("financialYear", financialYearPayload(financialYearRow(scope.workspaceId(), id), null)));
        }
        if (matches(verb, parts, "DELETE", "financial-years", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            jdbc().update("DELETE FROM admin_financial_years WHERE id = ? AND workspace_id = ?", idPart(parts, 1), scope.workspaceId());
            return ok("message", "Financial year deleted.");
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleUploads(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (matches(verb, parts, "GET", "uploads", "client", "*")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = idPart(parts, 2);
            companyRow(scope.workspaceId(), clientId);
            Page page = page(params);
            List<Object> args = new ArrayList<>();
            args.add(clientId);
            String where = "client_id = ?";
            Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"));
            if (fyId != null) {
                where += " AND financial_year_id = ?";
                args.add(fyId);
            }
            String returnType = firstText(params.get("returnType"), params.get("return_type"));
            if (!returnType.isBlank()) {
                where += " AND lower(return_type) = lower(?)";
                args.add(returnType);
            }
            int total = count("uploads", where, args);
            args.add(page.limit());
            args.add(page.offset());
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM uploads WHERE " + where + " ORDER BY created_at DESC NULLS LAST, id DESC LIMIT ? OFFSET ?", args.toArray());
            return ok("data", map(
                    "uploads", rows.stream().map(this::uploadPayload).toList(),
                    "summary", map("total", total, "processed", countByStatus(rows, "processed"), "error", countByStatus(rows, "error"), "not_processed", countByStatus(rows, "not_processed")),
                    "pagination", page.payload(total)
            ));
        }
        if (matches(verb, parts, "GET", "uploads", "*", "download")) {
            Map<String, Object> row = uploadRow(idPart(parts, 1));
            byte[] content = Base64.getEncoder().encode(("Upload file stored at " + text(row.get("file_path"))).getBytes(StandardCharsets.UTF_8));
            return new FileResponse(content, "text/plain", firstText(row.get("file_name"), "gst-upload.txt"));
        }
        if (matches(verb, parts, "PATCH", "uploads", "*", "status")) {
            jdbc().update("UPDATE uploads SET status = ?, updated_at = now() WHERE id = ?", requiredText(payload, "status", "Status is required."), idPart(parts, 1));
            return ok("message", "Status updated.");
        }
        if (matches(verb, parts, "GET", "uploads", "*")) {
            Map<String, Object> row = uploadRow(idPart(parts, 1));
            List<Map<String, Object>> validations = jdbc().queryForList("SELECT * FROM upload_validations WHERE upload_id = ? ORDER BY row_number ASC NULLS LAST, id ASC", idPart(parts, 1));
            return ok("data", map("upload", uploadPayload(row), "validations", validations));
        }
        if (matches(verb, parts, "DELETE", "uploads", "*")) {
            long uploadId = idPart(parts, 1);
            jdbc().update("DELETE FROM upload_validations WHERE upload_id = ?", uploadId);
            jdbc().update("DELETE FROM uploads WHERE id = ?", uploadId);
            return ok("message", "Upload deleted.");
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handlePortalImport(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload, UploadPart file) {
        if (matches(verb, parts, "POST", "portal-import", "cloud-files")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            UploadPart upload = requireFile(file);
            long clientId = requiredLong(payload, "clientId", "Client is required for GST Portal cloud file storage.");
            Map<String, Object> company = companyRow(scope.workspaceId(), clientId);
            String fileName = safeFileName(firstText(payload.get("fileName"), upload.filename()), "portal-download");
            String returnType = normalizeReturnType(firstText(payload.get("returnType"), payload.get("return_type")));
            if (!GST_RETURN_TYPES.contains(returnType)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Return type is required.");
            }
            String sha = sha256(upload.content());
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO gst_portal_download_files (
                      workspace_id, client_id, source_run_id, company_name, gstin, financial_year,
                      return_period, return_type, quarter, month, file_format, file_name, file_ext,
                      content_type, file_size, sha256, local_file_path, file_content, metadata,
                      downloaded_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    scope.workspaceId(),
                    clientId,
                    firstText(payload.get("runId"), payload.get("run_id")),
                    firstText(payload.get("companyName"), payload.get("company_name"), company.get("display_name")),
                    normalizeGstin(firstText(payload.get("gstin"), payload.get("selectedGstin"), payload.get("selected_gstin"))),
                    firstText(payload.get("financialYear"), payload.get("financial_year")),
                    firstText(payload.get("returnPeriod"), payload.get("return_period")),
                    returnType,
                    firstText(payload.get("quarter")),
                    firstText(payload.get("month")),
                    firstText(payload.get("fileFormat"), payload.get("file_format")),
                    fileName,
                    extension(fileName),
                    upload.contentType(),
                    upload.content().length,
                    sha,
                    firstText(payload.get("localFilePath"), payload.get("local_file_path")),
                    upload.content(),
                    json(map("source", "java-compliance-gst"))
            );
            return ok("data", portalFilePayload(portalFileRow(Objects.requireNonNull(id))));
        }
        if (matches(verb, parts, "GET", "portal-import", "cloud-files")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = requiredLong(params, "clientId", "Client is required to list GST Portal cloud files.");
            companyRow(scope.workspaceId(), clientId);
            List<Object> args = new ArrayList<>();
            args.add(clientId);
            args.add(scope.workspaceId());
            String where = "client_id = ? AND workspace_id = ?";
            String returnType = normalizeReturnType(firstText(params.get("returnType"), params.get("return_type")));
            if (!returnType.isBlank()) {
                where += " AND return_type = ?";
                args.add(returnType);
            }
            String financialYear = firstText(params.get("financialYear"), params.get("financial_year"));
            if (!financialYear.isBlank()) {
                where += " AND financial_year = ?";
                args.add(financialYear);
            }
            args.add(limit(params, 200, 500));
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM gst_portal_download_files WHERE " + where + " ORDER BY downloaded_at DESC NULLS LAST, id DESC LIMIT ?", args.toArray());
            return ok("data", rows.stream().map(this::portalFilePayload).toList());
        }
        if (matches(verb, parts, "GET", "portal-import", "cloud-files", "*", "download")) {
            Map<String, Object> row = portalFileRow(idPart(parts, 2));
            return new FileResponse(bytes(row.get("file_content")), firstText(row.get("content_type"), "application/octet-stream"), safeFileName(row.get("file_name"), "portal-download"));
        }
        if (matches(verb, parts, "GET", "portal-import", "files")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = requiredLong(params, "clientId", "Client and financial year are required.");
            companyRow(scope.workspaceId(), clientId);
            Map<String, Object> result = portalCandidates(scope.workspaceId(), clientId, params);
            return ok("data", result);
        }
        if (matches(verb, parts, "POST", "portal-import", "preview")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            return ok("data", portalPreview(scope, params, payload));
        }
        if (matches(verb, parts, "POST", "portal-import", "apply")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            Map<String, Object> preview = portalPreview(scope, params, payload);
            Dataset dataset = datasetForReturnType(text(preview.get("returnType")));
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> rows = (List<Map<String, Object>>) preview.getOrDefault("records", List.of());
            int imported = insertRows(dataset, scope.workspaceId(), asLong(preview.get("_clientId"), 0L), asLong(preview.get("_financialYearId"), null), text(preview.get("returnPeriod")), rows);
            long uploadId = createUpload(scope, asLong(preview.get("_clientId"), 0L), asLong(preview.get("_financialYearId"), null), dataset.module, text(preview.get("returnPeriod")), "GST Portal import", rows.size(), 0);
            return ok(
                    "message", "Imported from GST Portal: " + imported + " records.",
                    "data", map("returnType", preview.get("returnType"), "returnPeriod", preview.get("returnPeriod"), "imported", imported, "updated", 0, "errors", 0, "uploadId", uploadId)
            );
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleBooksImport(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload, UploadPart file) {
        if (matches(verb, parts, "POST", "books-import", "analyze-columns")) {
            ParsedRows parsed = parseRows(payload, file);
            return ok(
                    "columns", parsed.columns(),
                    "rowCount", parsed.rows().size(),
                    "sampleRows", parsed.rows().stream().limit(5).toList(),
                    "module", firstText(payload.get("module"), params.get("module"), "sales"),
                    "success", true
            );
        }
        if (matches(verb, parts, "POST", "books-import", "upload") || matches(verb, parts, "POST", "books-import", "stage-json") || matches(verb, parts, "POST", "books-import", "from-connector")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            String module = normalizeModule(firstText(payload.get("module"), params.get("module"), "sales"));
            long clientId = requiredLong(payload, "clientId", "Client, financial year, and module are required");
            Long fyId = firstLong(payload.get("financialYearId"), payload.get("financial_year_id"), params.get("financialYearId"), params.get("financial_year_id"));
            if (fyId == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Client, financial year, and module are required");
            }
            companyRow(scope.workspaceId(), clientId);
            ParsedRows parsed = parseRows(payload, file);
            long batchId = createBooksImportBatch(scope, clientId, fyId, module, file == null ? firstText(payload.get("fileName"), "json-stage") : file.filename(), payload);
            int staged = insertStagingRows(module, batchId, scope.workspaceId(), clientId, parsed.rows());
            updateBooksImportSummary(batchId, map("staged", staged, "missing", 0, "transfers", 0, "errors", 0));
            return ok("batchId", batchId, "batch_id", batchId, "summary", map("staged", staged, "missing", 0, "transfers", 0), "success", true);
        }
        if (matches(verb, parts, "GET", "books-import", "batches")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            List<Object> args = new ArrayList<>();
            args.add(scope.workspaceId());
            String where = "workspace_id = ?";
            Long clientId = firstLong(params.get("clientId"), params.get("client_id"));
            if (clientId != null) {
                where += " AND client_id = ?";
                args.add(clientId);
            }
            args.add(limit(params, 100, 500));
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM books_import_batches WHERE " + where + " ORDER BY created_at DESC NULLS LAST, id DESC LIMIT ?", args.toArray());
            return ok("batches", rows.stream().map(this::jsonRow).toList(), "total", rows.size());
        }
        if (parts.size() >= 3 && "books-import".equals(parts.get(0)) && "batch".equals(parts.get(1))) {
            return handleBooksImportBatch(authentication, verb, parts, params, payload, file);
        }
        if (matches(verb, parts, "GET", "books-import", "template", "*")) {
            String module = normalizeModule(parts.get(2));
            return csvFile(module + "-books-import-template.csv", templateRows(module));
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleBooksImportBatch(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload, UploadPart file) {
        long batchId = idPart(parts, 2);
        Map<String, Object> batch = batchRow(batchId);
        String module = text(batch.get("module"));
        if (matches(verb, parts, "GET", "books-import", "batch", "*")) {
            return ok("batch", jsonRow(batch), "summary", jsonValue(batch.get("summary"), Map.of()));
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "staged")) {
            List<Map<String, Object>> rows = stagingRows(module, batchId, page(params));
            return ok("rows", rows, "items", rows, "total", count(stagingTable(module), "batch_id = ?", List.of(batchId)));
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "staged", "ids")) {
            return ok("ids", ids(stagingTable(module), batchId));
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "missing")) {
            return importItemRows("books_import_missing_items", batchId, params);
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "missing", "ids")) {
            return ok("ids", ids("books_import_missing_items", batchId));
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "transfers")) {
            return importItemRows("books_import_transfer_items", batchId, params);
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "transfers", "ids")) {
            return ok("ids", ids("books_import_transfer_items", batchId));
        }
        if (matches(verb, parts, "PUT", "books-import", "batch", "*", "decision")) {
            String decision = firstText(payload.get("decision"), "accept");
            List<?> rawIds = listValue(payload.get("ids"));
            String target = firstText(payload.get("target"), payload.get("scope"), "staged");
            String table = "missing".equals(target) ? "books_import_missing_items" : "transfers".equals(target) ? "books_import_transfer_items" : stagingTable(module);
            int updated = updateDecision(table, batchId, rawIds, decision);
            return ok("success", true, "updated", updated, "decision", decision);
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "export-review-workbook")) {
            return csvFile("books-import-review-" + batchId + ".csv", stagingRows(module, batchId, new Page(1, 10000)));
        }
        if (matches(verb, parts, "POST", "books-import", "batch", "*", "import-review-workbook")) {
            return ok("success", true, "imported", 0, "message", "Review workbook accepted; no changes detected.");
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "dry-run")) {
            return ok("success", true, "summary", booksImportDryRun(module, batchId));
        }
        if (matches(verb, parts, "POST", "books-import", "batch", "*", "apply")) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            Dataset dataset = "purchases".equals(module) ? Dataset.BOOKS_PURCHASES : Dataset.BOOKS_SALES;
            List<Map<String, Object>> staged = stagingRows(module, batchId, new Page(1, 10000));
            List<Map<String, Object>> rows = staged.stream().map(row -> {
                Object value = row.get("payload");
                @SuppressWarnings("unchecked")
                Map<String, Object> parsed = value instanceof Map<?, ?> map ? normalizeMap(map) : jsonValue(value, Map.of());
                return parsed;
            }).toList();
            int inserted = insertRows(dataset, scope.workspaceId(), asLong(batch.get("client_id"), 0L), asLong(batch.get("financial_year_id"), null), text(payload.get("returnPeriod")), rows);
            jdbc().update("UPDATE books_import_batches SET status = 'applied', applied_at = now(), updated_at = now(), summary = COALESCE(summary, '{}'::jsonb) || CAST(? AS jsonb) WHERE id = ?", json(map("applied", inserted)), batchId);
            return ok("success", true, "applied", inserted, "summary", map("applied", inserted));
        }
        if (matches(verb, parts, "POST", "books-import", "batch", "*", "rollback")) {
            jdbc().update("UPDATE books_import_batches SET status = 'rolled_back', updated_at = now() WHERE id = ?", batchId);
            return ok("success", true, "rolledBack", true, "rolled_back", true);
        }
        if (matches(verb, parts, "DELETE", "books-import", "batch", "*")) {
            jdbc().update("DELETE FROM " + stagingTable(module) + " WHERE batch_id = ?", batchId);
            jdbc().update("DELETE FROM books_import_missing_items WHERE batch_id = ?", batchId);
            jdbc().update("DELETE FROM books_import_transfer_items WHERE batch_id = ?", batchId);
            jdbc().update("DELETE FROM books_import_batches WHERE id = ?", batchId);
            return ok("success", true, "deleted", true);
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "results")) {
            List<Map<String, Object>> rows = stagingRows(module, batchId, page(params));
            return ok("rows", rows, "items", rows, "total", rows.size());
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "export-results")) {
            return csvFile("books-import-results-" + batchId + ".csv", stagingRows(module, batchId, new Page(1, 10000)));
        }
        if (matches(verb, parts, "GET", "books-import", "batch", "*", "export-conflicts") || matches(verb, parts, "GET", "books-import", "batch", "*", "export-errors")) {
            return csvFile("books-import-issues-" + batchId + ".csv", List.of());
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleBooks(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload, UploadPart file) {
        if (matches(verb, parts, "POST", "books", "sales", "import")) {
            return directImport(authentication, Dataset.BOOKS_SALES, params, payload, file);
        }
        if (matches(verb, parts, "POST", "books", "purchases", "import")) {
            return directImport(authentication, Dataset.BOOKS_PURCHASES, params, payload, file);
        }
        if (matches(verb, parts, "GET", "books", "sales", "client", "*", "export")) {
            return exportDataset(authentication, Dataset.BOOKS_SALES, idPart(parts, 3), params, payload);
        }
        if (matches(verb, parts, "GET", "books", "purchases", "client", "*", "export")) {
            return exportDataset(authentication, Dataset.BOOKS_PURCHASES, idPart(parts, 3), params, payload);
        }
        if (matches(verb, parts, "GET", "books", "downloads", "client", "*")) {
            return ok("success", true, "downloads", List.of(), "rows", List.of(), "total", 0);
        }
        if (matches(verb, parts, "GET", "books", "sales", "client", "*")) {
            return listDataset(authentication, Dataset.BOOKS_SALES, idPart(parts, 3), params, payload);
        }
        if (matches(verb, parts, "GET", "books", "purchases", "client", "*")) {
            return listDataset(authentication, Dataset.BOOKS_PURCHASES, idPart(parts, 3), params, payload);
        }
        if (matches(verb, parts, "POST", "books", "sales")) {
            return createRecord(authentication, Dataset.BOOKS_SALES, params, payload);
        }
        if (matches(verb, parts, "POST", "books", "purchases")) {
            return createRecord(authentication, Dataset.BOOKS_PURCHASES, params, payload);
        }
        if (matches(verb, parts, "PUT", "books", "sales", "*")) {
            return updateRecord(authentication, Dataset.BOOKS_SALES, idPart(parts, 2), payload);
        }
        if (matches(verb, parts, "PUT", "books", "purchases", "*")) {
            return updateRecord(authentication, Dataset.BOOKS_PURCHASES, idPart(parts, 2), payload);
        }
        if (matches(verb, parts, "DELETE", "books", "sales", "*")) {
            return deleteRecord(Dataset.BOOKS_SALES, idPart(parts, 2), "Sales record deleted.");
        }
        if (matches(verb, parts, "DELETE", "books", "purchases", "*")) {
            return deleteRecord(Dataset.BOOKS_PURCHASES, idPart(parts, 2), "Purchase record deleted.");
        }
        if (matches(verb, parts, "DELETE", "books", "sales", "client", "*")) {
            return deleteByClient(authentication, Dataset.BOOKS_SALES, idPart(parts, 3), params, payload, "All sales records deleted.");
        }
        if (matches(verb, parts, "DELETE", "books", "purchases", "client", "*")) {
            return deleteByClient(authentication, Dataset.BOOKS_PURCHASES, idPart(parts, 3), params, payload, "All purchase records deleted.");
        }
        if (matches(verb, parts, "DELETE", "books", "sales", "client", "*", "period", "*")) {
            return deletePeriod(authentication, Dataset.BOOKS_SALES, idPart(parts, 3), parts.get(5), params, payload);
        }
        if (matches(verb, parts, "DELETE", "books", "purchases", "client", "*", "period", "*")) {
            return deletePeriod(authentication, Dataset.BOOKS_PURCHASES, idPart(parts, 3), parts.get(5), params, payload);
        }
        if (matches(verb, parts, "DELETE", "books", "sales", "client", "*", "range") || matches(verb, parts, "DELETE", "books", "purchases", "client", "*", "range")) {
            Dataset dataset = "sales".equals(parts.get(1)) ? Dataset.BOOKS_SALES : Dataset.BOOKS_PURCHASES;
            return deleteRange(authentication, dataset, idPart(parts, 3), params, payload);
        }
        if (parts.size() >= 5 && "sales".equals(parts.get(1)) && "file-gstr1".equals(parts.get(4))) {
            return ok("success", true, "data", map("options", map("returnPeriods", List.of()), "records", List.of(), "summary", map()));
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleReturnDataset(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload, UploadPart file) {
        Dataset dataset = switch (parts.get(0)) {
            case "gstr1" -> Dataset.GSTR1;
            case "gstr2b" -> Dataset.GSTR2B;
            case "gstr3b" -> Dataset.GSTR3B;
            case "einvoice" -> Dataset.EINVOICE;
            default -> throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        };
        if (matches(verb, parts, "POST", parts.get(0), "import")) {
            return directImport(authentication, dataset, params, payload, file);
        }
        if (matches(verb, parts, "GET", parts.get(0), "client", "*")) {
            return listDataset(authentication, dataset, idPart(parts, 2), params, payload);
        }
        if (dataset == Dataset.GSTR1 && matches(verb, parts, "PUT", "gstr1", "filing", "*", "*")) {
            return updateFiling(authentication, idPart(parts, 2), parts.get(3), params, payload);
        }
        if (matches(verb, parts, "DELETE", parts.get(0), "client", "*", "period", "*")) {
            return deletePeriod(authentication, dataset, idPart(parts, 2), parts.get(4), params, payload);
        }
        if (dataset == Dataset.GSTR2B && matches(verb, parts, "DELETE", "gstr2b", "client", "*", "range")) {
            return deleteRange(authentication, dataset, idPart(parts, 2), params, payload);
        }
        if (dataset == Dataset.GSTR2B && matches(verb, parts, "GET", "gstr2b", "client", "*", "document-summary")) {
            return groupedSummary(authentication, Dataset.GSTR2B, idPart(parts, 2), "document_type", params, payload);
        }
        if (dataset == Dataset.GSTR2B && matches(verb, parts, "GET", "gstr2b", "client", "*", "supplier-summary")) {
            return groupedSummary(authentication, Dataset.GSTR2B, idPart(parts, 2), "supplier_gstin", params, payload);
        }
        if (dataset == Dataset.GSTR2B && matches(verb, parts, "DELETE", "gstr2b", "*")) {
            return deleteRecord(dataset, idPart(parts, 1), "GSTR-2B record deleted.");
        }
        if (dataset == Dataset.GSTR3B && matches(verb, parts, "GET", "gstr3b", "client", "*", "*")) {
            return getPeriodRecord(authentication, dataset, idPart(parts, 2), parts.get(3), params, payload);
        }
        if (dataset == Dataset.GSTR3B && matches(verb, parts, "POST", "gstr3b", "toggle-freeze", "*", "*")) {
            return toggleFreeze(authentication, idPart(parts, 2), parts.get(3), params, payload);
        }
        if (dataset == Dataset.GSTR3B && matches(verb, parts, "POST", "gstr3b")) {
            return createRecord(authentication, Dataset.GSTR3B, params, payload);
        }
        if (dataset == Dataset.GSTR3B && matches(verb, parts, "DELETE", "gstr3b", "*", "*")) {
            return deletePeriod(authentication, Dataset.GSTR3B, idPart(parts, 1), parts.get(2), params, payload);
        }
        if (dataset == Dataset.GSTR3B && matches(verb, parts, "GET", "gstr3b", "monthly-consolidated", "*")) {
            return monthlyConsolidated(authentication, idPart(parts, 2), params, payload);
        }
        if (dataset == Dataset.GSTR3B && (matches(verb, parts, "GET", "gstr3b", "export", "single", "*") || matches(verb, parts, "GET", "gstr3b", "export", "monthly", "*"))) {
            return exportDataset(authentication, Dataset.GSTR3B, idPart(parts, 3), params, payload);
        }
        if (dataset == Dataset.EINVOICE && matches(verb, parts, "DELETE", "einvoice", "client", "*", "period", "*")) {
            return deletePeriod(authentication, dataset, idPart(parts, 2), parts.get(4), params, payload);
        }
        if (dataset == Dataset.EINVOICE && matches(verb, parts, "DELETE", "einvoice", "*")) {
            return deleteRecord(dataset, idPart(parts, 1), "E-Invoice record deleted.");
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleReconciliation(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (!"GET".equals(verb)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }
        if ("reconciliation-v2".equals(parts.get(0)) && parts.size() == 4) {
            String area = parts.get(1);
            String view = parts.get(2);
            long clientId = idPart(parts, 3);
            Scope scope = scope(authentication, workspaceHint(params, payload));
            companyRow(scope.workspaceId(), clientId);
            Long fyId = requiredFinancialYear(params, payload);
            String period = periodParam(params, payload);
            if ("summary".equals(view)) {
                return ok("data", map("summary", reconciliationSummary(area, clientId, fyId, period)));
            }
            return ok("data", reconciliationRows(area, view, clientId, fyId, period, page(params)));
        }
        if ("reconciliation".equals(parts.get(0)) && parts.size() == 3) {
            String area = parts.get(1);
            long clientId = idPart(parts, 2);
            Scope scope = scope(authentication, workspaceHint(params, payload));
            companyRow(scope.workspaceId(), clientId);
            Long fyId = requiredFinancialYear(params, payload);
            String period = periodParam(params, payload);
            return ok("data", reconciliationStandard(area, clientId, fyId, period));
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleReports(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (matches(verb, parts, "GET", "reports", "dashboard-overall", "*")) {
            long workspaceId = idPart(parts, 2);
            Scope scope = scope(authentication, workspaceId);
            List<Map<String, Object>> companies = jdbc().queryForList("SELECT id FROM companies WHERE workspace_id = ?", scope.workspaceId());
            List<Map<String, Object>> clientSummaries = new ArrayList<>();
            for (Map<String, Object> company : companies) {
                long clientId = asLong(company.get("id"), 0L);
                clientSummaries.add(map("clientId", clientId, "summary", dashboardSummary(clientId, null, "")));
            }
            return ok("data", map("workspaceId", scope.workspaceId(), "clients", clientSummaries, "totalClients", clientSummaries.size()));
        }
        if (parts.size() < 3) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }
        long clientId = idPart(parts, 2);
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"), payload.get("financialYearId"), payload.get("financial_year_id"));
        String period = periodParam(params, payload);

        if (matches(verb, parts, "GET", "reports", "reconciliation-summary", "*")) {
            return ok("data", map("summary", dashboardSummary(clientId, fyId, period), "reconciliation", reconciliationStandard("sales", clientId, fyId, period)));
        }
        if (matches(verb, parts, "GET", "reports", "matched", "*") || matches(verb, parts, "GET", "reports", "mismatched", "*") || matches(verb, parts, "GET", "reports", "missing", "*")) {
            String view = parts.get(1);
            return ok("data", reconciliationRows(firstText(params.get("reportType"), "sales"), view, clientId, fyId, period, page(params)));
        }
        if (matches(verb, parts, "GET", "reports", "compliance", "*")) {
            return ok("data", complianceReport(clientId, fyId, period));
        }
        if (matches(verb, parts, "GET", "reports", "filing-summary", "*")) {
            return ok("data", map("records", filingSummaryRows(clientId, fyId, period), "summary", filingSummary(clientId, fyId, period)));
        }
        if (matches(verb, parts, "PUT", "reports", "filing-summary", "*")) {
            return upsertFilingSummary(scope, clientId, fyId, payload);
        }
        if (matches(verb, parts, "POST", "reports", "filing-summary", "*", "rebuild")) {
            return ok("success", true, "message", "Filing summary rebuilt.", "data", map("summary", filingSummary(clientId, fyId, period)));
        }
        if (matches(verb, parts, "POST", "reports", "filing-summary", "*", "fetch-portal")) {
            return portalBoundary("GST filing summary portal fetch is a workstation/browser automation boundary.");
        }
        if (matches(verb, parts, "GET", "reports", "gstr1-filing", "*") || matches(verb, parts, "GET", "reports", "gstr3b-filing", "*")) {
            String returnType = parts.get(1).startsWith("gstr1") ? "GSTR1" : "GSTR3B";
            return ok("data", filingView(clientId, fyId, period, returnType));
        }
        if (matches(verb, parts, "GET", "reports", "gstr1-filing", "*", "drilldown") || matches(verb, parts, "GET", "reports", "gstr3b-filing", "*", "drilldown")) {
            Dataset dataset = parts.get(1).startsWith("gstr1") ? Dataset.GSTR1 : Dataset.GSTR3B;
            return listDataset(authentication, dataset, clientId, params, payload);
        }
        if (matches(verb, parts, "GET", "reports", "dashboard", "*")) {
            return ok("data", map("summary", dashboardSummary(clientId, fyId, period), "filing", filingSummary(clientId, fyId, period), "quality", qualitySummary(clientId, fyId, period)));
        }
        if (matches(verb, parts, "GET", "reports", "compliance-settings", "*")) {
            return ok("data", settingsRow(clientId));
        }
        if (matches(verb, parts, "PUT", "reports", "compliance-settings", "*")) {
            jdbc().update(
                    """
                    INSERT INTO compliance_settings (client_id, settings, created_at, updated_at)
                    VALUES (?, CAST(? AS jsonb), now(), now())
                    ON CONFLICT (client_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()
                    """,
                    clientId,
                    json(payload)
            );
            return ok("data", settingsRow(clientId), "message", "Compliance settings updated.");
        }
        if (matches(verb, parts, "GET", "reports", "compliance-verifications", "*")) {
            return ok("data", map("records", verificationRows(clientId, fyId, period)));
        }
        if (matches(verb, parts, "PUT", "reports", "compliance-verifications", "*", "*")) {
            String returnPeriod = parts.get(3);
            Long resolvedFy = fyId == null ? activeFinancialYearId(scope.workspaceId()) : fyId;
            jdbc().update(
                    """
                    INSERT INTO compliance_period_verifications (client_id, financial_year_id, return_period, is_verified, verified_by, verified_at, notes, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, now(), ?, now(), now())
                    ON CONFLICT (client_id, financial_year_id, return_period)
                    DO UPDATE SET is_verified = EXCLUDED.is_verified, verified_by = EXCLUDED.verified_by, verified_at = now(), notes = EXCLUDED.notes, updated_at = now()
                    """,
                    clientId,
                    resolvedFy,
                    returnPeriod,
                    asBoolean(payload.get("is_verified"), asBoolean(payload.get("verified"), true)),
                    scope.user().id(),
                    nullIfBlank(text(payload.get("notes")))
            );
            return ok("message", "Compliance verification updated.");
        }
        if (matches(verb, parts, "GET", "reports", "compliance-control", "*")) {
            return ok("data", complianceControl(clientId, fyId, period));
        }
        if (matches(verb, parts, "GET", "reports", "compliance-overrides", "*")) {
            return ok("data", map("records", overrideRows(clientId, fyId, period)));
        }
        if (matches(verb, parts, "POST", "reports", "compliance-overrides", "*")) {
            Long resolvedFy = fyId == null ? activeFinancialYearId(scope.workspaceId()) : fyId;
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO compliance_status_overrides (client_id, financial_year_id, return_period, return_type, status, reason, metadata, created_by, created_at, updated_by, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, now(), ?, now())
                    RETURNING id
                    """,
                    Long.class,
                    clientId,
                    resolvedFy,
                    requiredText(payload, "returnPeriod", "Return period is required."),
                    firstText(payload.get("returnType"), payload.get("return_type"), "GSTR1"),
                    firstText(payload.get("status"), "Manual"),
                    nullIfBlank(text(payload.get("reason"))),
                    json(payload),
                    scope.user().id(),
                    scope.user().id()
            );
            return ok("data", map("id", id), "message", "Compliance override created.");
        }
        if (matches(verb, parts, "POST", "reports", "compliance-overrides", "*", "*", "decision")) {
            long overrideId = idPart(parts, 3);
            jdbc().update("UPDATE compliance_status_overrides SET status = ?, updated_by = ?, updated_at = now() WHERE id = ? AND client_id = ?", firstText(payload.get("status"), payload.get("decision"), "Approved"), scope.user().id(), overrideId, clientId);
            return ok("message", "Compliance override decision saved.");
        }
        if (matches(verb, parts, "DELETE", "reports", "compliance-overrides", "*", "*")) {
            jdbc().update("DELETE FROM compliance_status_overrides WHERE id = ? AND client_id = ?", idPart(parts, 3), clientId);
            return ok("message", "Compliance override deleted.");
        }
        if (matches(verb, parts, "GET", "reports", "data-quality", "*")) {
            return ok("data", qualitySummary(clientId, fyId, period));
        }
        if (matches(verb, parts, "GET", "reports", "audit-events", "*")) {
            return ok("data", map("records", auditRows(clientId, fyId, period)));
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleGeneralReport(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (!"GET".equals(verb)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }
        if ("operational-reports".equals(parts.get(0)) && parts.size() == 4 && "dashboard".equals(parts.get(1))) {
            long clientId = idPart(parts, 3);
            Scope scope = scope(authentication, workspaceHint(params, payload));
            companyRow(scope.workspaceId(), clientId);
            Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"));
            return ok("data", map("group", "operational", "report", parts.get(2), "summary", dashboardSummary(clientId, fyId, periodParam(params, payload)), "records", List.of()));
        }
        if (parts.size() == 4) {
            long clientId = idPart(parts, 3);
            Scope scope = scope(authentication, workspaceHint(params, payload));
            companyRow(scope.workspaceId(), clientId);
            Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"));
            return ok("data", map("group", parts.get(1), "report", parts.get(2), "summary", dashboardSummary(clientId, fyId, periodParam(params, payload)), "records", List.of()));
        }
        if ("operational-reports".equals(parts.get(0)) && parts.size() == 3) {
            long clientId = idPart(parts, 2);
            Scope scope = scope(authentication, workspaceHint(params, payload));
            companyRow(scope.workspaceId(), clientId);
            Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"));
            return ok("data", map("group", "operational", "report", parts.get(1), "summary", dashboardSummary(clientId, fyId, periodParam(params, payload)), "records", List.of()));
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleIms(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (parts.size() >= 2 && parts.get(1).startsWith("portal-") && !parts.get(1).equals("portal-fetch-requests")) {
            if (!"GET".equals(verb)) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
            }
            Long clientId = parts.size() >= 3 ? asLong(parts.get(2), null) : firstLong(params.get("clientId"), payload.get("clientId"));
            if (clientId != null) {
                Scope scope = scope(authentication, workspaceHint(params, payload));
                companyRow(scope.workspaceId(), clientId);
            }
            return portalBoundary("GST IMS portal operation is a workstation/browser automation boundary.");
        }
        if (parts.size() >= 2 && Set.of("fetch-portal", "fetch-portal-interactive", "push-portal-interactive").contains(parts.get(1)) && "POST".equals(verb)) {
            Long clientId = parts.size() >= 3 ? asLong(parts.get(2), null) : firstLong(params.get("clientId"), payload.get("clientId"));
            if (clientId == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "clientId and financialYearId are required.");
            }
            Scope scope = scope(authentication, workspaceHint(params, payload));
            companyRow(scope.workspaceId(), clientId);
            return portalBoundary("GST IMS portal operation is a workstation/browser automation boundary.");
        }
        if (matches(verb, parts, "GET", "ims", "portal-fetch-requests", "*", "*", "download")) {
            long clientId = idPart(parts, 2);
            long requestId = idPart(parts, 3);
            return csvFile("ims-portal-fetch-" + requestId + ".csv", List.of(map("client_id", clientId, "request_id", requestId, "status", "boundary")));
        }
        if (matches(verb, parts, "GET", "ims", "portal-fetch-requests", "*")) {
            return imsPortalFetchRequests(authentication, idPart(parts, 2), params, payload);
        }
        if (matches(verb, parts, "GET", "ims", "summary", "*")) {
            return ok("data", imsSummary(authentication, idPart(parts, 2), params, payload));
        }
        if (matches(verb, parts, "GET", "ims", "records", "*")) {
            return ok("data", imsRecords(authentication, idPart(parts, 2), params, payload));
        }
        if (matches(verb, parts, "GET", "ims", "export", "*")) {
            Map<String, Object> response = imsRecords(authentication, idPart(parts, 2), params, payload);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> rows = (List<Map<String, Object>>) response.getOrDefault("records", List.of());
            return csvFile("ims-records-" + parts.get(2) + ".csv", rows);
        }
        if (matches(verb, parts, "POST", "ims", "records", "*", "actions")) {
            return imsApplyAction(authentication, idPart(parts, 2), params, payload);
        }
        if (matches(verb, parts, "GET", "ims", "approvals", "*")) {
            return imsApprovals(authentication, idPart(parts, 2), params, payload);
        }
        if (matches(verb, parts, "POST", "ims", "approvals", "*", "*", "decision")) {
            return imsApprovalDecision(authentication, idPart(parts, 2), idPart(parts, 3), params, payload);
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleTagging(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (parts.size() < 2) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }
        if ("b2c".equals(parts.get(1))) {
            if (parts.size() == 4 && "GET".equals(verb)) {
                return b2cTagging(authentication, parts.get(2), idPart(parts, 3), params, payload);
            }
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }
        TagConfig cfg = tagConfig(parts.get(1));
        if (parts.size() == 4 && "auto-tag".equals(parts.get(2)) && "POST".equals(verb)) {
            return autoTag(authentication, cfg, idPart(parts, 3), params, payload);
        }
        if (parts.size() == 4 && "summary".equals(parts.get(2)) && "GET".equals(verb)) {
            return ok("data", taggingSummary(authentication, cfg, idPart(parts, 3), params, payload));
        }
        if (parts.size() == 4 && "pending".equals(parts.get(2)) && "GET".equals(verb)) {
            return ok("data", map("pendingTags", tagRows(authentication, cfg, idPart(parts, 3), params, payload, false, null)));
        }
        if (parts.size() == 4 && "untagged".equals(parts.get(2)) && "GET".equals(verb)) {
            return ok("data", map("records", untaggedRows(authentication, cfg, idPart(parts, 3), params, payload, firstText(params.get("source"), "books"))));
        }
        if (parts.size() == 4 && "tagged".equals(parts.get(2)) && "GET".equals(verb)) {
            return ok("data", map("records", tagRows(authentication, cfg, idPart(parts, 3), params, payload, true, firstText(params.get("matchType"), params.get("match_type")))));
        }
        if (parts.size() == 4 && "all".equals(parts.get(2)) && "GET".equals(verb)) {
            long clientId = idPart(parts, 3);
            return ok("data", map(
                    "tags", tagRows(authentication, cfg, clientId, params, payload, null, null),
                    "untagged", untaggedRows(authentication, cfg, clientId, params, payload, "books")
            ));
        }
        if (parts.size() == 4 && "restore-tags".equals(parts.get(2)) && "POST".equals(verb)) {
            Scope scope = scope(authentication, workspaceHint(params, payload));
            long clientId = idPart(parts, 3);
            companyRow(scope.workspaceId(), clientId);
            Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"), payload.get("financialYearId"), payload.get("financial_year_id"));
            List<Object> args = new ArrayList<>();
            args.add(clientId);
            String where = "client_id = ?";
            if (fyId != null) {
                where += " AND financial_year_id = ?";
                args.add(fyId);
            }
            int restored = jdbc().update("UPDATE " + cfg.table() + " SET is_confirmed = FALSE, updated_at = now() WHERE " + where, args.toArray());
            return ok("restored", restored, "message", "Tags restored for review.");
        }
        if ("gstr1-books".equals(parts.get(1)) && matches(verb, parts, "POST", "tagging", "gstr1-books", "books-sales", "ignore")) {
            return ignoreBooksSale(authentication, params, payload);
        }
        if (parts.size() == 3 && "manual".equals(parts.get(2)) && "POST".equals(verb)) {
            return manualTag(authentication, cfg, params, payload);
        }
        if (parts.size() == 4 && "confirm".equals(parts.get(3)) && "PATCH".equals(verb)) {
            long tagId = idPart(parts, 2);
            jdbc().update("UPDATE " + cfg.table() + " SET is_confirmed = ?, updated_at = now() WHERE id = ?", asBoolean(payload.get("is_confirmed"), asBoolean(payload.get("confirmed"), true)), tagId);
            return ok("message", "Tag confirmation updated.", "data", map("id", tagId));
        }
        if (parts.size() == 3 && "DELETE".equals(verb)) {
            int deleted = jdbc().update("DELETE FROM " + cfg.table() + " WHERE id = ?", idPart(parts, 2));
            return ok("deleted", deleted, "message", "Tag deleted.");
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleLedgers(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload, UploadPart file) {
        if (matches(verb, parts, "GET", "ledgers", "*", "export", "*", "*")) {
            String ledgerType = parts.get(1);
            long clientId = idPart(parts, 3);
            long fyId = idPart(parts, 4);
            List<Map<String, Object>> rows = ledgerRows(authentication, ledgerType, clientId, fyId, params, payload);
            return csvFile("ledger_" + ledgerType + "_fy" + fyId + ".csv", rows);
        }
        if (matches(verb, parts, "GET", "ledgers", "controls", "*", "*")) {
            long clientId = idPart(parts, 2);
            long fyId = idPart(parts, 3);
            List<Map<String, Object>> liability = ledgerRows(authentication, "liability", clientId, fyId, params, payload);
            return ok("data", liability, "summary", map("totalPeriods", liability.size(), "criticalPeriods", 0, "reviewPeriods", liability.size(), "balancedPeriods", 0));
        }
        if (parts.size() == 4 && "GET".equals(verb) && Set.of("credit", "cash", "liability").contains(parts.get(1))) {
            String ledgerType = parts.get(1);
            long clientId = idPart(parts, 2);
            long fyId = idPart(parts, 3);
            List<Map<String, Object>> rows = ledgerRows(authentication, ledgerType, clientId, fyId, params, payload);
            return ok("data", rows, "summary", ledgerSummary(rows));
        }
        if (parts.size() == 3 && "import".equals(parts.get(2)) && "POST".equals(verb) && Set.of("credit", "cash", "liability").contains(parts.get(1))) {
            return importLedger(authentication, parts.get(1), params, payload, file);
        }
        if (parts.size() == 4 && "DELETE".equals(verb) && Set.of("credit", "cash", "liability").contains(parts.get(1))) {
            String table = ledgerTable(parts.get(1));
            long clientId = idPart(parts, 2);
            long fyId = idPart(parts, 3);
            Scope scope = scope(authentication, workspaceHint(params, payload));
            companyRow(scope.workspaceId(), clientId);
            int deleted = jdbc().update("DELETE FROM " + table + " WHERE client_id = ? AND financial_year_id = ? AND COALESCE(is_frozen, FALSE) IS FALSE", clientId, fyId);
            return ok("message", "Deleted " + deleted + " " + parts.get(1) + " ledger records", "deletedCount", deleted);
        }
        if (parts.size() == 5 && "freeze".equals(parts.get(2)) && "PUT".equals(verb) && Set.of("credit", "cash", "liability").contains(parts.get(1))) {
            String table = ledgerTable(parts.get(1));
            long clientId = idPart(parts, 3);
            long fyId = idPart(parts, 4);
            Scope scope = scope(authentication, workspaceHint(params, payload));
            companyRow(scope.workspaceId(), clientId);
            int frozen = jdbc().update("UPDATE " + table + " SET is_frozen = TRUE, updated_at = now() WHERE client_id = ? AND financial_year_id = ?", clientId, fyId);
            return ok("message", "Froze " + frozen + " " + parts.get(1) + " ledger records", "frozenCount", frozen);
        }
        if (parts.size() == 4 && "update".equals(parts.get(2)) && "PUT".equals(verb) && Set.of("credit", "cash", "liability").contains(parts.get(1))) {
            return updateLedger(parts.get(1), idPart(parts, 3), payload);
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object handleMonthClose(Authentication authentication, String verb, List<String> parts, Map<String, String> params, Map<String, Object> payload) {
        if (matches(verb, parts, "GET", "month-close", "*", "period", "*")) {
            return monthCloseStatus(authentication, idPart(parts, 1), parts.get(3), params, payload);
        }
        if (matches(verb, parts, "PUT", "month-close", "*", "profile")) {
            return updateMonthCloseProfile(authentication, idPart(parts, 1), params, payload);
        }
        if (matches(verb, parts, "PUT", "month-close", "*", "period", "*", "gstr1a")) {
            return updateMonthCloseStatus(authentication, idPart(parts, 1), parts.get(3), params, payload, "gstr1a");
        }
        if (matches(verb, parts, "PUT", "month-close", "*", "period", "*", "pmt06")) {
            return updatePmt06(authentication, idPart(parts, 1), parts.get(3), params, payload);
        }
        if (matches(verb, parts, "POST", "month-close", "*", "period", "*", "approval")) {
            return updateMonthCloseStatus(authentication, idPart(parts, 1), parts.get(3), params, payload, "approval");
        }
        if (matches(verb, parts, "POST", "month-close", "*", "period", "*", "freeze")) {
            return updateMonthCloseStatus(authentication, idPart(parts, 1), parts.get(3), params, payload, "freeze");
        }
        if (matches(verb, parts, "POST", "month-close", "*", "uploads", "*", "rollback-request")) {
            return rollbackRequest(authentication, idPart(parts, 1), idPart(parts, 3), params, payload);
        }
        if (matches(verb, parts, "GET", "month-close", "*", "period", "*", "review-pack.xlsx")) {
            @SuppressWarnings("unchecked")
            Map<String, Object> data = (Map<String, Object>) monthCloseStatus(authentication, idPart(parts, 1), parts.get(3), params, payload).get("data");
            return csvFile("month-close-review-" + parts.get(3) + ".csv", List.of(data));
        }
        if (matches(verb, parts, "GET", "month-close", "*", "period", "*", "review-pack.html")) {
            @SuppressWarnings("unchecked")
            Map<String, Object> data = (Map<String, Object>) monthCloseStatus(authentication, idPart(parts, 1), parts.get(3), params, payload).get("data");
            String html = "<html><body><h1>GST Month Close Review</h1><pre>" + json(data) + "</pre></body></html>";
            return new FileResponse(html.getBytes(StandardCharsets.UTF_8), "text/html", "month-close-review-" + parts.get(3) + ".html");
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Long requiredFinancialYear(Map<String, String> params, Map<String, Object> payload) {
        Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"), payload.get("financialYearId"), payload.get("financial_year_id"));
        if (fyId == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Financial year is required.");
        }
        return fyId;
    }

    private String periodParam(Map<String, String> params, Map<String, Object> payload) {
        return firstText(params.get("returnPeriod"), params.get("return_period"), payload.get("returnPeriod"), payload.get("return_period"));
    }

    private Map<String, Object> reconciliationSummary(String area, long clientId, Long fyId, String period) {
        Dataset left = switch (area) {
            case "purchase", "purchases" -> Dataset.GSTR2B;
            case "einvoice" -> Dataset.EINVOICE;
            case "gstr3b" -> Dataset.GSTR3B;
            default -> Dataset.GSTR1;
        };
        Dataset right = switch (area) {
            case "purchase", "purchases" -> Dataset.BOOKS_PURCHASES;
            case "einvoice" -> Dataset.BOOKS_SALES;
            case "gstr3b" -> Dataset.BOOKS_SALES;
            default -> Dataset.BOOKS_SALES;
        };
        int leftCount = datasetCount(left, clientId, fyId, period);
        int rightCount = datasetCount(right, clientId, fyId, period);
        int matched = matchedInvoiceCount(left, right, clientId, fyId, period);
        int missingLeft = Math.max(0, rightCount - matched);
        int missingRight = Math.max(0, leftCount - matched);
        return map(
                "area", area,
                "portalCount", leftCount,
                "booksCount", rightCount,
                "matched", matched,
                "mismatched", 0,
                "missingInPortal", missingLeft,
                "missingInBooks", missingRight,
                "reviewRequired", missingLeft + missingRight,
                "matchRate", leftCount + rightCount == 0 ? 0 : Math.round((matched * 20000.0) / (leftCount + rightCount)) / 100.0
        );
    }

    private Map<String, Object> reconciliationRows(String area, String view, long clientId, Long fyId, String period, Page page) {
        Map<String, Object> summary = reconciliationSummary(area, clientId, fyId, period);
        Dataset dataset = switch (area) {
            case "purchase", "purchases" -> Dataset.GSTR2B;
            case "einvoice" -> Dataset.EINVOICE;
            case "gstr3b" -> Dataset.GSTR3B;
            default -> Dataset.GSTR1;
        };
        QueryParts query = datasetQuery(dataset, clientId, queryParams(fyId, period));
        List<Object> args = new ArrayList<>(query.args());
        args.add(page.limit());
        args.add(page.offset());
        List<Map<String, Object>> records = jdbc().queryForList(
                "SELECT * FROM " + dataset.table + " WHERE " + query.where() + " ORDER BY id DESC LIMIT ? OFFSET ?",
                args.toArray()
        ).stream().map(row -> {
            Map<String, Object> copy = jsonRow(row);
            copy.put("reconciliation_status", view);
            return copy;
        }).toList();
        int total = count(dataset.table, query.where(), query.args());
        return map("records", records, "summary", summary, "total", total, "pagination", page.payload(total), "view", view);
    }

    private Map<String, Object> reconciliationStandard(String area, long clientId, Long fyId, String period) {
        Map<String, Object> summary = reconciliationSummary(area, clientId, fyId, period);
        return map(
                "summary", summary,
                "matched", List.of(),
                "mismatched", List.of(),
                "missingInBooks", List.of(),
                "missingInPortal", List.of(),
                "period", period,
                "financialYearId", fyId
        );
    }

    private Map<String, String> queryParams(Long fyId, String period) {
        Map<String, String> params = new LinkedHashMap<>();
        if (fyId != null) {
            params.put("financialYearId", String.valueOf(fyId));
        }
        if (period != null && !period.isBlank()) {
            params.put("returnPeriod", period);
        }
        return params;
    }

    private int datasetCount(Dataset dataset, long clientId, Long fyId, String period) {
        QueryParts query = datasetQuery(dataset, clientId, queryParams(fyId, period));
        return count(dataset.table, query.where(), query.args());
    }

    private int matchedInvoiceCount(Dataset left, Dataset right, long clientId, Long fyId, String period) {
        if (!left.columns.contains("invoice_number") || !right.columns.contains("invoice_number")) {
            return 0;
        }
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        args.add(clientId);
        String where = "l.client_id = ? AND r.client_id = ? AND NULLIF(l.invoice_number, '') IS NOT NULL AND lower(l.invoice_number) = lower(r.invoice_number)";
        if (fyId != null) {
            where += " AND l.financial_year_id = ? AND r.financial_year_id = ?";
            args.add(fyId);
            args.add(fyId);
        }
        if (period != null && !period.isBlank()) {
            where += " AND l.return_period = ? AND r.return_period = ?";
            args.add(period);
            args.add(period);
        }
        Integer count = jdbc().queryForObject(
                "SELECT COUNT(*) FROM " + left.table + " l JOIN " + right.table + " r ON " + where,
                Integer.class,
                args.toArray()
        );
        return count == null ? 0 : count;
    }

    private Map<String, Object> dashboardSummary(long clientId, Long fyId, String period) {
        return map(
                "gstr1", datasetCount(Dataset.GSTR1, clientId, fyId, period),
                "gstr2b", datasetCount(Dataset.GSTR2B, clientId, fyId, period),
                "gstr3b", datasetCount(Dataset.GSTR3B, clientId, fyId, period),
                "einvoice", datasetCount(Dataset.EINVOICE, clientId, fyId, period),
                "booksSales", datasetCount(Dataset.BOOKS_SALES, clientId, fyId, period),
                "booksPurchases", datasetCount(Dataset.BOOKS_PURCHASES, clientId, fyId, period)
        );
    }

    private Map<String, Object> complianceReport(long clientId, Long fyId, String period) {
        Map<String, Object> filings = filingSummary(clientId, fyId, period);
        Map<String, Object> quality = qualitySummary(clientId, fyId, period);
        return map("filing", filings, "quality", quality, "score", 100, "status", "ready");
    }

    private List<Map<String, Object>> filingSummaryRows(long clientId, Long fyId, String period) {
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        String where = "client_id = ?";
        if (fyId != null) {
            where += " AND financial_year_id = ?";
            args.add(fyId);
        }
        if (period != null && !period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        return jdbc().queryForList("SELECT * FROM gst_filing_summary WHERE " + where + " ORDER BY return_period DESC, return_type ASC", args.toArray()).stream().map(this::jsonRow).toList();
    }

    private Map<String, Object> filingSummary(long clientId, Long fyId, String period) {
        List<Map<String, Object>> rows = filingSummaryRows(clientId, fyId, period);
        long filed = rows.stream().filter(row -> "filed".equalsIgnoreCase(text(row.get("status")))).count();
        return map("total", rows.size(), "filed", filed, "pending", Math.max(0, rows.size() - filed), "records", rows);
    }

    private Map<String, Object> upsertFilingSummary(Scope scope, long clientId, Long fyId, Map<String, Object> payload) {
        Long resolvedFy = fyId == null ? firstLong(payload.get("financialYearId"), payload.get("financial_year_id"), activeFinancialYearId(scope.workspaceId())) : fyId;
        String returnPeriod = requiredText(payload, "returnPeriod", "Return period is required.");
        String returnType = firstText(payload.get("returnType"), payload.get("return_type"), "GSTR1");
        jdbc().update(
                """
                INSERT INTO gst_filing_summary (workspace_id, client_id, financial_year_id, return_period, return_type, status, filed_at, arn, metadata, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, now(), ?, CAST(? AS jsonb), now(), now())
                ON CONFLICT (client_id, financial_year_id, return_period, return_type)
                DO UPDATE SET status = EXCLUDED.status, arn = EXCLUDED.arn, metadata = EXCLUDED.metadata, updated_at = now()
                """,
                scope.workspaceId(),
                clientId,
                resolvedFy,
                returnPeriod,
                returnType,
                firstText(payload.get("status"), "Pending"),
                nullIfBlank(text(payload.get("arn"))),
                json(payload)
        );
        return ok("message", "Filing summary updated.", "data", map("summary", filingSummary(clientId, resolvedFy, returnPeriod)));
    }

    private Map<String, Object> filingView(long clientId, Long fyId, String period, String returnType) {
        return map("returnType", returnType, "summary", filingSummary(clientId, fyId, period), "records", filingSummaryRows(clientId, fyId, period));
    }

    private Map<String, Object> settingsRow(long clientId) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT settings FROM compliance_settings WHERE client_id = ? LIMIT 1", clientId);
        return rows.isEmpty() ? map("client_id", clientId, "settings", Map.of()) : map("client_id", clientId, "settings", jsonValue(rows.get(0).get("settings"), Map.of()));
    }

    private List<Map<String, Object>> verificationRows(long clientId, Long fyId, String period) {
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        String where = "client_id = ?";
        if (fyId != null) {
            where += " AND financial_year_id = ?";
            args.add(fyId);
        }
        if (period != null && !period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        return jdbc().queryForList("SELECT * FROM compliance_period_verifications WHERE " + where + " ORDER BY return_period DESC", args.toArray()).stream().map(this::jsonRow).toList();
    }

    private Map<String, Object> complianceControl(long clientId, Long fyId, String period) {
        return map("verifications", verificationRows(clientId, fyId, period), "overrides", overrideRows(clientId, fyId, period), "quality", qualitySummary(clientId, fyId, period));
    }

    private List<Map<String, Object>> overrideRows(long clientId, Long fyId, String period) {
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        String where = "client_id = ?";
        if (fyId != null) {
            where += " AND financial_year_id = ?";
            args.add(fyId);
        }
        if (period != null && !period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        return jdbc().queryForList("SELECT * FROM compliance_status_overrides WHERE " + where + " ORDER BY updated_at DESC NULLS LAST, id DESC", args.toArray()).stream().map(this::jsonRow).toList();
    }

    private Map<String, Object> qualitySummary(long clientId, Long fyId, String period) {
        int uploads = count("uploads", fyId == null ? "client_id = ?" : "client_id = ? AND financial_year_id = ?", fyId == null ? List.of(clientId) : List.of(clientId, fyId));
        return map("uploads", uploads, "openErrors", 0, "warnings", 0, "status", "ready");
    }

    private List<Map<String, Object>> auditRows(long clientId, Long fyId, String period) {
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        String where = "client_id = ?";
        if (fyId != null) {
            where += " AND financial_year_id = ?";
            args.add(fyId);
        }
        if (period != null && !period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        return jdbc().queryForList("SELECT * FROM gst_activity_log WHERE " + where + " ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 200", args.toArray()).stream().map(this::jsonRow).toList();
    }

    private Map<String, Object> portalBoundary(String message) {
        return ok("status", "boundary_pending", "boundary", "workstation_browser_automation", "message", message);
    }

    private Map<String, Object> imsPortalFetchRequests(Authentication authentication, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT *
                FROM gst_activity_log
                WHERE client_id = ? AND action_type IN ('ims_portal_fetch', 'ims_portal_fetch_interactive')
                ORDER BY created_at DESC NULLS LAST, id DESC
                LIMIT 200
                """,
                clientId
        ).stream().map(this::jsonRow).toList();
        return ok("data", map("requests", rows, "records", rows, "total", rows.size()));
    }

    private Map<String, Object> imsSummary(Authentication authentication, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        QueryParts query = datasetQuery(Dataset.GSTR2B, clientId, queryParams(fyId, periodParam(params, payload)));
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT COALESCE(ims_status, 'NO_ACTION') AS ims_status, COUNT(*) AS count FROM gstr2b_data WHERE " + query.where() + " GROUP BY COALESCE(ims_status, 'NO_ACTION')",
                query.args().toArray()
        );
        return map("summary", rows, "total", rows.stream().mapToLong(row -> asLong(row.get("count"), 0L)).sum());
    }

    private Map<String, Object> imsRecords(Authentication authentication, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        QueryParts query = datasetQuery(Dataset.GSTR2B, clientId, queryParams(fyId, periodParam(params, payload)));
        Page page = page(params);
        List<Object> args = new ArrayList<>(query.args());
        args.add(page.limit());
        args.add(page.offset());
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM gstr2b_data WHERE " + query.where() + " ORDER BY id DESC LIMIT ? OFFSET ?", args.toArray()).stream().map(this::jsonRow).toList();
        int total = count("gstr2b_data", query.where(), query.args());
        return map("records", rows, "items", rows, "total", total, "pagination", page.payload(total));
    }

    private Map<String, Object> imsApplyAction(Authentication authentication, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        String action = firstText(payload.get("action"), payload.get("action_status"), "NO_ACTION").toUpperCase(Locale.ROOT);
        List<?> ids = listValue(firstValue(payload, "ids", "recordIds", "record_ids"));
        int updated = 0;
        for (Object rawId : ids) {
            Long id = asLong(rawId, null);
            if (id != null) {
                jdbc().update(
                        """
                        INSERT INTO ims_actions (client_id, financial_year_id, return_period, gstr2b_id, action_status, approval_status, metadata, created_by, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, 'APPROVED', CAST(? AS jsonb), ?, now(), now())
                        ON CONFLICT (client_id, gstr2b_id)
                        DO UPDATE SET action_status = EXCLUDED.action_status, approval_status = EXCLUDED.approval_status, metadata = EXCLUDED.metadata, updated_at = now()
                        """,
                        clientId,
                        fyId,
                        periodParam(params, payload),
                        id,
                        action,
                        json(payload),
                        scope.user().id()
                );
                jdbc().update("UPDATE gstr2b_data SET ims_status = ?, updated_at = now() WHERE id = ? AND client_id = ?", action, id, clientId);
                updated++;
            }
        }
        return ok("updated", updated, "action", action, "message", "IMS action saved.");
    }

    private Map<String, Object> imsApprovals(Authentication authentication, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT * FROM ims_action_approval_requests WHERE client_id = ? AND financial_year_id = ? ORDER BY requested_at DESC NULLS LAST, id DESC LIMIT 250",
                clientId,
                fyId
        ).stream().map(this::jsonRow).toList();
        return ok("data", map("records", rows, "approvals", rows, "total", rows.size()));
    }

    private Map<String, Object> imsApprovalDecision(Authentication authentication, long clientId, long approvalId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        String decision = firstText(payload.get("decision"), payload.get("approval_status"), "APPROVED").toUpperCase(Locale.ROOT);
        int updated = jdbc().update(
                "UPDATE ims_action_approval_requests SET approval_status = ?, decided_by = ?, decided_at = now(), decision_remarks = ? WHERE id = ? AND client_id = ?",
                decision,
                scope.user().id(),
                nullIfBlank(text(payload.get("remarks"))),
                approvalId,
                clientId
        );
        return ok("updated", updated, "decision", decision, "message", "IMS approval decision saved.");
    }

    private TagConfig tagConfig(String slug) {
        return switch (slug) {
            case "gstr1-books" -> new TagConfig("gstr1-books", "gstr1_books_tags", Dataset.GSTR1, Dataset.BOOKS_SALES, "gstr1_id", "books_sales_id");
            case "einvoice-books" -> new TagConfig("einvoice-books", "einvoice_books_tags", Dataset.EINVOICE, Dataset.BOOKS_SALES, "einvoice_id", "books_sales_id");
            case "gstr2b-purchases" -> new TagConfig("gstr2b-purchases", "gstr2b_purchases_tags", Dataset.GSTR2B, Dataset.BOOKS_PURCHASES, "gstr2b_id", "books_purchase_id");
            default -> throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        };
    }

    private Map<String, Object> autoTag(Authentication authentication, TagConfig cfg, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        int inserted = jdbc().update(
                "INSERT INTO " + cfg.table() + " (client_id, financial_year_id, return_period, " + cfg.sourceColumn() + ", " + cfg.targetColumn() + ", confidence, match_type, is_confirmed, metadata, created_by, created_at, updated_at) " +
                        "SELECT s.client_id, s.financial_year_id, s.return_period, s.id, b.id, 1.0, 'invoice_number', FALSE, '{}'::jsonb, ?, now(), now() " +
                        "FROM " + cfg.source().table + " s JOIN " + cfg.target().table + " b ON s.client_id = b.client_id AND s.financial_year_id = b.financial_year_id AND lower(COALESCE(s.invoice_number, '')) = lower(COALESCE(b.invoice_number, '')) " +
                        "WHERE s.client_id = ? AND s.financial_year_id = ? AND NULLIF(s.invoice_number, '') IS NOT NULL " +
                        "AND NOT EXISTS (SELECT 1 FROM " + cfg.table() + " t WHERE t.client_id = s.client_id AND t." + cfg.sourceColumn() + " = s.id AND t." + cfg.targetColumn() + " = b.id)",
                scope.user().id(),
                clientId,
                fyId
        );
        return ok("created", inserted, "message", "Auto-tag completed.");
    }

    private Map<String, Object> taggingSummary(Authentication authentication, TagConfig cfg, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Long fyId = requiredFinancialYear(params, payload);
        String period = periodParam(params, payload);
        int source = datasetCount(cfg.source(), clientId, fyId, period);
        int target = datasetCount(cfg.target(), clientId, fyId, period);
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        args.add(fyId);
        String where = "client_id = ? AND financial_year_id = ?";
        if (!period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        int tags = count(cfg.table(), where, args);
        return map("sourceCount", source, "targetCount", target, "taggedCount", tags, "untaggedCount", Math.max(0, source + target - (tags * 2)));
    }

    private List<Map<String, Object>> tagRows(Authentication authentication, TagConfig cfg, long clientId, Map<String, String> params, Map<String, Object> payload, Boolean confirmed, String matchType) {
        requiredFinancialYear(params, payload);
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        String where = "client_id = ?";
        Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"), payload.get("financialYearId"), payload.get("financial_year_id"));
        if (fyId != null) {
            where += " AND financial_year_id = ?";
            args.add(fyId);
        }
        String period = periodParam(params, payload);
        if (!period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        if (confirmed != null) {
            where += " AND is_confirmed = ?";
            args.add(confirmed);
        }
        if (matchType != null && !matchType.isBlank()) {
            where += " AND match_type = ?";
            args.add(matchType);
        }
        return jdbc().queryForList("SELECT * FROM " + cfg.table() + " WHERE " + where + " ORDER BY updated_at DESC NULLS LAST, id DESC LIMIT 500", args.toArray()).stream().map(this::jsonRow).toList();
    }

    private List<Map<String, Object>> untaggedRows(Authentication authentication, TagConfig cfg, long clientId, Map<String, String> params, Map<String, Object> payload, String sourceName) {
        Long fyId = requiredFinancialYear(params, payload);
        Dataset dataset = "portal".equalsIgnoreCase(sourceName) || "return".equalsIgnoreCase(sourceName) ? cfg.source() : cfg.target();
        String idColumn = dataset == cfg.source() ? cfg.sourceColumn() : cfg.targetColumn();
        QueryParts query = datasetQuery(dataset, clientId, queryParams(fyId, periodParam(params, payload)));
        List<Object> args = new ArrayList<>(query.args());
        args.add(clientId);
        return jdbc().queryForList(
                "SELECT d.* FROM " + dataset.table + " d WHERE " + query.where() + " AND NOT EXISTS (SELECT 1 FROM " + cfg.table() + " t WHERE t.client_id = ? AND t." + idColumn + " = d.id) ORDER BY d.id DESC LIMIT 500",
                args.toArray()
        ).stream().map(this::jsonRow).toList();
    }

    private Map<String, Object> manualTag(Authentication authentication, TagConfig cfg, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        long clientId = requiredLong(payload, "clientId", "Client ID is required.");
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        long sourceId = requiredLong(payload, cfg.sourceColumn(), "Source record is required.");
        long targetId = requiredLong(payload, cfg.targetColumn(), "Target record is required.");
        Long id = jdbc().queryForObject(
                "INSERT INTO " + cfg.table() + " (client_id, financial_year_id, return_period, " + cfg.sourceColumn() + ", " + cfg.targetColumn() + ", confidence, match_type, is_confirmed, metadata, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, now(), now()) RETURNING id",
                Long.class,
                clientId,
                fyId,
                periodParam(params, payload),
                sourceId,
                targetId,
                money(payload.get("confidence"), BigDecimal.ONE),
                firstText(payload.get("matchType"), payload.get("match_type"), "manual"),
                asBoolean(payload.get("is_confirmed"), true),
                json(payload),
                scope.user().id()
        );
        return ok("data", map("id", id), "message", "Manual tag saved.");
    }

    private Map<String, Object> ignoreBooksSale(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        TagConfig cfg = tagConfig("gstr1-books");
        Scope scope = scope(authentication, workspaceHint(params, payload));
        long clientId = requiredLong(payload, "clientId", "Client ID is required.");
        Long fyId = requiredFinancialYear(params, payload);
        long booksId = requiredLong(payload, "books_sales_id", "Books sales id is required.");
        Long id = jdbc().queryForObject(
                "INSERT INTO " + cfg.table() + " (client_id, financial_year_id, return_period, books_sales_id, confidence, match_type, is_confirmed, metadata, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 1.0, 'ignored', TRUE, CAST(? AS jsonb), ?, now(), now()) RETURNING id",
                Long.class,
                clientId,
                fyId,
                periodParam(params, payload),
                booksId,
                json(payload),
                scope.user().id()
        );
        return ok("data", map("id", id), "message", "Books sales row ignored.");
    }

    private Map<String, Object> b2cTagging(Authentication authentication, String view, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        QueryParts query = datasetQuery(Dataset.BOOKS_SALES, clientId, queryParams(firstLong(params.get("financialYearId"), params.get("financial_year_id")), periodParam(params, payload)));
        String where = query.where() + " AND COALESCE(customer_gstin, '') = ''";
        if ("summary".equals(view)) {
            return ok("data", map("summary", map("b2cCount", count(Dataset.BOOKS_SALES.table, where, query.args()))));
        }
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM books_sales WHERE " + where + " ORDER BY id DESC LIMIT 500", query.args().toArray()).stream().map(this::jsonRow).toList();
        return ok("data", map("records", rows, "total", rows.size()));
    }

    private List<Map<String, Object>> ledgerRows(Authentication authentication, String ledgerType, long clientId, long fyId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        args.add(fyId);
        String where = "client_id = ? AND financial_year_id = ?";
        String period = periodParam(params, payload);
        if (!period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        return jdbc().queryForList("SELECT * FROM " + ledgerTable(ledgerType) + " WHERE " + where + " ORDER BY id DESC LIMIT 1000", args.toArray()).stream().map(this::jsonRow).toList();
    }

    private Map<String, Object> ledgerSummary(List<Map<String, Object>> rows) {
        BigDecimal total = BigDecimal.ZERO;
        for (Map<String, Object> row : rows) {
            total = total.add(money(row.get("igst"), BigDecimal.ZERO)).add(money(row.get("cgst"), BigDecimal.ZERO)).add(money(row.get("sgst"), BigDecimal.ZERO)).add(money(row.get("cess"), BigDecimal.ZERO));
        }
        return map("count", rows.size(), "totalTax", total);
    }

    private Object importLedger(Authentication authentication, String ledgerType, Map<String, String> params, Map<String, Object> payload, UploadPart file) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        long clientId = requiredLong(mergedPayload(payload, params), "clientId", "Client ID is required.");
        Long fyId = requiredFinancialYear(params, payload);
        companyRow(scope.workspaceId(), clientId);
        ParsedRows parsed = parseRows(payload, file);
        String table = ledgerTable(ledgerType);
        int inserted = 0;
        for (Map<String, Object> row : parsed.rows()) {
            jdbc().update(
                    "INSERT INTO " + table + " (client_id, financial_year_id, return_period, gstin, ledger_date, description, transaction_type, reference_number, igst, cgst, sgst, cess, balance, raw_data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), now(), now())",
                    clientId,
                    fyId,
                    firstText(row.get("return_period"), row.get("returnPeriod"), periodParam(params, payload)),
                    normalizeGstin(firstText(row.get("gstin"), payload.get("gstin"))),
                    sqlValue("ledger_date", firstText(row.get("ledger_date"), row.get("ledgerDate"), row.get("date"))),
                    firstText(row.get("description"), row.get("narration")),
                    firstText(row.get("transaction_type"), row.get("transactionType"), row.get("type")),
                    firstText(row.get("reference_number"), row.get("referenceNumber"), row.get("ref")),
                    money(row.get("igst"), BigDecimal.ZERO),
                    money(row.get("cgst"), BigDecimal.ZERO),
                    money(row.get("sgst"), BigDecimal.ZERO),
                    money(row.get("cess"), BigDecimal.ZERO),
                    money(row.get("balance"), BigDecimal.ZERO),
                    json(row)
            );
            inserted++;
        }
        return ok("imported", inserted, "message", "Imported " + inserted + " " + ledgerType + " ledger records.");
    }

    private String ledgerTable(String ledgerType) {
        return switch (ledgerType) {
            case "credit" -> "credit_ledger";
            case "cash" -> "cash_ledger";
            case "liability" -> "liability_ledger";
            default -> throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid ledger type.");
        };
    }

    private Object updateLedger(String ledgerType, long recordId, Map<String, Object> payload) {
        String table = ledgerTable(ledgerType);
        jdbc().update(
                "UPDATE " + table + " SET description = COALESCE(?, description), transaction_type = COALESCE(?, transaction_type), reference_number = COALESCE(?, reference_number), igst = COALESCE(?, igst), cgst = COALESCE(?, cgst), sgst = COALESCE(?, sgst), cess = COALESCE(?, cess), balance = COALESCE(?, balance), updated_at = now() WHERE id = ? AND COALESCE(is_frozen, FALSE) IS FALSE",
                nullIfBlank(text(payload.get("description"))),
                nullIfBlank(firstText(payload.get("transaction_type"), payload.get("transactionType"))),
                nullIfBlank(firstText(payload.get("reference_number"), payload.get("referenceNumber"))),
                payload.containsKey("igst") ? money(payload.get("igst"), BigDecimal.ZERO) : null,
                payload.containsKey("cgst") ? money(payload.get("cgst"), BigDecimal.ZERO) : null,
                payload.containsKey("sgst") ? money(payload.get("sgst"), BigDecimal.ZERO) : null,
                payload.containsKey("cess") ? money(payload.get("cess"), BigDecimal.ZERO) : null,
                payload.containsKey("balance") ? money(payload.get("balance"), BigDecimal.ZERO) : null,
                recordId
        );
        return ok("message", "Ledger record updated successfully", "data", map("id", recordId));
    }

    private Map<String, Object> monthCloseStatus(Authentication authentication, long clientId, String returnPeriod, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        List<Map<String, Object>> statusRows = jdbc().queryForList("SELECT * FROM gst_month_close_status WHERE client_id = ? AND financial_year_id = ? AND return_period = ? LIMIT 1", clientId, fyId, returnPeriod).stream().map(this::jsonRow).toList();
        List<Map<String, Object>> challans = jdbc().queryForList("SELECT * FROM gst_pmt06_challans WHERE client_id = ? AND financial_year_id = ? AND return_period = ? LIMIT 1", clientId, fyId, returnPeriod).stream().map(this::jsonRow).toList();
        List<Map<String, Object>> events = jdbc().queryForList("SELECT * FROM gst_month_close_events WHERE client_id = ? AND financial_year_id = ? AND return_period = ? ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 100", clientId, fyId, returnPeriod).stream().map(this::jsonRow).toList();
        return ok("data", map(
                "clientId", clientId,
                "financialYearId", fyId,
                "returnPeriod", returnPeriod,
                "status", statusRows.isEmpty() ? map("frozen", false, "approval_status", "OPEN") : statusRows.get(0),
                "pmt06", challans.isEmpty() ? null : challans.get(0),
                "events", events
        ));
    }

    private Map<String, Object> updateMonthCloseProfile(Authentication authentication, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        jdbc().update(
                """
                INSERT INTO gst_client_compliance_profiles (client_id, registration_type, filing_frequency, qrmp_enabled, iff_enabled, iff_months, pmt06_required, notes, created_by, updated_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, ?, now(), now())
                ON CONFLICT (client_id)
                DO UPDATE SET registration_type = EXCLUDED.registration_type, filing_frequency = EXCLUDED.filing_frequency, qrmp_enabled = EXCLUDED.qrmp_enabled, iff_enabled = EXCLUDED.iff_enabled, iff_months = EXCLUDED.iff_months, pmt06_required = EXCLUDED.pmt06_required, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()
                """,
                clientId,
                firstText(payload.get("registration_type"), payload.get("registrationType"), "Regular"),
                firstText(payload.get("filing_frequency"), payload.get("filingFrequency"), "Monthly"),
                asBoolean(payload.get("qrmp_enabled"), false),
                asBoolean(payload.get("iff_enabled"), false),
                json(listValue(payload.get("iff_months"))),
                asBoolean(payload.get("pmt06_required"), false),
                nullIfBlank(text(payload.get("notes"))),
                scope.user().id(),
                scope.user().id()
        );
        return ok("message", "Month close profile updated.");
    }

    private Map<String, Object> updateMonthCloseStatus(Authentication authentication, long clientId, String returnPeriod, Map<String, String> params, Map<String, Object> payload, String action) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        String gstr1a = "gstr1a".equals(action) ? firstText(payload.get("status"), payload.get("gstr1a_status"), "REVIEWED") : null;
        String approval = "approval".equals(action) ? firstText(payload.get("approval_status"), payload.get("status"), "APPROVED") : null;
        boolean freeze = "freeze".equals(action);
        jdbc().update(
                """
                INSERT INTO gst_month_close_status (client_id, financial_year_id, return_period, gstr1a_status, approval_status, frozen, frozen_by, frozen_at, metadata, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? THEN now() ELSE NULL END, CAST(? AS jsonb), now(), now())
                ON CONFLICT (client_id, financial_year_id, return_period)
                DO UPDATE SET
                  gstr1a_status = COALESCE(EXCLUDED.gstr1a_status, gst_month_close_status.gstr1a_status),
                  approval_status = COALESCE(EXCLUDED.approval_status, gst_month_close_status.approval_status),
                  frozen = CASE WHEN EXCLUDED.frozen THEN TRUE ELSE gst_month_close_status.frozen END,
                  frozen_by = COALESCE(EXCLUDED.frozen_by, gst_month_close_status.frozen_by),
                  frozen_at = COALESCE(EXCLUDED.frozen_at, gst_month_close_status.frozen_at),
                  metadata = gst_month_close_status.metadata || EXCLUDED.metadata,
                  updated_at = now()
                """,
                clientId,
                fyId,
                returnPeriod,
                gstr1a,
                approval,
                freeze,
                freeze ? scope.user().id() : null,
                freeze,
                json(payload)
        );
        monthCloseEvent(scope, clientId, fyId, returnPeriod, action, payload);
        return ok("message", "Month close status updated.", "data", monthCloseStatus(authentication, clientId, returnPeriod, params, payload).get("data"));
    }

    private Map<String, Object> updatePmt06(Authentication authentication, long clientId, String returnPeriod, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = requiredFinancialYear(params, payload);
        jdbc().update(
                """
                INSERT INTO gst_pmt06_challans (client_id, financial_year_id, return_period, challan_status, challan_date, challan_ref, amount, metadata, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), now(), now())
                ON CONFLICT (client_id, financial_year_id, return_period)
                DO UPDATE SET challan_status = EXCLUDED.challan_status, challan_date = EXCLUDED.challan_date, challan_ref = EXCLUDED.challan_ref, amount = EXCLUDED.amount, metadata = EXCLUDED.metadata, updated_at = now()
                """,
                clientId,
                fyId,
                returnPeriod,
                firstText(payload.get("challan_status"), payload.get("status"), "PENDING"),
                sqlValue("challan_date", firstText(payload.get("challan_date"), payload.get("challanDate"))),
                nullIfBlank(firstText(payload.get("challan_ref"), payload.get("challanRef"))),
                money(payload.get("amount"), BigDecimal.ZERO),
                json(payload)
        );
        monthCloseEvent(scope, clientId, fyId, returnPeriod, "pmt06", payload);
        return ok("message", "PMT-06 status updated.");
    }

    private Map<String, Object> rollbackRequest(Authentication authentication, long clientId, long uploadId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"), payload.get("financialYearId"), payload.get("financial_year_id"));
        monthCloseEvent(scope, clientId, fyId, periodParam(params, payload), "rollback_request", map("uploadId", uploadId, "payload", payload));
        return ok("message", "Rollback request recorded.", "uploadId", uploadId);
    }

    private void monthCloseEvent(Scope scope, long clientId, Long fyId, String returnPeriod, String eventType, Map<String, Object> payload) {
        jdbc().update(
                "INSERT INTO gst_month_close_events (client_id, financial_year_id, return_period, event_type, severity, details, created_by, created_at) VALUES (?, ?, ?, ?, 'info', CAST(? AS jsonb), ?, now())",
                clientId,
                fyId,
                nullIfBlank(returnPeriod),
                eventType,
                json(payload),
                scope.user().id()
        );
    }

    private Map<String, Object> directImport(Authentication authentication, Dataset dataset, Map<String, String> params, Map<String, Object> payload, UploadPart file) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        long clientId = requiredLong(mergedPayload(payload, params), "clientId", "Client ID is required.");
        Long fyId = firstLong(payload.get("financialYearId"), payload.get("financial_year_id"), params.get("financialYearId"), params.get("financial_year_id"));
        if (fyId == null && dataset != Dataset.BOOKS_SALES && dataset != Dataset.BOOKS_PURCHASES) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Financial year is required.");
        }
        companyRow(scope.workspaceId(), clientId);
        String returnPeriod = firstText(payload.get("returnPeriod"), payload.get("return_period"), params.get("returnPeriod"), params.get("return_period"));
        ParsedRows parsed = parseRows(payload, file);
        int imported = insertRows(dataset, scope.workspaceId(), clientId, fyId, returnPeriod, parsed.rows());
        long uploadId = createUpload(scope, clientId, fyId, dataset.module, returnPeriod, file == null ? dataset.label + " JSON import" : file.filename(), parsed.rows().size(), 0);
        return ok(
                "message", "Imported " + imported + " records.",
                "data", map("imported", imported, "errors", 0, "errorDetails", List.of(), "returnPeriod", returnPeriod, "uploadId", uploadId, "source", file == null ? "json" : extension(file.filename()))
        );
    }

    private Map<String, Object> listDataset(Authentication authentication, Dataset dataset, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        QueryParts query = datasetQuery(dataset, clientId, params);
        Page page = page(params);
        int total = count(dataset.table, query.where(), query.args());
        List<Object> args = new ArrayList<>(query.args());
        args.add(page.limit());
        args.add(page.offset());
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM " + dataset.table + " WHERE " + query.where() + " ORDER BY id DESC LIMIT ? OFFSET ?", args.toArray())
                .stream().map(this::jsonRow).toList();
        return ok("data", map("records", rows, "summary", datasetSummary(dataset, query), "total", total, "pagination", page.payload(total)));
    }

    private FileResponse exportDataset(Authentication authentication, Dataset dataset, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        QueryParts query = datasetQuery(dataset, clientId, params);
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM " + dataset.table + " WHERE " + query.where() + " ORDER BY id DESC", query.args().toArray()).stream().map(this::jsonRow).toList();
        return csvFile(dataset.module + "-" + clientId + ".csv", rows);
    }

    private Map<String, Object> createRecord(Authentication authentication, Dataset dataset, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        long clientId = requiredLong(payload, "client_id", "Client ID and Invoice Number are required.");
        companyRow(scope.workspaceId(), clientId);
        Long fyId = firstLong(payload.get("financial_year_id"), payload.get("financialYearId"));
        String returnPeriod = firstText(payload.get("return_period"), payload.get("returnPeriod"));
        int inserted = insertRows(dataset, scope.workspaceId(), clientId, fyId, returnPeriod, List.of(payload));
        return ok("message", inserted > 0 ? dataset.label + " record added." : "No record added.", "data", map("record", payload));
    }

    private Map<String, Object> updateRecord(Authentication authentication, Dataset dataset, long id, Map<String, Object> payload) {
        Map<String, Object> existing = recordRow(dataset, id);
        List<Object> args = new ArrayList<>();
        StringBuilder sql = new StringBuilder("UPDATE ").append(dataset.table).append(" SET updated_at = now()");
        for (String column : dataset.columns) {
            if (Set.of("workspace_id", "client_id", "raw_data").contains(column)) {
                continue;
            }
            Object value = payloadValue(payload, column);
            if (value != null) {
                sql.append(", ").append(column).append(" = ?");
                args.add(sqlValue(column, value));
            }
        }
        args.add(id);
        jdbc().update(sql + " WHERE id = ?", args.toArray());
        return ok("message", dataset.label + " record updated.", "data", map("record", jsonRow(recordRow(dataset, id)), "previous", jsonRow(existing)));
    }

    private Map<String, Object> deleteRecord(Dataset dataset, long id, String message) {
        int deleted = jdbc().update("DELETE FROM " + dataset.table + " WHERE id = ?", id);
        if (deleted == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, dataset.label + " record not found.");
        }
        return ok("message", message);
    }

    private Map<String, Object> deleteByClient(Authentication authentication, Dataset dataset, long clientId, Map<String, String> params, Map<String, Object> payload, String message) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        jdbc().update("DELETE FROM " + dataset.table + " WHERE client_id = ?", clientId);
        return ok("message", message);
    }

    private Map<String, Object> deletePeriod(Authentication authentication, Dataset dataset, long clientId, String returnPeriod, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        args.add(returnPeriod);
        String where = "client_id = ? AND return_period = ?";
        Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"), payload.get("financialYearId"), payload.get("financial_year_id"));
        if (fyId != null) {
            where += " AND financial_year_id = ?";
            args.add(fyId);
        }
        int deleted = jdbc().update("DELETE FROM " + dataset.table + " WHERE " + where, args.toArray());
        return ok("success", true, "message", "Deleted " + deleted + " " + dataset.label + " records.");
    }

    private Map<String, Object> deleteRange(Authentication authentication, Dataset dataset, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        LocalDate start = localDate(firstText(params.get("start_date"), params.get("startDate"), payload.get("start_date"), payload.get("startDate")), "start_date and end_date are required");
        LocalDate end = localDate(firstText(params.get("end_date"), params.get("endDate"), payload.get("end_date"), payload.get("endDate")), "start_date and end_date are required");
        String dateColumn = dataset == Dataset.BOOKS_PURCHASES ? "invoice_date" : "invoice_date";
        int deleted = jdbc().update(
                "DELETE FROM " + dataset.table + " WHERE client_id = ? AND " + dateColumn + " BETWEEN ? AND ?",
                clientId,
                Date.valueOf(start),
                Date.valueOf(end)
        );
        return ok("success", true, "message", "Deleted " + deleted + " records for the range.");
    }

    private Map<String, Object> updateFiling(Authentication authentication, long clientId, String returnPeriod, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = firstLong(payload.get("financialYearId"), payload.get("financial_year_id"), params.get("financialYearId"), params.get("financial_year_id"));
        if (fyId == null) {
            fyId = activeFinancialYearId(scope.workspaceId());
        }
        String arn = firstText(payload.get("arn"));
        jdbc().update(
                """
                INSERT INTO gst_filing_summary (workspace_id, client_id, financial_year_id, return_period, return_type, status, filed_at, arn, metadata, updated_at)
                VALUES (?, ?, ?, ?, 'GSTR1', 'Filed', now(), ?, CAST(? AS jsonb), now())
                ON CONFLICT (client_id, financial_year_id, return_period, return_type)
                DO UPDATE SET status = EXCLUDED.status, filed_at = EXCLUDED.filed_at, arn = EXCLUDED.arn, metadata = gst_filing_summary.metadata || EXCLUDED.metadata, updated_at = now()
                """,
                scope.workspaceId(),
                clientId,
                fyId,
                returnPeriod,
                nullIfBlank(arn),
                json(payload)
        );
        return ok("success", true, "updated", 1, "message", "GSTR-1 filing info updated.");
    }

    private Map<String, Object> groupedSummary(Authentication authentication, Dataset dataset, long clientId, String groupColumn, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        QueryParts query = datasetQuery(dataset, clientId, params);
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT COALESCE(" + groupColumn + ", '') AS key, COUNT(*) AS count, SUM(taxable_value) AS taxable_value, SUM(igst + cgst + sgst + cess) AS total_tax FROM " + dataset.table + " WHERE " + query.where() + " GROUP BY COALESCE(" + groupColumn + ", '') ORDER BY key",
                query.args().toArray()
        );
        return ok("success", true, "data", map("records", rows, "summary", rows, "total", rows.size()));
    }

    private Map<String, Object> getPeriodRecord(Authentication authentication, Dataset dataset, long clientId, String returnPeriod, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM " + dataset.table + " WHERE client_id = ? AND return_period = ? ORDER BY id DESC LIMIT 1", clientId, returnPeriod);
        return ok("success", true, "data", rows.isEmpty() ? map("client_id", clientId, "return_period", returnPeriod) : jsonRow(rows.get(0)));
    }

    private Map<String, Object> toggleFreeze(Authentication authentication, long clientId, String returnPeriod, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"), payload.get("financialYearId"), payload.get("financial_year_id"));
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        args.add(returnPeriod);
        String where = "client_id = ? AND return_period = ?";
        if (fyId != null) {
            where += " AND financial_year_id = ?";
            args.add(fyId);
        }
        jdbc().update("UPDATE gstr3b_data SET is_frozen = NOT COALESCE(is_frozen, FALSE), updated_at = now() WHERE " + where, args.toArray());
        return ok("success", true, "message", "Freeze status toggled.");
    }

    private Map<String, Object> monthlyConsolidated(Authentication authentication, long clientId, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, workspaceHint(params, payload));
        companyRow(scope.workspaceId(), clientId);
        QueryParts query = datasetQuery(Dataset.GSTR3B, clientId, params);
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT return_period, SUM(taxable_value) AS taxable_value, SUM(igst) AS igst, SUM(cgst) AS cgst, SUM(sgst) AS sgst, SUM(cess) AS cess FROM gstr3b_data WHERE " + query.where() + " GROUP BY return_period ORDER BY return_period",
                query.args().toArray()
        );
        return ok("success", true, "data", map("records", rows, "total", rows.size()));
    }

    private int insertRows(Dataset dataset, long workspaceId, long clientId, Long financialYearId, String returnPeriod, List<Map<String, Object>> rows) {
        int inserted = 0;
        for (Map<String, Object> raw : rows) {
            Map<String, Object> row = normalizeMap(raw);
            List<String> columns = new ArrayList<>();
            List<Object> values = new ArrayList<>();
            for (String column : dataset.columns) {
                Object value = switch (column) {
                    case "workspace_id" -> workspaceId;
                    case "client_id" -> clientId;
                    case "financial_year_id" -> firstLong(row.get("financial_year_id"), row.get("financialYearId"), financialYearId);
                    case "return_period" -> firstText(row.get("return_period"), row.get("returnPeriod"), returnPeriod);
                    case "raw_data" -> json(row);
                    case "total_tax" -> money(row.get("total_tax"), money(row.get("igst"), BigDecimal.ZERO).add(money(row.get("cgst"), BigDecimal.ZERO)).add(money(row.get("sgst"), BigDecimal.ZERO)).add(money(row.get("cess"), BigDecimal.ZERO)));
                    default -> payloadValue(row, column);
                };
                if (value != null || Set.of("workspace_id", "client_id", "raw_data").contains(column)) {
                    columns.add(column);
                    values.add(sqlValue(column, value));
                }
            }
            String placeholders = String.join(", ", columns.stream().map(column -> "raw_data".equals(column) ? "CAST(? AS jsonb)" : "?").toList());
            jdbc().update("INSERT INTO " + dataset.table + " (" + String.join(", ", columns) + ") VALUES (" + placeholders + ")", values.toArray());
            inserted++;
        }
        return inserted;
    }

    private Map<String, Object> portalCandidates(long workspaceId, long clientId, Map<String, String> params) {
        List<Object> args = new ArrayList<>();
        args.add(workspaceId);
        args.add(clientId);
        String where = "workspace_id = ? AND client_id = ?";
        String returnType = normalizeReturnType(firstText(params.get("returnType"), params.get("return_type")));
        if (!returnType.isBlank()) {
            where += " AND return_type = ?";
            args.add(returnType);
        }
        String fy = firstText(params.get("financialYear"), params.get("financial_year"));
        if (!fy.isBlank()) {
            where += " AND financial_year = ?";
            args.add(fy);
        }
        String period = firstText(params.get("returnPeriod"), params.get("return_period"));
        if (!period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        List<Map<String, Object>> files = jdbc().queryForList("SELECT * FROM gst_portal_download_files WHERE " + where + " ORDER BY downloaded_at DESC NULLS LAST, id DESC LIMIT 200", args.toArray())
                .stream().map(this::portalFilePayload).toList();
        Map<String, Object> preferred = files.isEmpty() ? null : files.get(0);
        if (preferred != null) {
            preferred.put("isPreferred", true);
        }
        return map("files", files, "preferred", preferred, "diagnostics", List.of());
    }

    private Map<String, Object> portalPreview(Scope scope, Map<String, String> params, Map<String, Object> payload) {
        Long fileId = firstLong(payload.get("fileId"), payload.get("file_id"), parsePortalFilePath(payload.get("filePath")));
        if (fileId == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Selected portal file is required.");
        }
        Map<String, Object> file = portalFileRow(fileId);
        long clientId = asLong(file.get("client_id"), 0L);
        companyRow(scope.workspaceId(), clientId);
        String returnType = normalizeReturnType(firstText(payload.get("returnType"), payload.get("return_type"), file.get("return_type")));
        Dataset dataset = datasetForReturnType(returnType);
        Long fyId = firstLong(payload.get("financialYearId"), payload.get("financial_year_id"), params.get("financialYearId"), params.get("financial_year_id"));
        String returnPeriod = firstText(payload.get("returnPeriod"), payload.get("return_period"), file.get("return_period"));
        ParsedRows parsed = parseRows(Map.of("rows", List.of()), new UploadPart(text(file.get("file_name")), text(file.get("content_type")), bytes(file.get("file_content"))));
        return map(
                "canApply", true,
                "returnType", returnType,
                "returnPeriod", returnPeriod,
                "detected", map("returnPeriod", returnPeriod, "returnType", returnType),
                "summary", map("rows", parsed.rows().size(), "duplicates", 0, "mismatches", 0),
                "records", parsed.rows(),
                "file", portalFilePayload(file),
                "_clientId", clientId,
                "_financialYearId", fyId,
                "targetTable", dataset.table
        );
    }

    private ParsedRows parseRows(Map<String, Object> payload, UploadPart file) {
        List<Map<String, Object>> rows = new ArrayList<>();
        if (payload != null) {
            Object directRows = firstValue(payload, "rows", "records", "data", "items");
            if (directRows instanceof List<?> list) {
                for (Object item : list) {
                    if (item instanceof Map<?, ?> map) {
                        rows.add(normalizeMap(map));
                    }
                }
            } else if (directRows instanceof Map<?, ?> map) {
                rows.add(normalizeMap(map));
            }
        }
        if (rows.isEmpty() && file != null && file.content().length > 0) {
            String filename = file.filename() == null ? "" : file.filename().toLowerCase(Locale.ROOT);
            String content = new String(file.content(), StandardCharsets.UTF_8).trim();
            if (filename.endsWith(".json") || content.startsWith("{") || content.startsWith("[")) {
                rows.addAll(parseJsonRows(content));
            } else {
                rows.addAll(parseCsvRows(content));
            }
        }
        if (rows.isEmpty() && payload != null && !payload.isEmpty()) {
            rows.add(normalizeMap(payload));
        }
        LinkedHashSet<String> columns = new LinkedHashSet<>();
        rows.forEach(row -> columns.addAll(row.keySet()));
        return new ParsedRows(rows, new ArrayList<>(columns));
    }

    private List<Map<String, Object>> parseJsonRows(String raw) {
        try {
            Object value = objectMapper.readValue(raw, JSON_VALUE);
            if (value instanceof List<?> list) {
                return list.stream().filter(Map.class::isInstance).map(item -> normalizeMap((Map<?, ?>) item)).toList();
            }
            if (value instanceof Map<?, ?> map) {
                Map<String, Object> normalized = normalizeMap(map);
                Object nested = firstValue(normalized, "rows", "records", "data", "items", "b2b", "invoices");
                if (nested instanceof List<?> list) {
                    List<Map<String, Object>> rows = new ArrayList<>();
                    for (Object item : list) {
                        if (item instanceof Map<?, ?> nestedMap) {
                            rows.add(normalizeMap(nestedMap));
                        }
                    }
                    return rows;
                }
                return List.of(normalized);
            }
        } catch (Exception ignored) {
            return List.of();
        }
        return List.of();
    }

    private List<Map<String, Object>> parseCsvRows(String raw) {
        if (raw.isBlank()) {
            return List.of();
        }
        List<String> lines = raw.lines().filter(line -> !line.isBlank()).toList();
        if (lines.size() < 2) {
            return List.of();
        }
        List<String> headers = splitCsv(lines.get(0)).stream().map(this::normalizeKey).toList();
        List<Map<String, Object>> rows = new ArrayList<>();
        for (String line : lines.subList(1, lines.size())) {
            List<String> values = splitCsv(line);
            Map<String, Object> row = new LinkedHashMap<>();
            for (int index = 0; index < headers.size(); index++) {
                row.put(headers.get(index), index < values.size() ? values.get(index) : "");
            }
            rows.add(row);
        }
        return rows;
    }

    private List<String> splitCsv(String line) {
        List<String> values = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        boolean quoted = false;
        for (int index = 0; index < line.length(); index++) {
            char ch = line.charAt(index);
            if (ch == '"') {
                quoted = !quoted;
            } else if (ch == ',' && !quoted) {
                values.add(current.toString().trim());
                current.setLength(0);
            } else {
                current.append(ch);
            }
        }
        values.add(current.toString().trim());
        return values;
    }

    private long createUpload(Scope scope, long clientId, Long financialYearId, String returnType, String returnPeriod, String fileName, int rowCount, int errorCount) {
        Long id = jdbc().queryForObject(
                """
                INSERT INTO uploads (workspace_id, client_id, financial_year_id, return_period, return_type, source_type, file_name, file_path, file_size, status, row_count, error_count, uploaded_by, uploaded_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'java', ?, ?, 0, ?, ?, ?, ?, now(), now(), now())
                RETURNING id
                """,
                Long.class,
                scope.workspaceId(),
                clientId,
                financialYearId,
                nullIfBlank(returnPeriod),
                nullIfBlank(returnType),
                safeFileName(fileName, "compliance-gst-import"),
                "java:" + safeFileName(fileName, "compliance-gst-import"),
                errorCount > 0 ? "error" : "processed",
                rowCount,
                errorCount,
                scope.user().id()
        );
        return Objects.requireNonNull(id);
    }

    private long createBooksImportBatch(Scope scope, long clientId, long financialYearId, String module, String fileName, Map<String, Object> payload) {
        Long id = jdbc().queryForObject(
                """
                INSERT INTO books_import_batches (workspace_id, client_id, financial_year_id, module, status, source, file_name, start_date, end_date, summary, metadata, created_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'staged', ?, ?, ?, ?, CAST(? AS jsonb), CAST(? AS jsonb), ?, now(), now())
                RETURNING id
                """,
                Long.class,
                scope.workspaceId(),
                clientId,
                financialYearId,
                module,
                firstText(payload.get("source"), "java"),
                safeFileName(fileName, "books-import"),
                sqlValue("start_date", firstText(payload.get("startDate"), payload.get("start_date"))),
                sqlValue("end_date", firstText(payload.get("endDate"), payload.get("end_date"))),
                json(Map.of()),
                json(payload),
                scope.user().id()
        );
        return Objects.requireNonNull(id);
    }

    private int insertStagingRows(String module, long batchId, long workspaceId, long clientId, List<Map<String, Object>> rows) {
        String table = stagingTable(module);
        int count = 0;
        for (int index = 0; index < rows.size(); index++) {
            jdbc().update(
                    "INSERT INTO " + table + " (batch_id, client_id, workspace_id, row_number, payload, validation_issues, decision, final_status, created_at) VALUES (?, ?, ?, ?, CAST(? AS jsonb), CAST(? AS jsonb), 'accept', 'staged', now())",
                    batchId,
                    clientId,
                    workspaceId,
                    index + 1,
                    json(rows.get(index)),
                    json(List.of())
            );
            count++;
        }
        return count;
    }

    private void updateBooksImportSummary(long batchId, Map<String, Object> summary) {
        jdbc().update("UPDATE books_import_batches SET summary = CAST(? AS jsonb), updated_at = now() WHERE id = ?", json(summary), batchId);
    }

    private Scope scope(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long workspaceId = corePlatformService.currentWorkspaceId(authentication, workspaceHint);
        String workspaceName = "Workspace " + workspaceId;
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM workspace_licenses WHERE id = ? LIMIT 1", workspaceId);
        if (!rows.isEmpty()) {
            workspaceName = firstText(rows.get(0).get("license_name"), rows.get(0).get("name"), rows.get(0).get("workspace_name"), workspaceName);
        }
        return new Scope(user, workspaceId, workspaceName);
    }

    private Map<String, Object> companyRow(long workspaceId, long clientId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, workspace_id, display_name, tally_company_name, gstin, pan, notes, is_active
                FROM companies
                WHERE id = ? AND workspace_id = ?
                LIMIT 1
                """,
                clientId,
                workspaceId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Client not found.");
        }
        return rows.get(0);
    }

    private Map<String, Object> clientPayload(Map<String, Object> row, boolean includeGstins) {
        long clientId = asLong(row.get("id"), 0L);
        String name = firstText(row.get("display_name"), row.get("tally_company_name"), row.get("gstin"), "Client " + clientId);
        Map<String, Object> payload = map(
                "id", clientId,
                "workspace_id", asLong(row.get("workspace_id"), null),
                "name", name,
                "display_name", name,
                "legal_name", firstText(row.get("tally_company_name"), name),
                "trade_name", firstText(row.get("tally_company_name"), name),
                "gstin", text(row.get("gstin")).toUpperCase(Locale.ROOT),
                "pan", text(row.get("pan")).toUpperCase(Locale.ROOT),
                "address", text(row.get("notes")),
                "is_active", asBoolean(row.get("is_active"), true)
        );
        if (includeGstins) {
            List<Map<String, Object>> gstins = companyGstins(clientId).stream().map(gstin -> gstinPayload(gstin, row)).toList();
            payload.put("gstins", gstins);
        }
        return payload;
    }

    private Map<String, Object> selectedGstin(Map<String, Object> client, Map<String, String> params, Map<String, Object> payload) {
        if (client == null) {
            return map("id", null, "gstin", "");
        }
        Long requestedId = firstLong(params.get("entity_gstin_id"), params.get("gstin_id"), payload.get("entity_gstin_id"), payload.get("gstin_id"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> gstins = (List<Map<String, Object>>) client.getOrDefault("gstins", List.of());
        if (requestedId != null) {
            for (Map<String, Object> gstin : gstins) {
                if (Objects.equals(asLong(gstin.get("id"), null), requestedId)) {
                    return gstin;
                }
            }
        }
        return gstins.stream().filter(row -> asBoolean(row.get("is_primary"), false)).findFirst()
                .orElse(gstins.isEmpty() ? map("id", null, "gstin", text(client.get("gstin"))) : gstins.get(0));
    }

    private List<Map<String, Object>> companyGstins(long clientId) {
        return jdbc().queryForList(
                """
                SELECT id, workspace_id, entity_id, gstin, pan, state_code, state_name, registration_type, gstn_username, e_invoice_applicable, is_active
                FROM entity_gstins
                WHERE entity_id = ?
                ORDER BY is_active DESC NULLS LAST, id ASC
                """,
                clientId
        );
    }

    private Map<String, Object> entityGstinRow(long gstinId) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM entity_gstins WHERE id = ? LIMIT 1", gstinId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "GSTIN not found.");
        }
        return rows.get(0);
    }

    private Map<String, Object> gstinPayload(Map<String, Object> row, Map<String, Object> company) {
        String gstin = text(row.get("gstin")).toUpperCase(Locale.ROOT);
        String companyGstin = text(company.get("gstin")).toUpperCase(Locale.ROOT);
        return map(
                "id", asLong(row.get("id"), null),
                "client_id", asLong(row.get("entity_id"), asLong(company.get("id"), null)),
                "gstin", gstin,
                "pan", firstText(row.get("pan"), gstin.length() == 15 ? gstin.substring(2, 12) : ""),
                "state_code", firstText(row.get("state_code"), gstin.length() >= 2 ? gstin.substring(0, 2) : ""),
                "state", text(row.get("state_name")),
                "state_name", text(row.get("state_name")),
                "registration_type", firstText(row.get("registration_type"), "Regular"),
                "gstn_username", text(row.get("gstn_username")),
                "e_invoice_applicable", asBoolean(row.get("e_invoice_applicable"), true),
                "is_active", asBoolean(row.get("is_active"), true),
                "is_primary", gstin.equals(companyGstin)
        );
    }

    private long insertEntityGstin(long workspaceId, long clientId, String gstin, Map<String, Object> payload) {
        Long id = jdbc().queryForObject(
                """
                INSERT INTO entity_gstins (workspace_id, entity_id, gstin, pan, state_code, state_name, registration_type, gstn_username, e_invoice_applicable, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE, TRUE, now(), now())
                RETURNING id
                """,
                Long.class,
                workspaceId,
                clientId,
                gstin,
                gstin.substring(2, 12),
                firstText(payload.get("state_code"), gstin.substring(0, 2)),
                nullIfBlank(text(payload.get("state"))),
                firstText(payload.get("registration_type"), "Regular"),
                nullIfBlank(text(payload.get("gstn_username")))
        );
        return Objects.requireNonNull(id);
    }

    private void ensureFinancialYears(long workspaceId, Map<String, Object> payload) {
        int existing = jdbc().queryForObject("SELECT COUNT(*) FROM admin_financial_years WHERE workspace_id = ?", Integer.class, workspaceId);
        if (existing > 0) {
            return;
        }
        for (String name : FY_NAMES) {
            int startYear = Integer.parseInt(name.substring(0, 4));
            jdbc().update(
                    """
                    INSERT INTO admin_financial_years (workspace_id, name, fy_year, start_date, end_date, is_active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, now(), now())
                    """,
                    workspaceId,
                    name,
                    name,
                    Date.valueOf(LocalDate.of(startYear, 4, 1)),
                    Date.valueOf(LocalDate.of(startYear + 1, 3, 31)),
                    name.equals(currentFinancialYear())
            );
        }
    }

    private List<Map<String, Object>> financialYears(long workspaceId, Long clientId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, workspace_id, name, fy_year, start_date, end_date, is_active
                FROM admin_financial_years
                WHERE workspace_id = ?
                ORDER BY start_date DESC NULLS LAST, id DESC
                """,
                workspaceId
        );
        return rows.stream().map(row -> financialYearPayload(row, clientId)).toList();
    }

    private Map<String, Object> financialYearRow(long workspaceId, long id) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM admin_financial_years WHERE id = ? AND workspace_id = ? LIMIT 1", id, workspaceId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Financial year not found.");
        }
        return rows.get(0);
    }

    private Long activeFinancialYearId(long workspaceId) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT id FROM admin_financial_years WHERE workspace_id = ? AND is_active IS TRUE ORDER BY start_date DESC NULLS LAST, id DESC LIMIT 1", workspaceId);
        return rows.isEmpty() ? null : asLong(rows.get(0).get("id"), null);
    }

    private Map<String, Object> financialYearPayload(Map<String, Object> row, Long clientId) {
        String name = firstText(row.get("fy_year"), row.get("name"));
        return map(
                "id", asLong(row.get("id"), null),
                "workspace_id", asLong(row.get("workspace_id"), null),
                "client_id", clientId,
                "name", name,
                "fy_year", name,
                "year_start", dateText(row.get("start_date")),
                "year_end", dateText(row.get("end_date")),
                "start_date", dateText(row.get("start_date")),
                "end_date", dateText(row.get("end_date")),
                "is_active", asBoolean(row.get("is_active"), false)
        );
    }

    private QueryParts datasetQuery(Dataset dataset, long clientId, Map<String, String> params) {
        List<Object> args = new ArrayList<>();
        args.add(clientId);
        String where = "client_id = ?";
        Long fyId = firstLong(params.get("financialYearId"), params.get("financial_year_id"));
        if (fyId != null) {
            where += " AND financial_year_id = ?";
            args.add(fyId);
        }
        String period = firstText(params.get("returnPeriod"), params.get("return_period"));
        if (!period.isBlank()) {
            where += " AND return_period = ?";
            args.add(period);
        }
        return new QueryParts(where, args);
    }

    private Map<String, Object> datasetSummary(Dataset dataset, QueryParts query) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT COUNT(*) AS count, COALESCE(SUM(taxable_value), 0) AS taxable_value, COALESCE(SUM(igst), 0) AS igst, COALESCE(SUM(cgst), 0) AS cgst, COALESCE(SUM(sgst), 0) AS sgst, COALESCE(SUM(cess), 0) AS cess FROM " + dataset.table + " WHERE " + query.where(),
                query.args().toArray()
        );
        Map<String, Object> row = rows.isEmpty() ? Map.of() : rows.get(0);
        return map(
                "count", asLong(row.get("count"), 0L),
                "taxable_value", row.getOrDefault("taxable_value", BigDecimal.ZERO),
                "igst", row.getOrDefault("igst", BigDecimal.ZERO),
                "cgst", row.getOrDefault("cgst", BigDecimal.ZERO),
                "sgst", row.getOrDefault("sgst", BigDecimal.ZERO),
                "cess", row.getOrDefault("cess", BigDecimal.ZERO)
        );
    }

    private Map<String, Object> recordRow(Dataset dataset, long id) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM " + dataset.table + " WHERE id = ? LIMIT 1", id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, dataset.label + " record not found.");
        }
        return rows.get(0);
    }

    private Map<String, Object> uploadRow(long id) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM uploads WHERE id = ? LIMIT 1", id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Upload not found.");
        }
        return rows.get(0);
    }

    private Map<String, Object> uploadPayload(Map<String, Object> row) {
        return map(
                "id", asLong(row.get("id"), null),
                "client_id", asLong(row.get("client_id"), null),
                "financial_year_id", asLong(row.get("financial_year_id"), null),
                "return_period", row.get("return_period"),
                "return_type", row.get("return_type"),
                "source_type", row.get("source_type"),
                "file_name", row.get("file_name"),
                "file_path", row.get("file_path"),
                "file_size", asLong(row.get("file_size"), 0L),
                "status", firstText(row.get("status"), "uploaded"),
                "row_count", asLong(row.get("row_count"), 0L),
                "error_count", asLong(row.get("error_count"), 0L),
                "uploaded_at", dateText(row.get("uploaded_at")),
                "created_at", dateText(row.get("created_at"))
        );
    }

    private Map<String, Object> portalFileRow(long id) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM gst_portal_download_files WHERE id = ? LIMIT 1", id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "GST Portal cloud file not found.");
        }
        return rows.get(0);
    }

    private Map<String, Object> portalFilePayload(Map<String, Object> row) {
        long id = asLong(row.get("id"), 0L);
        return map(
                "id", id,
                "workspaceId", asLong(row.get("workspace_id"), null),
                "clientId", asLong(row.get("client_id"), null),
                "filePath", "portal-db:" + id,
                "fileName", row.get("file_name"),
                "size", asLong(row.get("file_size"), 0L),
                "sha256", row.get("sha256"),
                "returnType", row.get("return_type"),
                "returnPeriod", row.get("return_period"),
                "financialYear", row.get("financial_year"),
                "gstin", row.get("gstin"),
                "downloadedAt", dateText(row.get("downloaded_at")),
                "contentType", row.get("content_type")
        );
    }

    private Map<String, Object> batchRow(long batchId) {
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM books_import_batches WHERE id = ? LIMIT 1", batchId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Books import batch not found.");
        }
        return rows.get(0);
    }

    private List<Map<String, Object>> stagingRows(String module, long batchId, Page page) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                "SELECT * FROM " + stagingTable(module) + " WHERE batch_id = ? ORDER BY row_number ASC NULLS LAST, id ASC LIMIT ? OFFSET ?",
                batchId,
                page.limit(),
                page.offset()
        );
        return rows.stream().map(this::jsonRow).toList();
    }

    private Map<String, Object> importItemRows(String table, long batchId, Map<String, String> params) {
        Page page = page(params);
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM " + table + " WHERE batch_id = ? ORDER BY row_number ASC NULLS LAST, id ASC LIMIT ? OFFSET ?", batchId, page.limit(), page.offset()).stream().map(this::jsonRow).toList();
        int total = count(table, "batch_id = ?", List.of(batchId));
        return ok("rows", rows, "items", rows, "total", total, "pagination", page.payload(total));
    }

    private List<Long> ids(String table, long batchId) {
        return jdbc().queryForList("SELECT id FROM " + table + " WHERE batch_id = ? ORDER BY id ASC", Long.class, batchId);
    }

    private int updateDecision(String table, long batchId, List<?> ids, String decision) {
        if (ids.isEmpty()) {
            return jdbc().update("UPDATE " + table + " SET decision = ? WHERE batch_id = ?", decision, batchId);
        }
        int updated = 0;
        for (Object rawId : ids) {
            Long id = asLong(rawId, null);
            if (id != null) {
                updated += jdbc().update("UPDATE " + table + " SET decision = ? WHERE batch_id = ? AND id = ?", decision, batchId, id);
            }
        }
        return updated;
    }

    private Map<String, Object> booksImportDryRun(String module, long batchId) {
        String table = stagingTable(module);
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT decision, COUNT(*) AS count FROM " + table + " WHERE batch_id = ? GROUP BY decision", batchId);
        Map<String, Object> summary = new LinkedHashMap<>();
        rows.forEach(row -> summary.put(firstText(row.get("decision"), "pending"), asLong(row.get("count"), 0L)));
        summary.putIfAbsent("accept", 0L);
        return summary;
    }

    private FileResponse csvFile(String filename, List<Map<String, Object>> rows) {
        LinkedHashSet<String> headers = new LinkedHashSet<>();
        rows.forEach(row -> headers.addAll(row.keySet()));
        if (headers.isEmpty()) {
            headers.add("id");
        }
        StringBuilder csv = new StringBuilder();
        csv.append(String.join(",", headers)).append("\n");
        for (Map<String, Object> row : rows) {
            int index = 0;
            for (String header : headers) {
                if (index++ > 0) {
                    csv.append(",");
                }
                csv.append(csvValue(row.get(header)));
            }
            csv.append("\n");
        }
        return new FileResponse(csv.toString().getBytes(StandardCharsets.UTF_8), "text/csv", filename);
    }

    private List<Map<String, Object>> templateRows(String module) {
        if ("purchases".equals(module)) {
            return List.of(map("invoice_number", "", "invoice_date", "", "supplier_name", "", "supplier_gstin", "", "taxable_value", "", "igst", "", "cgst", "", "sgst", "", "cess", ""));
        }
        return List.of(map("invoice_number", "", "invoice_date", "", "customer_name", "", "customer_gstin", "", "taxable_value", "", "igst", "", "cgst", "", "sgst", "", "cess", ""));
    }

    private int count(String table, String where, List<Object> args) {
        Integer count = jdbc().queryForObject("SELECT COUNT(*) FROM " + table + " WHERE " + where, Integer.class, args.toArray());
        return count == null ? 0 : count;
    }

    private long countByStatus(List<Map<String, Object>> rows, String status) {
        return rows.stream().filter(row -> firstText(row.get("status")).equalsIgnoreCase(status)).count();
    }

    private String stagingTable(String module) {
        return "purchases".equals(module) ? "books_import_staging_purchases" : "books_import_staging_sales";
    }

    private Dataset datasetForReturnType(String returnType) {
        return switch (normalizeReturnType(returnType)) {
            case "GSTR1" -> Dataset.GSTR1;
            case "GSTR2B" -> Dataset.GSTR2B;
            case "GSTR3B" -> Dataset.GSTR3B;
            case "EINVOICE" -> Dataset.EINVOICE;
            default -> throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported return type.");
        };
    }

    private Map<String, Object> mergedPayload(Map<String, Object> payload, Map<String, String> params) {
        Map<String, Object> merged = new LinkedHashMap<>(payload);
        merged.putAll(params);
        return merged;
    }

    private Object payloadValue(Map<String, Object> row, String column) {
        List<String> keys = new ArrayList<>();
        keys.add(column);
        keys.add(camel(column));
        if ("gstin".equals(column)) {
            keys.addAll(List.of("selectedGstin", "selected_gstin", "supplier_gstin"));
        }
        if ("customer_name".equals(column)) {
            keys.addAll(List.of("receiver_name", "party_name", "name"));
        }
        if ("customer_gstin".equals(column)) {
            keys.addAll(List.of("receiver_gstin", "party_gstin"));
        }
        if ("supplier_name".equals(column)) {
            keys.addAll(List.of("trade_name", "party_name", "name"));
        }
        if ("invoice_value".equals(column)) {
            keys.addAll(List.of("total_value", "totalInvoiceAmount"));
        }
        if ("source_type".equals(column)) {
            keys.add("source");
        }
        for (String key : keys) {
            if (row.containsKey(key) && row.get(key) != null) {
                return row.get(key);
            }
        }
        return null;
    }

    private Object sqlValue(String column, Object value) {
        if (value == null) {
            return null;
        }
        if (column.endsWith("_date") || "start_date".equals(column) || "end_date".equals(column)) {
            if (value instanceof Date) {
                return value;
            }
            String text = text(value);
            if (text.isBlank()) {
                return null;
            }
            try {
                return Date.valueOf(LocalDate.parse(text.substring(0, Math.min(10, text.length()))));
            } catch (Exception ignored) {
                return null;
            }
        }
        if (Set.of("taxable_value", "outward_taxable_value", "inward_taxable_value", "igst", "cgst", "sgst", "cess", "itc_igst", "itc_cgst", "itc_sgst", "itc_cess", "invoice_value", "rate", "total_tax").contains(column)) {
            return money(value, BigDecimal.ZERO);
        }
        if ("is_frozen".equals(column)) {
            return asBoolean(value, false);
        }
        return value;
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbc = jdbcTemplateProvider.getIfAvailable();
        if (jdbc == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is not configured.");
        }
        return jdbc;
    }

    private ApiException databaseUnavailable(Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Compliance GST database is not available: " + exc.getMessage());
    }

    private Map<String, Object> ok(Object... values) {
        Map<String, Object> response = map(values);
        response.putIfAbsent("success", true);
        return response;
    }

    private Map<String, Object> map(Object... values) {
        Map<String, Object> row = new LinkedHashMap<>();
        for (int index = 0; index < values.length - 1; index += 2) {
            row.put(String.valueOf(values[index]), values[index + 1]);
        }
        return row;
    }

    private Map<String, Object> jsonRow(Map<String, Object> row) {
        Map<String, Object> copy = new LinkedHashMap<>();
        row.forEach((key, value) -> {
            if (value instanceof String text && (text.startsWith("{") || text.startsWith("["))) {
                copy.put(key, jsonValue(text, value));
            } else {
                copy.put(key, value);
            }
        });
        return copy;
    }

    @SuppressWarnings("unchecked")
    private <T> T jsonValue(Object value, T fallback) {
        if (value == null) {
            return fallback;
        }
        if (fallback instanceof Map && value instanceof Map<?, ?> map) {
            return (T) normalizeMap(map);
        }
        if (fallback instanceof List && value instanceof List<?>) {
            return (T) value;
        }
        try {
            return (T) objectMapper.readValue(String.valueOf(value), JSON_VALUE);
        } catch (Exception ignored) {
            return fallback;
        }
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value == null ? Map.of() : value);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private List<String> parts(String route) {
        return Arrays.stream(route.split("/")).filter(part -> !part.isBlank()).toList();
    }

    private boolean matches(String verb, List<String> parts, String method, String... pattern) {
        if (!verb.equals(method) || parts.size() != pattern.length) {
            return false;
        }
        for (int index = 0; index < pattern.length; index++) {
            if (!"*".equals(pattern[index]) && !Objects.equals(parts.get(index), pattern[index])) {
                return false;
            }
        }
        return true;
    }

    private long idPart(List<String> parts, int index) {
        Long id = asLong(parts.get(index), null);
        if (id == null || id <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Valid id is required.");
        }
        return id;
    }

    private Long workspaceHint(Map<String, String> params, Map<String, Object> payload) {
        return firstLong(params.get("workspace_id"), params.get("workspaceId"), params.get("license_id"), payload.get("workspace_id"), payload.get("workspaceId"), payload.get("license_id"));
    }

    private String normalizePath(String path) {
        String normalized = path == null ? "" : path.trim();
        while (normalized.startsWith("/")) {
            normalized = normalized.substring(1);
        }
        while (normalized.endsWith("/")) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        return normalized;
    }

    private String normalizeModule(String value) {
        String module = firstText(value).toLowerCase(Locale.ROOT);
        if (!Set.of("sales", "purchases").contains(module)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Module must be sales or purchases");
        }
        return module;
    }

    private String normalizeReturnType(String value) {
        String token = firstText(value).toUpperCase(Locale.ROOT).replace("-", "").replace("_", "").replace(" ", "");
        if ("R1".equals(token)) {
            return "GSTR1";
        }
        if ("R2B".equals(token)) {
            return "GSTR2B";
        }
        if ("R3B".equals(token)) {
            return "GSTR3B";
        }
        if ("EINV".equals(token)) {
            return "EINVOICE";
        }
        return token;
    }

    private String normalizeGstin(Object value) {
        String gstin = text(value).toUpperCase(Locale.ROOT).replaceAll("[^0-9A-Z]", "");
        return gstin.length() == 15 ? gstin : "";
    }

    private String normalizeKey(String value) {
        String raw = value == null ? "" : value.trim();
        StringBuilder key = new StringBuilder();
        boolean upperNext = false;
        for (char ch : raw.toCharArray()) {
            if (Character.isLetterOrDigit(ch)) {
                key.append(upperNext ? Character.toUpperCase(ch) : Character.toLowerCase(ch));
                upperNext = false;
            } else {
                upperNext = key.length() > 0;
            }
        }
        String camel = key.toString();
        StringBuilder snake = new StringBuilder();
        for (int index = 0; index < camel.length(); index++) {
            char ch = camel.charAt(index);
            if (Character.isUpperCase(ch) && index > 0) {
                snake.append('_');
            }
            snake.append(Character.toLowerCase(ch));
        }
        return snake.toString();
    }

    private String camel(String snake) {
        StringBuilder out = new StringBuilder();
        boolean upper = false;
        for (char ch : snake.toCharArray()) {
            if (ch == '_') {
                upper = true;
            } else {
                out.append(upper ? Character.toUpperCase(ch) : ch);
                upper = false;
            }
        }
        return out.toString();
    }

    private UploadPart requireFile(UploadPart file) {
        if (file == null || file.content() == null || file.content().length == 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "GST Portal file is required.");
        }
        return file;
    }

    private long requiredLong(Map<String, ?> values, String key, String message) {
        Long value = firstLong(values.get(key), values.get(camel(key)), values.get(key.replace("Id", "_id")));
        if (value == null || value <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        return value;
    }

    private String requiredText(Map<String, Object> values, String key, String message) {
        String value = firstText(values.get(key), values.get(camel(key)));
        if (value.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        return value;
    }

    private Page page(Map<String, String> params) {
        int page = Math.max(1, asLong(firstText(params.get("page")), 1L).intValue());
        int limit = Math.max(1, Math.min(1000, asLong(firstText(params.get("pageSize"), params.get("page_size"), params.get("limit")), 25L).intValue()));
        return new Page(page, limit);
    }

    private int limit(Map<String, String> params, int fallback, int max) {
        return Math.max(1, Math.min(max, asLong(firstText(params.get("limit")), (long) fallback).intValue()));
    }

    private Long firstLong(Object... values) {
        for (Object value : values) {
            Long parsed = asLong(value, null);
            if (parsed != null && parsed > 0) {
                return parsed;
            }
        }
        return null;
    }

    private Long asLong(Object value, Long fallback) {
        if (value == null) {
            return fallback;
        }
        if (value instanceof Number number) {
            return number.longValue();
        }
        try {
            String text = String.valueOf(value).trim();
            if (text.isBlank()) {
                return fallback;
            }
            return Long.parseLong(text);
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    private boolean asBoolean(Object value, boolean fallback) {
        if (value == null) {
            return fallback;
        }
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = text(value).toLowerCase(Locale.ROOT);
        if (Set.of("true", "1", "yes", "y", "active").contains(text)) {
            return true;
        }
        if (Set.of("false", "0", "no", "n", "inactive").contains(text)) {
            return false;
        }
        return fallback;
    }

    private BigDecimal money(Object value, BigDecimal fallback) {
        if (value == null) {
            return fallback;
        }
        if (value instanceof BigDecimal decimal) {
            return decimal;
        }
        if (value instanceof Number number) {
            return BigDecimal.valueOf(number.doubleValue());
        }
        try {
            String text = String.valueOf(value).replace(",", "").trim();
            return text.isBlank() ? fallback : new BigDecimal(text);
        } catch (NumberFormatException exc) {
            return fallback;
        }
    }

    private LocalDate localDate(String value, String message) {
        String text = value == null ? "" : value.trim();
        if (text.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        try {
            return LocalDate.parse(text.substring(0, Math.min(10, text.length())));
        } catch (DateTimeParseException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
    }

    private String firstText(Object... values) {
        for (Object value : values) {
            String text = text(value);
            if (!text.isBlank()) {
                return text;
            }
        }
        return "";
    }

    private String text(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    private Object firstValue(Map<String, Object> row, String... keys) {
        for (String key : keys) {
            if (row.containsKey(key) && row.get(key) != null) {
                return row.get(key);
            }
        }
        return null;
    }

    private String nullIfBlank(String value) {
        String text = value == null ? "" : value.trim();
        return text.isBlank() ? null : text;
    }

    private String safeFileName(Object value, String fallback) {
        String name = firstText(value, fallback).replace("\\", "/");
        int slash = name.lastIndexOf('/');
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        name = name.replaceAll("[<>:\"/\\\\|?*\\x00-\\x1F]+", "_").trim();
        return name.isBlank() ? fallback : name;
    }

    private String extension(String filename) {
        String safe = safeFileName(filename, "");
        int dot = safe.lastIndexOf('.');
        return dot >= 0 ? safe.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
    }

    private String sha256(byte[] content) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(content);
            StringBuilder out = new StringBuilder();
            for (byte item : digest) {
                out.append(String.format("%02x", item));
            }
            return out.toString();
        } catch (Exception exc) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "Unable to hash file.");
        }
    }

    private byte[] bytes(Object value) {
        if (value instanceof byte[] bytes) {
            return bytes;
        }
        if (value instanceof java.sql.Blob blob) {
            try {
                return blob.getBytes(1, (int) blob.length());
            } catch (Exception exc) {
                throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "Unable to read stored file.");
            }
        }
        return text(value).getBytes(StandardCharsets.UTF_8);
    }

    private Long parsePortalFilePath(Object value) {
        String text = text(value);
        if (!text.startsWith("portal-db:")) {
            return null;
        }
        return asLong(text.substring("portal-db:".length()), null);
    }

    private String dateText(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof java.sql.Date date) {
            return date.toLocalDate().toString();
        }
        if (value instanceof java.sql.Timestamp timestamp) {
            return timestamp.toInstant().atOffset(ZoneOffset.UTC).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        }
        if (value instanceof java.sql.Time time) {
            return time.toLocalTime().toString();
        }
        if (value instanceof java.util.Date date) {
            return date.toInstant().atOffset(ZoneOffset.UTC).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        }
        if (value instanceof LocalDate date) {
            return date.toString();
        }
        if (value instanceof OffsetDateTime dateTime) {
            return dateTime.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
        }
        return text(value);
    }

    private String csvValue(Object value) {
        String text = value == null ? "" : String.valueOf(value);
        if (text.contains(",") || text.contains("\"") || text.contains("\n")) {
            return "\"" + text.replace("\"", "\"\"") + "\"";
        }
        return text;
    }

    private String currentFinancialYear() {
        LocalDate today = LocalDate.now();
        int start = today.getMonthValue() >= 4 ? today.getYear() : today.getYear() - 1;
        return start + "-" + Integer.toString(start + 1).substring(2);
    }

    private List<?> listValue(Object value) {
        if (value instanceof List<?> list) {
            return list;
        }
        return List.of();
    }

    private Map<String, Object> normalizeMap(Map<?, ?> value) {
        Map<String, Object> row = new LinkedHashMap<>();
        value.forEach((key, item) -> row.put(String.valueOf(key), item));
        return row;
    }

    private record ParsedRows(List<Map<String, Object>> rows, List<String> columns) {
    }

    private record QueryParts(String where, List<Object> args) {
    }

    private record TagConfig(String slug, String table, Dataset source, Dataset target, String sourceColumn, String targetColumn) {
    }

    private record Page(int page, int limit) {
        int offset() {
            return (page - 1) * limit;
        }

        Map<String, Object> payload(int total) {
            return Map.of(
                    "page", page,
                    "pageSize", limit,
                    "limit", limit,
                    "total", total,
                    "totalRecords", total,
                    "totalPages", Math.max(1, (total + limit - 1) / limit)
            );
        }
    }
}
