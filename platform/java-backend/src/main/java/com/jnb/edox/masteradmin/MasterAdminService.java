package com.jnb.edox.masteradmin;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import com.jnb.edox.auth.AuthenticatedUser;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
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
public class MasterAdminService {

    private static final Set<String> VALID_ROLES = Set.of("USER", "ADMIN", "MASTER_ADMIN");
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
    private static final Map<String, String> MODULE_LABELS = Map.ofEntries(
            Map.entry("admin", "Admin"),
            Map.entry("external_connectors", "External Connectors"),
            Map.entry("connectors", "Connectors"),
            Map.entry("compliance", "Compliance"),
            Map.entry("gst_portal", "GST Portal"),
            Map.entry("finance_reporting", "Finance Reporting"),
            Map.entry("books_closure", "Books Closure"),
            Map.entry("payroll", "Payroll"),
            Map.entry("kyc", "KYC"),
            Map.entry("tracker", "Tracker"),
            Map.entry("team", "TEAM"),
            Map.entry("books", "Books"),
            Map.entry("debtors_followup", "Debtors Follow-up")
    );
    private static final int DEFAULT_LICENSE_DAYS = 365;
    private static final int DEFAULT_COLLABORATORS = 5;

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();
    private final ObjectMapper objectMapper = new ObjectMapper();

    public MasterAdminService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
    }

    public AuthenticatedUser requireMasterAdmin(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        if (!user.isMasterAdmin()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "You do not have Master Admin access.");
        }
        return user;
    }

    public Map<String, Object> dashboard() {
        try {
            long totalLicenses = count("workspace_licenses", null, List.of());
            long activeUsers = count("global_users", "is_active IS TRUE", List.of());
            long organizations = count("companies", null, List.of());
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("total_licenses", totalLicenses);
            payload.put("active_users", activeUsers);
            payload.put("organizations", organizations);
            payload.put("expiring_licenses", count("licenses", "is_active IS TRUE AND expires_at BETWEEN now() AND now() + interval '30 days'", List.of()));
            payload.put("empty_state", totalLicenses == 0 && activeUsers == 0 && organizations == 0);
            return payload;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listLicenses(int page, int pageSize) {
        Page paging = page(page, pageSize);
        try {
            long total = count("workspace_licenses", null, List.of());
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT wl.id, wl.license_name, wl.owner_username, wl.is_active, wl.created_at, wl.updated_at,
                           l.id AS business_license_id, l.status AS license_status, l.plan_name, l.max_collaborators, l.expires_at
                    FROM workspace_licenses wl
                    LEFT JOIN LATERAL (
                        SELECT id, status, plan_name, max_collaborators, expires_at
                        FROM licenses
                        WHERE workspace_id = wl.id
                        ORDER BY CASE WHEN is_active THEN 1 ELSE 0 END DESC, id DESC
                        LIMIT 1
                    ) l ON TRUE
                    ORDER BY wl.created_at DESC NULLS LAST, wl.id DESC
                    LIMIT ? OFFSET ?
                    """,
                    paging.pageSize(),
                    paging.offset()
            );
            List<Map<String, Object>> items = rows.stream().map(row -> orderedMap(
                    "id", asLong(row.get("id")),
                    "business_license_id", asLong(row.get("business_license_id")),
                    "license_name", row.get("license_name"),
                    "owner_username", row.get("owner_username"),
                    "is_active", asBoolean(row.get("is_active"), true),
                    "license_status", row.get("license_status"),
                    "plan_name", row.get("plan_name"),
                    "max_collaborators", asInteger(row.get("max_collaborators"), 0),
                    "expiry_date", iso(row.get("expires_at")),
                    "created_at", iso(row.get("created_at")),
                    "updated_at", iso(row.get("updated_at"))
            )).toList();
            return pagePayload(total, paging, items);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createLicense(Map<String, Object> payload, AuthenticatedUser currentUser) {
        String licenseName = requireText(payload.get("license_name"), "License name is required.", 2);
        String ownerUsername = requireText(payload.get("owner_username"), "Owner username is required.", 2);
        boolean active = asBoolean(payload.get("is_active"), true);
        String planName = fallback(trimToNull(payload.get("plan_name")), "Standard");
        String planType = fallback(trimToNull(payload.get("plan_type")), "standard");
        int maxCollaborators = Math.max(asInteger(payload.get("max_collaborators"), DEFAULT_COLLABORATORS), 1);
        int licenseDays = Math.max(asInteger(payload.get("license_days"), DEFAULT_LICENSE_DAYS), 1);

        try {
            if (exists("SELECT 1 FROM workspace_licenses WHERE lower(license_name) = lower(?) LIMIT 1", licenseName)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "License name already exists.");
            }
            Long ownerUserId = userIdByUsernameOrEmail(ownerUsername);
            if (ownerUserId == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Owner user not found.");
            }
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO workspace_licenses (license_name, owner_username, is_active, created_at, updated_at)
                    VALUES (?, ?, ?, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    licenseName,
                    ownerUsername,
                    active
            );
            Instant now = Instant.now();
            Timestamp issuedAt = Timestamp.from(now);
            Timestamp expiresAt = Timestamp.from(now.plus(licenseDays, ChronoUnit.DAYS));
            Long businessLicenseId = jdbc().queryForObject(
                    """
                    INSERT INTO licenses (
                        license_key, user_id, workspace_id, status, max_collaborators, allowed_features,
                        issued_at, expires_at, created_by, initial_password_changed, is_active,
                        license_name, plan_name, plan_type, owner_role, start_date, renewal_date, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, CAST(? AS json), ?, ?, ?, TRUE, ?, ?, ?, ?, 'business_owner', ?, ?, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    generateLicenseKey(id),
                    ownerUserId,
                    id,
                    active ? "active" : "inactive",
                    maxCollaborators,
                    json(MODULE_KEYS),
                    issuedAt,
                    expiresAt,
                    createdBy(currentUser),
                    active,
                    licenseName,
                    planName,
                    planType,
                    issuedAt,
                    expiresAt
            );
            jdbc().update(
                    """
                    INSERT INTO license_allowed_access (license_id, allowed_access, created_at, updated_at)
                    VALUES (?, CAST(? AS json), now(), now())
                    ON CONFLICT (license_id)
                    DO UPDATE SET allowed_access = EXCLUDED.allowed_access, updated_at = now()
                    """,
                    businessLicenseId,
                    json(orderedMap("modules", MODULE_KEYS, "entities", Map.of()))
            );
            ensureWorkspaceUserAccess(ownerUserId, id);
            jdbc().update(
                    """
                    INSERT INTO license_user_links (license_id, user_id, role, created_at)
                    VALUES (?, ?, 'owner', now())
                    ON CONFLICT (license_id, user_id) DO UPDATE SET role = EXCLUDED.role
                    """,
                    businessLicenseId,
                    ownerUserId
            );
            return orderedMap("id", id, "business_license_id", businessLicenseId, "message", "License created.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateLicense(long licenseId, Map<String, Object> payload) {
        try {
            ensureLicense(licenseId);
            if (payload.containsKey("is_active")) {
                boolean active = asBoolean(payload.get("is_active"), true);
                jdbc().update("UPDATE workspace_licenses SET is_active = ?, updated_at = now() WHERE id = ?", active, licenseId);
                jdbc().update("UPDATE licenses SET is_active = ?, status = ?, updated_at = now() WHERE workspace_id = ?", active, active ? "active" : "inactive", licenseId);
            }
            if (payload.containsKey("owner_username")) {
                jdbc().update("UPDATE workspace_licenses SET owner_username = ?, updated_at = now() WHERE id = ?", trimToNull(payload.get("owner_username")), licenseId);
            }
            return Map.of("message", "License updated.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listUsers(String search, int page, int pageSize) {
        Page paging = page(page, pageSize);
        String queryText = trim(search);
        boolean hasSearch = !queryText.isBlank();
        List<Object> countParams = new ArrayList<>();
        String where = "";
        if (hasSearch) {
            String like = "%" + queryText.toLowerCase(Locale.ROOT) + "%";
            where = "WHERE lower(username) LIKE ? OR lower(email) LIKE ? OR lower(full_name) LIKE ?";
            countParams.add(like);
            countParams.add(like);
            countParams.add(like);
        }

        try {
            long total = queryCount("SELECT COUNT(*) FROM global_users " + where, countParams);
            List<Object> params = new ArrayList<>(countParams);
            params.add(paging.pageSize());
            params.add(paging.offset());
            String sql = """
                    SELECT id, username, email, phone, full_name, role, is_active, created_at, updated_at
                    FROM global_users
                    """ + where + " ORDER BY created_at DESC NULLS LAST, id DESC LIMIT ? OFFSET ?";
            List<Map<String, Object>> rows = jdbc().queryForList(sql, params.toArray());
            List<Map<String, Object>> items = new ArrayList<>();
            for (Map<String, Object> row : rows) {
                long userId = Objects.requireNonNull(asLong(row.get("id")));
                Map<String, Object> item = userPayload(row);
                item.putAll(userPermissionPayload(userId));
                items.add(item);
            }
            return pagePayload(total, paging, items);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createUser(Map<String, Object> payload) {
        String username = requireText(payload.get("username"), "Username is required.", 3);
        String email = normalizeEmail(requireText(payload.get("email"), "Email is required.", 3));
        String fullName = requireText(payload.get("full_name"), "Full name is required.", 2);
        String password = requireText(payload.get("password"), "Password is required.", 8);
        String phone = trimToNull(payload.get("phone"));
        String role = normalizeRole(String.valueOf(payload.getOrDefault("role", "USER")));
        boolean active = asBoolean(payload.get("is_active"), true);
        if (!VALID_ROLES.contains(role)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid role.");
        }

        try {
            if (exists(
                    "SELECT 1 FROM global_users WHERE lower(username) = lower(?) OR lower(email) = lower(?) LIMIT 1",
                    username,
                    email
            )) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Username or email already exists.");
            }

            long userId = Objects.requireNonNull(jdbc().queryForObject(
                    """
                    INSERT INTO global_users (username, email, phone, full_name, role, is_active, password_hash, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    username,
                    email,
                    phone,
                    fullName,
                    role,
                    active,
                    bcrypt.encode(password)
            ));
            syncUserRoleLinks(userId, role);
            Set<String> desired = desiredPermissions(payload);
            if (!desired.isEmpty()) {
                replaceUserPermissions(userId, desired, false);
            }
            return orderedMap("id", userId, "message", "User created.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getUser(long userId) {
        try {
            Map<String, Object> user = findUser(userId);
            user.putAll(userPermissionPayload(userId));
            return user;
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateUser(long userId, Map<String, Object> payload, AuthenticatedUser currentUser) {
        try {
            ensureUser(userId);
            preventSelfLockout(userId, payload, currentUser);
            if (payload.containsKey("username")) {
                String username = requireText(payload.get("username"), "Username is required.", 3);
                if (exists("SELECT 1 FROM global_users WHERE lower(username) = lower(?) AND id <> ? LIMIT 1", username, userId)) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "Username already exists.");
                }
                jdbc().update("UPDATE global_users SET username = ?, updated_at = now() WHERE id = ?", username, userId);
            }
            if (payload.containsKey("email")) {
                String email = normalizeEmail(requireText(payload.get("email"), "Email is required.", 3));
                if (exists("SELECT 1 FROM global_users WHERE lower(email) = lower(?) AND id <> ? LIMIT 1", email, userId)) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "Email already exists.");
                }
                jdbc().update("UPDATE global_users SET email = ?, updated_at = now() WHERE id = ?", email, userId);
            }
            if (payload.containsKey("full_name")) {
                jdbc().update("UPDATE global_users SET full_name = ?, updated_at = now() WHERE id = ?", requireText(payload.get("full_name"), "Full name is required.", 2), userId);
            }
            if (payload.containsKey("phone")) {
                jdbc().update("UPDATE global_users SET phone = ?, updated_at = now() WHERE id = ?", trimToNull(payload.get("phone")), userId);
            }
            if (payload.containsKey("is_active")) {
                jdbc().update("UPDATE global_users SET is_active = ?, updated_at = now() WHERE id = ?", asBoolean(payload.get("is_active"), true), userId);
            }
            if (payload.containsKey("role") && payload.get("role") != null) {
                String role = normalizeRole(String.valueOf(payload.get("role")));
                if (!VALID_ROLES.contains(role)) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid role.");
                }
                jdbc().update("UPDATE global_users SET role = ?, updated_at = now() WHERE id = ?", role, userId);
                syncUserRoleLinks(userId, role);
            }
            if (payload.containsKey("password") && !trim(payload.get("password")).isBlank()) {
                String password = requireText(payload.get("password"), "Password is required.", 8);
                jdbc().update("UPDATE global_users SET password_hash = ?, updated_at = now() WHERE id = ?", bcrypt.encode(password), userId);
            }
            if (payload.containsKey("permissions") || payload.containsKey("modules")) {
                replaceUserPermissions(userId, desiredPermissions(payload), false);
            }
            return Map.of("message", "User updated.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> setUserRole(long userId, Map<String, Object> payload, AuthenticatedUser currentUser) {
        String role = normalizeRole(String.valueOf(payload.getOrDefault("role", "")));
        if (!VALID_ROLES.contains(role)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid role.");
        }
        try {
            ensureUser(userId);
            preventSelfRoleRemoval(userId, role, currentUser);
            jdbc().update("UPDATE global_users SET role = ?, updated_at = now() WHERE id = ?", role, userId);
            syncUserRoleLinks(userId, role);
            return Map.of("message", "User role updated.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> setUserStatus(long userId, Map<String, Object> payload, AuthenticatedUser currentUser) {
        try {
            ensureUser(userId);
            boolean active = asBoolean(payload.get("is_active"), true);
            preventSelfDisable(userId, active, currentUser);
            jdbc().update("UPDATE global_users SET is_active = ?, updated_at = now() WHERE id = ?", active, userId);
            return Map.of("message", "User status updated.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> deleteUser(long userId, AuthenticatedUser currentUser) {
        if (currentUser.id() == userId) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Master Admin cannot delete own account.");
        }
        try {
            ensureUser(userId);
            jdbc().update("UPDATE global_users SET is_active = FALSE, updated_at = now() WHERE id = ?", userId);
            jdbc().update("DELETE FROM user_permissions WHERE user_id = ?", userId);
            jdbc().update("UPDATE user_sessions SET revoked_at = now(), updated_at = now() WHERE user_id = ? AND revoked_at IS NULL", userId);
            return Map.of("message", "User deleted (deactivated).");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listModules() {
        List<Map<String, Object>> items = MODULE_KEYS.stream()
                .map(key -> orderedMap("key", key, "label", MODULE_LABELS.getOrDefault(key, key)))
                .toList();
        return Map.of("items", items);
    }

    public Map<String, Object> listPermissions(String module) {
        String moduleFilter = normalizePermission(module);
        boolean hasFilter = !moduleFilter.isBlank();
        try {
            List<Map<String, Object>> rows = hasFilter
                    ? jdbc().queryForList(
                            """
                            SELECT id, code, module, action, description
                            FROM permissions
                            WHERE is_active IS TRUE AND module = ?
                            ORDER BY module ASC, action ASC
                            """,
                            moduleFilter
                    )
                    : jdbc().queryForList(
                            """
                            SELECT id, code, module, action, description
                            FROM permissions
                            WHERE is_active IS TRUE
                            ORDER BY module ASC, action ASC
                            """
                    );
            List<Map<String, Object>> items = rows.stream().map(row -> orderedMap(
                    "id", asLong(row.get("id")),
                    "code", row.get("code"),
                    "module", row.get("module"),
                    "action", row.get("action"),
                    "description", row.get("description")
            )).toList();
            return Map.of("items", items);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getUserPermissions(long userId) {
        try {
            ensureUser(userId);
            Map<String, Object> payload = orderedMap("user_id", userId);
            payload.putAll(userPermissionPayload(userId));
            return payload;
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> setUserPermissions(long userId, Map<String, Object> payload) {
        try {
            ensureUser(userId);
            replaceUserPermissions(userId, requestedPermissions(payload), false);
            Map<String, Object> response = orderedMap("message", "Permissions updated.");
            response.putAll(userPermissionPayload(userId));
            return response;
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> addUserPermissions(long userId, Map<String, Object> payload) {
        try {
            ensureUser(userId);
            Set<String> requested = requestedPermissions(payload);
            if (requested.isEmpty()) {
                Map<String, Object> response = orderedMap("message", "No permissions provided.");
                response.putAll(userPermissionPayload(userId));
                return response;
            }
            Map<String, Long> permissionIds = permissionIdsByCode(requested);
            for (String code : requested) {
                Long permissionId = permissionIds.get(code);
                if (permissionId == null) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "Unknown permission: " + code);
                }
                if (!exists("SELECT 1 FROM user_permissions WHERE user_id = ? AND permission_id = ? LIMIT 1", userId, permissionId)) {
                    jdbc().update("INSERT INTO user_permissions (user_id, permission_id, created_at) VALUES (?, ?, now())", userId, permissionId);
                }
            }
            Map<String, Object> response = orderedMap("message", "Permissions assigned.");
            response.putAll(userPermissionPayload(userId));
            return response;
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> removeUserPermissions(long userId, Map<String, Object> payload) {
        try {
            ensureUser(userId);
            Set<String> requested = requestedPermissions(payload);
            if (requested.isEmpty()) {
                Map<String, Object> response = orderedMap("message", "No permissions provided.");
                response.putAll(userPermissionPayload(userId));
                return response;
            }
            Map<String, Long> permissionIds = permissionIdsByCode(requested);
            for (Long permissionId : permissionIds.values()) {
                jdbc().update("DELETE FROM user_permissions WHERE user_id = ? AND permission_id = ?", userId, permissionId);
            }
            Map<String, Object> response = orderedMap("message", "Permissions removed.");
            response.putAll(userPermissionPayload(userId));
            return response;
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> listOrganizations(int page, int pageSize) {
        Page paging = page(page, pageSize);
        try {
            long total = count("companies", null, List.of());
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT id, tally_company_name, display_name, workspace_id, group_id, is_active
                    FROM companies
                    ORDER BY id DESC
                    LIMIT ? OFFSET ?
                    """,
                    paging.pageSize(),
                    paging.offset()
            );
            List<Map<String, Object>> items = rows.stream().map(row -> orderedMap(
                    "id", asLong(row.get("id")),
                    "name", row.get("tally_company_name"),
                    "display_name", row.get("display_name"),
                    "workspace_id", asLong(row.get("workspace_id")),
                    "group_id", asLong(row.get("group_id")),
                    "is_active", asBoolean(row.get("is_active"), true)
            )).toList();
            return pagePayload(total, paging, items);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createOrganization(Map<String, Object> payload) {
        String name = requireText(payload.get("name"), "Organization name is required.", 2);
        String displayName = trim(payload.get("display_name"));
        if (displayName.isBlank()) {
            displayName = name;
        }
        Long workspaceId = asLong(payload.get("workspace_id"));
        boolean active = asBoolean(payload.get("is_active"), true);

        try {
            if (workspaceId != null) {
                if (!exists("SELECT 1 FROM workspace_licenses WHERE id = ? LIMIT 1", workspaceId)) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid workspace/license id.");
                }
            }
            Long id = jdbc().queryForObject(
                    """
                    INSERT INTO companies (display_name, tally_company_name, workspace_id, is_active, created_at, updated_at)
                    VALUES (?, ?, ?, ?, now(), now())
                    RETURNING id
                    """,
                    Long.class,
                    displayName,
                    name,
                    workspaceId,
                    active
            );
            return orderedMap("id", id, "message", "Organization created.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> assignOrganizationLicense(long organizationId, Map<String, Object> payload) {
        Long workspaceId = asLong(payload.get("workspace_id"));
        if (workspaceId == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "License not found.");
        }
        try {
            ensureOrganization(organizationId);
            if (!exists("SELECT 1 FROM workspace_licenses WHERE id = ? LIMIT 1", workspaceId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "License not found.");
            }
            jdbc().update("UPDATE companies SET workspace_id = ?, updated_at = now() WHERE id = ?", workspaceId, organizationId);
            return Map.of("message", "Organization license assigned.");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> settings() {
        try {
            return orderedMap(
                    "permissions", List.of(
                            "manage licenses",
                            "manage users",
                            "manage organizations",
                            "view platform activity",
                            "manage settings"
                    ),
                    "tenant_group_count", count("tenant_groups", null, List.of())
            );
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> userPayload(Map<String, Object> row) {
        Map<String, Object> payload = orderedMap(
                "id", asLong(row.get("id")),
                "username", row.get("username"),
                "email", row.get("email"),
                "full_name", row.get("full_name"),
                "role", normalizeRole(String.valueOf(row.get("role"))),
                "is_active", asBoolean(row.get("is_active"), true)
        );
        if (row.containsKey("phone")) {
            payload.put("phone", row.get("phone"));
        }
        if (row.containsKey("created_at")) {
            payload.put("created_at", iso(row.get("created_at")));
        }
        return payload;
    }

    private Map<String, Object> findUser(long userId) {
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, username, email, phone, full_name, role, is_active, created_at, updated_at
                FROM global_users
                WHERE id = ?
                LIMIT 1
                """,
                userId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "User not found.");
        }
        return userPayload(rows.get(0));
    }

    private void ensureUser(long userId) {
        if (!exists("SELECT 1 FROM global_users WHERE id = ? LIMIT 1", userId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "User not found.");
        }
    }

    private void preventSelfLockout(long targetUserId, Map<String, Object> payload, AuthenticatedUser currentUser) {
        if (currentUser == null || currentUser.id() != targetUserId) {
            return;
        }
        if (payload.containsKey("is_active")) {
            preventSelfDisable(targetUserId, asBoolean(payload.get("is_active"), true), currentUser);
        }
        if (payload.containsKey("role") && payload.get("role") != null) {
            preventSelfRoleRemoval(targetUserId, normalizeRole(String.valueOf(payload.get("role"))), currentUser);
        }
    }

    private void preventSelfRoleRemoval(long targetUserId, String role, AuthenticatedUser currentUser) {
        if (currentUser != null && currentUser.id() == targetUserId && !"MASTER_ADMIN".equals(role)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Master Admin cannot remove own Master Admin role.");
        }
    }

    private void preventSelfDisable(long targetUserId, boolean active, AuthenticatedUser currentUser) {
        if (currentUser != null && currentUser.id() == targetUserId && !active) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Master Admin cannot disable own account.");
        }
    }

    private void ensureLicense(long licenseId) {
        if (!exists("SELECT 1 FROM workspace_licenses WHERE id = ? LIMIT 1", licenseId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "License not found.");
        }
    }

    private void ensureOrganization(long organizationId) {
        if (!exists("SELECT 1 FROM companies WHERE id = ? LIMIT 1", organizationId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Organization not found.");
        }
    }

    private Map<String, Object> userPermissionPayload(long userId) {
        List<String> direct = directPermissions(userId);
        List<String> effective = effectivePermissions(userId);
        return orderedMap(
                "permissions", direct,
                "modules", modulesFromPermissions(direct),
                "effective_permissions", effective,
                "effective_modules", modulesFromPermissions(effective)
        );
    }

    private List<String> directPermissions(long userId) {
        return jdbc().queryForList(
                """
                SELECT lower(p.code) AS code
                FROM permissions p
                JOIN user_permissions up ON up.permission_id = p.id
                WHERE up.user_id = ? AND p.is_active IS TRUE
                ORDER BY p.code ASC
                """,
                String.class,
                userId
        );
    }

    private List<String> effectivePermissions(long userId) {
        Set<String> permissions = new LinkedHashSet<>(directPermissions(userId));
        List<String> rolePermissions = jdbc().queryForList(
                """
                SELECT lower(p.code) AS code
                FROM permissions p
                JOIN role_permissions rp ON rp.permission_id = p.id
                JOIN user_roles ur ON ur.role_id = rp.role_id
                WHERE ur.user_id = ? AND p.is_active IS TRUE
                ORDER BY p.code ASC
                """,
                String.class,
                userId
        );
        permissions.addAll(rolePermissions);
        return List.copyOf(permissions);
    }

    private void replaceUserPermissions(long userId, Set<String> desiredCodes, boolean allowUnknownSkip) {
        Map<String, Long> permissionIds = permissionIdsByCode(desiredCodes);
        Set<String> unknown = new LinkedHashSet<>(desiredCodes);
        unknown.removeAll(permissionIds.keySet());
        if (!unknown.isEmpty() && !allowUnknownSkip) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Unknown permissions: " + String.join(", ", unknown));
        }
        jdbc().update("DELETE FROM user_permissions WHERE user_id = ?", userId);
        for (Long permissionId : permissionIds.values()) {
            jdbc().update("INSERT INTO user_permissions (user_id, permission_id, created_at) VALUES (?, ?, now())", userId, permissionId);
        }
    }

    private Map<String, Long> permissionIdsByCode(Set<String> codes) {
        Map<String, Long> result = new LinkedHashMap<>();
        for (String code : codes) {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    "SELECT id, lower(code) AS code FROM permissions WHERE is_active IS TRUE AND lower(code) = lower(?) LIMIT 1",
                    code
            );
            if (!rows.isEmpty()) {
                result.put(normalizePermission(rows.get(0).get("code")), asLong(rows.get(0).get("id")));
            }
        }
        return result;
    }

    private void syncUserRoleLinks(long userId, String roleCode) {
        Long roleId = roleId(roleCode);
        if (roleId == null && !"USER".equals(roleCode)) {
            roleId = roleId("USER");
        }
        if (roleId == null) {
            return;
        }
        jdbc().update("DELETE FROM user_roles WHERE user_id = ? AND role_id <> ?", userId, roleId);
        if (!exists("SELECT 1 FROM user_roles WHERE user_id = ? AND role_id = ? LIMIT 1", userId, roleId)) {
            jdbc().update("INSERT INTO user_roles (user_id, role_id, created_at) VALUES (?, ?, now())", userId, roleId);
        }
    }

    private Long roleId(String roleCode) {
        List<Long> rows = jdbc().queryForList(
                "SELECT id FROM roles WHERE code = ? AND is_active IS TRUE LIMIT 1",
                Long.class,
                roleCode
        );
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Long userIdByUsernameOrEmail(String identifier) {
        List<Long> rows = jdbc().queryForList(
                """
                SELECT id
                FROM global_users
                WHERE lower(username) = lower(?) OR lower(email) = lower(?)
                LIMIT 1
                """,
                Long.class,
                identifier,
                identifier
        );
        return rows.isEmpty() ? null : rows.get(0);
    }

    private void ensureWorkspaceUserAccess(long userId, long workspaceId) {
        if (exists("SELECT 1 FROM workspace_user_access WHERE user_id = ? AND workspace_id = ? LIMIT 1", userId, workspaceId)) {
            jdbc().update("UPDATE workspace_user_access SET is_active = TRUE, updated_at = now() WHERE user_id = ? AND workspace_id = ?", userId, workspaceId);
            return;
        }
        jdbc().update(
                "INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at) VALUES (?, ?, TRUE, now(), now())",
                userId,
                workspaceId
        );
    }

    private String generateLicenseKey(long workspaceId) {
        return ("EDOX-" + workspaceId + "-" + Long.toString(System.currentTimeMillis(), 36)).toUpperCase(Locale.ROOT);
    }

    private String createdBy(AuthenticatedUser currentUser) {
        if (currentUser == null) {
            return "master-admin";
        }
        return fallback(trimToNull(currentUser.username()), fallback(trimToNull(currentUser.email()), "master-admin"));
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value == null ? List.of() : value);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private Set<String> desiredPermissions(Map<String, Object> payload) {
        Set<String> desired = requestedPermissions(payload);
        for (String module : stringSet(payload.get("modules"))) {
            desired.addAll(modulePermissions(module));
        }
        return desired;
    }

    private Set<String> requestedPermissions(Map<String, Object> payload) {
        return stringSet(payload.get("permissions"));
    }

    private Set<String> stringSet(Object raw) {
        Set<String> result = new LinkedHashSet<>();
        if (raw instanceof Collection<?> collection) {
            for (Object item : collection) {
                String value = normalizePermission(item);
                if (!value.isBlank()) {
                    result.add(value);
                }
            }
        }
        return result;
    }

    private Set<String> modulePermissions(String module) {
        String moduleKey = normalizePermission(module);
        if (moduleKey.isBlank()) {
            return Set.of();
        }
        return Set.of(moduleKey + ".view", moduleKey + ".open");
    }

    private List<String> modulesFromPermissions(List<String> permissions) {
        Set<String> modules = new LinkedHashSet<>();
        for (String permission : permissions) {
            int dot = permission.indexOf('.');
            if (dot > 0) {
                modules.add(permission.substring(0, dot));
            }
        }
        return List.copyOf(modules);
    }

    private long count(String table, String where, List<Object> params) {
        String sql = "SELECT COUNT(*) FROM " + table + (where == null || where.isBlank() ? "" : " WHERE " + where);
        return queryCount(sql, params);
    }

    private long queryCount(String sql, List<Object> params) {
        Long value = jdbc().queryForObject(sql, Long.class, params.toArray());
        return value == null ? 0L : value;
    }

    private boolean exists(String sql, Object... args) {
        List<Map<String, Object>> rows = jdbc().queryForList(sql, args);
        return !rows.isEmpty();
    }

    private Map<String, Object> pagePayload(long total, Page paging, List<Map<String, Object>> items) {
        return orderedMap(
                "total", total,
                "page", paging.page(),
                "page_size", paging.pageSize(),
                "items", items
        );
    }

    private Page page(int page, int pageSize) {
        int safePage = Math.max(page, 1);
        int safePageSize = Math.min(Math.max(pageSize, 1), 500);
        return new Page(safePage, safePageSize, (safePage - 1) * safePageSize);
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Java database profile is not configured.");
        }
        return jdbcTemplate;
    }

    private ApiException databaseUnavailable(Exception exc) {
        String message = exc.getMessage() == null ? "" : exc.getMessage().toLowerCase(Locale.ROOT);
        String detail = (message.contains("max clients reached") || message.contains("emaxconnsession"))
                ? "Database session limit reached. Please retry in a few seconds."
                : "Database temporarily unavailable. Please retry.";
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, detail);
    }

    private String requireText(Object raw, String message, int minLength) {
        String value = trim(raw);
        if (value.length() < minLength) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        return value;
    }

    private static String normalizeEmail(String raw) {
        return raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
    }

    private static String normalizeRole(String raw) {
        String role = raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
        return role.isBlank() ? "USER" : role;
    }

    private static String normalizePermission(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim().toLowerCase(Locale.ROOT);
    }

    private static String trim(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim();
    }

    private static String trimToNull(Object raw) {
        String value = trim(raw);
        return value.isBlank() ? null : value;
    }

    private static Long asLong(Object raw) {
        if (raw instanceof Number number) {
            return number.longValue();
        }
        if (raw == null || String.valueOf(raw).isBlank()) {
            return null;
        }
        try {
            return Long.parseLong(String.valueOf(raw));
        } catch (NumberFormatException exc) {
            return null;
        }
    }

    private static int asInteger(Object raw, int fallback) {
        Long value = asLong(raw);
        return value == null ? fallback : value.intValue();
    }

    private static boolean asBoolean(Object raw, boolean fallback) {
        if (raw instanceof Boolean bool) {
            return bool;
        }
        if (raw == null) {
            return fallback;
        }
        return Boolean.parseBoolean(String.valueOf(raw));
    }

    private static String iso(Object raw) {
        Instant instant = null;
        if (raw instanceof Timestamp timestamp) {
            instant = timestamp.toInstant();
        } else if (raw instanceof Instant value) {
            instant = value;
        } else if (raw instanceof OffsetDateTime value) {
            instant = value.toInstant();
        }
        return instant == null ? null : OffsetDateTime.ofInstant(instant, ZoneOffset.UTC).toString();
    }

    private static String fallback(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }

    private static Map<String, Object> orderedMap(Object... values) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < values.length - 1; i += 2) {
            result.put(String.valueOf(values[i]), values[i + 1]);
        }
        return result;
    }

    private record Page(int page, int pageSize, int offset) {
    }
}
