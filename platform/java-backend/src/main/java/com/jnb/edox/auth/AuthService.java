package com.jnb.edox.auth;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

@Service
public class AuthService {

    private static final Map<String, Object> EMPTY_ACCESS = Map.of("modules", List.of(), "entities", Map.of());
    private static final TypeReference<Object> JSON_OBJECT = new TypeReference<>() {
    };

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();
    private final SecureRandom secureRandom = new SecureRandom();
    private final int sessionMinutes;

    public AuthService(
            ObjectProvider<JdbcTemplate> jdbcTemplateProvider,
            @Value("${edox.auth.access-token-expire-minutes:480}") int sessionMinutes
    ) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.sessionMinutes = sessionMinutes;
    }

    public Map<String, Object> login(String identifier, String password, boolean masterAdminOnly) {
        String normalizedIdentifier = normalizeIdentifier(identifier);
        if (normalizedIdentifier.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Username or email is required.");
        }
        if (password == null || password.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Password is required.");
        }

        try {
            UserRow user = findUserForLogin(normalizedIdentifier)
                    .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Invalid username/email or password."));
            if (!verifyPassword(password, user.passwordHash())) {
                throw new ApiException(HttpStatus.UNAUTHORIZED, "Invalid username/email or password.");
            }
            if (!user.active()) {
                throw new ApiException(HttpStatus.FORBIDDEN, "This account is inactive.");
            }
            if (masterAdminOnly && !"MASTER_ADMIN".equalsIgnoreCase(user.role())) {
                throw new ApiException(HttpStatus.FORBIDDEN, "You do not have Master Admin access.");
            }

            SessionToken sessionToken = createSession(user.id());
            return loginResponse(sessionToken, serializeUser(user.id(), null));
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> register(RegisterRequest request) {
        String username = trim(request.username());
        String email = normalizeIdentifier(request.email());
        String fullName = trim(request.fullName());
        String password = request.password() == null ? "" : request.password();
        String phone = trimToNull(request.phone());

        if (username.isEmpty() || email.isEmpty() || fullName.isEmpty() || password.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "All required fields must be provided.");
        }
        if (password.length() < 8) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Password must be at least 8 characters.");
        }

        try {
            Optional<UserRow> existingByEmail = findUserByEmail(email);
            Optional<UserRow> existingByUsername = findUserByUsername(username);
            if (existingByUsername.isPresent()
                    && (existingByEmail.isEmpty() || existingByUsername.get().id() != existingByEmail.get().id())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Username already exists.");
            }

            long userId;
            if (existingByEmail.isPresent()) {
                userId = existingByEmail.get().id();
                jdbc().update(
                        """
                        UPDATE global_users
                        SET username = ?, email = ?, phone = ?, full_name = ?, role = COALESCE(role, 'USER'),
                            is_active = TRUE, password_hash = ?, updated_at = now()
                        WHERE id = ?
                        """,
                        username,
                        email,
                        phone,
                        fullName,
                        bcrypt.encode(password),
                        userId
                );
            } else {
                userId = Objects.requireNonNull(jdbc().queryForObject(
                        """
                        INSERT INTO global_users (username, email, phone, full_name, role, is_active, password_hash, created_at, updated_at)
                        VALUES (?, ?, ?, ?, 'USER', TRUE, ?, now(), now())
                        RETURNING id
                        """,
                        Long.class,
                        username,
                        email,
                        phone,
                        fullName,
                        bcrypt.encode(password)
                ));
            }

            activateAssignmentsForUser(userId, email);
            SessionToken sessionToken = createSession(userId);
            return loginResponse(sessionToken, serializeUser(userId, null));
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public void resetPassword(String emailRaw, String newPassword) {
        String email = normalizeIdentifier(emailRaw);
        String password = newPassword == null ? "" : newPassword;
        if (email.isEmpty() || password.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Email and new password are required.");
        }
        if (password.length() < 8) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Password must be at least 8 characters.");
        }

        try {
            UserRow user = findUserByEmail(email)
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "No user found with this email."));
            jdbc().update("UPDATE global_users SET password_hash = ?, updated_at = now() WHERE id = ?", bcrypt.encode(password), user.id());
            jdbc().update("UPDATE user_sessions SET revoked_at = now(), updated_at = now() WHERE user_id = ? AND revoked_at IS NULL", user.id());
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public void logout(long userId, String authorizationHeader) {
        String token = extractBearer(authorizationHeader);
        if (token == null) {
            return;
        }
        try {
            jdbc().update(
                    """
                    UPDATE user_sessions
                    SET revoked_at = now(), updated_at = now()
                    WHERE user_id = ? AND token_hash = ? AND revoked_at IS NULL
                    """,
                    userId,
                    hashSessionToken(token)
            );
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Optional<AuthenticatedUser> authenticateBearer(String token, Integer workspaceHint) {
        if (token == null || token.isBlank() || jdbcTemplateProvider.getIfAvailable() == null) {
            return Optional.empty();
        }

        try {
            List<UserRow> rows = jdbc().query(
                    """
                    SELECT gu.id, gu.username, gu.email, gu.phone, gu.full_name, gu.role, gu.is_active,
                           gu.password_hash, gu.created_at
                    FROM user_sessions us
                    JOIN global_users gu ON gu.id = us.user_id
                    WHERE us.token_hash = ?
                      AND us.revoked_at IS NULL
                      AND us.expires_at > now()
                    LIMIT 1
                    """,
                    userRowMapper(),
                    hashSessionToken(token)
            );
            if (rows.isEmpty() || !rows.get(0).active()) {
                return Optional.empty();
            }
            Map<String, Object> serialized = serializeUser(rows.get(0).id(), workspaceHint);
            return Optional.of(toAuthenticatedUser(rows.get(0), serialized));
        } catch (DataAccessException exc) {
            return Optional.empty();
        }
    }

    public Authentication toAuthentication(AuthenticatedUser user) {
        List<SimpleGrantedAuthority> authorities = new ArrayList<>();
        authorities.add(new SimpleGrantedAuthority("ROLE_" + normalizeRole(user.role())));
        for (String permission : user.permissions()) {
            authorities.add(new SimpleGrantedAuthority(permission));
        }
        return new UsernamePasswordAuthenticationToken(user, null, authorities);
    }

    public AuthenticatedUser requireAuthenticated(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Not authenticated");
        }
        return user;
    }

    public Map<String, Object> serializeUser(long userId, Integer workspaceHint) {
        try {
            UserRow user = findUserById(userId)
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
            List<Map<String, Object>> workspaces = listAccessibleLicenses(user.id());
            Integer activeLicenseId = resolveActiveWorkspace(workspaces, workspaceHint);
            Map<String, Object> accessProfile = loadAccessProfile(user, activeLicenseId);
            List<String> permissions = listPermissions(user.id());
            List<String> modules = stringList(accessProfile.get("effective_features"));
            if (modules.isEmpty()) {
                modules = permissionModules(permissions);
            }

            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("id", user.id());
            payload.put("username", trim(user.username()));
            payload.put("email", trim(user.email()));
            payload.put("phone", user.phone());
            payload.put("full_name", fallback(trim(user.fullName()), fallback(trim(user.username()), trim(user.email()))));
            payload.put("role", fallback(trim(user.role()), "ADMIN"));
            payload.put("is_active", user.active());
            payload.put("has_license_access", !workspaces.isEmpty() || accessProfile.get("license_id") != null);
            payload.put("license_count", workspaces.size());
            payload.put("primary_license_name", workspaces.isEmpty() ? null : workspaces.get(0).get("license_name"));
            payload.put("active_license_id", activeLicenseId);
            payload.put("accessible_licenses", workspaces);
            payload.put("permissions", permissions);
            payload.put("modules", modules);
            payload.put("allowed_features", stringList(accessProfile.get("allowed_features")));
            payload.put("allowed_access", accessMap(accessProfile.get("allowed_access")));
            payload.put("effective_features", stringList(accessProfile.get("effective_features")));
            payload.put("effective_access", accessMap(accessProfile.get("effective_access")));
            copy(payload, accessProfile, "license_id");
            copy(payload, accessProfile, "workspace_id");
            copy(payload, accessProfile, "is_business_owner");
            copy(payload, accessProfile, "license_status");
            copy(payload, accessProfile, "license_expiry");
            copy(payload, accessProfile, "license_updated_at");
            copy(payload, accessProfile, "license_permission_version");
            copy(payload, accessProfile, "license_allowed_features");
            copy(payload, accessProfile, "license_allowed_access");
            copy(payload, accessProfile, "assignable_features");
            copy(payload, accessProfile, "assignable_access");
            copy(payload, accessProfile, "license_is_active");
            copy(payload, accessProfile, "license_is_expired");
            copy(payload, accessProfile, "license_is_read_only");
            copy(payload, accessProfile, "workspace_role");
            copy(payload, accessProfile, "has_user_access_override");
            copy(payload, accessProfile, "is_assigned_user");
            copy(payload, accessProfile, "license_owner_id");
            copy(payload, accessProfile, "assignment_id");
            copy(payload, accessProfile, "assignment_status");
            copy(payload, accessProfile, "assigned_group_ids");
            copy(payload, accessProfile, "assigned_entity_ids");
            copy(payload, accessProfile, "assignment_permissions");
            copy(payload, accessProfile, "assignment_updated_at");
            copy(payload, accessProfile, "permission_version");
            copy(payload, accessProfile, "updated_at");
            copy(payload, accessProfile, "owner_included");
            copy(payload, accessProfile, "max_additional_users");
            copy(payload, accessProfile, "total_allowed_users");
            copy(payload, accessProfile, "assigned_users_used");
            copy(payload, accessProfile, "current_active_users");
            copy(payload, accessProfile, "available_slots");
            payload.put("created_at", iso(user.createdAt()));
            return payload;
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> effectiveAccessPayload(AuthenticatedUser user) {
        Map<String, Object> serialized = serializeUser(user.id(), user.workspaceId());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("user", Map.of(
                "id", serialized.get("id"),
                "username", serialized.get("username"),
                "email", serialized.get("email"),
                "full_name", serialized.get("full_name"),
                "role", serialized.get("role")
        ));
        payload.put("role", serialized.getOrDefault("workspace_role", "viewer"));
        payload.put("license_id", serialized.get("license_id"));
        payload.put("workspace_id", serialized.get("workspace_id"));
        payload.put("license_allowed_features", serialized.get("license_allowed_features"));
        payload.put("license_allowed_access", serialized.get("license_allowed_access"));
        payload.put("assignable_features", serialized.get("assignable_features"));
        payload.put("assignable_access", serialized.get("assignable_access"));
        payload.put("user_allowed_features", serialized.get("allowed_features"));
        payload.put("user_allowed_access", serialized.get("allowed_access"));
        payload.put("effective_features", serialized.get("effective_features"));
        payload.put("effective_access", serialized.get("effective_access"));
        Map<String, Object> effectiveLicense = new LinkedHashMap<>();
        effectiveLicense.put("license_id", serialized.get("license_id"));
        effectiveLicense.put("workspace_id", serialized.get("workspace_id"));
        effectiveLicense.put("license_status", serialized.get("license_status"));
        effectiveLicense.put("license_expiry", serialized.get("license_expiry"));
        effectiveLicense.put("license_owner_id", serialized.get("license_owner_id"));
        effectiveLicense.put("license_permission_version", serialized.get("license_permission_version"));
        effectiveLicense.put("license_updated_at", serialized.get("license_updated_at"));
        effectiveLicense.put("permission_version", serialized.get("permission_version"));
        effectiveLicense.put("updated_at", serialized.get("updated_at"));
        payload.put("effectiveLicense", effectiveLicense);
        payload.put("permission_version", serialized.get("permission_version"));
        payload.put("updated_at", serialized.get("updated_at"));
        payload.put("licenseOwnerId", serialized.get("license_owner_id"));
        payload.put("modules", serialized.get("effective_features"));
        payload.put("groups", serialized.get("assigned_group_ids"));
        payload.put("entities", serialized.get("assigned_entity_ids"));
        payload.put("permissions", serialized.get("assignment_permissions"));
        payload.put("isAssignedUser", serialized.get("is_assigned_user"));
        payload.put("assignmentStatus", serialized.get("assignment_status"));
        return payload;
    }

    private Map<String, Object> loginResponse(SessionToken sessionToken, Map<String, Object> userPayload) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("access_token", sessionToken.token());
        response.put("token_type", "bearer");
        response.put("expires_at", sessionToken.expiresAt().toString());
        response.put("user", userPayload);
        return response;
    }

    private SessionToken createSession(long userId) {
        String token = generateSessionToken();
        String tokenHash = hashSessionToken(token);
        OffsetDateTime expiresAt = OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(sessionMinutes);
        jdbc().update(
                """
                INSERT INTO user_sessions (user_id, token_hash, expires_at, revoked_at, created_at, updated_at)
                VALUES (?, ?, ?, NULL, now(), now())
                """,
                userId,
                tokenHash,
                Timestamp.from(expiresAt.toInstant())
        );
        jdbc().update("UPDATE global_users SET last_login_at = now(), updated_at = now() WHERE id = ?", userId);
        return new SessionToken(token, expiresAt);
    }

    private Optional<UserRow> findUserForLogin(String identifier) {
        List<UserRow> rows = jdbc().query(
                """
                SELECT id, username, email, phone, full_name, role, is_active, password_hash, created_at
                FROM global_users
                WHERE lower(username) = ? OR lower(email) = ?
                LIMIT 1
                """,
                userRowMapper(),
                identifier,
                identifier
        );
        return rows.stream().findFirst();
    }

    private Optional<UserRow> findUserByEmail(String email) {
        List<UserRow> rows = jdbc().query(
                """
                SELECT id, username, email, phone, full_name, role, is_active, password_hash, created_at
                FROM global_users
                WHERE lower(email) = ?
                LIMIT 1
                """,
                userRowMapper(),
                email
        );
        return rows.stream().findFirst();
    }

    private Optional<UserRow> findUserByUsername(String username) {
        List<UserRow> rows = jdbc().query(
                """
                SELECT id, username, email, phone, full_name, role, is_active, password_hash, created_at
                FROM global_users
                WHERE lower(username) = ?
                LIMIT 1
                """,
                userRowMapper(),
                username.toLowerCase(Locale.ROOT)
        );
        return rows.stream().findFirst();
    }

    private Optional<UserRow> findUserById(long userId) {
        List<UserRow> rows = jdbc().query(
                """
                SELECT id, username, email, phone, full_name, role, is_active, password_hash, created_at
                FROM global_users
                WHERE id = ?
                LIMIT 1
                """,
                userRowMapper(),
                userId
        );
        return rows.stream().findFirst();
    }

    private List<Map<String, Object>> listAccessibleLicenses(long userId) {
        return safeQuery(() -> jdbc().query(
                """
                SELECT wl.id, COALESCE(NULLIF(btrim(wl.license_name), ''), CONCAT('License ', wl.id::text)) AS license_name,
                       wl.owner_username
                FROM workspace_licenses wl
                JOIN workspace_user_access wua ON wua.workspace_id = wl.id
                WHERE wua.user_id = ? AND wua.is_active = TRUE
                ORDER BY wl.id DESC
                """,
                (rs, rowNum) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("id", rs.getInt("id"));
                    row.put("license_name", rs.getString("license_name"));
                    row.put("owner_username", rs.getString("owner_username"));
                    return row;
                },
                userId
        ), List.of());
    }

    private List<String> listPermissions(long userId) {
        List<String> rows = safeQuery(() -> jdbc().queryForList(
                """
                SELECT DISTINCT p.code
                FROM permissions p
                JOIN user_permissions up ON up.permission_id = p.id
                WHERE up.user_id = ? AND p.is_active = TRUE
                UNION
                SELECT DISTINCT p.code
                FROM permissions p
                JOIN role_permissions rp ON rp.permission_id = p.id
                JOIN user_roles ur ON ur.role_id = rp.role_id
                WHERE ur.user_id = ? AND p.is_active = TRUE
                ORDER BY code ASC
                """,
                String.class,
                userId,
                userId
        ), List.of());
        return rows.stream().filter(value -> value != null && !value.isBlank()).toList();
    }

    private Map<String, Object> loadAccessProfile(UserRow user, Integer workspaceHint) {
        Map<String, Object> defaults = defaultAccessProfile();
        Map<String, Object> userOverride = loadUserAllowedAccess(user.id());
        List<String> userAllowedFeatures = loadUserAllowedFeatures(user.id());
        if (!userAllowedFeatures.isEmpty()) {
            defaults.put("allowed_features", userAllowedFeatures);
            defaults.put("allowed_access", accessMap(userOverride.getOrDefault("allowed_access", Map.of("modules", userAllowedFeatures, "entities", Map.of()))));
            defaults.put("effective_features", userAllowedFeatures);
            defaults.put("effective_access", accessMap(userOverride.getOrDefault("effective_access", defaults.get("allowed_access"))));
        }

        Optional<Map<String, Object>> licenseRow = loadLicenseRow(user.id(), workspaceHint);
        if (licenseRow.isEmpty()) {
            return defaults;
        }

        Map<String, Object> row = licenseRow.get();
        Integer licenseId = asInteger(row.get("license_id"));
        Integer workspaceId = asInteger(row.get("workspace_id"));
        List<String> licenseFeatures = featureKeys(row.get("allowed_features"));
        Map<String, Object> licenseAccess = normalizeAccess(row.get("allowed_access"), licenseFeatures);
        if (licenseAccess.get("modules") instanceof Collection<?> modules && modules.isEmpty() && !licenseFeatures.isEmpty()) {
            licenseAccess = Map.of("modules", licenseFeatures, "entities", Map.of());
        }
        boolean isBusinessOwner = Objects.equals(asLong(row.get("business_owner_user_id")), user.id());
        String workspaceRole = trimToNull((String) row.get("workspace_role"));
        if (workspaceRole == null) {
            workspaceRole = isBusinessOwner ? "owner" : "viewer";
        }
        Integer assignmentId = asInteger(row.get("assignment_id"));
        boolean hasAssignmentRow = assignmentId != null;
        Map<String, Object> assignmentAccess = assignmentAccess(row, licenseAccess);
        boolean hasAssignmentAccess = hasAssignmentRow && !accessModules(assignmentAccess).isEmpty();
        Map<String, Object> overrideEffectiveAccess = accessMap(userOverride.get("effective_access"));
        Map<String, Object> overrideAllowedAccess = accessMap(userOverride.get("allowed_access"));
        boolean hasUserOverride = !accessModules(overrideEffectiveAccess).isEmpty();
        boolean globalAdmin = "ADMIN".equalsIgnoreCase(user.role()) || "MASTER_ADMIN".equalsIgnoreCase(user.role());

        Map<String, Object> allowedAccess;
        Map<String, Object> effectiveAccess;
        if (isBusinessOwner || globalAdmin) {
            allowedAccess = licenseAccess;
            effectiveAccess = licenseAccess;
        } else if (hasAssignmentAccess) {
            allowedAccess = assignmentAccess;
            effectiveAccess = assignmentAccess;
        } else if (hasUserOverride) {
            allowedAccess = accessModules(overrideAllowedAccess).isEmpty() ? overrideEffectiveAccess : overrideAllowedAccess;
            effectiveAccess = overrideEffectiveAccess;
        } else {
            allowedAccess = EMPTY_ACCESS;
            effectiveAccess = EMPTY_ACCESS;
        }
        List<String> allowedFeatures = accessModules(allowedAccess);
        List<String> effectiveFeatures = accessModules(effectiveAccess);

        boolean activeFlag = asBoolean(row.get("is_active"), true);
        String status = normalizeIdentifier(String.valueOf(row.getOrDefault("status", "active")));
        Instant expiresAt = asInstant(row.get("expires_at"));
        boolean expired = expiresAt != null && expiresAt.isBefore(Instant.now());
        boolean readOnly = expired || "expired".equals(status);
        boolean active = activeFlag && "active".equals(status) && !expired;

        defaults.put("license_id", licenseId);
        defaults.put("workspace_id", workspaceId);
        defaults.put("is_business_owner", isBusinessOwner);
        defaults.put("license_owner_id", asInteger(row.get("business_owner_user_id")));
        defaults.put("license_status", readOnly ? "expired" : (status.isBlank() ? null : status));
        defaults.put("license_expiry", iso(expiresAt));
        defaults.put("license_allowed_features", licenseFeatures);
        defaults.put("license_allowed_access", licenseAccess);
        defaults.put("license_updated_at", iso(asInstant(row.get("license_updated_at"))));
        defaults.put("license_permission_version", asInteger(row.get("permission_version")));
        defaults.put("license_is_active", active);
        defaults.put("license_is_expired", expired);
        defaults.put("license_is_read_only", readOnly);
        defaults.put("workspace_role", workspaceRole);
        defaults.put("has_user_access_override", hasAssignmentRow || hasUserOverride);
        defaults.put("allowed_features", allowedFeatures);
        defaults.put("allowed_access", allowedAccess);
        defaults.put("effective_features", effectiveFeatures);
        defaults.put("effective_access", effectiveAccess);
        defaults.put("assignable_features", workspaceRole.equals("owner") || workspaceRole.equals("admin") ? effectiveFeatures : List.of());
        defaults.put("assignable_access", workspaceRole.equals("owner") || workspaceRole.equals("admin") ? effectiveAccess : EMPTY_ACCESS);
        defaults.put("is_assigned_user", hasAssignmentRow);
        defaults.put("assignment_id", assignmentId);
        defaults.put("assignment_status", trimToNull((String) row.get("assignment_status")));
        defaults.put("assigned_group_ids", longList(row.get("assignment_group_ids")));
        defaults.put("assigned_entity_ids", longList(row.get("assignment_entity_ids")));
        defaults.put("assignment_permissions", objectMap(row.get("assignment_permissions")));
        defaults.put("assignment_updated_at", iso(asInstant(row.get("assignment_updated_at"))));
        defaults.put("permission_version", asInteger(row.get("permission_version")));
        defaults.put("updated_at", iso(asInstant(row.get("license_updated_at"))));
        int maxCollaborators = asInteger(row.get("max_collaborators"), 0);
        defaults.put("max_additional_users", Math.max(maxCollaborators - 1, 0));
        defaults.put("total_allowed_users", Math.max(maxCollaborators, 1));
        defaults.put("assigned_users_used", countAssignments(licenseId));
        defaults.put("current_active_users", countActiveWorkspaceUsers(workspaceId));
        defaults.put("available_slots", Math.max(asInteger(defaults.get("max_additional_users"), 0) - asInteger(defaults.get("assigned_users_used"), 0), 0));
        return defaults;
    }

    private Map<String, Object> defaultAccessProfile() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("license_id", null);
        result.put("workspace_id", null);
        result.put("is_business_owner", false);
        result.put("license_status", null);
        result.put("license_expiry", null);
        result.put("license_updated_at", null);
        result.put("license_permission_version", null);
        result.put("license_allowed_features", List.of());
        result.put("license_allowed_access", EMPTY_ACCESS);
        result.put("assignable_features", List.of());
        result.put("assignable_access", EMPTY_ACCESS);
        result.put("license_is_active", false);
        result.put("license_is_expired", false);
        result.put("license_is_read_only", false);
        result.put("workspace_role", "viewer");
        result.put("has_user_access_override", false);
        result.put("is_assigned_user", false);
        result.put("license_owner_id", null);
        result.put("assignment_id", null);
        result.put("assignment_status", null);
        result.put("assigned_group_ids", List.of());
        result.put("assigned_entity_ids", List.of());
        result.put("assignment_permissions", Map.of());
        result.put("assignment_updated_at", null);
        result.put("permission_version", null);
        result.put("updated_at", null);
        result.put("owner_included", true);
        result.put("max_additional_users", 0);
        result.put("total_allowed_users", 0);
        result.put("assigned_users_used", 0);
        result.put("current_active_users", 0);
        result.put("available_slots", 0);
        result.put("allowed_features", List.of());
        result.put("allowed_access", EMPTY_ACCESS);
        result.put("effective_features", List.of());
        result.put("effective_access", EMPTY_ACCESS);
        return result;
    }

    private Optional<Map<String, Object>> loadLicenseRow(long userId, Integer workspaceHint) {
        String workspaceFilter = workspaceHint != null && workspaceHint > 0 ? " AND wua.workspace_id = ?" : "";
        List<Object> params = new ArrayList<>();
        params.add(userId);
        if (workspaceHint != null && workspaceHint > 0) {
            params.add(workspaceHint);
        }
        List<Map<String, Object>> rows = safeQuery(() -> jdbc().queryForList(
                """
                SELECT l.id AS license_id, l.workspace_id, l.user_id AS business_owner_user_id, l.status,
                       l.expires_at, l.max_collaborators, l.permission_version, l.updated_at AS license_updated_at,
                       l.allowed_features, la.allowed_access, l.is_active, wul.role AS workspace_role,
                       bua.id AS assignment_id, bua.status AS assignment_status, bua.module_keys AS assignment_module_keys,
                       bua.module_entities AS assignment_module_entities, bua.group_ids AS assignment_group_ids,
                       bua.entity_ids AS assignment_entity_ids, bua.permissions AS assignment_permissions,
                       bua.updated_at AS assignment_updated_at
                FROM workspace_user_access wua
                JOIN global_users gu ON gu.id = wua.user_id
                JOIN licenses l ON l.workspace_id = wua.workspace_id
                LEFT JOIN license_allowed_access la ON la.license_id = l.id
                LEFT JOIN workspace_user_links wul ON wul.workspace_id = wua.workspace_id AND wul.user_id = wua.user_id
                LEFT JOIN LATERAL (
                    SELECT id, status, module_keys, module_entities, group_ids, entity_ids, permissions, updated_at
                    FROM business_user_assignments
                    WHERE workspace_id = wua.workspace_id
                      AND status = 'active'
                      AND removed_at IS NULL
                      AND (assigned_user_id = wua.user_id OR lower(assigned_email) = lower(gu.email))
                    ORDER BY updated_at DESC NULLS LAST, id DESC
                    LIMIT 1
                ) bua ON TRUE
                WHERE wua.user_id = ?
                  AND wua.is_active = TRUE
                """ + workspaceFilter + " ORDER BY CASE WHEN l.is_active THEN 1 ELSE 0 END DESC, l.id DESC LIMIT 1",
                params.toArray()
        ), List.of());
        return rows.stream().findFirst();
    }

    private void activateAssignmentsForUser(long userId, String email) {
        String normalizedEmail = normalizeIdentifier(email);
        if (normalizedEmail.isBlank()) {
            return;
        }
        jdbc().update(
                """
                UPDATE business_user_assignments
                SET assigned_user_id = ?, status = CASE WHEN status IN ('pending', 'invited') THEN 'active' ELSE status END,
                    activated_at = COALESCE(activated_at, now()), updated_at = now()
                WHERE lower(assigned_email) = lower(?)
                  AND (assigned_user_id IS NULL OR assigned_user_id = ?)
                  AND status IN ('pending', 'invited', 'active')
                  AND removed_at IS NULL
                """,
                userId,
                normalizedEmail,
                userId
        );
        List<Long> workspaceIds = jdbc().queryForList(
                """
                SELECT DISTINCT workspace_id
                FROM business_user_assignments
                WHERE assigned_user_id = ?
                  AND status = 'active'
                  AND removed_at IS NULL
                """,
                Long.class,
                userId
        );
        for (Long workspaceId : workspaceIds) {
            if (workspaceId == null) {
                continue;
            }
            jdbc().update(
                    """
                    INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at)
                    VALUES (?, ?, TRUE, now(), now())
                    ON CONFLICT (user_id, workspace_id)
                    DO UPDATE SET is_active = TRUE, updated_at = now()
                    """,
                    userId,
                    workspaceId
            );
        }
    }

    private List<String> loadUserAllowedFeatures(long userId) {
        return safeQuery(() -> jdbc().queryForList(
                "SELECT feature_key FROM user_allowed_features WHERE user_id = ? ORDER BY id ASC",
                String.class,
                userId
        ), List.<String>of()).stream().map(AuthService::normalizeIdentifier).filter(value -> !value.isBlank()).distinct().toList();
    }

    private Map<String, Object> loadUserAllowedAccess(long userId) {
        List<Map<String, Object>> rows = safeQuery(() -> jdbc().queryForList(
                "SELECT allowed_access, effective_access FROM user_allowed_access WHERE user_id = ? LIMIT 1",
                userId
        ), List.of());
        if (rows.isEmpty()) {
            return Map.of("allowed_access", EMPTY_ACCESS, "effective_access", EMPTY_ACCESS);
        }
        Map<String, Object> row = rows.get(0);
        return Map.of(
                "allowed_access", accessMap(row.get("allowed_access")),
                "effective_access", accessMap(row.get("effective_access"))
        );
    }

    private Map<String, Object> assignmentAccess(Map<String, Object> row, Map<String, Object> licenseAccess) {
        List<String> licenseModules = accessModules(licenseAccess).stream()
                .map(moduleKey -> moduleKey.replace("-", "_"))
                .distinct()
                .toList();
        Set<String> licensedModuleSet = new LinkedHashSet<>(licenseModules);
        List<String> modules = featureKeys(row.get("assignment_module_keys")).stream()
                .filter(moduleKey -> licensedModuleSet.isEmpty() || licensedModuleSet.contains(moduleKey))
                .toList();
        Map<String, Object> rawEntities = moduleEntitiesMap(row.get("assignment_module_entities"));
        Map<String, Object> licensedEntitiesByModule = moduleEntitiesMap(licenseAccess.get("entities"));
        Map<String, Object> scopedEntities = new LinkedHashMap<>();

        for (Map.Entry<String, Object> entry : rawEntities.entrySet()) {
            String moduleKey = normalizeIdentifier(entry.getKey()).replace("-", "_");
            if (moduleKey.isBlank() || (!licensedModuleSet.isEmpty() && !licensedModuleSet.contains(moduleKey))) {
                continue;
            }
            List<String> selectedEntities = featureKeys(entry.getValue());
            List<String> licensedEntities = featureKeys(licensedEntitiesByModule.get(moduleKey));
            if (!licensedEntities.isEmpty()) {
                Set<String> allowedEntitySet = new LinkedHashSet<>(licensedEntities);
                selectedEntities = selectedEntities.stream().filter(allowedEntitySet::contains).toList();
            }
            if (!selectedEntities.isEmpty()) {
                scopedEntities.put(moduleKey, selectedEntities);
            }
        }

        LinkedHashSet<String> moduleSet = new LinkedHashSet<>(modules);
        moduleSet.addAll(scopedEntities.keySet());
        return Map.of("modules", List.copyOf(moduleSet), "entities", scopedEntities);
    }

    private int countAssignments(Integer licenseId) {
        if (licenseId == null) {
            return 0;
        }
        return safeQuery(() -> jdbc().queryForObject(
                """
                SELECT COUNT(*)
                FROM business_user_assignments
                WHERE license_id = ? AND status IN ('pending', 'invited', 'active')
                """,
                Integer.class,
                licenseId
        ), 0);
    }

    private int countActiveWorkspaceUsers(Integer workspaceId) {
        if (workspaceId == null) {
            return 0;
        }
        return safeQuery(() -> jdbc().queryForObject(
                """
                SELECT COUNT(*)
                FROM workspace_user_access wua
                JOIN global_users gu ON gu.id = wua.user_id
                WHERE wua.workspace_id = ? AND wua.is_active = TRUE AND gu.is_active = TRUE
                """,
                Integer.class,
                workspaceId
        ), 0);
    }

    private <T> T safeQuery(QueryCall<T> call, T fallback) {
        try {
            return call.get();
        } catch (DataAccessException exc) {
            return fallback;
        }
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Java database profile is not configured.");
        }
        return jdbcTemplate;
    }

    private AuthenticatedUser toAuthenticatedUser(UserRow row, Map<String, Object> serialized) {
        return new AuthenticatedUser(
                row.id(),
                row.username(),
                row.email(),
                row.fullName(),
                row.role(),
                row.active(),
                asInteger(serialized.get("license_id")),
                asInteger(serialized.get("workspace_id")),
                stringList(serialized.get("permissions")),
                stringList(serialized.get("effective_features")),
                accessMap(serialized.get("effective_access"))
        );
    }

    private boolean verifyPassword(String password, String hashedPassword) {
        if (hashedPassword == null || hashedPassword.isBlank()) {
            return false;
        }
        if (hashedPassword.startsWith("$2a$") || hashedPassword.startsWith("$2b$") || hashedPassword.startsWith("$2y$")) {
            return bcrypt.matches(password, hashedPassword);
        }
        return verifyPbkdf2Sha256(password, hashedPassword);
    }

    private boolean verifyPbkdf2Sha256(String password, String hashedPassword) {
        try {
            String[] parts = hashedPassword.split("\\$", 4);
            if (parts.length != 4 || !"pbkdf2_sha256".equals(parts[0])) {
                return false;
            }
            int iterations = Integer.parseInt(parts[1]);
            byte[] salt = base64UrlDecode(parts[2]);
            byte[] expected = base64UrlDecode(parts[3]);
            Mac mac = Mac.getInstance("HmacSHA256");
            byte[] derived = pbkdf2(mac, password.getBytes(StandardCharsets.UTF_8), salt, iterations, expected.length);
            return MessageDigest.isEqual(derived, expected);
        } catch (Exception exc) {
            return false;
        }
    }

    private byte[] pbkdf2(Mac mac, byte[] password, byte[] salt, int iterations, int length) throws Exception {
        mac.init(new SecretKeySpec(password, "HmacSHA256"));
        int hashLength = mac.getMacLength();
        int blocks = (int) Math.ceil((double) length / hashLength);
        byte[] output = new byte[blocks * hashLength];
        int offset = 0;
        for (int block = 1; block <= blocks; block++) {
            mac.reset();
            mac.update(salt);
            mac.update(new byte[] {
                    (byte) (block >>> 24),
                    (byte) (block >>> 16),
                    (byte) (block >>> 8),
                    (byte) block
            });
            byte[] u = mac.doFinal();
            byte[] t = u.clone();
            for (int i = 1; i < iterations; i++) {
                u = mac.doFinal(u);
                for (int j = 0; j < t.length; j++) {
                    t[j] ^= u[j];
                }
            }
            System.arraycopy(t, 0, output, offset, t.length);
            offset += t.length;
        }
        byte[] derived = new byte[length];
        System.arraycopy(output, 0, derived, 0, length);
        return derived;
    }

    private String generateSessionToken() {
        byte[] raw = new byte[48];
        secureRandom.nextBytes(raw);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }

    public String hashSessionToken(String token) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hashed = digest.digest(token.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder(hashed.length * 2);
            for (byte value : hashed) {
                builder.append(String.format("%02x", value));
            }
            return builder.toString();
        } catch (NoSuchAlgorithmException exc) {
            throw new IllegalStateException("SHA-256 is not available", exc);
        }
    }

    private static byte[] base64UrlDecode(String value) {
        String padding = "=".repeat((4 - value.length() % 4) % 4);
        return Base64.getUrlDecoder().decode(value + padding);
    }

    private String extractBearer(String authorizationHeader) {
        String header = authorizationHeader == null ? "" : authorizationHeader.trim();
        if (!header.toLowerCase(Locale.ROOT).startsWith("bearer ")) {
            return null;
        }
        String token = header.substring(7).trim();
        return token.isEmpty() ? null : token;
    }

    private RowMapper<UserRow> userRowMapper() {
        return (rs, rowNum) -> new UserRow(
                rs.getLong("id"),
                rs.getString("username"),
                rs.getString("email"),
                rs.getString("phone"),
                rs.getString("full_name"),
                normalizeRole(rs.getString("role")),
                rs.getBoolean("is_active"),
                rs.getString("password_hash"),
                asInstant(rs, "created_at")
        );
    }

    private ApiException databaseUnavailable(Exception exc) {
        String message = exc.getMessage() == null ? "" : exc.getMessage().toLowerCase(Locale.ROOT);
        String detail = (message.contains("max clients reached") || message.contains("emaxconnsession"))
                ? "Database session limit reached. Please retry in a few seconds."
                : "Database temporarily unavailable. Please retry.";
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, detail);
    }

    private static String normalizeIdentifier(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    private static String normalizeRole(String value) {
        String role = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
        return role.isEmpty() ? "USER" : role;
    }

    private static String trim(String value) {
        return value == null ? "" : value.trim();
    }

    private static String trimToNull(String value) {
        String trimmed = trim(value);
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String fallback(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }

    private static void copy(Map<String, Object> target, Map<String, Object> source, String key) {
        target.put(key, source.get(key));
    }

    private Integer resolveActiveWorkspace(List<Map<String, Object>> workspaces, Integer workspaceHint) {
        if (workspaceHint != null && workspaceHint > 0) {
            for (Map<String, Object> workspace : workspaces) {
                Integer id = asInteger(workspace.get("id"));
                if (Objects.equals(id, workspaceHint)) {
                    return workspaceHint;
                }
            }
        }
        return workspaces.isEmpty() ? null : asInteger(workspaces.get(0).get("id"));
    }

    private List<String> permissionModules(List<String> permissions) {
        Set<String> modules = new LinkedHashSet<>();
        for (String permission : permissions) {
            int dot = permission.indexOf('.');
            if (dot > 0) {
                modules.add(permission.substring(0, dot));
            }
        }
        return List.copyOf(modules);
    }

    private Map<String, Object> normalizeAccess(Object raw, List<String> fallbackFeatures) {
        Map<String, Object> parsed = accessMap(raw);
        List<String> modules = accessModules(parsed);
        if (modules.isEmpty() && fallbackFeatures != null) {
            modules = fallbackFeatures;
        }
        Object entities = parsed.get("entities");
        return Map.of("modules", modules, "entities", entities instanceof Map<?, ?> ? entities : Map.of());
    }

    private Map<String, Object> accessMap(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            Object modules = map.get("modules");
            Object entities = map.get("entities");
            result.put("modules", modules == null ? List.of() : stringList(modules));
            result.put("entities", entities instanceof Map<?, ?> entityMap ? normalizeStringMap(entityMap) : Map.of());
            return result;
        }
        if (parsed instanceof List<?> list) {
            return Map.of("modules", featureKeys(list), "entities", Map.of());
        }
        return EMPTY_ACCESS;
    }

    private Map<String, Object> normalizeStringMap(Map<?, ?> raw) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : raw.entrySet()) {
            String key = normalizeIdentifier(String.valueOf(entry.getKey())).replace("-", "_");
            if (!key.isBlank()) {
                result.put(key, entry.getValue() instanceof Collection<?> ? featureKeys(entry.getValue()) : entry.getValue());
            }
        }
        return result;
    }

    private Map<String, Object> moduleEntitiesMap(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Map<?, ?> map) {
            return normalizeStringMap(map);
        }
        return Map.of();
    }

    private Map<String, Object> objectMap(Object raw) {
        Object parsed = parseJson(raw);
        if (!(parsed instanceof Map<?, ?> map)) {
            return Map.of();
        }
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            String key = normalizeIdentifier(String.valueOf(entry.getKey())).replace("-", "_");
            if (!key.isBlank()) {
                result.put(key, entry.getValue());
            }
        }
        return result;
    }

    private List<String> accessModules(Object raw) {
        return stringList(accessMap(raw).get("modules"));
    }

    private List<String> featureKeys(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Collection<?> items) {
            return items.stream()
                    .map(value -> normalizeIdentifier(String.valueOf(value)).replace("-", "_"))
                    .filter(value -> !value.isBlank())
                    .distinct()
                    .toList();
        }
        if (parsed instanceof Map<?, ?> map) {
            return map.entrySet().stream()
                    .filter(entry -> Boolean.TRUE.equals(entry.getValue()))
                    .map(entry -> normalizeIdentifier(String.valueOf(entry.getKey())).replace("-", "_"))
                    .filter(value -> !value.isBlank())
                    .distinct()
                    .toList();
        }
        if (parsed instanceof String text) {
            return java.util.Arrays.stream(text.split(","))
                    .map(value -> normalizeIdentifier(value).replace("-", "_"))
                    .filter(value -> !value.isBlank())
                    .distinct()
                    .toList();
        }
        return List.of();
    }

    private List<String> stringList(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Collection<?> collection) {
            return collection.stream()
                    .map(String::valueOf)
                    .map(AuthService::normalizeIdentifier)
                    .filter(value -> !value.isBlank())
                    .distinct()
                    .toList();
        }
        return List.of();
    }

    private List<Long> longList(Object raw) {
        Object parsed = parseJson(raw);
        if (parsed instanceof Collection<?> collection) {
            return collection.stream()
                    .map(AuthService::asLong)
                    .filter(Objects::nonNull)
                    .distinct()
                    .toList();
        }
        if (parsed instanceof String text && !text.isBlank()) {
            return java.util.Arrays.stream(text.split(","))
                    .map(AuthService::asLong)
                    .filter(Objects::nonNull)
                    .distinct()
                    .toList();
        }
        return List.of();
    }

    private Object parseJson(Object raw) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof Map<?, ?> || raw instanceof Collection<?>) {
            return raw;
        }
        String text = String.valueOf(raw).trim();
        if (!(text.startsWith("{") || text.startsWith("["))) {
            return text;
        }
        try {
            return objectMapper.readValue(text, JSON_OBJECT);
        } catch (JsonProcessingException exc) {
            return null;
        }
    }

    private static Integer asInteger(Object raw) {
        return asInteger(raw, null);
    }

    private static Integer asInteger(Object raw, Integer fallback) {
        if (raw instanceof Number number) {
            return number.intValue();
        }
        if (raw == null) {
            return fallback;
        }
        try {
            return Integer.parseInt(String.valueOf(raw));
        } catch (NumberFormatException exc) {
            return fallback;
        }
    }

    private static Long asLong(Object raw) {
        if (raw instanceof Number number) {
            return number.longValue();
        }
        if (raw == null) {
            return null;
        }
        try {
            return Long.parseLong(String.valueOf(raw));
        } catch (NumberFormatException exc) {
            return null;
        }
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

    private static Instant asInstant(ResultSet rs, String column) throws SQLException {
        Timestamp timestamp = rs.getTimestamp(column);
        return timestamp == null ? null : timestamp.toInstant();
    }

    private static Instant asInstant(Object raw) {
        if (raw instanceof Timestamp timestamp) {
            return timestamp.toInstant();
        }
        if (raw instanceof Instant instant) {
            return instant;
        }
        if (raw instanceof OffsetDateTime offsetDateTime) {
            return offsetDateTime.toInstant();
        }
        return null;
    }

    private static String iso(Instant instant) {
        return instant == null ? null : OffsetDateTime.ofInstant(instant, ZoneOffset.UTC).toString();
    }

    private record UserRow(
            long id,
            String username,
            String email,
            String phone,
            String fullName,
            String role,
            boolean active,
            String passwordHash,
            Instant createdAt
    ) {
    }

    private record SessionToken(String token, OffsetDateTime expiresAt) {
    }

    @FunctionalInterface
    private interface QueryCall<T> {
        T get();
    }
}
