package com.jnb.edox.accounting;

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
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class RetailMisService {

    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };
    private static final Set<String> STATEMENT_TYPES = Set.of("profit_loss", "balance_sheet");
    private static final Set<String> REPORT_TYPES = Set.of("store", "consolidated", "branch", "category", "stock-ageing");
    private static final List<String> STRUCTURE_TABLES = List.of(
            "retail_mis_master",
            "retail_mis_cost_centre",
            "retail_mis_cost_centre_mapping",
            "retail_mis_connector_snapshot",
            "retail_mis_import_audit",
            "retail_mis_structure_item",
            "retail_mis_structure_library_item",
            "retail_mis_structure_order_audit",
            "retail_mis_ledger",
            "retail_mis_ledger_connector_snapshot",
            "retail_mis_ledger_mapping"
    );

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public RetailMisService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public List<Map<String, Object>> listMasters(Authentication authentication, Long companyId) {
        requireRead(authentication, companyId);
        return rows("""
                SELECT id, company_id, store_code, store_name, sqf, investment, type, category,
                       address, state, city, open_date, store_status, created_at, updated_at
                FROM retail_mis_master
                WHERE company_id = ? AND is_active IS TRUE
                ORDER BY lower(store_name), id
                """, companyId);
    }

    @Transactional
    public Map<String, Object> createMaster(Authentication authentication, Long companyId, Map<String, Object> payload) {
        requireWrite(authentication, companyId);
        String storeCode = requireText(first(payload, "store_code", "storeCode"), "store_code is required");
        String storeName = requireText(first(payload, "store_name", "storeName"), "store_name is required");
        if (exists("""
                SELECT 1 FROM retail_mis_master
                WHERE company_id = ? AND is_active IS TRUE AND lower(store_code) = lower(?)
                LIMIT 1
                """, companyId, storeCode)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Store code \"" + storeCode + "\" already exists");
        }
        Long id = jdbc().queryForObject("""
                INSERT INTO retail_mis_master (
                    company_id, store_code, store_name, sqf, investment, type, category,
                    address, state, city, open_date, store_status, is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, true, now(), now())
                RETURNING id
                """, Long.class,
                companyId,
                storeCode,
                storeName,
                optionalNumber(first(payload, "sqf")),
                optionalNumber(first(payload, "investment")),
                requireText(first(payload, "type"), "type is required"),
                requireText(first(payload, "category"), "category is required"),
                blankToNull(first(payload, "address")),
                blankToNull(first(payload, "state")),
                blankToNull(first(payload, "city")),
                nullableDate(first(payload, "open_date", "openDate")),
                blankToNull(first(payload, "store_status", "storeStatus"))
        );
        return masterById(Objects.requireNonNull(id));
    }

    @Transactional
    public Map<String, Object> updateMaster(Authentication authentication, Long masterId, Map<String, Object> payload) {
        AuthenticatedUser ignored = corePlatformService.requireAuthenticated(authentication);
        Map<String, Object> current = activeMasterById(masterId);
        Long companyId = asLong(current.get("company_id"));
        String storeCode = requireText(first(payload, "store_code", "storeCode"), "store_code is required");
        String storeName = requireText(first(payload, "store_name", "storeName"), "store_name is required");
        if (exists("""
                SELECT 1 FROM retail_mis_master
                WHERE company_id = ? AND id <> ? AND is_active IS TRUE AND lower(store_code) = lower(?)
                LIMIT 1
                """, companyId, masterId, storeCode)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Store code \"" + storeCode + "\" already exists");
        }
        jdbc().update("""
                UPDATE retail_mis_master
                SET store_code = ?, store_name = ?, sqf = ?, investment = ?, type = ?, category = ?,
                    address = ?, state = ?, city = ?, open_date = ?, store_status = ?, updated_at = now()
                WHERE id = ?
                """,
                storeCode,
                storeName,
                optionalNumber(first(payload, "sqf")),
                optionalNumber(first(payload, "investment")),
                requireText(first(payload, "type"), "type is required"),
                requireText(first(payload, "category"), "category is required"),
                blankToNull(first(payload, "address")),
                blankToNull(first(payload, "state")),
                blankToNull(first(payload, "city")),
                nullableDate(first(payload, "open_date", "openDate")),
                blankToNull(first(payload, "store_status", "storeStatus")),
                masterId
        );
        return masterById(masterId);
    }

    @Transactional
    public Map<String, Object> deleteMaster(Authentication authentication, Long masterId) {
        corePlatformService.requireAuthenticated(authentication);
        Map<String, Object> row = activeMasterById(masterId);
        Long companyId = asLong(row.get("company_id"));
        jdbc().update("UPDATE retail_mis_master SET is_active = false, updated_at = now() WHERE id = ?", masterId);
        jdbc().update("""
                UPDATE retail_mis_cost_centre_mapping
                SET master_id = NULL, updated_at = now()
                WHERE company_id = ? AND master_id = ?
                """, companyId, masterId);
        return Map.of("ok", true);
    }

    @Transactional
    public Map<String, Object> bulkUpsertMasters(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        requireWrite(authentication, companyId);
        List<Map<String, Object>> sourceRows = asMapList(first(payload, "rows"));
        boolean updateExisting = asBoolean(first(payload, "update_existing", "updateExisting"), true);
        List<Map<String, Object>> normalized = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Map<String, Object> row : sourceRows) {
            String code = clean(first(row, "store_code", "storeCode"));
            String name = clean(first(row, "store_name", "storeName"));
            if (code.isBlank() || name.isBlank()) {
                continue;
            }
            String key = normalizeKey(code);
            if (!seen.add(key)) {
                continue;
            }
            Map<String, Object> copy = new LinkedHashMap<>(row);
            copy.put("store_code", code);
            copy.put("store_name", name);
            normalized.add(copy);
        }
        if (normalized.isEmpty()) {
            return Map.of("ok", true, "processed", 0, "inserted", 0, "updated", 0);
        }

        Map<String, Map<String, Object>> existingByCode = new LinkedHashMap<>();
        rows("""
                SELECT *
                FROM retail_mis_master
                WHERE company_id = ? AND is_active IS TRUE
                """, companyId).forEach(row -> existingByCode.put(normalizeKey(row.get("store_code")), row));

        int inserted = 0;
        int updated = 0;
        for (Map<String, Object> row : normalized) {
            Map<String, Object> existing = existingByCode.get(normalizeKey(row.get("store_code")));
            if (existing != null) {
                if (!updateExisting) {
                    continue;
                }
                updateMaster(authentication, asLong(existing.get("id")), row);
                updated += 1;
            } else {
                createMaster(authentication, companyId, row);
                inserted += 1;
            }
        }
        return Map.of("ok", true, "processed", normalized.size(), "inserted", inserted, "updated", updated);
    }

    public List<Map<String, Object>> listCostCentres(Authentication authentication, Long companyId) {
        requireRead(authentication, companyId);
        return rows("""
                SELECT id, company_id, name, dr_amount, cr_amount, net_amount, line_count, voucher_count,
                       source_kind, created_at, updated_at
                FROM retail_mis_cost_centre
                WHERE company_id = ?
                ORDER BY lower(name), id
                """, companyId);
    }

    @Transactional
    public Map<String, Object> createCostCentre(Authentication authentication, Long companyId, Map<String, Object> payload) {
        requireWrite(authentication, companyId);
        String name = requireText(first(payload, "name"), "name is required");
        if (exists("""
                SELECT 1 FROM retail_mis_cost_centre
                WHERE company_id = ? AND lower(name) = lower(?)
                LIMIT 1
                """, companyId, name)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Cost centre \"" + name + "\" already exists");
        }
        Long id = jdbc().queryForObject("""
                INSERT INTO retail_mis_cost_centre (
                    company_id, name, dr_amount, cr_amount, net_amount, line_count, voucher_count,
                    source_kind, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                RETURNING id
                """, Long.class,
                companyId,
                name,
                number(first(payload, "dr_amount", "drAmount")),
                number(first(payload, "cr_amount", "crAmount")),
                number(first(payload, "net_amount", "netAmount")),
                asInt(first(payload, "line_count", "lineCount"), 0),
                asInt(first(payload, "voucher_count", "voucherCount"), 0),
                sourceKind(first(payload, "source_kind", "sourceKind"), "manual")
        );
        return rowById("retail_mis_cost_centre", Objects.requireNonNull(id), "Cost centre not found");
    }

    @Transactional
    public Map<String, Object> replaceCostCentres(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        requireWrite(authentication, companyId);
        List<Map<String, Object>> normalized = normalizeNamedRows(asMapList(first(payload, "rows")));
        jdbc().update("DELETE FROM retail_mis_cost_centre WHERE company_id = ?", companyId);
        for (Map<String, Object> row : normalized) {
            jdbc().update("""
                    INSERT INTO retail_mis_cost_centre (
                        company_id, name, dr_amount, cr_amount, net_amount, line_count, voucher_count,
                        source_kind, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                    """,
                    companyId,
                    row.get("name"),
                    number(first(row, "dr_amount", "drAmount")),
                    number(first(row, "cr_amount", "crAmount")),
                    number(first(row, "net_amount", "netAmount")),
                    asInt(first(row, "line_count", "lineCount"), 0),
                    asInt(first(row, "voucher_count", "voucherCount"), 0),
                    sourceKind(first(row, "source_kind", "sourceKind"), "connector")
            );
        }
        pruneCostCentreMappings(companyId, normalized);
        return Map.of("ok", true, "count", normalized.size());
    }

    public List<Map<String, Object>> listMappings(Authentication authentication, Long companyId) {
        requireRead(authentication, companyId);
        return rows("""
                SELECT id, company_id, cost_centre_name, mode, master_id, updated_at
                FROM retail_mis_cost_centre_mapping
                WHERE company_id = ?
                ORDER BY lower(cost_centre_name), id
                """, companyId);
    }

    @Transactional
    public Map<String, Object> replaceMappings(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        requireWrite(authentication, companyId);
        List<Map<String, Object>> sourceRows = asMapList(first(payload, "rows"));
        validateMasterIds(companyId, sourceRows);
        List<Map<String, Object>> normalized = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Map<String, Object> row : sourceRows) {
            String name = clean(first(row, "cost_centre_name", "costCentreName"));
            if (name.isBlank() || !seen.add(normalizeKey(name))) {
                continue;
            }
            String mode = mappingMode(first(row, "mode"));
            Map<String, Object> copy = new LinkedHashMap<>();
            copy.put("cost_centre_name", name);
            copy.put("mode", mode);
            copy.put("master_id", "master".equals(mode) ? asLong(first(row, "master_id", "masterId")) : null);
            normalized.add(copy);
        }
        jdbc().update("DELETE FROM retail_mis_cost_centre_mapping WHERE company_id = ?", companyId);
        for (Map<String, Object> row : normalized) {
            jdbc().update("""
                    INSERT INTO retail_mis_cost_centre_mapping (
                        company_id, cost_centre_name, mode, master_id, updated_at
                    )
                    VALUES (?, ?, ?, ?, now())
                    """, companyId, row.get("cost_centre_name"), row.get("mode"), row.get("master_id"));
        }
        return Map.of("ok", true, "count", normalized.size());
    }

    @Transactional
    public Map<String, Object> upsertMapping(Authentication authentication, Long companyId, String costCentreName, String modeRaw, Long masterId) {
        requireWrite(authentication, companyId);
        String name = requireText(costCentreName, "cost_centre_name is required");
        String mode = mappingMode(modeRaw);
        if ("master".equals(mode)) {
            if (masterId == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "master_id is required for master mode");
            }
            if (!activeMasterExists(companyId, masterId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "master_id is invalid for this company");
            }
        } else {
            masterId = null;
        }
        Long existingId = idByCompanyAndLower("retail_mis_cost_centre_mapping", "cost_centre_name", companyId, name);
        if (existingId == null) {
            existingId = jdbc().queryForObject("""
                    INSERT INTO retail_mis_cost_centre_mapping (
                        company_id, cost_centre_name, mode, master_id, updated_at
                    )
                    VALUES (?, ?, ?, ?, now())
                    RETURNING id
                    """, Long.class, companyId, name, mode, masterId);
        } else {
            jdbc().update("""
                    UPDATE retail_mis_cost_centre_mapping
                    SET cost_centre_name = ?, mode = ?, master_id = ?, updated_at = now()
                    WHERE id = ?
                    """, name, mode, masterId, existingId);
        }
        return rowById("retail_mis_cost_centre_mapping", Objects.requireNonNull(existingId), "Mapping not found");
    }

    @Transactional
    public Map<String, Object> deleteMapping(Authentication authentication, Long companyId, String costCentreName) {
        requireWrite(authentication, companyId);
        String name = requireText(costCentreName, "cost_centre_name is required");
        jdbc().update("""
                DELETE FROM retail_mis_cost_centre_mapping
                WHERE company_id = ? AND lower(cost_centre_name) = lower(?)
                """, companyId, name);
        return Map.of("ok", true);
    }

    public List<Map<String, Object>> listConnectorSnapshot(Authentication authentication, Long companyId) {
        requireRead(authentication, companyId);
        return rows("""
                SELECT id, company_id, name, dr_amount, cr_amount, net_amount, line_count, voucher_count,
                       fetched_at, updated_at
                FROM retail_mis_connector_snapshot
                WHERE company_id = ?
                ORDER BY lower(name), id
                """, companyId);
    }

    @Transactional
    public Map<String, Object> replaceConnectorSnapshot(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        requireWrite(authentication, companyId);
        List<Map<String, Object>> normalized = normalizeNamedRows(asMapList(first(payload, "rows")));
        jdbc().update("DELETE FROM retail_mis_connector_snapshot WHERE company_id = ?", companyId);
        for (Map<String, Object> row : normalized) {
            jdbc().update("""
                    INSERT INTO retail_mis_connector_snapshot (
                        company_id, name, dr_amount, cr_amount, net_amount, line_count, voucher_count,
                        fetched_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, now())
                    """,
                    companyId,
                    row.get("name"),
                    number(first(row, "dr_amount", "drAmount")),
                    number(first(row, "cr_amount", "crAmount")),
                    number(first(row, "net_amount", "netAmount")),
                    asInt(first(row, "line_count", "lineCount"), 0),
                    asInt(first(row, "voucher_count", "voucherCount"), 0),
                    timestamp(first(row, "fetched_at", "fetchedAt"))
            );
        }
        return Map.of("ok", true, "count", normalized.size());
    }

    @Transactional
    public Map<String, Object> createImportAudit(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        AuthenticatedUser user = requireWrite(authentication, companyId);
        Long id = jdbc().queryForObject("""
                INSERT INTO retail_mis_import_audit (
                    company_id, fetched_at, selected_buckets, excess_action, imported_count, updated_count,
                    removed_count, matched_kept_count, selected_rows_count, summary, triggered_by_user_id,
                    triggered_by_username, created_at
                )
                VALUES (?, ?, CAST(? AS json), ?, ?, ?, ?, ?, ?, CAST(? AS json), ?, ?, now())
                RETURNING id
                """, Long.class,
                companyId,
                nullableTimestamp(first(payload, "fetched_at", "fetchedAt")),
                json(first(payload, "selected_buckets", "selectedBuckets"), List.of()),
                blankToNull(first(payload, "excess_action", "excessAction")),
                asInt(first(payload, "imported_count", "importedCount"), 0),
                asInt(first(payload, "updated_count", "updatedCount"), 0),
                asInt(first(payload, "removed_count", "removedCount"), 0),
                asInt(first(payload, "matched_kept_count", "matchedKeptCount"), 0),
                asInt(first(payload, "selected_rows_count", "selectedRowsCount"), 0),
                json(first(payload, "summary"), Map.of()),
                user.id(),
                user.username()
        );
        return rowById("retail_mis_import_audit", Objects.requireNonNull(id), "Import audit not found");
    }

    public Map<String, Object> listImportAudit(Authentication authentication, Long companyId, Integer page, Integer pageSize) {
        requireRead(authentication, companyId);
        int p = Math.max(1, page == null ? 1 : page);
        int size = Math.max(1, Math.min(100, pageSize == null ? 20 : pageSize));
        long total = count("SELECT COUNT(*) FROM retail_mis_import_audit WHERE company_id = ?", companyId);
        List<Map<String, Object>> items = rows("""
                SELECT *
                FROM retail_mis_import_audit
                WHERE company_id = ?
                ORDER BY created_at DESC NULLS LAST, id DESC
                LIMIT ? OFFSET ?
                """, companyId, size, (p - 1) * size);
        return map("total", total, "page", p, "page_size", size, "items", items);
    }

    public List<Map<String, Object>> listStructureLibrary(Authentication authentication, Long companyId, String statementType, Boolean includeInactive) {
        requireRead(authentication, companyId);
        seedStructureLibraryDefaults(companyId);
        List<Object> params = new ArrayList<>();
        params.add(companyId);
        String where = "WHERE company_id = ?";
        String statement = validStatementTypeOrNull(statementType);
        if (statement != null) {
            where += " AND statement_type = ?";
            params.add(statement);
        }
        if (!Boolean.TRUE.equals(includeInactive)) {
            where += " AND is_active IS TRUE";
        }
        return rows("""
                SELECT id, company_id, statement_type, main_category, sub_category, sub_sub_category,
                       display_order, is_active, created_at, updated_at
                FROM retail_mis_structure_library_item
                """ + where + """
                ORDER BY statement_type, display_order, lower(main_category),
                         lower(coalesce(sub_category, '')), lower(coalesce(sub_sub_category, '')), id
                """, params.toArray());
    }

    @Transactional
    public Map<String, Object> createStructureLibrary(Authentication authentication, Long companyId, Map<String, Object> payload) {
        requireWrite(authentication, companyId);
        seedStructureLibraryDefaults(companyId);
        String statementType = validStatementType(first(payload, "statement_type", "statementType"), "statement_type is required");
        String mainCategory = requireText(first(payload, "main_category", "mainCategory"), "main_category is required");
        String subCategory = blankToNull(first(payload, "sub_category", "subCategory"));
        String subSubCategory = blankToNull(first(payload, "sub_sub_category", "subSubCategory"));
        if (subSubCategory != null && subCategory == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Sub category is required when Sub Sub category is provided.");
        }
        if (libraryExists(companyId, statementType, mainCategory, subCategory, subSubCategory, null)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Library entry already exists.");
        }
        boolean mainRow = subCategory == null && subSubCategory == null;
        int displayOrder = asInt(first(payload, "display_order", "displayOrder"), 0);
        if (displayOrder <= 0) {
            Integer parentOrder = mainRow ? null : mainCategoryDisplayOrder(companyId, statementType, mainCategory);
            displayOrder = parentOrder == null ? nextLibraryDisplayOrder(companyId, statementType) : parentOrder;
        }
        Long id = jdbc().queryForObject("""
                INSERT INTO retail_mis_structure_library_item (
                    company_id, statement_type, main_category, sub_category, sub_sub_category,
                    display_order, is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, now(), now())
                RETURNING id
                """, Long.class,
                companyId,
                statementType,
                mainCategory,
                subCategory,
                subSubCategory,
                Math.max(0, displayOrder),
                asBoolean(first(payload, "is_active", "isActive"), true)
        );
        if (mainRow) {
            syncLibraryChildrenDisplayOrder(companyId, statementType);
            syncStructureDisplayOrder(companyId, statementType);
        }
        return rowById("retail_mis_structure_library_item", Objects.requireNonNull(id), "Structure library row not found");
    }

    @Transactional
    public Map<String, Object> updateStructureLibrary(Authentication authentication, Long libraryId, Map<String, Object> payload) {
        corePlatformService.requireAuthenticated(authentication);
        Map<String, Object> current = rowById("retail_mis_structure_library_item", libraryId, "Structure library row not found.");
        Long companyId = asLong(current.get("company_id"));
        String statementType = clean(current.get("statement_type"));
        String mainCategory = requireText(first(payload, "main_category", "mainCategory"), "main_category is required");
        String subCategory = blankToNull(first(payload, "sub_category", "subCategory"));
        String subSubCategory = blankToNull(first(payload, "sub_sub_category", "subSubCategory"));
        if (subSubCategory != null && subCategory == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Sub category is required when Sub Sub category is provided.");
        }
        if (libraryExists(companyId, statementType, mainCategory, subCategory, subSubCategory, libraryId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Library entry already exists.");
        }
        boolean mainRow = subCategory == null && subSubCategory == null;
        int displayOrder = asInt(first(payload, "display_order", "displayOrder"), asInt(current.get("display_order"), 0));
        if (!mainRow) {
            Integer parentOrder = mainCategoryDisplayOrder(companyId, statementType, mainCategory);
            if (parentOrder != null) {
                displayOrder = parentOrder;
            }
        } else if (displayOrder <= 0) {
            displayOrder = nextLibraryDisplayOrder(companyId, statementType);
        }
        jdbc().update("""
                UPDATE retail_mis_structure_library_item
                SET main_category = ?, sub_category = ?, sub_sub_category = ?, display_order = ?,
                    is_active = ?, updated_at = now()
                WHERE id = ?
                """,
                mainCategory,
                subCategory,
                subSubCategory,
                Math.max(0, displayOrder),
                asBoolean(first(payload, "is_active", "isActive"), asBoolean(current.get("is_active"), true)),
                libraryId
        );
        syncLibraryChildrenDisplayOrder(companyId, statementType);
        syncStructureDisplayOrder(companyId, statementType);
        return rowById("retail_mis_structure_library_item", libraryId, "Structure library row not found.");
    }

    @Transactional
    public Map<String, Object> updateStructureLibraryStatus(Authentication authentication, Long libraryId, Map<String, Object> payload) {
        corePlatformService.requireAuthenticated(authentication);
        rowById("retail_mis_structure_library_item", libraryId, "Structure library row not found.");
        jdbc().update("UPDATE retail_mis_structure_library_item SET is_active = ?, updated_at = now() WHERE id = ?", asBoolean(first(payload, "is_active", "isActive"), true), libraryId);
        return rowById("retail_mis_structure_library_item", libraryId, "Structure library row not found.");
    }

    @Transactional
    public Map<String, Object> deleteStructureLibrary(Authentication authentication, Long libraryId) {
        corePlatformService.requireAuthenticated(authentication);
        rowById("retail_mis_structure_library_item", libraryId, "Structure library row not found.");
        jdbc().update("DELETE FROM retail_mis_structure_library_item WHERE id = ?", libraryId);
        return Map.of("ok", true);
    }

    @Transactional
    public Map<String, Object> reorderMainCategories(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        AuthenticatedUser user = requireWrite(authentication, companyId);
        String statementType = validStatementType(first(payload, "statement_type", "statementType"), "statement_type is required");
        seedStructureLibraryDefaults(companyId);
        List<Map<String, Object>> mainRows = rows("""
                SELECT id
                FROM retail_mis_structure_library_item
                WHERE company_id = ? AND statement_type = ?
                  AND coalesce(nullif(btrim(sub_category), ''), '') = ''
                  AND coalesce(nullif(btrim(sub_sub_category), ''), '') = ''
                ORDER BY display_order, id
                """, companyId, statementType);
        if (mainRows.isEmpty()) {
            return map("ok", true, "count", 0, "ordered_main_category_ids", List.of());
        }
        Set<Long> existing = new LinkedHashSet<>(mainRows.stream().map(row -> asLong(row.get("id"))).filter(Objects::nonNull).toList());
        List<Long> orderedIds = new ArrayList<>();
        Set<Long> seen = new LinkedHashSet<>();
        for (Object value : asList(first(payload, "ordered_main_category_ids", "orderedMainCategoryIds"))) {
            Long id = asLong(value);
            if (id != null && existing.contains(id) && seen.add(id)) {
                orderedIds.add(id);
            }
        }
        for (Long id : existing) {
            if (seen.add(id)) {
                orderedIds.add(id);
            }
        }
        int index = 1;
        for (Long id : orderedIds) {
            jdbc().update("UPDATE retail_mis_structure_library_item SET display_order = ?, updated_at = now() WHERE id = ?", index * 10, id);
            index += 1;
        }
        syncLibraryChildrenDisplayOrder(companyId, statementType);
        if (asBoolean(first(payload, "sync_structure_order", "syncStructureOrder"), true)) {
            syncStructureDisplayOrder(companyId, statementType);
        }
        jdbc().update("""
                INSERT INTO retail_mis_structure_order_audit (
                    company_id, statement_type, action, ordered_main_category_ids,
                    triggered_by_user_id, triggered_by_username, note, created_at
                )
                VALUES (?, ?, ?, CAST(? AS json), ?, ?, ?, now())
                """,
                companyId,
                statementType,
                clean(first(payload, "action")).isBlank() ? "manual_reorder" : clean(first(payload, "action")),
                json(orderedIds, List.of()),
                user.id(),
                user.username(),
                blankToNull(first(payload, "note"))
        );
        return map("ok", true, "count", orderedIds.size(), "ordered_main_category_ids", orderedIds);
    }

    public Map<String, Object> listReorderAudit(Authentication authentication, Long companyId, String statementType, Integer page, Integer pageSize) {
        requireRead(authentication, companyId);
        int p = Math.max(1, page == null ? 1 : page);
        int size = Math.max(1, Math.min(100, pageSize == null ? 20 : pageSize));
        List<Object> params = new ArrayList<>();
        params.add(companyId);
        String where = "WHERE company_id = ?";
        String statement = validStatementTypeOrNull(statementType);
        if (statement != null) {
            where += " AND statement_type = ?";
            params.add(statement);
        }
        long total = count("SELECT COUNT(*) FROM retail_mis_structure_order_audit " + where, params.toArray());
        params.add(size);
        params.add((p - 1) * size);
        List<Map<String, Object>> items = rows("""
                SELECT *
                FROM retail_mis_structure_order_audit
                """ + where + """
                ORDER BY created_at DESC NULLS LAST, id DESC
                LIMIT ? OFFSET ?
                """, params.toArray());
        return map("total", total, "page", p, "page_size", size, "items", items);
    }

    public List<Map<String, Object>> listStructure(Authentication authentication, Long companyId, String statementType) {
        requireRead(authentication, companyId);
        String statement = validStatementTypeOrNull(statementType);
        List<Object> params = new ArrayList<>();
        params.add(companyId);
        String where = "WHERE company_id = ? AND is_active IS TRUE";
        if (statement != null) {
            where += " AND statement_type = ?";
            params.add(statement);
        }
        List<Map<String, Object>> rows = rows("""
                SELECT id, company_id, statement_type, main_category, sub_category, sub_sub_category,
                       identifier, is_calculated, expression, display_order, is_active, created_at, updated_at
                FROM retail_mis_structure_item
                """ + where + """
                ORDER BY statement_type, display_order, lower(main_category), id
                """, params.toArray());
        Map<String, Map<String, Integer>> rankCache = new LinkedHashMap<>();
        rows.sort(Comparator
                .comparing((Map<String, Object> row) -> clean(row.get("statement_type")))
                .thenComparing(row -> rankCache.computeIfAbsent(clean(row.get("statement_type")), stmt -> mainCategoryOrderMap(companyId, stmt)).getOrDefault(normalizeKey(row.get("main_category")), Integer.MAX_VALUE))
                .thenComparing(row -> asInt(row.get("display_order"), 0))
                .thenComparing(row -> normalizeKey(row.get("main_category")))
                .thenComparing(row -> asInt(row.get("id"), 0)));
        return rows;
    }

    @Transactional
    public Map<String, Object> createStructure(Authentication authentication, Long companyId, Map<String, Object> payload) {
        requireWrite(authentication, companyId);
        String statementType = validStatementType(first(payload, "statement_type", "statementType"), "statement_type is required");
        String mainCategory = requireText(first(payload, "main_category", "mainCategory"), "main_category is required");
        String subCategory = blankToNull(first(payload, "sub_category", "subCategory"));
        String subSubCategory = blankToNull(first(payload, "sub_sub_category", "subSubCategory"));
        boolean calculated = asBoolean(first(payload, "is_calculated", "isCalculated"), false);
        String expression = calculated ? requireText(first(payload, "expression"), "Expression is required for calculated rows.") : null;
        String identifier = resolveStructureIdentifier(companyId, statementType, mainCategory, subCategory, subSubCategory, blankToNull(first(payload, "identifier")), null);
        Long id = jdbc().queryForObject("""
                INSERT INTO retail_mis_structure_item (
                    company_id, statement_type, main_category, sub_category, sub_sub_category,
                    identifier, is_calculated, expression, display_order, is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, true, now(), now())
                RETURNING id
                """, Long.class,
                companyId,
                statementType,
                mainCategory,
                subCategory,
                subSubCategory,
                identifier,
                calculated,
                expression,
                asInt(first(payload, "display_order", "displayOrder"), 0)
        );
        return rowById("retail_mis_structure_item", Objects.requireNonNull(id), "MIS structure row not found.");
    }

    @Transactional
    public Map<String, Object> updateStructure(Authentication authentication, Long structureId, Map<String, Object> payload) {
        corePlatformService.requireAuthenticated(authentication);
        Map<String, Object> current = activeStructureById(structureId);
        Long companyId = asLong(current.get("company_id"));
        String statementType = validStatementType(first(payload, "statement_type", "statementType"), "statement_type is required");
        String mainCategory = requireText(first(payload, "main_category", "mainCategory"), "main_category is required");
        String subCategory = blankToNull(first(payload, "sub_category", "subCategory"));
        String subSubCategory = blankToNull(first(payload, "sub_sub_category", "subSubCategory"));
        boolean calculated = asBoolean(first(payload, "is_calculated", "isCalculated"), false);
        String expression = calculated ? requireText(first(payload, "expression"), "Expression is required for calculated rows.") : null;
        String identifier = resolveStructureIdentifier(companyId, statementType, mainCategory, subCategory, subSubCategory, blankToNull(first(payload, "identifier")), structureId);
        jdbc().update("""
                UPDATE retail_mis_structure_item
                SET statement_type = ?, main_category = ?, sub_category = ?, sub_sub_category = ?,
                    identifier = ?, is_calculated = ?, expression = ?, display_order = ?, updated_at = now()
                WHERE id = ?
                """,
                statementType,
                mainCategory,
                subCategory,
                subSubCategory,
                identifier,
                calculated,
                expression,
                asInt(first(payload, "display_order", "displayOrder"), 0),
                structureId
        );
        return rowById("retail_mis_structure_item", structureId, "MIS structure row not found.");
    }

    @Transactional
    public Map<String, Object> deleteStructure(Authentication authentication, Long structureId) {
        corePlatformService.requireAuthenticated(authentication);
        Map<String, Object> row = activeStructureById(structureId);
        Long companyId = asLong(row.get("company_id"));
        String identifier = clean(row.get("identifier"));
        jdbc().update("UPDATE retail_mis_structure_item SET is_active = false, updated_at = now() WHERE id = ?", structureId);
        jdbc().update("""
                DELETE FROM retail_mis_ledger_mapping
                WHERE company_id = ? AND lower(identifier) = lower(?)
                """, companyId, identifier);
        return Map.of("ok", true);
    }

    public Map<String, Object> listLedgers(Authentication authentication, Long companyId, String search, Integer page, Integer pageSize, String primaryGroups) {
        requireRead(authentication, companyId);
        return listLedgerTable("retail_mis_ledger", companyId, search, page, pageSize, primaryGroups, true);
    }

    public Map<String, Object> listConnectorLedgers(Authentication authentication, Long companyId, String search, Integer page, Integer pageSize, String primaryGroups) {
        requireRead(authentication, companyId);
        if (!tableExists("ledger_master")) {
            return map("total", 0, "page", safePage(page), "page_size", safePageSize(pageSize, 5000), "items", List.of());
        }
        return listLedgerTable("ledger_master", companyId, search, page, pageSize, primaryGroups, false);
    }

    @Transactional
    public Map<String, Object> replaceLedgers(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        requireWrite(authentication, companyId);
        List<Map<String, Object>> normalized = normalizeNamedRows(asMapList(first(payload, "rows")));
        jdbc().update("DELETE FROM retail_mis_ledger WHERE company_id = ?", companyId);
        for (Map<String, Object> row : normalized) {
            jdbc().update("""
                    INSERT INTO retail_mis_ledger (
                        company_id, name, parent, primary_group, is_revenue, opening_balance, closing_balance,
                        source_kind, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                    """,
                    companyId,
                    row.get("name"),
                    blankToNull(first(row, "parent")),
                    blankToNull(first(row, "primary_group", "primaryGroup")),
                    asBoolean(first(row, "is_revenue", "isRevenue"), false),
                    number(first(row, "opening_balance", "openingBalance")),
                    number(first(row, "closing_balance", "closingBalance")),
                    sourceKind(first(row, "source_kind", "sourceKind"), "connector")
            );
        }
        pruneLedgerMappings(companyId, normalized);
        return Map.of("ok", true, "count", normalized.size());
    }

    public List<Map<String, Object>> listLedgerConnectorSnapshot(Authentication authentication, Long companyId) {
        requireRead(authentication, companyId);
        return rows("""
                SELECT id, company_id, name, parent, primary_group, is_revenue, opening_balance,
                       closing_balance, fetched_at, updated_at
                FROM retail_mis_ledger_connector_snapshot
                WHERE company_id = ?
                ORDER BY lower(name), id
                """, companyId);
    }

    @Transactional
    public Map<String, Object> replaceLedgerConnectorSnapshot(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        requireWrite(authentication, companyId);
        List<Map<String, Object>> normalized = normalizeNamedRows(asMapList(first(payload, "rows")));
        jdbc().update("DELETE FROM retail_mis_ledger_connector_snapshot WHERE company_id = ?", companyId);
        for (Map<String, Object> row : normalized) {
            jdbc().update("""
                    INSERT INTO retail_mis_ledger_connector_snapshot (
                        company_id, name, parent, primary_group, is_revenue, opening_balance,
                        closing_balance, fetched_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, now())
                    """,
                    companyId,
                    row.get("name"),
                    blankToNull(first(row, "parent")),
                    blankToNull(first(row, "primary_group", "primaryGroup")),
                    asBoolean(first(row, "is_revenue", "isRevenue"), false),
                    number(first(row, "opening_balance", "openingBalance")),
                    number(first(row, "closing_balance", "closingBalance")),
                    timestamp(first(row, "fetched_at", "fetchedAt"))
            );
        }
        return Map.of("ok", true, "count", normalized.size());
    }

    public List<Map<String, Object>> listLedgerMappings(Authentication authentication, Long companyId) {
        requireRead(authentication, companyId);
        return rows("""
                SELECT id, company_id, ledger_name, identifier, updated_at
                FROM retail_mis_ledger_mapping
                WHERE company_id = ?
                ORDER BY lower(ledger_name), id
                """, companyId);
    }

    @Transactional
    public Map<String, Object> replaceLedgerMappings(Authentication authentication, Map<String, Object> payload) {
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        requireWrite(authentication, companyId);
        List<Map<String, Object>> rows = asMapList(first(payload, "rows"));
        validateLedgerMappingDependencies(companyId, rows);
        List<Map<String, Object>> normalized = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Map<String, Object> row : rows) {
            String ledgerName = clean(first(row, "ledger_name", "ledgerName"));
            String identifier = clean(first(row, "identifier"));
            if (ledgerName.isBlank() || identifier.isBlank() || !seen.add(normalizeKey(ledgerName))) {
                continue;
            }
            normalized.add(map("ledger_name", ledgerName, "identifier", identifier));
        }
        jdbc().update("DELETE FROM retail_mis_ledger_mapping WHERE company_id = ?", companyId);
        for (Map<String, Object> row : normalized) {
            jdbc().update("""
                    INSERT INTO retail_mis_ledger_mapping (company_id, ledger_name, identifier, updated_at)
                    VALUES (?, ?, ?, now())
                    """, companyId, row.get("ledger_name"), row.get("identifier"));
        }
        return Map.of("ok", true, "count", normalized.size());
    }

    @Transactional
    public Map<String, Object> upsertLedgerMapping(Authentication authentication, Long companyId, String ledgerName, String identifier) {
        requireWrite(authentication, companyId);
        String cleanLedger = requireText(ledgerName, "ledger_name is required");
        String cleanIdentifier = requireText(identifier, "identifier is required");
        validateLedgerMappingDependencies(companyId, List.of(map("ledger_name", cleanLedger, "identifier", cleanIdentifier)));
        Long existingId = idByCompanyAndLower("retail_mis_ledger_mapping", "ledger_name", companyId, cleanLedger);
        if (existingId == null) {
            existingId = jdbc().queryForObject("""
                    INSERT INTO retail_mis_ledger_mapping (company_id, ledger_name, identifier, updated_at)
                    VALUES (?, ?, ?, now())
                    RETURNING id
                    """, Long.class, companyId, cleanLedger, cleanIdentifier);
        } else {
            jdbc().update("""
                    UPDATE retail_mis_ledger_mapping
                    SET ledger_name = ?, identifier = ?, updated_at = now()
                    WHERE id = ?
                    """, cleanLedger, cleanIdentifier, existingId);
        }
        return rowById("retail_mis_ledger_mapping", Objects.requireNonNull(existingId), "Ledger mapping not found");
    }

    @Transactional
    public Map<String, Object> deleteLedgerMapping(Authentication authentication, Long companyId, String ledgerName) {
        requireWrite(authentication, companyId);
        String cleanLedger = requireText(ledgerName, "ledger_name is required");
        jdbc().update("""
                DELETE FROM retail_mis_ledger_mapping
                WHERE company_id = ? AND lower(ledger_name) = lower(?)
                """, companyId, cleanLedger);
        return Map.of("ok", true);
    }

    public Map<String, Object> dependencyCheck(Authentication authentication, Long companyId) {
        requireRead(authentication, companyId);
        Map<String, Object> status = computeDependencyStatus(companyId);
        return dependencyPublic(status, true);
    }

    public Map<String, Object> runReport(Authentication authentication, Long companyId, String reportTypeRaw, Boolean includeAllocableRaw, Integer maxRowsRaw) {
        requireRead(authentication, companyId);
        String reportType = clean(reportTypeRaw).isBlank() ? "store" : clean(reportTypeRaw);
        if (!REPORT_TYPES.contains(reportType)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid report_type");
        }
        int maxRows = Math.max(100, Math.min(50_000, maxRowsRaw == null ? 5_000 : maxRowsRaw));
        boolean includeAllocable = Boolean.TRUE.equals(includeAllocableRaw);
        Map<String, Object> dependency = computeDependencyStatus(companyId);
        if (Boolean.TRUE.equals(dependency.get("has_blockers"))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map(
                    "message", "Resolve mapping dependencies before running Retail MIS reports.",
                    "dependency", dependencyPublic(dependency, true)
            ));
        }

        List<Map<String, Object>> costCentres = listCostCentres(authentication, companyId);
        Map<String, Map<String, Object>> mappings = byNormalizedKey(listMappings(authentication, companyId), "cost_centre_name");
        Map<Long, Map<String, Object>> masters = new LinkedHashMap<>();
        listMasters(authentication, companyId).forEach(row -> masters.put(asLong(row.get("id")), row));

        List<Map<String, Object>> mapped = new ArrayList<>();
        List<Map<String, Object>> allocable = new ArrayList<>();
        for (Map<String, Object> costCentre : costCentres) {
            Map<String, Object> mapping = mappings.get(normalizeKey(costCentre.get("name")));
            if (mapping == null) {
                continue;
            }
            Map<String, Object> base = map(
                    "cost_centre_name", costCentre.get("name"),
                    "dr_amount", toDouble(costCentre.get("dr_amount")),
                    "cr_amount", toDouble(costCentre.get("cr_amount")),
                    "net_amount", toDouble(costCentre.get("net_amount")),
                    "line_count", asInt(costCentre.get("line_count"), 0),
                    "voucher_count", asInt(costCentre.get("voucher_count"), 0),
                    "source_kind", clean(costCentre.get("source_kind")).isBlank() ? "connector" : clean(costCentre.get("source_kind"))
            );
            if ("allocable".equals(clean(mapping.get("mode")))) {
                allocable.add(base);
                continue;
            }
            Map<String, Object> master = masters.get(asLong(mapping.get("master_id")));
            if (master == null) {
                continue;
            }
            Map<String, Object> entry = new LinkedHashMap<>(base);
            entry.put("master_id", master.get("id"));
            entry.put("store_code", master.get("store_code"));
            entry.put("store_name", master.get("store_name"));
            entry.put("type", master.get("type"));
            entry.put("category", master.get("category"));
            entry.put("state", master.get("state"));
            entry.put("city", master.get("city"));
            mapped.add(entry);
        }

        List<String> notes = new ArrayList<>();
        List<Map<String, String>> columns;
        List<Map<String, Object>> rows;
        if ("store".equals(reportType)) {
            ReportResult result = storeReport(mapped, allocable, includeAllocable, notes);
            rows = result.rows();
            columns = List.of(
                    col("store_code", "Store Code"), col("store_name", "Store Name"), col("type", "Type"),
                    col("category", "Category"), col("state", "State"), col("city", "City"),
                    col("cost_centre_count", "Cost Centres"), col("dr_amount", "Dr Amount"),
                    col("cr_amount", "Cr Amount"), col("net_amount", "Net Amount"),
                    col("line_count", "Lines"), col("voucher_count", "Vouchers")
            );
        } else if ("consolidated".equals(reportType)) {
            rows = bucketReport(mapped, "segment", "type", allocable, includeAllocable, "Allocable", notes, "Allocable cost centres are included as a separate segment.");
            columns = List.of(col("segment", "Segment"), col("cost_centre_count", "Cost Centres"), col("dr_amount", "Dr Amount"), col("cr_amount", "Cr Amount"), col("net_amount", "Net Amount"), col("line_count", "Lines"), col("voucher_count", "Vouchers"));
        } else if ("branch".equals(reportType)) {
            rows = branchReport(mapped);
            columns = List.of(
                    col("state", "State"), col("city", "City"), col("store_code", "Branch/Store Code"),
                    col("store_name", "Branch/Store Name"), col("type", "Type"), col("category", "Category"),
                    col("cost_centre_count", "Cost Centres"), col("dr_amount", "Dr Amount"),
                    col("cr_amount", "Cr Amount"), col("net_amount", "Net Amount"),
                    col("line_count", "Lines"), col("voucher_count", "Vouchers")
            );
            notes.add("Branch level view is based on mapped master attributes (state/city/store).");
        } else if ("category".equals(reportType)) {
            rows = categoryReport(mapped, allocable, includeAllocable, notes);
            columns = List.of(col("type", "Type"), col("category", "Category"), col("cost_centre_count", "Cost Centres"), col("dr_amount", "Dr Amount"), col("cr_amount", "Cr Amount"), col("net_amount", "Net Amount"), col("line_count", "Lines"), col("voucher_count", "Vouchers"));
        } else {
            rows = stockAgeingSummary(mapped, allocable, includeAllocable);
            columns = List.of(col("bucket", "Bucket"), col("source_kind", "Source"), col("age_bucket", "Age Bucket"), col("cost_centre_count", "Cost Centres"), col("dr_amount", "Dr Amount"), col("cr_amount", "Cr Amount"), col("net_amount", "Net Amount"), col("line_count", "Lines"), col("voucher_count", "Vouchers"));
            notes.add("Detailed stock ageing buckets require inventory ageing inputs; this is a mapped source summary.");
        }

        int rowCount = rows.size();
        boolean truncated = rowCount > maxRows;
        List<Map<String, Object>> rowsOut = rows.stream().limit(maxRows).toList();
        return map(
                "company_id", companyId,
                "report_type", reportType,
                "generated_at", OffsetDateTime.now(ZoneOffset.UTC).toString(),
                "include_allocable", includeAllocable,
                "columns", columns,
                "rows", rowsOut,
                "row_count", rowCount,
                "truncated", truncated,
                "max_rows", maxRows,
                "totals", reportTotals(rows),
                "dependency", dependencyPublic(dependency, false),
                "notes", notes
        );
    }

    private AuthenticatedUser requireRead(Authentication authentication, Long companyId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        requireCompany(companyId);
        requireRetailMisTables();
        return user;
    }

    private AuthenticatedUser requireWrite(Authentication authentication, Long companyId) {
        return requireRead(authentication, companyId);
    }

    private void requireCompany(Long companyId) {
        if (companyId == null || companyId <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "company_id is required");
        }
        if (!tableExists("companies")) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Required table is not available for Java route: companies");
        }
        if (!exists("SELECT 1 FROM companies WHERE id = ? LIMIT 1", companyId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Company not found");
        }
    }

    private void requireRetailMisTables() {
        for (String table : STRUCTURE_TABLES) {
            if (!tableExists(table)) {
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Required table is not available for Java route: " + table);
            }
        }
    }

    private Map<String, Object> computeDependencyStatus(Long companyId) {
        List<Map<String, Object>> costCentres = rows("""
                SELECT name
                FROM retail_mis_cost_centre
                WHERE company_id = ?
                ORDER BY lower(name), id
                """, companyId);
        List<Map<String, Object>> mappings = rows("""
                SELECT cost_centre_name, mode, master_id
                FROM retail_mis_cost_centre_mapping
                WHERE company_id = ?
                """, companyId);
        Set<Long> activeMasterIds = new LinkedHashSet<>(rows("""
                SELECT id
                FROM retail_mis_master
                WHERE company_id = ? AND is_active IS TRUE
                """, companyId).stream().map(row -> asLong(row.get("id"))).filter(Objects::nonNull).toList());
        Map<String, Map<String, Object>> mappingByName = byNormalizedKey(mappings, "cost_centre_name");
        int mappedCount = 0;
        int allocableCount = 0;
        List<String> unmappedNames = new ArrayList<>();
        List<String> invalidMappingNames = new ArrayList<>();
        for (Map<String, Object> costCentre : costCentres) {
            String name = clean(costCentre.get("name"));
            Map<String, Object> mapping = mappingByName.get(normalizeKey(name));
            if (mapping == null) {
                unmappedNames.add(name);
                continue;
            }
            if ("allocable".equals(clean(mapping.get("mode")))) {
                allocableCount += 1;
                continue;
            }
            Long masterId = asLong(mapping.get("master_id"));
            if (masterId != null && activeMasterIds.contains(masterId)) {
                mappedCount += 1;
            } else {
                invalidMappingNames.add(name);
            }
        }
        List<String> warnings = new ArrayList<>();
        if (!unmappedNames.isEmpty()) {
            warnings.add(unmappedNames.size() + " cost centre(s) are unmapped.");
        }
        if (!invalidMappingNames.isEmpty()) {
            warnings.add(invalidMappingNames.size() + " mapped cost centre(s) point to deleted/missing masters.");
        }
        return map(
                "company_id", companyId,
                "as_of", OffsetDateTime.now(ZoneOffset.UTC).toString(),
                "total_cost_centres", costCentres.size(),
                "mapped_count", mappedCount,
                "allocable_count", allocableCount,
                "unmapped_count", unmappedNames.size(),
                "invalid_mapping_count", invalidMappingNames.size(),
                "has_blockers", !unmappedNames.isEmpty() || !invalidMappingNames.isEmpty(),
                "warnings", warnings,
                "unmapped_names", unmappedNames,
                "invalid_mapping_names", invalidMappingNames
        );
    }

    private Map<String, Object> dependencyPublic(Map<String, Object> dependency, boolean includeNames) {
        Map<String, Object> out = new LinkedHashMap<>(dependency);
        if (includeNames) {
            out.put("unmapped_names", limitedList(dependency.get("unmapped_names"), 100));
            out.put("invalid_mapping_names", limitedList(dependency.get("invalid_mapping_names"), 100));
        } else {
            out.remove("unmapped_names");
            out.remove("invalid_mapping_names");
        }
        return out;
    }

    private List<?> limitedList(Object value, int limit) {
        List<?> list = asList(value);
        return list.stream().limit(limit).toList();
    }

    private Map<String, Object> activeMasterById(Long id) {
        List<Map<String, Object>> rows = rows("SELECT * FROM retail_mis_master WHERE id = ? AND is_active IS TRUE LIMIT 1", id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Master not found");
        }
        return rows.getFirst();
    }

    private Map<String, Object> masterById(Long id) {
        return rowById("retail_mis_master", id, "Master not found");
    }

    private Map<String, Object> activeStructureById(Long id) {
        List<Map<String, Object>> rows = rows("SELECT * FROM retail_mis_structure_item WHERE id = ? AND is_active IS TRUE LIMIT 1", id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "MIS structure row not found.");
        }
        return rows.getFirst();
    }

    private boolean activeMasterExists(Long companyId, Long masterId) {
        return exists("""
                SELECT 1
                FROM retail_mis_master
                WHERE company_id = ? AND id = ? AND is_active IS TRUE
                LIMIT 1
                """, companyId, masterId);
    }

    private void validateMasterIds(Long companyId, List<Map<String, Object>> rows) {
        Set<Long> ids = new LinkedHashSet<>();
        for (Map<String, Object> row : rows) {
            if ("master".equals(mappingMode(first(row, "mode")))) {
                Long id = asLong(first(row, "master_id", "masterId"));
                if (id != null) {
                    ids.add(id);
                }
            }
        }
        if (ids.isEmpty()) {
            return;
        }
        Set<Long> valid = new LinkedHashSet<>(rows("""
                SELECT id
                FROM retail_mis_master
                WHERE company_id = ? AND is_active IS TRUE
                """, companyId).stream().map(row -> asLong(row.get("id"))).filter(Objects::nonNull).toList());
        ids.removeAll(valid);
        if (!ids.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid master ids: " + ids);
        }
    }

    private void validateLedgerMappingDependencies(Long companyId, List<Map<String, Object>> rows) {
        Set<String> validIdentifiers = new LinkedHashSet<>(rows("""
                SELECT identifier
                FROM retail_mis_structure_item
                WHERE company_id = ? AND is_active IS TRUE AND is_calculated IS FALSE
                """, companyId).stream().map(row -> normalizeKey(row.get("identifier"))).toList());
        if (validIdentifiers.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "No MIS structure identifiers available for mapping.");
        }
        Set<String> validLedgers = new LinkedHashSet<>(rows("""
                SELECT name
                FROM retail_mis_ledger
                WHERE company_id = ?
                """, companyId).stream().map(row -> normalizeKey(row.get("name"))).toList());
        if (validLedgers.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "No Retail MIS ledgers available. Fetch ledgers first.");
        }
        Set<String> invalidIdentifiers = new LinkedHashSet<>();
        Set<String> invalidLedgers = new LinkedHashSet<>();
        for (Map<String, Object> row : rows) {
            String ledger = clean(first(row, "ledger_name", "ledgerName"));
            String identifier = clean(first(row, "identifier"));
            if (ledger.isBlank() || identifier.isBlank()) {
                continue;
            }
            if (!validLedgers.contains(normalizeKey(ledger))) {
                invalidLedgers.add(ledger);
            }
            if (!validIdentifiers.contains(normalizeKey(identifier))) {
                invalidIdentifiers.add(identifier);
            }
        }
        if (!invalidIdentifiers.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid identifier(s): " + invalidIdentifiers + ". Use non-calculated MIS identifiers only.");
        }
        if (!invalidLedgers.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid ledger(s): " + invalidLedgers + ". Fetch ledgers into Retail MIS and retry.");
        }
    }

    private Map<String, Object> listLedgerTable(String table, Long companyId, String search, Integer page, Integer pageSize, String primaryGroups, boolean includeSourceKind) {
        int p = safePage(page);
        int size = safePageSize(pageSize, 5000);
        List<Object> params = new ArrayList<>();
        params.add(companyId);
        String where = "WHERE company_id = ?";
        if (!clean(search).isBlank()) {
            where += " AND name ILIKE ?";
            params.add("%" + clean(search) + "%");
        }
        List<Map<String, Object>> allRows = rows("""
                SELECT id, name, parent, primary_group, is_revenue, opening_balance, closing_balance""" + (includeSourceKind ? ", source_kind" : "") + """
                FROM """ + table + " " + where + """
                ORDER BY lower(name), id
                """, params.toArray());
        Set<String> requestedGroups = parseCsv(primaryGroups).stream().map(this::normalizeGroupKey).collect(LinkedHashSet::new, Set::add, Set::addAll);
        requestedGroups.remove("");
        GroupIndex groupIndex = buildGroupIndex(companyId);
        List<Map<String, Object>> filtered = requestedGroups.isEmpty()
                ? allRows
                : allRows.stream().filter(row -> requestedGroups.contains(normalizeGroupKey(resolvePrimaryGroup(row.get("primary_group"), row.get("parent"), groupIndex)))).toList();
        int total = filtered.size();
        int start = Math.min((p - 1) * size, total);
        int end = Math.min(start + size, total);
        List<Map<String, Object>> items = filtered.subList(start, end).stream().map(row -> {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("id", row.get("id"));
            out.put("name", row.get("name"));
            out.put("parent", row.get("parent"));
            out.put("primary_group", blankToNull(resolvePrimaryGroup(row.get("primary_group"), row.get("parent"), groupIndex)));
            out.put("is_revenue", asBoolean(row.get("is_revenue"), false));
            out.put("opening_balance", toDouble(row.get("opening_balance")));
            out.put("closing_balance", toDouble(row.get("closing_balance")));
            if (includeSourceKind) {
                out.put("source_kind", clean(row.get("source_kind")).isBlank() ? "connector" : clean(row.get("source_kind")));
            }
            return out;
        }).toList();
        return map("total", total, "page", p, "page_size", size, "items", items);
    }

    private GroupIndex buildGroupIndex(Long companyId) {
        if (!tableExists("group_master")) {
            return new GroupIndex(Map.of(), Map.of());
        }
        Map<String, String> parentByKey = new LinkedHashMap<>();
        Map<String, String> displayByKey = new LinkedHashMap<>();
        for (Map<String, Object> row : rows("SELECT name, parent FROM group_master WHERE company_id = ?", companyId)) {
            String name = clean(row.get("name"));
            if (name.isBlank()) {
                continue;
            }
            String key = normalizeGroupKey(name);
            parentByKey.put(key, blankToNull(normalizeGroupKey(row.get("parent"))));
            displayByKey.put(key, name);
        }
        return new GroupIndex(parentByKey, displayByKey);
    }

    private String resolvePrimaryGroup(Object primaryGroup, Object parent, GroupIndex groupIndex) {
        String explicit = clean(primaryGroup);
        if (!explicit.isBlank()) {
            return explicit;
        }
        String currentRaw = clean(parent);
        if (currentRaw.isBlank()) {
            return "";
        }
        String currentKey = normalizeGroupKey(currentRaw);
        Set<String> visited = new LinkedHashSet<>();
        String lastKnown = currentKey;
        while (!currentKey.isBlank() && visited.add(currentKey)) {
            lastKnown = currentKey;
            String parentKey = groupIndex.parentByKey().get(currentKey);
            if (parentKey == null || parentKey.isBlank()) {
                break;
            }
            currentKey = parentKey;
        }
        return groupIndex.displayByKey().getOrDefault(currentKey, groupIndex.displayByKey().getOrDefault(lastKnown, currentRaw));
    }

    private record GroupIndex(Map<String, String> parentByKey, Map<String, String> displayByKey) {
    }

    private record ReportResult(List<Map<String, Object>> rows) {
    }

    private ReportResult storeReport(List<Map<String, Object>> mapped, List<Map<String, Object>> allocable, boolean includeAllocable, List<String> notes) {
        Map<String, Map<String, Object>> buckets = new LinkedHashMap<>();
        for (Map<String, Object> entry : mapped) {
            if (!Set.of("retail", "franchise").contains(normalizeKey(entry.get("type")))) {
                continue;
            }
            String key = clean(entry.get("master_id"));
            Map<String, Object> bucket = buckets.computeIfAbsent(key, ignored -> totalsRow(map(
                    "store_code", entry.get("store_code"),
                    "store_name", entry.get("store_name"),
                    "type", entry.get("type"),
                    "category", entry.get("category"),
                    "state", entry.get("state"),
                    "city", entry.get("city")
            )));
            addEntry(bucket, entry);
        }
        List<Map<String, Object>> rows = new ArrayList<>(buckets.values());
        rows.sort(Comparator.comparing(row -> normalizeKey(row.get("store_name")) + "|" + normalizeKey(row.get("store_code"))));
        if (includeAllocable && !allocable.isEmpty()) {
            Map<String, Object> allocRow = totalsRow(map("store_code", "-", "store_name", "Allocable (Unassigned)", "type", "Allocable", "category", "-", "state", "-", "city", "-"));
            allocable.forEach(entry -> addEntry(allocRow, entry));
            rows.add(allocRow);
            notes.add("Allocable cost centres are grouped separately.");
        }
        return new ReportResult(rows);
    }

    private List<Map<String, Object>> bucketReport(List<Map<String, Object>> mapped, String outputKey, String sourceKey, List<Map<String, Object>> allocable, boolean includeAllocable, String allocableValue, List<String> notes, String note) {
        Map<String, Map<String, Object>> buckets = new LinkedHashMap<>();
        for (Map<String, Object> entry : mapped) {
            String value = clean(entry.get(sourceKey)).isBlank() ? "Unknown" : clean(entry.get(sourceKey));
            Map<String, Object> bucket = buckets.computeIfAbsent(normalizeKey(value), ignored -> totalsRow(map(outputKey, value)));
            addEntry(bucket, entry);
        }
        List<Map<String, Object>> rows = new ArrayList<>(buckets.values());
        rows.sort(Comparator.comparing(row -> normalizeKey(row.get(outputKey))));
        if (includeAllocable && !allocable.isEmpty()) {
            Map<String, Object> allocRow = totalsRow(map(outputKey, allocableValue));
            allocable.forEach(entry -> addEntry(allocRow, entry));
            rows.add(allocRow);
            notes.add(note);
        }
        return rows;
    }

    private List<Map<String, Object>> branchReport(List<Map<String, Object>> mapped) {
        Map<String, Map<String, Object>> buckets = new LinkedHashMap<>();
        for (Map<String, Object> entry : mapped) {
            String key = clean(entry.get("state")) + "|" + clean(entry.get("city")) + "|" + clean(entry.get("store_code")) + "|" + clean(entry.get("store_name"));
            Map<String, Object> bucket = buckets.computeIfAbsent(key, ignored -> totalsRow(map(
                    "state", entry.get("state"),
                    "city", entry.get("city"),
                    "store_code", entry.get("store_code"),
                    "store_name", entry.get("store_name"),
                    "type", entry.get("type"),
                    "category", entry.get("category")
            )));
            addEntry(bucket, entry);
        }
        List<Map<String, Object>> rows = new ArrayList<>(buckets.values());
        rows.sort(Comparator.comparing(row -> normalizeKey(row.get("state")) + "|" + normalizeKey(row.get("city")) + "|" + normalizeKey(row.get("store_name"))));
        return rows;
    }

    private List<Map<String, Object>> categoryReport(List<Map<String, Object>> mapped, List<Map<String, Object>> allocable, boolean includeAllocable, List<String> notes) {
        Map<String, Map<String, Object>> buckets = new LinkedHashMap<>();
        for (Map<String, Object> entry : mapped) {
            String key = normalizeKey(entry.get("type")) + "|" + normalizeKey(entry.get("category"));
            Map<String, Object> bucket = buckets.computeIfAbsent(key, ignored -> totalsRow(map("type", entry.get("type"), "category", entry.get("category"))));
            addEntry(bucket, entry);
        }
        List<Map<String, Object>> rows = new ArrayList<>(buckets.values());
        rows.sort(Comparator.comparing(row -> normalizeKey(row.get("type")) + "|" + normalizeKey(row.get("category"))));
        if (includeAllocable && !allocable.isEmpty()) {
            Map<String, Object> allocRow = totalsRow(map("type", "Allocable", "category", "Allocable"));
            allocable.forEach(entry -> addEntry(allocRow, entry));
            rows.add(allocRow);
            notes.add("Allocable cost centres are shown as a separate category bucket.");
        }
        return rows;
    }

    private List<Map<String, Object>> stockAgeingSummary(List<Map<String, Object>> mapped, List<Map<String, Object>> allocable, boolean includeAllocable) {
        Map<String, Map<String, Object>> buckets = new LinkedHashMap<>();
        for (Map<String, Object> entry : mapped) {
            String key = "mapped::" + normalizeKey(entry.get("source_kind"));
            Map<String, Object> bucket = buckets.computeIfAbsent(key, ignored -> totalsRow(map("bucket", "Mapped Masters", "source_kind", entry.get("source_kind"), "age_bucket", "Not Available")));
            addEntry(bucket, entry);
        }
        if (includeAllocable) {
            for (Map<String, Object> entry : allocable) {
                String key = "allocable::" + normalizeKey(entry.get("source_kind"));
                Map<String, Object> bucket = buckets.computeIfAbsent(key, ignored -> totalsRow(map("bucket", "Allocable", "source_kind", entry.get("source_kind"), "age_bucket", "Not Available")));
                addEntry(bucket, entry);
            }
        }
        List<Map<String, Object>> rows = new ArrayList<>(buckets.values());
        rows.sort(Comparator.comparing(row -> normalizeKey(row.get("bucket")) + "|" + normalizeKey(row.get("source_kind"))));
        return rows;
    }

    private Map<String, Object> totalsRow(Map<String, Object> base) {
        Map<String, Object> out = new LinkedHashMap<>(base);
        out.put("cost_centre_count", 0);
        out.put("dr_amount", 0.0);
        out.put("cr_amount", 0.0);
        out.put("net_amount", 0.0);
        out.put("line_count", 0);
        out.put("voucher_count", 0);
        return out;
    }

    private void addEntry(Map<String, Object> bucket, Map<String, Object> entry) {
        bucket.put("cost_centre_count", asInt(bucket.get("cost_centre_count"), 0) + 1);
        bucket.put("dr_amount", toDouble(bucket.get("dr_amount")) + toDouble(entry.get("dr_amount")));
        bucket.put("cr_amount", toDouble(bucket.get("cr_amount")) + toDouble(entry.get("cr_amount")));
        bucket.put("net_amount", toDouble(bucket.get("net_amount")) + toDouble(entry.get("net_amount")));
        bucket.put("line_count", asInt(bucket.get("line_count"), 0) + asInt(entry.get("line_count"), 0));
        bucket.put("voucher_count", asInt(bucket.get("voucher_count"), 0) + asInt(entry.get("voucher_count"), 0));
    }

    private Map<String, Object> reportTotals(List<Map<String, Object>> rows) {
        Map<String, Object> totals = totalsRow(Map.of());
        for (Map<String, Object> row : rows) {
            totals.put("cost_centre_count", asInt(totals.get("cost_centre_count"), 0) + asInt(row.get("cost_centre_count"), 0));
            totals.put("dr_amount", toDouble(totals.get("dr_amount")) + toDouble(row.get("dr_amount")));
            totals.put("cr_amount", toDouble(totals.get("cr_amount")) + toDouble(row.get("cr_amount")));
            totals.put("net_amount", toDouble(totals.get("net_amount")) + toDouble(row.get("net_amount")));
            totals.put("line_count", asInt(totals.get("line_count"), 0) + asInt(row.get("line_count"), 0));
            totals.put("voucher_count", asInt(totals.get("voucher_count"), 0) + asInt(row.get("voucher_count"), 0));
        }
        return totals;
    }

    private Map<String, String> col(String key, String label) {
        return Map.of("key", key, "label", label);
    }

    private void seedStructureLibraryDefaults(Long companyId) {
        if (exists("SELECT 1 FROM retail_mis_structure_library_item WHERE company_id = ? LIMIT 1", companyId)) {
            return;
        }
        seedDefaultsFor(companyId, "profit_loss", Map.ofEntries(
                Map.entry("Revenue", Map.of(
                        "Sale of Goods", List.of("Retail Sales", "Wholesale Sales", "Online Sales", "Franchise Sales"),
                        "Service Income", List.of("Service Charges", "Consultancy Income", "AMC Income"),
                        "Export Sales", List.of("Export Retail", "Export Wholesale"),
                        "Domestic Sales", List.of("Domestic Retail", "Domestic Wholesale"),
                        "Other Operating Revenue", List.of("Scrap Sales", "Recovery from Customers", "Operational Misc Income")
                )),
                Map.entry("Other Income", Map.of(
                        "Interest Income", List.of("Bank Interest", "FD Interest", "Interest on Loans"),
                        "Commission Income", List.of("Sales Commission", "Referral Commission"),
                        "Discount Received", List.of("Purchase Discount", "Cash Discount Received"),
                        "Rental Income", List.of("Property Rent", "Equipment Rent"),
                        "Miscellaneous Income", List.of("Sundry Income", "Prior Period Income")
                )),
                Map.entry("Cost of Goods Sold", Map.of(
                        "Opening Stock", List.of("Opening RM", "Opening FG", "Opening Trading Stock"),
                        "Purchases", List.of("Raw Material Purchase", "Trading Goods Purchase", "Packing Material Purchase"),
                        "Direct Expenses", List.of("Freight Inward", "Loading and Unloading", "Factory Direct Expense"),
                        "Closing Stock Adjustment", List.of("Closing RM", "Closing FG", "Closing Trading Stock")
                )),
                Map.entry("Employee Benefits Expense", Map.of(
                        "Salaries and Wages", List.of("Office Salaries", "Factory Wages", "Contract Labour"),
                        "Bonus and Incentives", List.of("Sales Incentives", "Performance Bonus"),
                        "PF and ESIC", List.of("Employer PF", "Employer ESIC"),
                        "Staff Welfare", List.of("Food and Refreshment", "Medical Welfare", "Uniform Expense")
                )),
                Map.entry("Finance Cost", Map.of(
                        "Interest on Borrowings", List.of("Term Loan Interest", "CC/OD Interest", "Unsecured Loan Interest"),
                        "Bank Charges", List.of("Bank Charges", "Cheque Bounce Charges", "Payment Gateway Charges"),
                        "Processing Charges", List.of("Loan Processing Charges", "LC/BG Charges"),
                        "Foreign Exchange Loss", List.of("Forex Realized Loss", "Forex Unrealized Loss")
                )),
                Map.entry("Depreciation and Amortization", Map.of(
                        "Depreciation", List.of("Building Depreciation", "Plant Depreciation", "Computer Depreciation"),
                        "Amortization", List.of("Software Amortization", "Intangible Amortization")
                )),
                Map.entry("Other Expenses", Map.of(
                        "Rent", List.of("Office Rent", "Warehouse Rent", "Store Rent"),
                        "Power and Fuel", List.of("Electricity", "Diesel", "Gas"),
                        "Repairs and Maintenance", List.of("Building Maintenance", "Machine Maintenance", "IT Maintenance"),
                        "Selling and Distribution", List.of("Advertisement", "Freight Outward", "Commission on Sales"),
                        "Administrative Expenses", List.of("Professional Fees", "Printing and Stationery", "Telephone and Internet")
                )),
                Map.entry("Tax Expense", Map.of(
                        "Current Tax", List.of("Income Tax Current Year", "MAT"),
                        "Deferred Tax", List.of("Deferred Tax Liability", "Deferred Tax Asset")
                )),
                Map.entry("Extraordinary Items", Map.of(
                        "Exceptional Income", List.of("Profit on Sale of Asset", "Insurance Claim Income"),
                        "Exceptional Expense", List.of("Loss on Sale of Asset", "One-time Settlement Loss")
                ))
        ));
        seedDefaultsFor(companyId, "balance_sheet", Map.ofEntries(
                Map.entry("Equity", Map.of(
                        "Share Capital", List.of("Equity Share Capital", "Preference Share Capital"),
                        "Reserves and Surplus", List.of("General Reserve", "Securities Premium", "Capital Reserve"),
                        "Retained Earnings", List.of("Opening Retained Earnings", "Current Year Earnings"),
                        "Other Equity", List.of("OCI Reserve", "ESOP Reserve")
                )),
                Map.entry("Non-Current Liabilities", Map.of(
                        "Long-term Borrowings", List.of("Term Loans", "Debentures", "Unsecured Long-term Loans"),
                        "Deferred Tax Liabilities", List.of("DTL on Depreciation", "DTL Others"),
                        "Long-term Provisions", List.of("Provision for Gratuity", "Provision for Leave Encashment"),
                        "Lease Liabilities", List.of("Lease Liability Non-current")
                )),
                Map.entry("Current Liabilities", Map.of(
                        "Short-term Borrowings", List.of("CC/OD", "Short-term Loan", "Current Maturity of LT Debt"),
                        "Trade Payables", List.of("Trade Payables MSME", "Trade Payables Others"),
                        "Other Current Liabilities", List.of("Statutory Payables", "Advance from Customers", "Accrued Expenses"),
                        "Short-term Provisions", List.of("Provision for Expenses", "Provision for Tax")
                )),
                Map.entry("Non-Current Assets", Map.of(
                        "Property Plant and Equipment", List.of("Land", "Building", "Plant and Machinery", "Furniture and Fixtures"),
                        "Capital Work in Progress", List.of("CWIP Civil", "CWIP Machinery"),
                        "Intangible Assets", List.of("Software", "Trademark", "Goodwill"),
                        "Investments", List.of("Investments in Subsidiary", "Long-term Mutual Fund"),
                        "Long-term Loans and Advances", List.of("Security Deposits", "Long-term Advances")
                )),
                Map.entry("Current Assets", Map.of(
                        "Inventories", List.of("Raw Material", "WIP", "Finished Goods", "Trading Stock"),
                        "Trade Receivables", List.of("Receivables < 6 Months", "Receivables > 6 Months"),
                        "Cash and Bank Balances", List.of("Cash in Hand", "Bank Current Account", "Bank Deposit < 3 Months"),
                        "Short-term Loans and Advances", List.of("Advance to Vendors", "Employee Advances"),
                        "Other Current Assets", List.of("Prepaid Expenses", "GST Receivable", "Other Receivables")
                )),
                Map.entry("Contingent Liabilities", Map.of(
                        "Guarantees", List.of("Bank Guarantees", "Corporate Guarantees"),
                        "Claims Not Acknowledged as Debt", List.of("Tax Disputes", "Legal Claims"),
                        "Other Contingent Liabilities", List.of("Performance Guarantees", "Other Contingencies")
                ))
        ));
    }

    private void seedDefaultsFor(Long companyId, String statementType, Map<String, Map<String, List<String>>> mains) {
        int order = 10;
        for (Map.Entry<String, Map<String, List<String>>> main : mains.entrySet()) {
            insertLibraryDefault(companyId, statementType, main.getKey(), null, null, order);
            for (Map.Entry<String, List<String>> sub : main.getValue().entrySet()) {
                insertLibraryDefault(companyId, statementType, main.getKey(), sub.getKey(), null, order);
                for (String subSub : sub.getValue()) {
                    insertLibraryDefault(companyId, statementType, main.getKey(), sub.getKey(), subSub, order);
                }
            }
            order += 10;
        }
    }

    private void insertLibraryDefault(Long companyId, String statementType, String main, String sub, String subSub, int displayOrder) {
        jdbc().update("""
                INSERT INTO retail_mis_structure_library_item (
                    company_id, statement_type, main_category, sub_category, sub_sub_category,
                    display_order, is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, true, now(), now())
                """, companyId, statementType, main, sub, subSub, displayOrder);
    }

    private boolean libraryExists(Long companyId, String statementType, String main, String sub, String subSub, Long excludeId) {
        List<Object> params = new ArrayList<>(List.of(companyId, statementType, normalizeKey(main), normalizeKey(sub), normalizeKey(subSub)));
        String sql = """
                SELECT 1
                FROM retail_mis_structure_library_item
                WHERE company_id = ? AND statement_type = ?
                  AND lower(main_category) = ?
                  AND lower(coalesce(sub_category, '')) = ?
                  AND lower(coalesce(sub_sub_category, '')) = ?
                """;
        if (excludeId != null) {
            sql += " AND id <> ?";
            params.add(excludeId);
        }
        sql += " LIMIT 1";
        return exists(sql, params.toArray());
    }

    private int nextLibraryDisplayOrder(Long companyId, String statementType) {
        Integer max = jdbc().queryForObject("""
                SELECT COALESCE(MAX(display_order), 0)
                FROM retail_mis_structure_library_item
                WHERE company_id = ? AND statement_type = ?
                  AND coalesce(nullif(btrim(sub_category), ''), '') = ''
                  AND coalesce(nullif(btrim(sub_sub_category), ''), '') = ''
                """, Integer.class, companyId, statementType);
        return (max == null ? 0 : max) + 10;
    }

    private Integer mainCategoryDisplayOrder(Long companyId, String statementType, String mainCategory) {
        List<Map<String, Object>> rows = rows("""
                SELECT display_order
                FROM retail_mis_structure_library_item
                WHERE company_id = ? AND statement_type = ? AND lower(main_category) = lower(?)
                  AND coalesce(nullif(btrim(sub_category), ''), '') = ''
                  AND coalesce(nullif(btrim(sub_sub_category), ''), '') = ''
                ORDER BY display_order, id
                LIMIT 1
                """, companyId, statementType, mainCategory);
        return rows.isEmpty() ? null : asInt(rows.getFirst().get("display_order"), 0);
    }

    private Map<String, Integer> mainCategoryOrderMap(Long companyId, String statementType) {
        Map<String, Integer> out = new LinkedHashMap<>();
        int rank = 1;
        for (Map<String, Object> row : rows("""
                SELECT main_category
                FROM retail_mis_structure_library_item
                WHERE company_id = ? AND statement_type = ?
                  AND coalesce(nullif(btrim(sub_category), ''), '') = ''
                  AND coalesce(nullif(btrim(sub_sub_category), ''), '') = ''
                ORDER BY display_order, lower(main_category), id
                """, companyId, statementType)) {
            out.putIfAbsent(normalizeKey(row.get("main_category")), rank++);
        }
        return out;
    }

    private void syncLibraryChildrenDisplayOrder(Long companyId, String statementType) {
        jdbc().update("""
                UPDATE retail_mis_structure_library_item child
                SET display_order = parent.display_order, updated_at = now()
                FROM retail_mis_structure_library_item parent
                WHERE child.company_id = parent.company_id
                  AND child.statement_type = parent.statement_type
                  AND lower(child.main_category) = lower(parent.main_category)
                  AND child.company_id = ?
                  AND child.statement_type = ?
                  AND coalesce(nullif(btrim(parent.sub_category), ''), '') = ''
                  AND coalesce(nullif(btrim(parent.sub_sub_category), ''), '') = ''
                  AND (
                    coalesce(nullif(btrim(child.sub_category), ''), '') <> ''
                    OR coalesce(nullif(btrim(child.sub_sub_category), ''), '') <> ''
                  )
                """, companyId, statementType);
    }

    private void syncStructureDisplayOrder(Long companyId, String statementType) {
        Map<String, Integer> order = mainCategoryOrderMap(companyId, statementType);
        for (Map.Entry<String, Integer> entry : order.entrySet()) {
            jdbc().update("""
                    UPDATE retail_mis_structure_item
                    SET display_order = ?, updated_at = now()
                    WHERE company_id = ? AND statement_type = ? AND lower(main_category) = ?
                    """, entry.getValue() * 10, companyId, statementType, entry.getKey());
        }
    }

    private String resolveStructureIdentifier(Long companyId, String statementType, String main, String sub, String subSub, String preferred, Long excludeId) {
        String base = clean(preferred).isBlank() ? buildIdentifier(statementType, main, sub, subSub) : clean(preferred);
        if (base.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Unable to generate identifier. Provide a valid category name.");
        }
        if (!identifierExists(companyId, base, excludeId)) {
            return base;
        }
        if (!clean(preferred).isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Identifier \"" + base + "\" already exists.");
        }
        for (int seq = 2; seq < 10_000; seq++) {
            String candidate = base + "_" + seq;
            if (candidate.length() > 160) {
                candidate = candidate.substring(0, 160);
            }
            if (!identifierExists(companyId, candidate, excludeId)) {
                return candidate;
            }
        }
        throw new ApiException(HttpStatus.BAD_REQUEST, "Unable to generate unique identifier.");
    }

    private boolean identifierExists(Long companyId, String identifier, Long excludeId) {
        List<Object> params = new ArrayList<>(List.of(companyId, identifier));
        String sql = """
                SELECT 1
                FROM retail_mis_structure_item
                WHERE company_id = ? AND is_active IS TRUE AND lower(identifier) = lower(?)
                """;
        if (excludeId != null) {
            sql += " AND id <> ?";
            params.add(excludeId);
        }
        sql += " LIMIT 1";
        return exists(sql, params.toArray());
    }

    private String buildIdentifier(String statementType, String main, String sub, String subSub) {
        List<String> parts = new ArrayList<>();
        parts.add("profit_loss".equals(statementType) ? "pl" : "bs");
        parts.add(slugPart(main));
        parts.add(slugPart(sub));
        parts.add(slugPart(subSub));
        String value = String.join("_", parts.stream().filter(part -> !part.isBlank()).toList());
        return value.length() > 160 ? value.substring(0, 160) : value;
    }

    private String slugPart(Object value) {
        return clean(value).toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "_")
                .replaceAll("_+", "_")
                .replaceAll("^_+|_+$", "");
    }

    private void pruneCostCentreMappings(Long companyId, List<Map<String, Object>> rows) {
        Set<String> validNames = rows.stream().map(row -> normalizeKey(row.get("name"))).collect(LinkedHashSet::new, Set::add, Set::addAll);
        if (validNames.isEmpty()) {
            jdbc().update("DELETE FROM retail_mis_cost_centre_mapping WHERE company_id = ?", companyId);
            return;
        }
        for (Map<String, Object> row : rows("SELECT id, cost_centre_name FROM retail_mis_cost_centre_mapping WHERE company_id = ?", companyId)) {
            if (!validNames.contains(normalizeKey(row.get("cost_centre_name")))) {
                jdbc().update("DELETE FROM retail_mis_cost_centre_mapping WHERE id = ?", row.get("id"));
            }
        }
    }

    private void pruneLedgerMappings(Long companyId, List<Map<String, Object>> rows) {
        Set<String> validNames = rows.stream().map(row -> normalizeKey(row.get("name"))).collect(LinkedHashSet::new, Set::add, Set::addAll);
        if (validNames.isEmpty()) {
            jdbc().update("DELETE FROM retail_mis_ledger_mapping WHERE company_id = ?", companyId);
            return;
        }
        for (Map<String, Object> row : rows("SELECT id, ledger_name FROM retail_mis_ledger_mapping WHERE company_id = ?", companyId)) {
            if (!validNames.contains(normalizeKey(row.get("ledger_name")))) {
                jdbc().update("DELETE FROM retail_mis_ledger_mapping WHERE id = ?", row.get("id"));
            }
        }
    }

    private List<Map<String, Object>> normalizeNamedRows(List<Map<String, Object>> sourceRows) {
        List<Map<String, Object>> normalized = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Map<String, Object> row : sourceRows) {
            String name = clean(first(row, "name"));
            if (name.isBlank() || !seen.add(normalizeKey(name))) {
                continue;
            }
            Map<String, Object> copy = new LinkedHashMap<>(row);
            copy.put("name", name);
            normalized.add(copy);
        }
        return normalized;
    }

    private Map<String, Map<String, Object>> byNormalizedKey(List<Map<String, Object>> rows, String field) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            out.put(normalizeKey(row.get(field)), row);
        }
        return out;
    }

    private Long idByCompanyAndLower(String table, String column, Long companyId, String value) {
        List<Map<String, Object>> rows = rows("SELECT id FROM " + table + " WHERE company_id = ? AND lower(" + column + ") = lower(?) LIMIT 1", companyId, value);
        return rows.isEmpty() ? null : asLong(rows.getFirst().get("id"));
    }

    private List<Map<String, Object>> rows(String sql, Object... args) {
        return payloadRows(jdbc().queryForList(sql, args));
    }

    private Map<String, Object> rowById(String table, Long id, String detail) {
        if (!tableExists(table)) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Required table is not available for Java route: " + table);
        }
        List<Map<String, Object>> rows = rows("SELECT * FROM " + table + " WHERE id = ? LIMIT 1", id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, detail);
        }
        return rows.getFirst();
    }

    private boolean exists(String sql, Object... args) {
        return !jdbc().queryForList(sql, args).isEmpty();
    }

    private long count(String sql, Object... args) {
        Long value = jdbc().queryForObject(sql, Long.class, args);
        return value == null ? 0L : value;
    }

    private boolean tableExists(String tableName) {
        try {
            Boolean exists = jdbc().queryForObject("""
                    SELECT EXISTS (
                        SELECT 1
                        FROM information_schema.tables
                        WHERE table_schema = 'public'
                          AND table_name = ?
                    )
                    """, Boolean.class, tableName);
            return Boolean.TRUE.equals(exists);
        } catch (DataAccessException exc) {
            return false;
        }
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is not configured for this Java route.");
        }
        return jdbcTemplate;
    }

    private List<Map<String, Object>> payloadRows(List<Map<String, Object>> rows) {
        return rows.stream().map(this::payloadRow).toList();
    }

    private Map<String, Object> payloadRow(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        row.forEach((key, value) -> out.put(key, normalizeValue(value)));
        return out;
    }

    private Object normalizeValue(Object value) {
        if (value instanceof Timestamp timestamp) {
            return OffsetDateTime.ofInstant(timestamp.toInstant(), ZoneOffset.UTC).toString();
        }
        if (value instanceof Date date) {
            return date.toLocalDate().toString();
        }
        if (value instanceof BigDecimal decimal) {
            return decimal.doubleValue();
        }
        if (value != null && "org.postgresql.util.PGobject".equals(value.getClass().getName())) {
            return parseJson(String.valueOf(value));
        }
        return value;
    }

    private Object parseJson(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return objectMapper.readValue(raw, JSON_VALUE);
        } catch (JsonProcessingException exc) {
            return raw;
        }
    }

    private String json(Object value, Object fallback) {
        Object source = value == null ? fallback : value;
        try {
            return objectMapper.writeValueAsString(source);
        } catch (JsonProcessingException exc) {
            return "{}";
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

    private List<Map<String, Object>> asMapList(Object value) {
        if (!(value instanceof List<?> list)) {
            return List.of();
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object item : list) {
            if (item instanceof Map<?, ?> map) {
                Map<String, Object> row = new LinkedHashMap<>();
                map.forEach((key, val) -> row.put(String.valueOf(key), val));
                out.add(row);
            }
        }
        return out;
    }

    private List<?> asList(Object value) {
        return value instanceof List<?> list ? list : List.of();
    }

    private List<String> parseCsv(String value) {
        if (clean(value).isBlank()) {
            return List.of();
        }
        List<String> out = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (String part : value.split(",")) {
            String clean = clean(part);
            if (!clean.isBlank() && seen.add(clean.toLowerCase(Locale.ROOT))) {
                out.add(clean);
            }
        }
        return out;
    }

    private Map<String, Object> map(Object... pairs) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int i = 0; i + 1 < pairs.length; i += 2) {
            out.put(String.valueOf(pairs[i]), pairs[i + 1]);
        }
        return out;
    }

    private String validStatementType(Object value, String detail) {
        String text = clean(value);
        if (!STATEMENT_TYPES.contains(text)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, detail);
        }
        return text;
    }

    private String validStatementTypeOrNull(Object value) {
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        if (!STATEMENT_TYPES.contains(text)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid statement_type");
        }
        return text;
    }

    private String mappingMode(Object value) {
        String mode = clean(value);
        if (mode.isBlank()) {
            return "master";
        }
        if (!Set.of("master", "allocable").contains(mode)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid mapping mode");
        }
        return mode;
    }

    private String sourceKind(Object value, String fallback) {
        String source = clean(value);
        if (Set.of("manual", "connector").contains(source)) {
            return source;
        }
        return fallback;
    }

    private String normalizeKey(Object value) {
        return clean(value).toLowerCase(Locale.ROOT);
    }

    private String normalizeGroupKey(Object value) {
        return clean(value).replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    private String clean(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    private String blankToNull(Object value) {
        String text = clean(value);
        return text.isBlank() ? null : text;
    }

    private String requireText(Object value, String detail) {
        String text = clean(value);
        if (text.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, detail);
        }
        return text;
    }

    private Long requireLong(Object value, String detail) {
        Long parsed = asLong(value);
        if (parsed == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, detail);
        }
        return parsed;
    }

    private Long asLong(Object value) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        try {
            return Long.parseLong(text);
        } catch (NumberFormatException exc) {
            return null;
        }
    }

    private int asInt(Object value, int fallback) {
        Long parsed = asLong(value);
        return parsed == null ? fallback : parsed.intValue();
    }

    private boolean asBoolean(Object value, boolean fallback) {
        if (value instanceof Boolean bool) {
            return bool;
        }
        if (value instanceof Number number) {
            return number.intValue() != 0;
        }
        String text = clean(value).toLowerCase(Locale.ROOT);
        if (text.isBlank()) {
            return fallback;
        }
        return Set.of("1", "true", "yes", "y", "active").contains(text);
    }

    private BigDecimal number(Object value) {
        if (value instanceof BigDecimal decimal) {
            return decimal;
        }
        if (value instanceof Number number) {
            return BigDecimal.valueOf(number.doubleValue());
        }
        String text = clean(value).replace(",", "");
        if (text.isBlank()) {
            return BigDecimal.ZERO;
        }
        try {
            return new BigDecimal(text);
        } catch (NumberFormatException exc) {
            return BigDecimal.ZERO;
        }
    }

    private BigDecimal optionalNumber(Object value) {
        String text = clean(value);
        return text.isBlank() ? null : number(value);
    }

    private double toDouble(Object value) {
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        try {
            return Double.parseDouble(clean(value));
        } catch (NumberFormatException exc) {
            return 0.0;
        }
    }

    private Date nullableDate(Object value) {
        if (value instanceof Date date) {
            return date;
        }
        if (value instanceof java.util.Date date) {
            return new Date(date.getTime());
        }
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        try {
            return Date.valueOf(LocalDate.parse(text));
        } catch (IllegalArgumentException exc) {
            return null;
        }
    }

    private Timestamp timestamp(Object value) {
        Timestamp parsed = nullableTimestamp(value);
        return parsed == null ? Timestamp.from(Instant.now()) : parsed;
    }

    private Timestamp nullableTimestamp(Object value) {
        if (value instanceof Timestamp timestamp) {
            return timestamp;
        }
        if (value instanceof java.util.Date date) {
            return new Timestamp(date.getTime());
        }
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        try {
            return Timestamp.from(Instant.parse(text));
        } catch (Exception ignored) {
            try {
                return Timestamp.valueOf(text);
            } catch (IllegalArgumentException exc) {
                return null;
            }
        }
    }

    private int safePage(Integer page) {
        return Math.max(1, page == null ? 1 : page);
    }

    private int safePageSize(Integer pageSize, int max) {
        return Math.max(1, Math.min(max, pageSize == null ? 500 : pageSize));
    }
}
