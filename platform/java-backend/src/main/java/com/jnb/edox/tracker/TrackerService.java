package com.jnb.edox.tracker;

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
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
public class TrackerService {

    private static final TypeReference<Map<String, Object>> JSON_MAP = new TypeReference<>() {
    };
    private static final TypeReference<List<Object>> JSON_LIST = new TypeReference<>() {
    };
    private static final List<TrackerModule> MODULES = List.of(
            new TrackerModule("rent", "rent", "Rent"),
            new TrackerModule("insurance", "insurance", "Insurance"),
            new TrackerModule("prepaid-expenses", "prepaidExpenses", "Prepaid Expenses"),
            new TrackerModule("loans", "loans", "Loans"),
            new TrackerModule("investments", "investments", "Investments"),
            new TrackerModule("deposits", "deposits", "Deposits"),
            new TrackerModule("share-capital", "shareCapital", "Share Capital"),
            new TrackerModule("provisions", "provisions", "Provisions")
    );
    private static final Set<String> GENERIC_MODULE_KEYS = Set.of(
            "insurance",
            "prepaid-expenses",
            "loans",
            "investments",
            "deposits",
            "share-capital",
            "provisions"
    );

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public TrackerService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public Map<String, Object> health() {
        return Map.of("status", "ok", "module", "tracker", "port", 8126);
    }

    public Map<String, Object> ping() {
        return Map.of("message", "Tracker backend reachable via platform backend.");
    }

    public boolean canManageEntities(Authentication authentication) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        String role = clean(user.role()).toLowerCase(Locale.ROOT);
        return Set.of("license_owner", "admin", "super_admin", "master_admin").contains(role) || user.isMasterAdmin();
    }

    public List<Map<String, Object>> listEntities(Authentication authentication, Long workspaceHint, String statusFilter) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        if (!hasEffectiveTrackerModule(user)) {
            return List.of();
        }
        long licenseId = licenseId(authentication, workspaceHint);
        ensureTrackerEntitiesForCompanies(licenseId, user.id());
        ModuleEntityScope entityScope = moduleEntityScope(user, "tracker");
        String normalizedStatus = clean(statusFilter).toLowerCase(Locale.ROOT);
        try {
            List<Map<String, Object>> rows;
            if (!normalizedStatus.isBlank() && !"all".equals(normalizedStatus)) {
                rows = jdbc().queryForList(
                        """
                        SELECT te.id, te.license_id, te.platform_company_id, c.group_id AS platform_group_id,
                               te.entity_name, te.entity_code, te.financial_year, te.status,
                               te.created_by, te.created_at, te.updated_at
                        FROM tracker_entities te
                        LEFT JOIN companies c ON c.id = te.platform_company_id
                        WHERE te.license_id = ?
                          AND lower(trim(coalesce(te.status, ''))) = ?
                        ORDER BY te.entity_name ASC
                        """,
                        licenseId,
                        normalizedStatus
                );
            } else {
                rows = jdbc().queryForList(
                        """
                        SELECT te.id, te.license_id, te.platform_company_id, c.group_id AS platform_group_id,
                               te.entity_name, te.entity_code, te.financial_year, te.status,
                               te.created_by, te.created_at, te.updated_at
                        FROM tracker_entities te
                        LEFT JOIN companies c ON c.id = te.platform_company_id
                        WHERE te.license_id = ?
                        ORDER BY te.entity_name ASC
                        """,
                        licenseId
                );
            }
            return rows.stream()
                    .filter(row -> moduleScopeAllowsTrackerEntity(entityScope, row))
                    .map(this::entityPayload)
                    .toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createEntity(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        requireEntityManager(user);
        long licenseId = licenseId(authentication, workspaceHint);
        String entityName = clean(first(payload, "entity_name", "entityName", "name"));
        if (entityName.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "entity_name is required");
        }
        String status = clean(first(payload, "status")).isBlank() ? "active" : clean(first(payload, "status")).toLowerCase(Locale.ROOT);
        if (!Set.of("active", "inactive").contains(status)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "status must be either active or inactive");
        }
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    INSERT INTO tracker_entities (id, license_id, entity_name, entity_code, financial_year, status, created_by)
                    VALUES (CAST(? AS uuid), ?, ?, ?, ?, ?, ?)
                    RETURNING id, license_id, entity_name, entity_code, financial_year, status, created_by, created_at, updated_at
                    """,
                    UUID.randomUUID().toString(),
                    licenseId,
                    entityName,
                    clean(first(payload, "entity_code", "entityCode")),
                    clean(first(payload, "financial_year", "financialYear")),
                    status,
                    user.id()
            );
            return entityPayload(requireRow(rows, "Entity could not be created."));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateEntity(Authentication authentication, Long workspaceHint, String entityId, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        requireEntityManager(user);
        long licenseId = licenseId(authentication, workspaceHint);
        String normalizedEntityId = requireUuid(entityId, "entity_id");
        Map<String, Object> current = entityRow(licenseId, normalizedEntityId);
        String nextStatus = payload != null && payload.containsKey("status")
                ? clean(first(payload, "status")).toLowerCase(Locale.ROOT)
                : clean(current.get("status"));
        if (!Set.of("active", "inactive").contains(nextStatus)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "status must be either active or inactive");
        }
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE tracker_entities
                    SET entity_name = ?,
                        entity_code = ?,
                        financial_year = ?,
                        status = ?,
                        updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND license_id = ?
                    RETURNING id, license_id, entity_name, entity_code, financial_year, status, created_by, created_at, updated_at
                    """,
                    valueOrCurrent(payload, current, "entity_name", "entityName"),
                    valueOrCurrent(payload, current, "entity_code", "entityCode"),
                    valueOrCurrent(payload, current, "financial_year", "financialYear"),
                    nextStatus,
                    normalizedEntityId,
                    licenseId
            );
            return entityPayload(requireRow(rows, "Entity not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deactivateEntity(Authentication authentication, Long workspaceHint, String entityId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        requireEntityManager(user);
        long licenseId = licenseId(authentication, workspaceHint);
        String normalizedEntityId = requireUuid(entityId, "entity_id");
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE tracker_entities
                    SET status = 'inactive', updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND license_id = ?
                    RETURNING id, license_id, entity_name, entity_code, financial_year, status, created_by, created_at, updated_at
                    """,
                    normalizedEntityId,
                    licenseId
            );
            return entityPayload(requireRow(rows, "Entity not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> dashboard(Authentication authentication, Long workspaceHint, String entityId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> summary = new LinkedHashMap<>();
        List<Map<String, Object>> activity = new ArrayList<>();
        try {
            for (TrackerModule module : MODULES) {
                Map<String, Object> stats = "rent".equals(module.key())
                        ? rentSummary(normalizedEntityId)
                        : moduleSummary(normalizedEntityId, module.key());
                summary.put(module.summaryKey(), stats);
                activity.addAll("rent".equals(module.key())
                        ? rentActivity(normalizedEntityId)
                        : moduleActivity(normalizedEntityId, module.key(), module.label()));
            }
            activity.sort((left, right) -> clean(right.get("activity_time")).compareTo(clean(left.get("activity_time"))));
            return Map.of("summary", summary, "activity", activity.stream().limit(10).toList());
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> validationTbMock(Authentication authentication, Long workspaceHint, String entityId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            double rent = number(jdbc().queryForList("SELECT COALESCE(SUM(rent_per_month), 0) AS total FROM tracker_rents WHERE entity_id = CAST(? AS uuid)", normalizedEntityId).getFirst().get("total"));
            double insurance = number(jdbc().queryForList("SELECT COALESCE(SUM(amount), 0) AS total FROM tracker_module_records WHERE entity_id = CAST(? AS uuid) AND module_key = 'insurance'", normalizedEntityId).getFirst().get("total"));
            double deposit = number(jdbc().queryForList("SELECT COALESCE(SUM(deposit), 0) AS total FROM tracker_rents WHERE entity_id = CAST(? AS uuid)", normalizedEntityId).getFirst().get("total"));
            double debit = rent + insurance;
            double credit = deposit + insurance;
            Map<String, Object> totals = Map.of(
                    "debit", numeric(debit),
                    "credit", numeric(credit),
                    "difference", numeric(debit - credit)
            );
            return Map.of(
                    "status", Math.abs(debit - credit) < 0.01 ? "balanced" : "unbalanced",
                    "totals", totals,
                    "note", "Phase 3 structure for trial-balance validation."
            );
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public List<Map<String, Object>> listRents(Authentication authentication, Long workspaceHint, String entityId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            return jdbc().queryForList(
                    "SELECT * FROM tracker_rents WHERE entity_id = CAST(? AS uuid) ORDER BY updated_at DESC, created_at DESC",
                    normalizedEntityId
            ).stream().map(this::rentPayload).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getRent(Authentication authentication, Long workspaceHint, String entityId, String rentId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        return rentPayload(requireRow(queryById("tracker_rents", normalizedEntityId, rentId), "Rent record not found"));
    }

    public Map<String, Object> createRent(Authentication authentication, Long workspaceHint, String entityId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> values = rentValues(payload, false);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    INSERT INTO tracker_rents (
                        id, entity_id, party_name, address, location, agreement_date, start_date, end_date,
                        deposit, rent_per_month, increment_percent, attachments, created_at, updated_at
                    )
                    VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, ?, ?, CAST(? AS date), CAST(? AS date), CAST(? AS date), ?, ?, ?, CAST(? AS jsonb), NOW(), NOW())
                    RETURNING *
                    """,
                    UUID.randomUUID().toString(),
                    normalizedEntityId,
                    values.get("partyName"),
                    values.get("address"),
                    values.get("location"),
                    values.get("agreementDate"),
                    values.get("startDate"),
                    values.get("endDate"),
                    values.get("deposit"),
                    values.get("rentPerMonth"),
                    values.get("incrementPercent"),
                    "[]"
            );
            return rentPayload(requireRow(rows, "Rent record could not be created."));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateRent(Authentication authentication, Long workspaceHint, String entityId, String rentId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> current = requireRow(queryById("tracker_rents", normalizedEntityId, rentId), "Rent record not found");
        Map<String, Object> currentPayload = rentPayload(current);
        Map<String, Object> values = new LinkedHashMap<>(currentPayload);
        values.putAll(rentValues(payload, true));
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE tracker_rents
                    SET party_name = ?, address = ?, location = ?, agreement_date = CAST(? AS date),
                        start_date = CAST(? AS date), end_date = CAST(? AS date), deposit = ?,
                        rent_per_month = ?, increment_percent = ?, updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                    RETURNING *
                    """,
                    values.get("partyName"),
                    values.get("address"),
                    values.get("location"),
                    values.get("agreementDate"),
                    values.get("startDate"),
                    values.get("endDate"),
                    values.get("deposit"),
                    values.get("rentPerMonth"),
                    values.get("incrementPercent"),
                    rentId,
                    normalizedEntityId
            );
            return rentPayload(requireRow(rows, "Rent record not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteRent(Authentication authentication, Long workspaceHint, String entityId, String rentId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            int count = jdbc().update(
                    "DELETE FROM tracker_rents WHERE id = CAST(? AS uuid) AND entity_id = CAST(? AS uuid)",
                    rentId,
                    normalizedEntityId
            );
            if (count == 0) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Rent record not found");
            }
            return Map.of("success", true, "message", "Rent record deleted");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> addRentAttachment(Authentication authentication, Long workspaceHint, String entityId, String rentId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> current = requireRow(queryById("tracker_rents", normalizedEntityId, rentId), "Rent record not found");
        List<Object> attachments = jsonList(current.get("attachments"));
        attachments.add(attachmentPayload(payload));
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE tracker_rents
                    SET attachments = CAST(? AS jsonb), updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                    RETURNING *
                    """,
                    writeJson(attachments),
                    rentId,
                    normalizedEntityId
            );
            return rentPayload(requireRow(rows, "Rent record not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> previewRentImport(Authentication authentication, Long workspaceHint, String entityId, Map<String, Object> payload) {
        requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        List<Object> rows = rowsFromPayload(payload);
        return Map.of("validRows", rows.size(), "invalidRows", 0, "duplicates", 0, "rows", rows);
    }

    public Map<String, Object> importRent(Authentication authentication, Long workspaceHint, String entityId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        List<Object> rows = rowsFromPayload(payload);
        int inserted = 0;
        for (Object row : rows) {
            if (row instanceof Map<?, ?> map && !clean(map.get("partyName")).isBlank()) {
                Map<String, Object> rent = new LinkedHashMap<>();
                map.forEach((key, value) -> rent.put(String.valueOf(key), value));
                createRent(authentication, workspaceHint, normalizedEntityId, rent);
                inserted++;
            }
        }
        return Map.of("success", true, "inserted", inserted, "updated", 0, "skipped", rows.size() - inserted);
    }

    public List<Map<String, Object>> listModuleRecords(Authentication authentication, Long workspaceHint, String entityId, String moduleKey) {
        String normalizedModule = requireGenericModule(moduleKey);
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            return jdbc().queryForList(
                    """
                    SELECT *
                    FROM tracker_module_records
                    WHERE entity_id = CAST(? AS uuid)
                      AND module_key = ?
                    ORDER BY updated_at DESC, created_at DESC
                    """,
                    normalizedEntityId,
                    normalizedModule
            ).stream().map(this::moduleRecordPayload).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getModuleRecord(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, String recordId) {
        String normalizedModule = requireGenericModule(moduleKey);
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        return moduleRecordPayload(requireRow(queryModuleRecord(normalizedEntityId, normalizedModule, recordId), "Record not found"));
    }

    public Map<String, Object> createModuleRecord(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, Map<String, Object> payload) {
        String normalizedModule = requireGenericModule(moduleKey);
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> data = payload == null ? new LinkedHashMap<>() : new LinkedHashMap<>(payload);
        String importKey = importKey(normalizedModule, data);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    INSERT INTO tracker_module_records (
                        id, entity_id, module_key, import_key, start_date, end_date, amount, data, row_data, attachments, created_at, updated_at
                    )
                    VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, ?, CAST(? AS date), CAST(? AS date), ?, CAST(? AS jsonb), CAST(? AS jsonb), '[]'::jsonb, NOW(), NOW())
                    ON CONFLICT (entity_id, module_key, import_key)
                    DO UPDATE SET data = EXCLUDED.data, row_data = EXCLUDED.row_data, amount = EXCLUDED.amount, start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, updated_at = NOW()
                    RETURNING *
                    """,
                    UUID.randomUUID().toString(),
                    normalizedEntityId,
                    normalizedModule,
                    importKey,
                    nullableDate(data.get("startDate")),
                    nullableDate(data.get("endDate")),
                    amount(normalizedModule, data),
                    writeJson(data),
                    writeJson(data)
            );
            return moduleRecordPayload(requireRow(rows, "Record could not be created."));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateModuleRecord(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, String recordId, Map<String, Object> payload) {
        String normalizedModule = requireGenericModule(moduleKey);
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> current = requireRow(queryModuleRecord(normalizedEntityId, normalizedModule, recordId), "Record not found");
        Map<String, Object> data = jsonMap(current.get("data"));
        if (payload != null) {
            data.putAll(payload);
        }
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE tracker_module_records
                    SET import_key = ?, start_date = CAST(? AS date), end_date = CAST(? AS date), amount = ?,
                        data = CAST(? AS jsonb), row_data = CAST(? AS jsonb), updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                      AND module_key = ?
                    RETURNING *
                    """,
                    importKey(normalizedModule, data),
                    nullableDate(data.get("startDate")),
                    nullableDate(data.get("endDate")),
                    amount(normalizedModule, data),
                    writeJson(data),
                    writeJson(data),
                    recordId,
                    normalizedEntityId,
                    normalizedModule
            );
            return moduleRecordPayload(requireRow(rows, "Record not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteModuleRecord(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, String recordId) {
        String normalizedModule = requireGenericModule(moduleKey);
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            int count = jdbc().update(
                    """
                    DELETE FROM tracker_module_records
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                      AND module_key = ?
                    """,
                    recordId,
                    normalizedEntityId,
                    normalizedModule
            );
            if (count == 0) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Record not found");
            }
            return Map.of("success", true, "message", "Record deleted");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> addModuleAttachment(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, String recordId, Map<String, Object> payload) {
        String normalizedModule = requireGenericModule(moduleKey);
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> current = requireRow(queryModuleRecord(normalizedEntityId, normalizedModule, recordId), "Record not found");
        List<Object> attachments = jsonList(current.get("attachments"));
        attachments.add(attachmentPayload(payload));
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE tracker_module_records
                    SET attachments = CAST(? AS jsonb), updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                      AND module_key = ?
                    RETURNING *
                    """,
                    writeJson(attachments),
                    recordId,
                    normalizedEntityId,
                    normalizedModule
            );
            return moduleRecordPayload(requireRow(rows, "Record not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> previewModuleImport(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, Map<String, Object> payload) {
        requireGenericModule(moduleKey);
        requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        List<Object> rows = rowsFromPayload(payload);
        return Map.of("validRows", rows.size(), "invalidRows", 0, "duplicates", 0, "rows", rows);
    }

    public Map<String, Object> importModule(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, Map<String, Object> payload) {
        String normalizedModule = requireGenericModule(moduleKey);
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        List<Object> rows = rowsFromPayload(payload);
        int inserted = 0;
        for (Object row : rows) {
            if (row instanceof Map<?, ?> map) {
                Map<String, Object> data = new LinkedHashMap<>();
                map.forEach((key, value) -> data.put(String.valueOf(key), value));
                if (!data.isEmpty()) {
                    createModuleRecord(authentication, workspaceHint, normalizedEntityId, normalizedModule, data);
                    inserted++;
                }
            }
        }
        return Map.of("success", true, "inserted", inserted, "updated", 0, "skipped", rows.size() - inserted);
    }

    public List<Map<String, Object>> listUploadBatches(Authentication authentication, Long workspaceHint, String entityId, String moduleKey) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        String normalizedModule = normalizeModule(moduleKey);
        try {
            return jdbc().queryForList(
                    """
                    SELECT *
                    FROM tracker_upload_batches
                    WHERE entity_id = CAST(? AS uuid)
                      AND module_key = ?
                    ORDER BY created_at DESC
                    """,
                    normalizedEntityId,
                    normalizedModule
            ).stream().map(this::uploadBatchPayload).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getUploadBatch(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, String batchId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        String normalizedModule = normalizeModule(moduleKey);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT *
                    FROM tracker_upload_batches
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                      AND module_key = ?
                    LIMIT 1
                    """,
                    batchId,
                    normalizedEntityId,
                    normalizedModule
            );
            return uploadBatchPayload(requireRow(rows, "Upload batch not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteUploadBatch(Authentication authentication, Long workspaceHint, String entityId, String moduleKey, String batchId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        String normalizedModule = normalizeModule(moduleKey);
        try {
            int count = jdbc().update(
                    """
                    DELETE FROM tracker_upload_batches
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                      AND module_key = ?
                    """,
                    batchId,
                    normalizedEntityId,
                    normalizedModule
            );
            if (count == 0) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Upload batch not found");
            }
            return Map.of("success", true, "message", "Upload batch deleted");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> fixedAssetTest() {
        return Map.of("message", "Fixed Assets API is working", "success", true);
    }

    public List<Map<String, Object>> listFixedAssets(Authentication authentication, Long workspaceHint, String entityId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            return jdbc().queryForList(
                    "SELECT * FROM fixed_assets WHERE entity_id = CAST(? AS uuid) ORDER BY updated_at DESC, created_at DESC",
                    normalizedEntityId
            ).stream().map(this::fixedAssetPayload).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createFixedAsset(Authentication authentication, Long workspaceHint, String entityId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> values = fixedAssetValues(payload);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    INSERT INTO fixed_assets (
                        id, entity_id, asset_no, asset_code, category, sub_category, description,
                        location, cost_centre_name, person_in_charge, supplier_name, invoice_number,
                        invoice_date, cost, gst, total_value, capitalisation_date, purchase_date,
                        useful_life, useful_life_months, residual_value, depreciation_rate, status,
                        gst_claimed, depreciation_method, attachments, created_at, updated_at
                    )
                    VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS date), ?, ?, ?, CAST(? AS date), CAST(? AS date), ?, ?, ?, ?, ?, ?, ?, '[]'::jsonb, NOW(), NOW())
                    RETURNING *
                    """,
                    UUID.randomUUID().toString(),
                    normalizedEntityId,
                    values.get("assetNo"),
                    values.get("assetCode"),
                    values.get("category"),
                    values.get("subCategory"),
                    values.get("description"),
                    values.get("location"),
                    values.get("costCentreName"),
                    values.get("person"),
                    values.get("supplier"),
                    values.get("invoiceNo"),
                    nullableDate(values.get("invoiceDate")),
                    values.get("cost"),
                    values.get("gst"),
                    values.get("totalValue"),
                    nullableDate(values.get("capitalisationDate")),
                    nullableDate(values.get("purchaseDate")),
                    values.get("usefulLife"),
                    intValue(values.get("usefulLife")) * 12,
                    values.get("residualValue"),
                    values.get("depreciationRate"),
                    values.get("status"),
                    booleanValue(values.get("gst_claimed")),
                    clean(values.get("depreciation_method")).isBlank() ? "SLM" : values.get("depreciation_method")
            );
            return Map.of("message", "Asset added successfully", "data", fixedAssetPayload(requireRow(rows, "Asset could not be created.")));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateFixedAsset(Authentication authentication, Long workspaceHint, String entityId, String assetId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> current = requireRow(queryById("fixed_assets", normalizedEntityId, assetId), "Asset not found");
        Map<String, Object> values = fixedAssetPayload(current);
        values.putAll(fixedAssetValues(payload));
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE fixed_assets
                    SET asset_no = ?, asset_code = ?, category = ?, sub_category = ?, description = ?,
                        location = ?, cost_centre_name = ?, person_in_charge = ?, supplier_name = ?,
                        invoice_number = ?, invoice_date = CAST(? AS date), cost = ?, gst = ?, total_value = ?,
                        capitalisation_date = CAST(? AS date), purchase_date = CAST(? AS date), useful_life = ?,
                        useful_life_months = ?, residual_value = ?, depreciation_rate = ?, status = ?,
                        gst_claimed = ?, depreciation_method = ?, updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                    RETURNING *
                    """,
                    values.get("assetNo"),
                    values.get("assetCode"),
                    values.get("category"),
                    values.get("subCategory"),
                    values.get("description"),
                    values.get("location"),
                    values.get("costCentreName"),
                    values.get("person"),
                    values.get("supplier"),
                    values.get("invoiceNo"),
                    nullableDate(values.get("invoiceDate")),
                    values.get("cost"),
                    values.get("gst"),
                    values.get("totalValue"),
                    nullableDate(values.get("capitalisationDate")),
                    nullableDate(values.get("purchaseDate")),
                    values.get("usefulLife"),
                    intValue(values.get("usefulLife")) * 12,
                    values.get("residualValue"),
                    values.get("depreciationRate"),
                    values.get("status"),
                    booleanValue(values.get("gst_claimed")),
                    clean(values.get("depreciation_method")).isBlank() ? "SLM" : values.get("depreciation_method"),
                    assetId,
                    normalizedEntityId
            );
            return Map.of("success", true, "data", fixedAssetPayload(requireRow(rows, "Asset not found")));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteFixedAsset(Authentication authentication, Long workspaceHint, String entityId, String assetId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            int count = jdbc().update("DELETE FROM fixed_assets WHERE id = CAST(? AS uuid) AND entity_id = CAST(? AS uuid)", assetId, normalizedEntityId);
            if (count == 0) {
                return Map.of("success", false, "message", "Asset not found");
            }
            return Map.of("success", true, "message", "Asset deleted");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> addFixedAssetAttachment(Authentication authentication, Long workspaceHint, String entityId, String assetId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> current = requireRow(queryById("fixed_assets", normalizedEntityId, assetId), "Asset not found");
        List<Object> attachments = jsonList(current.get("attachments"));
        attachments.add(attachmentPayload(payload));
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE fixed_assets
                    SET attachments = CAST(? AS jsonb), updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                    RETURNING *
                    """,
                    writeJson(attachments),
                    assetId,
                    normalizedEntityId
            );
            return Map.of("success", true, "data", fixedAssetPayload(requireRow(rows, "Asset not found")));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> fixedAssetsExport(Authentication authentication, Long workspaceHint, String entityId) {
        List<Map<String, Object>> rows = listFixedAssets(authentication, workspaceHint, entityId);
        return Map.of("rows", rows, "columns", fixedAssetColumns());
    }

    public Map<String, Object> fixedAssetsTemplate() {
        return Map.of("columns", fixedAssetColumns(), "rows", List.of());
    }

    public Map<String, Object> fixedAssetDepreciation(Authentication authentication, Long workspaceHint, String entityId, String assetCode) {
        requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT *
                    FROM fixed_assets
                    WHERE entity_id = CAST(? AS uuid)
                      AND lower(coalesce(asset_code, '')) = lower(?)
                    LIMIT 1
                    """,
                    entityId,
                    assetCode
            );
            if (rows.isEmpty()) {
                throw new ApiException(HttpStatus.NOT_FOUND, Map.of("success", false, "message", "Asset not found"));
            }
            Map<String, Object> asset = fixedAssetPayload(rows.getFirst());
            return Map.of("success", true, "asset", asset, "schedule", List.of());
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> fixedAssetDepreciationSchedule(Authentication authentication, Long workspaceHint, String entityId) {
        return Map.of("success", true, "rows", listFixedAssets(authentication, workspaceHint, entityId));
    }

    public Map<String, Object> fixedAssetMonthlyFar(Authentication authentication, Long workspaceHint, String entityId, Integer month, Integer year) {
        if (month == null || month < 1 || month > 12 || year == null || year < 1900) {
            throw new ApiException(HttpStatus.BAD_REQUEST, Map.of("success", false, "message", "Valid month (1-12) and year are required."));
        }
        return Map.of("success", true, "month", month, "year", year, "rows", listFixedAssets(authentication, workspaceHint, entityId));
    }

    public Map<String, Object> fixedAssetScheduleIII(Authentication authentication, Long workspaceHint, String entityId) {
        return Map.of("success", true, "rows", listFixedAssets(authentication, workspaceHint, entityId));
    }

    public Map<String, Object> fixedAssetTrackerStatus(Authentication authentication, Long workspaceHint, String entityId) {
        return Map.of("success", true, "rows", listFixedAssets(authentication, workspaceHint, entityId));
    }

    public Map<String, Object> updateFixedAssetTrackerStatus(Authentication authentication, Long workspaceHint, String entityId, String assetId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> current = requireRow(queryById("fixed_assets", normalizedEntityId, assetId), "Asset not found");
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    UPDATE fixed_assets
                    SET status = ?, asset_condition = ?, location = ?, assigned_to = ?, notes = ?, updated_at = NOW()
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                    RETURNING *
                    """,
                    blankToCurrent(payload, current, "status", "status"),
                    blankToCurrent(payload, current, "asset_condition", "assetCondition"),
                    blankToCurrent(payload, current, "location", "location"),
                    blankToCurrent(payload, current, "assigned_to", "assignedTo"),
                    blankToCurrent(payload, current, "notes", "notes"),
                    assetId,
                    normalizedEntityId
            );
            return Map.of("success", true, "data", fixedAssetPayload(requireRow(rows, "Asset not found")));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> fixedAssetTrackerHistory(Authentication authentication, Long workspaceHint, String entityId, String assetId) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT *
                    FROM fixed_asset_status_history
                    WHERE entity_id = CAST(? AS uuid)
                      AND asset_id = CAST(? AS uuid)
                    ORDER BY updated_at DESC, created_at DESC
                    """,
                    normalizedEntityId,
                    assetId
            );
            return Map.of("success", true, "rows", rows);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public List<Map<String, Object>> listMaster(Authentication authentication, Long workspaceHint, String entityId, FixedAssetMaster master) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            return jdbc().queryForList("SELECT * FROM " + master.table() + " WHERE entity_id = CAST(? AS uuid) ORDER BY created_at DESC", normalizedEntityId)
                    .stream().map(row -> masterPayload(master, row)).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createMaster(Authentication authentication, Long workspaceHint, String entityId, FixedAssetMaster master, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        String id = UUID.randomUUID().toString();
        try {
            List<Map<String, Object>> rows = switch (master) {
                case USEFUL_LIFE -> jdbc().queryForList(
                        "INSERT INTO fixed_asset_useful_life_master (id, entity_id, name, useful_life_years, depreciation_rate, created_at, updated_at) VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, ?, ?, NOW(), NOW()) RETURNING *",
                        id, normalizedEntityId, clean(first(payload, "name", "assetClass", "category", "itemName")), intValue(first(payload, "usefulLife", "useful_life_years")), number(first(payload, "depreciationRate", "depreciation_rate"))
                );
                case GROUPS -> {
                    String classId = resolveFixedAssetClass(normalizedEntityId, clean(first(payload, "classId", "class_id", "className", "assetClass")));
                    yield jdbc().queryForList(
                            "INSERT INTO fixed_asset_group_master (id, entity_id, class_id, group_name, status, created_at, updated_at) VALUES (CAST(? AS uuid), CAST(? AS uuid), CAST(? AS uuid), ?, ?, NOW(), NOW()) RETURNING *",
                            id, normalizedEntityId, classId, clean(first(payload, "groupName", "name", "className")), defaultStatus(payload)
                    );
                }
                case ITEMS -> jdbc().queryForList(
                        """
                        INSERT INTO fixed_asset_schedule_master (
                            id, entity_id, asset_category, asset_sub_category, schedule_iii_name,
                            useful_life_years, default_residual_percent, depreciation_rate, depreciation_method,
                            created_at, updated_at
                        )
                        VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
                        RETURNING *
                        """,
                        id,
                        normalizedEntityId,
                        clean(first(payload, "assetCategory", "category", "groupName", "itemName")),
                        clean(first(payload, "assetSubCategory", "subCategory", "itemName", "name")),
                        clean(first(payload, "scheduleIIIName", "schedule_iii_name", "itemName", "name")),
                        Math.max(1, intValue(first(payload, "usefulLife", "useful_life_years"))),
                        number(first(payload, "defaultResidualPercent", "default_residual_percent")),
                        number(first(payload, "depreciationRate", "depreciation_rate")),
                        clean(first(payload, "depreciationMethod", "depreciation_method")).isBlank() ? "SLM" : clean(first(payload, "depreciationMethod", "depreciation_method"))
                );
                case VENDORS -> jdbc().queryForList(
                        "INSERT INTO fixed_asset_vendor_master (id, entity_id, vendor_code, vendor_name, created_at, updated_at) VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, ?, NOW(), NOW()) RETURNING *",
                        id, normalizedEntityId, clean(first(payload, "vendorCode", "vendor_code")), clean(first(payload, "vendorName", "vendor_name"))
                );
                case LOCATIONS -> jdbc().queryForList(
                        "INSERT INTO fixed_asset_location_master (id, entity_id, location_name, created_at, updated_at) VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, NOW(), NOW()) RETURNING *",
                        id, normalizedEntityId, clean(first(payload, "locationName", "location_name", "name"))
                );
                case COST_CENTRES -> jdbc().queryForList(
                        "INSERT INTO fixed_asset_cost_centre_master (id, entity_id, cost_centre_name, created_at, updated_at) VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, NOW(), NOW()) RETURNING *",
                        id, normalizedEntityId, clean(first(payload, "costCentreName", "cost_centre_name", "name"))
                );
            };
            return Map.of("message", master.createdMessage(), "data", masterPayload(master, requireRow(rows, "Master record could not be created.")));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateMaster(Authentication authentication, Long workspaceHint, String entityId, FixedAssetMaster master, String id, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        Map<String, Object> current = requireRow(queryById(master.table(), normalizedEntityId, id), master.notFoundMessage());
        Map<String, Object> merged = new LinkedHashMap<>(masterPayload(master, current));
        if (payload != null) {
            merged.putAll(payload);
        }
        deleteMaster(authentication, workspaceHint, entityId, master, id);
        Map<String, Object> created = createMaster(authentication, workspaceHint, entityId, master, merged);
        return Map.of("success", true, "data", created.get("data"));
    }

    public Map<String, Object> deleteMaster(Authentication authentication, Long workspaceHint, String entityId, FixedAssetMaster master, String id) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        try {
            int count = jdbc().update("DELETE FROM " + master.table() + " WHERE id = CAST(? AS uuid) AND entity_id = CAST(? AS uuid)", id, normalizedEntityId);
            if (count == 0) {
                throw new ApiException(HttpStatus.NOT_FOUND, Map.of("success", false, "message", master.notFoundMessage()));
            }
            return Map.of("success", true);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> importFixedAssets(Authentication authentication, Long workspaceHint, String entityId, Map<String, Object> payload) {
        String normalizedEntityId = requireTrackerEntityAccess(authentication, workspaceHint, entityId);
        int inserted = 0;
        int skipped = 0;
        for (Object row : rowsFromPayload(payload)) {
            if (!(row instanceof Map<?, ?> map)) {
                skipped++;
                continue;
            }
            Map<String, Object> data = new LinkedHashMap<>();
            map.forEach((key, value) -> data.put(String.valueOf(key), value));
            if (clean(first(data, "assetCode", "asset_code", "assetNo", "asset_no")).isBlank()) {
                skipped++;
                continue;
            }
            createFixedAsset(authentication, workspaceHint, normalizedEntityId, data);
            inserted++;
        }
        return Map.of("success", true, "inserted", inserted, "updated", 0, "skipped", skipped);
    }

    private String resolveFixedAssetClass(String entityId, String classValue) {
        String value = clean(classValue).isBlank() ? "General" : clean(classValue);
        try {
            try {
                return UUID.fromString(value).toString();
            } catch (IllegalArgumentException ignored) {
                List<Map<String, Object>> existing = jdbc().queryForList(
                        "SELECT id FROM fixed_asset_class_master WHERE entity_id = CAST(? AS uuid) AND lower(class_name) = lower(?) LIMIT 1",
                        entityId,
                        value
                );
                if (!existing.isEmpty()) {
                    return text(existing.getFirst().get("id"));
                }
                List<Map<String, Object>> created = jdbc().queryForList(
                        "INSERT INTO fixed_asset_class_master (id, entity_id, class_name, created_at, updated_at) VALUES (CAST(? AS uuid), CAST(? AS uuid), ?, NOW(), NOW()) RETURNING id",
                        UUID.randomUUID().toString(),
                        entityId,
                        value
                );
                return text(requireRow(created, "Class of assets could not be created").get("id"));
            }
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private long licenseId(Authentication authentication, Long workspaceHint) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        if (workspaceHint != null && workspaceHint > 0) {
            return workspaceHint;
        }
        if (user.licenseId() != null && user.licenseId() > 0) {
            return user.licenseId();
        }
        if (user.workspaceId() != null && user.workspaceId() > 0) {
            return user.workspaceId();
        }
        return corePlatformService.currentWorkspaceId(authentication, workspaceHint);
    }

    private String requireTrackerEntityAccess(Authentication authentication, Long workspaceHint, String entityId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        if (!hasEffectiveTrackerModule(user)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You do not have access to this module.");
        }
        long licenseId = licenseId(authentication, workspaceHint);
        String normalized = requireUuid(entityId, "entity_id");
        Map<String, Object> row = entityRow(licenseId, normalized);
        if (!moduleScopeAllowsTrackerEntity(moduleEntityScope(user, "tracker"), row)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You do not have permission to access this tracker entity.");
        }
        return normalized;
    }

    private Map<String, Object> entityRow(long licenseId, String entityId) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT te.*, c.group_id AS platform_group_id
                    FROM tracker_entities te
                    LEFT JOIN companies c ON c.id = te.platform_company_id
                    WHERE te.id = CAST(? AS uuid)
                      AND te.license_id = ?
                    LIMIT 1
                    """,
                    entityId,
                    licenseId
            );
            return requireRow(rows, "Entity not found");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> rentSummary(String entityId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT COUNT(*)::int AS records,
                       0::int AS pending,
                       COALESCE(SUM(rent_per_month), 0) AS value
                FROM tracker_rents
                WHERE entity_id = CAST(? AS uuid)
                """,
                entityId
        );
        return summaryPayload(rows.getFirst());
    }

    private Map<String, Object> moduleSummary(String entityId, String moduleKey) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT COUNT(*)::int AS records,
                       0::int AS pending,
                       COALESCE(SUM(amount), 0) AS value
                FROM tracker_module_records
                WHERE entity_id = CAST(? AS uuid)
                  AND module_key = ?
                """,
                entityId,
                moduleKey
        );
        return summaryPayload(rows.getFirst());
    }

    private Map<String, Object> summaryPayload(Map<String, Object> row) {
        return Map.of("records", intValue(row.get("records")), "pending", intValue(row.get("pending")), "amount", numeric(number(row.get("value"))));
    }

    private List<Map<String, Object>> rentActivity(String entityId) {
        return jdbc().queryForList(
                """
                SELECT updated_at AS activity_time,
                       'rent' AS module_type,
                       'Rent record created' AS action,
                       party_name AS title
                FROM tracker_rents
                WHERE entity_id = CAST(? AS uuid)
                ORDER BY updated_at DESC
                LIMIT 10
                """,
                entityId
        ).stream().map(this::isoPayload).toList();
    }

    private List<Map<String, Object>> moduleActivity(String entityId, String moduleKey, String label) {
        return jdbc().queryForList(
                """
                SELECT updated_at AS activity_time,
                       module_key AS module_type,
                       ? AS action,
                       import_key AS title
                FROM tracker_module_records
                WHERE entity_id = CAST(? AS uuid)
                  AND module_key = ?
                ORDER BY updated_at DESC
                LIMIT 10
                """,
                label + " record created",
                entityId,
                moduleKey
        ).stream().map(this::isoPayload).toList();
    }

    private List<Map<String, Object>> queryById(String table, String entityId, String id) {
        try {
            return jdbc().queryForList("SELECT * FROM " + table + " WHERE id = CAST(? AS uuid) AND entity_id = CAST(? AS uuid) LIMIT 1", id, entityId);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private List<Map<String, Object>> queryModuleRecord(String entityId, String moduleKey, String recordId) {
        try {
            return jdbc().queryForList(
                    """
                    SELECT *
                    FROM tracker_module_records
                    WHERE id = CAST(? AS uuid)
                      AND entity_id = CAST(? AS uuid)
                      AND module_key = ?
                    LIMIT 1
                    """,
                    recordId,
                    entityId,
                    moduleKey
            );
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> entityPayload(Map<String, Object> row) {
        return ordered(
                "id", text(row.get("id")),
                "license_id", intValue(row.get("license_id")),
                "platform_company_id", asLong(row.get("platform_company_id")),
                "entity_name", row.get("entity_name"),
                "entity_code", defaultString(row.get("entity_code")),
                "financial_year", defaultString(row.get("financial_year")),
                "status", defaultString(row.getOrDefault("status", "active")),
                "created_by", row.get("created_by"),
                "created_at", iso(row.get("created_at")),
                "updated_at", iso(row.get("updated_at"))
        );
    }

    private Map<String, Object> rentPayload(Map<String, Object> row) {
        Map<String, Object> payload = ordered(
                "id", text(row.get("id")),
                "entity_id", text(row.get("entity_id")),
                "partyName", defaultString(row.get("party_name")),
                "address", defaultString(row.get("address")),
                "location", defaultString(row.get("location")),
                "agreementDate", dateString(row.get("agreement_date")),
                "startDate", dateString(row.get("start_date")),
                "endDate", dateString(row.get("end_date")),
                "deposit", numeric(number(row.get("deposit"))),
                "rentPerMonth", numeric(number(row.get("rent_per_month"))),
                "incrementPercent", numeric(number(row.get("increment_percent"))),
                "attachments", jsonList(row.get("attachments")),
                "createdAt", iso(row.get("created_at")),
                "updatedAt", iso(row.get("updated_at"))
        );
        payload.put("renewalStatus", "Renewal Pending");
        payload.put("totalRentAmount", numeric(number(row.get("rent_per_month"))));
        return payload;
    }

    private Map<String, Object> moduleRecordPayload(Map<String, Object> row) {
        Map<String, Object> data = jsonMap(row.get("data"));
        Map<String, Object> payload = new LinkedHashMap<>(data);
        payload.put("id", text(row.get("id")));
        payload.put("entity_id", text(row.get("entity_id")));
        payload.put("module_key", row.get("module_key"));
        payload.put("import_key", row.get("import_key"));
        payload.put("start_date", dateString(row.get("start_date")));
        payload.put("end_date", dateString(row.get("end_date")));
        payload.put("amount", numeric(number(row.get("amount"))));
        payload.put("data", data);
        payload.put("row_data", jsonMap(row.get("row_data")));
        payload.put("attachments", jsonList(row.get("attachments")));
        payload.put("created_at", iso(row.get("created_at")));
        payload.put("updated_at", iso(row.get("updated_at")));
        return payload;
    }

    private Map<String, Object> uploadBatchPayload(Map<String, Object> row) {
        return ordered(
                "id", text(row.get("id")),
                "entity_id", text(row.get("entity_id")),
                "module_key", row.get("module_key"),
                "file_name", defaultString(row.get("file_name")),
                "file_type", defaultString(row.get("file_type")),
                "file_size", longValue(row.get("file_size")),
                "module_name", defaultString(row.get("module_name")),
                "uploaded_by", defaultString(row.get("uploaded_by")),
                "total_rows", intValue(row.get("total_rows")),
                "success_rows", intValue(row.get("success_rows")),
                "failed_rows", intValue(row.get("failed_rows")),
                "duplicate_rows", intValue(row.get("duplicate_rows")),
                "skipped_rows", intValue(row.get("skipped_rows")),
                "status", defaultString(row.get("status")),
                "error_summary", defaultString(row.get("error_summary")),
                "validation_status", defaultString(row.get("validation_status")),
                "created_at", iso(row.get("created_at")),
                "completed_at", iso(row.get("completed_at")),
                "source_rows", jsonList(row.get("source_rows")),
                "failed_row_details", jsonList(row.get("failed_row_details")),
                "result_summary", jsonMap(row.get("result_summary"))
        );
    }

    private Map<String, Object> fixedAssetPayload(Map<String, Object> row) {
        return ordered(
                "id", text(row.get("id")),
                "entity_id", text(row.get("entity_id")),
                "assetNo", defaultString(row.get("asset_no")),
                "assetCode", defaultString(row.get("asset_code")),
                "category", defaultString(row.get("category")),
                "subCategory", defaultString(row.get("sub_category")),
                "scheduleIIIName", defaultString(row.get("schedule_iii_name")),
                "description", defaultString(row.get("description")),
                "location", defaultString(row.get("location")),
                "costCentreName", defaultString(row.get("cost_centre_name")),
                "person", defaultString(row.get("person_in_charge")),
                "supplier", defaultString(row.get("supplier_name")),
                "invoiceNo", defaultString(row.get("invoice_number")),
                "invoiceDate", dateString(row.get("invoice_date")),
                "cost", numeric(number(row.get("cost"))),
                "gst", numeric(number(row.get("gst"))),
                "totalValue", numeric(number(row.get("total_value"))),
                "capitalisationDate", dateString(row.get("capitalisation_date")),
                "purchaseDate", dateString(row.get("purchase_date")),
                "usefulLife", intValue(row.get("useful_life")),
                "residualValue", numeric(number(row.get("residual_value"))),
                "depreciationRate", defaultString(row.get("depreciation_rate")),
                "status", defaultString(row.get("status")),
                "gst_claimed", booleanValue(row.get("gst_claimed")),
                "depreciation_method", defaultString(row.get("depreciation_method")),
                "assetCondition", defaultString(row.get("asset_condition")),
                "assignedTo", defaultString(row.get("assigned_to")),
                "notes", defaultString(row.get("notes")),
                "attachments", jsonList(row.get("attachments")),
                "createdAt", iso(row.get("created_at")),
                "updatedAt", iso(row.get("updated_at"))
        );
    }

    private Map<String, Object> masterPayload(FixedAssetMaster master, Map<String, Object> row) {
        return switch (master) {
            case USEFUL_LIFE -> ordered(
                    "id", text(row.get("id")),
                    "name", defaultString(row.get("name")),
                    "usefulLife", intValue(row.get("useful_life_years")),
                    "depreciationRate", numeric(number(row.get("depreciation_rate")))
            );
            case GROUPS -> ordered(
                    "id", text(row.get("id")),
                    "groupName", defaultString(row.get("group_name")),
                    "classId", defaultString(row.get("class_id")),
                    "status", defaultString(row.get("status"))
            );
            case ITEMS -> ordered(
                    "id", text(row.get("id")),
                    "assetCategory", defaultString(row.get("asset_category")),
                    "assetSubCategory", defaultString(row.get("asset_sub_category")),
                    "scheduleIIIName", defaultString(row.get("schedule_iii_name")),
                    "usefulLife", intValue(row.get("useful_life_years")),
                    "defaultResidualPercent", numeric(number(row.get("default_residual_percent"))),
                    "depreciationRate", numeric(number(row.get("depreciation_rate"))),
                    "depreciationMethod", defaultString(row.get("depreciation_method")),
                    "itemName", defaultString(row.get("asset_sub_category"))
            );
            case VENDORS -> ordered(
                    "id", text(row.get("id")),
                    "vendorCode", defaultString(row.get("vendor_code")),
                    "vendorName", defaultString(row.get("vendor_name"))
            );
            case LOCATIONS -> ordered(
                    "id", text(row.get("id")),
                    "locationName", defaultString(row.get("location_name"))
            );
            case COST_CENTRES -> ordered(
                    "id", text(row.get("id")),
                    "costCentreName", defaultString(row.get("cost_centre_name"))
            );
        };
    }

    private Map<String, Object> rentValues(Map<String, Object> payload, boolean partial) {
        Map<String, Object> source = payload == null ? Map.of() : payload;
        if (!partial) {
            List<String> required = List.of("partyName", "address", "location", "agreementDate", "startDate", "endDate", "deposit", "rentPerMonth", "incrementPercent");
            List<String> missing = required.stream().filter(key -> !source.containsKey(key) || clean(source.get(key)).isBlank()).toList();
            if (!missing.isEmpty()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Missing required fields: " + String.join(", ", missing));
            }
        }
        Map<String, Object> values = new LinkedHashMap<>();
        putIfPresent(values, source, "partyName", "partyName");
        putIfPresent(values, source, "address", "address");
        putIfPresent(values, source, "location", "location");
        putIfPresent(values, source, "agreementDate", "agreementDate");
        putIfPresent(values, source, "startDate", "startDate");
        putIfPresent(values, source, "endDate", "endDate");
        putIfPresent(values, source, "deposit", "deposit");
        putIfPresent(values, source, "rentPerMonth", "rentPerMonth");
        putIfPresent(values, source, "incrementPercent", "incrementPercent");
        return values;
    }

    private Map<String, Object> fixedAssetValues(Map<String, Object> payload) {
        Map<String, Object> source = payload == null ? Map.of() : payload;
        Map<String, Object> values = new LinkedHashMap<>();
        values.put("assetNo", first(source, "assetNo", "asset_no"));
        values.put("assetCode", first(source, "assetCode", "asset_code"));
        values.put("category", first(source, "category"));
        values.put("subCategory", first(source, "subCategory", "sub_category"));
        values.put("description", first(source, "description"));
        values.put("location", first(source, "location"));
        values.put("costCentreName", first(source, "costCentreName", "cost_centre_name"));
        values.put("person", first(source, "person", "personInCharge", "person_in_charge"));
        values.put("supplier", first(source, "supplier", "supplierName", "supplier_name"));
        values.put("invoiceNo", first(source, "invoiceNo", "invoice_number"));
        values.put("invoiceDate", first(source, "invoiceDate", "invoice_date"));
        values.put("cost", number(first(source, "cost")));
        values.put("gst", number(first(source, "gst")));
        values.put("totalValue", number(first(source, "totalValue", "total_value")));
        values.put("capitalisationDate", first(source, "capitalisationDate", "capitalisation_date"));
        values.put("purchaseDate", first(source, "purchaseDate", "purchase_date", "capitalisationDate"));
        values.put("usefulLife", intValue(first(source, "usefulLife", "useful_life")));
        values.put("residualValue", number(first(source, "residualValue", "residual_value")));
        values.put("depreciationRate", number(first(source, "depreciationRate", "depreciation_rate")));
        values.put("status", clean(first(source, "status")).isBlank() ? "Active" : first(source, "status"));
        values.put("gst_claimed", booleanValue(first(source, "gst_claimed", "gstClaimed")));
        values.put("depreciation_method", clean(first(source, "depreciation_method", "depreciationMethod")).isBlank() ? "SLM" : first(source, "depreciation_method", "depreciationMethod"));
        return values;
    }

    private List<String> fixedAssetColumns() {
        return List.of("Asset No", "Asset Code", "Asset Category per CA 2013", "Asset Sub Category", "Detailed description", "Location", "Supplier name", "Invoice number", "Cost", "GST", "Total invoice value");
    }

    private void requireEntityManager(AuthenticatedUser user) {
        if (!user.isMasterAdmin() && !"ADMIN".equalsIgnoreCase(user.role()) && !"LICENSE_OWNER".equalsIgnoreCase(user.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only license owner/admin can manage entities");
        }
    }

    private String requireGenericModule(String moduleKey) {
        String normalized = normalizeModule(moduleKey);
        if (!GENERIC_MODULE_KEYS.contains(normalized)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }
        return normalized;
    }

    private String normalizeModule(String moduleKey) {
        return clean(moduleKey).toLowerCase(Locale.ROOT).replace("_", "-");
    }

    private String requireUuid(String value, String field) {
        String normalized = clean(value);
        if (normalized.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, field + " is required");
        }
        try {
            return UUID.fromString(normalized).toString();
        } catch (IllegalArgumentException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, field + " must be a valid UUID");
        }
    }

    private Map<String, Object> requireRow(List<Map<String, Object>> rows, Object detail) {
        if (rows == null || rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, detail);
        }
        return rows.getFirst();
    }

    private Object valueOrCurrent(Map<String, Object> payload, Map<String, Object> current, String snakeKey, String camelKey) {
        if (payload != null) {
            Object value = first(payload, snakeKey, camelKey);
            if (value != null && !clean(value).isBlank()) {
                return value;
            }
        }
        return current.get(snakeKey);
    }

    private Object blankToCurrent(Map<String, Object> payload, Map<String, Object> current, String snakeKey, String camelKey) {
        Object value = first(payload, snakeKey, camelKey);
        return value == null || clean(value).isBlank() ? current.get(snakeKey) : value;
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

    private void putIfPresent(Map<String, Object> values, Map<String, Object> source, String outKey, String sourceKey) {
        if (source.containsKey(sourceKey)) {
            Object value = source.get(sourceKey);
            if (sourceKey.toLowerCase(Locale.ROOT).contains("date")) {
                value = nullableDate(value);
            } else if (Set.of("deposit", "rentPerMonth", "incrementPercent").contains(sourceKey)) {
                value = number(value);
            }
            values.put(outKey, value);
        }
    }

    private String importKey(String moduleKey, Map<String, Object> data) {
        String candidate = switch (moduleKey) {
            case "insurance" -> clean(first(data, "policyNumber"));
            case "prepaid-expenses" -> clean(first(data, "invoiceNumber")) + "|" + clean(first(data, "partyName"));
            case "loans" -> clean(first(data, "loanAccountNumber"));
            case "investments" -> clean(first(data, "investmentParticulars")) + "|" + clean(first(data, "startDate"));
            case "deposits" -> clean(first(data, "partyName")) + "|" + clean(first(data, "startDate"));
            case "share-capital" -> clean(first(data, "shareholderName")) + "|" + clean(first(data, "dateOfTransaction"));
            case "provisions" -> clean(first(data, "provisionName")) + "|" + clean(first(data, "typeOfProvision"));
            default -> "";
        };
        return candidate.isBlank() ? UUID.randomUUID().toString() : candidate.toLowerCase(Locale.ROOT);
    }

    private double amount(String moduleKey, Map<String, Object> data) {
        return switch (moduleKey) {
            case "insurance" -> number(first(data, "premium"));
            case "prepaid-expenses" -> number(first(data, "amount"));
            case "loans" -> number(first(data, "closingBalance", "initialAmountTaken"));
            case "investments" -> number(first(data, "valueOfInvestment"));
            case "deposits" -> number(first(data, "depositAmount"));
            case "share-capital" -> number(first(data, "totalValueOfShares"));
            case "provisions" -> number(first(data, "amount"));
            default -> 0D;
        };
    }

    private List<Object> rowsFromPayload(Map<String, Object> payload) {
        Object rows = first(payload, "rows", "data", "records");
        if (rows instanceof List<?> list) {
            return new ArrayList<>(list);
        }
        return List.of();
    }

    private Map<String, Object> attachmentPayload(Map<String, Object> payload) {
        Map<String, Object> attachment = new LinkedHashMap<>();
        attachment.put("id", UUID.randomUUID().toString());
        attachment.put("filename", clean(first(payload, "filename", "fileName", "name")));
        attachment.put("file_url", clean(first(payload, "fileUrl", "file_url", "url")));
        return attachment;
    }

    private Map<String, Object> isoPayload(Map<String, Object> row) {
        Map<String, Object> payload = new LinkedHashMap<>();
        row.forEach((key, value) -> payload.put(key, key.endsWith("_time") || key.endsWith("_at") ? iso(value) : value));
        return payload;
    }

    private Map<String, Object> ordered(Object... pairs) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int index = 0; index < pairs.length; index += 2) {
            map.put(String.valueOf(pairs[index]), pairs[index + 1]);
        }
        return map;
    }

    private Map<String, Object> jsonMap(Object value) {
        if (value instanceof Map<?, ?> source) {
            Map<String, Object> map = new LinkedHashMap<>();
            source.forEach((key, item) -> map.put(String.valueOf(key), item));
            return map;
        }
        String raw = jsonText(value);
        if (raw.isBlank()) {
            return new LinkedHashMap<>();
        }
        try {
            return objectMapper.readValue(raw, JSON_MAP);
        } catch (JsonProcessingException exc) {
            return new LinkedHashMap<>();
        }
    }

    private List<Object> jsonList(Object value) {
        if (value instanceof List<?> source) {
            return new ArrayList<>(source);
        }
        String raw = jsonText(value);
        if (raw.isBlank()) {
            return new ArrayList<>();
        }
        try {
            return objectMapper.readValue(raw, JSON_LIST);
        } catch (JsonProcessingException exc) {
            return new ArrayList<>();
        }
    }

    private String jsonText(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload");
        }
    }

    private void ensureTrackerEntitiesForCompanies(long licenseId, long createdBy) {
        try {
            List<Map<String, Object>> companies = jdbc().queryForList(
                    """
                    SELECT c.id, c.display_name, c.entity_code
                    FROM companies c
                    WHERE c.workspace_id = ?
                      AND COALESCE(c.is_active, TRUE) IS TRUE
                      AND NOT EXISTS (
                          SELECT 1
                          FROM tracker_entities te
                          WHERE te.license_id = ?
                            AND te.platform_company_id = c.id
                      )
                    ORDER BY c.id ASC
                    """,
                    licenseId,
                    licenseId
            );
            for (Map<String, Object> company : companies) {
                jdbc().update(
                        """
                        INSERT INTO tracker_entities (
                            id, license_id, platform_company_id, entity_name, entity_code,
                            financial_year, status, created_by, created_at, updated_at
                        )
                        VALUES (CAST(? AS uuid), ?, ?, ?, ?, '', 'active', ?, NOW(), NOW())
                        """,
                        UUID.randomUUID().toString(),
                        licenseId,
                        asLong(company.get("id")),
                        clean(company.get("display_name")),
                        clean(company.get("entity_code")),
                        createdBy
                );
            }
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private boolean hasEffectiveTrackerModule(AuthenticatedUser user) {
        if (user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role())) {
            return true;
        }
        for (String moduleKey : user.effectiveFeatures()) {
            if ("tracker".equals(accessKey(moduleKey))) {
                return true;
            }
        }
        Map<String, Object> effectiveAccess = jsonMap(user.effectiveAccess());
        for (Object moduleKey : jsonList(effectiveAccess.get("modules"))) {
            if ("tracker".equals(accessKey(moduleKey))) {
                return true;
            }
        }
        return false;
    }

    private ModuleEntityScope moduleEntityScope(AuthenticatedUser user, String moduleKey) {
        if (user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role())) {
            return ModuleEntityScope.unrestricted();
        }
        Map<String, Object> entitiesByModule = jsonMap(jsonMap(user.effectiveAccess()).get("entities"));
        String normalizedModuleKey = accessKey(moduleKey);
        for (Map.Entry<String, Object> entry : entitiesByModule.entrySet()) {
            if (!normalizedModuleKey.equals(accessKey(entry.getKey()))) {
                continue;
            }
            java.util.LinkedHashSet<String> keys = new java.util.LinkedHashSet<>();
            for (Object item : jsonList(entry.getValue())) {
                String key = accessKey(item);
                if (!key.isBlank()) {
                    keys.add(key);
                }
            }
            return keys.isEmpty() ? ModuleEntityScope.unrestricted() : new ModuleEntityScope(keys);
        }
        return ModuleEntityScope.unrestricted();
    }

    private boolean moduleScopeAllowsTrackerEntity(ModuleEntityScope scope, Map<String, Object> row) {
        if (scope.isUnrestricted()) {
            return true;
        }
        Set<String> keys = scope.entityKeys();
        Long platformCompanyId = asLong(row.get("platform_company_id"));
        if (platformCompanyId != null && (keys.contains(accessKey(platformCompanyId)) || keys.contains("entity_" + platformCompanyId) || keys.contains("company_" + platformCompanyId))) {
            return true;
        }
        return keys.contains(accessKey(row.get("id")))
                || keys.contains(accessKey(row.get("entity_code")))
                || keys.contains(accessKey(row.get("entity_name")));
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

    private String defaultStatus(Map<String, Object> payload) {
        String status = clean(first(payload, "status"));
        return status.isBlank() ? "Active" : status;
    }

    private Object nullableDate(Object value) {
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        if (text.matches("\\d{4}-\\d{2}-\\d{2}")) {
            return text;
        }
        if (text.matches("\\d{2}[-/]\\d{2}[-/]\\d{4}")) {
            String separator = text.contains("/") ? "/" : "-";
            String[] parts = text.split(separator);
            return parts[2] + "-" + parts[1] + "-" + parts[0];
        }
        return text;
    }

    private String dateString(Object value) {
        if (value == null) {
            return "";
        }
        if (value instanceof Date date) {
            return date.toLocalDate().toString();
        }
        if (value instanceof java.util.Date date) {
            return new Date(date.getTime()).toLocalDate().toString();
        }
        return String.valueOf(value).length() >= 10 ? String.valueOf(value).substring(0, 10) : String.valueOf(value);
    }

    private String iso(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Timestamp timestamp) {
            return timestamp.toInstant().toString();
        }
        if (value instanceof OffsetDateTime offsetDateTime) {
            return offsetDateTime.toInstant().toString();
        }
        if (value instanceof Instant instant) {
            return instant.toString();
        }
        if (value instanceof LocalDate date) {
            return date.atStartOfDay().atOffset(ZoneOffset.UTC).toInstant().toString();
        }
        return String.valueOf(value);
    }

    private String defaultString(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private String text(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private String clean(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    private String accessKey(Object value) {
        return clean(value).toLowerCase(Locale.ROOT).replace('-', '_');
    }

    private double number(Object value) {
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        if (value instanceof BigDecimal decimal) {
            return decimal.doubleValue();
        }
        try {
            return Double.parseDouble(clean(value).replace("%", ""));
        } catch (NumberFormatException exc) {
            return 0D;
        }
    }

    private Object numeric(double value) {
        return Math.rint(value) == value ? (long) value : value;
    }

    private int intValue(Object value) {
        return (int) Math.round(number(value));
    }

    private long longValue(Object value) {
        return Math.round(number(value));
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

    private boolean booleanValue(Object value) {
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = clean(value).toLowerCase(Locale.ROOT);
        return Set.of("1", "true", "yes", "y").contains(text);
    }

    private record TrackerModule(String key, String summaryKey, String label) {
    }

    private record ModuleEntityScope(Set<String> entityKeys) {
        private static ModuleEntityScope unrestricted() {
            return new ModuleEntityScope(Set.of());
        }

        private boolean isUnrestricted() {
            return entityKeys.isEmpty();
        }
    }
}
