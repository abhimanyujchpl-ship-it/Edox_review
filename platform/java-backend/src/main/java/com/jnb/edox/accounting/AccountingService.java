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

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Timestamp;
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

@Service
public class AccountingService {

    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };
    private static final List<String> BOOKS_CLOSURE_MASTER_TYPES = List.of(
            "statutory", "bank", "accrual", "prepaid", "provision", "reconciliation", "review"
    );

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public AccountingService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public List<Map<String, Object>> listSalesInvoices(Authentication authentication, Long workspaceHint, Long companyId, Long entityBookId) {
        long workspaceId = workspaceId(authentication, workspaceHint);
        try {
            List<Object> params = new ArrayList<>();
            params.add(workspaceId);
            String where = "WHERE workspace_id = ?";
            if (companyId != null) {
                where += " AND company_id = ?";
                params.add(companyId);
            }
            if (entityBookId != null) {
                where += " AND entity_book_id = ?";
                params.add(entityBookId);
            }
            return payloadRows(jdbc().queryForList("""
                    SELECT *
                    FROM books_sales_invoices
                    """ + where + """
                    ORDER BY invoice_date DESC, id DESC
                    """, params.toArray()));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createSalesInvoice(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long workspaceId = workspaceId(authentication, workspaceHint);
        String invoiceNumber = requireText(first(payload, "invoice_number", "invoiceNumber"), "Invoice number and customer name are required");
        String customerName = requireText(first(payload, "customer_name", "customerName"), "Invoice number and customer name are required");
        BigDecimal taxableValue = positive(first(payload, "taxable_value", "taxableValue"), "Taxable value and total invoice value must be greater than zero");
        BigDecimal totalValue = positive(first(payload, "total_invoice_value", "totalInvoiceValue"), "Taxable value and total invoice value must be greater than zero");
        Long companyId = asLong(first(payload, "company_id", "companyId"));
        Long entityBookId = asLong(first(payload, "entity_book_id", "entityBookId"));
        try {
            if (invoiceExists(workspaceId, companyId, entityBookId, invoiceNumber, null)) {
                throw new ApiException(HttpStatus.CONFLICT, "Invoice number already exists");
            }
            Long id = jdbc().queryForObject("""
                    INSERT INTO books_sales_invoices (
                        workspace_id, company_id, entity_book_id, invoice_number, invoice_date,
                        customer_name, customer_gstin, customer_address, description, taxable_value,
                        gst_rate, cgst, sgst, igst, total_invoice_value, payment_status, remarks,
                        created_by_user_id, created_by, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                    RETURNING id
                    """, Long.class,
                    workspaceId,
                    companyId,
                    entityBookId,
                    invoiceNumber,
                    date(first(payload, "invoice_date", "invoiceDate")),
                    customerName,
                    upper(first(payload, "customer_gstin", "customerGstin")),
                    clean(first(payload, "customer_address", "customerAddress")),
                    clean(first(payload, "description")),
                    taxableValue,
                    clean(first(payload, "gst_rate", "gstRate")),
                    number(first(payload, "cgst")),
                    number(first(payload, "sgst")),
                    number(first(payload, "igst")),
                    totalValue,
                    clean(first(payload, "payment_status", "paymentStatus")).isBlank() ? "Draft" : clean(first(payload, "payment_status", "paymentStatus")),
                    clean(first(payload, "remarks")),
                    user.id(),
                    user.username()
            );
            return findById("books_sales_invoices", Objects.requireNonNull(id), "Sales invoice not found");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateSalesInvoice(Authentication authentication, Long invoiceId, Map<String, Object> payload) {
        Map<String, Object> current = findById("books_sales_invoices", invoiceId, "Sales invoice not found");
        String invoiceNumber = requireText(first(payload, "invoice_number", "invoiceNumber"), "Invoice number and customer name are required");
        String customerName = requireText(first(payload, "customer_name", "customerName"), "Invoice number and customer name are required");
        BigDecimal taxableValue = positive(first(payload, "taxable_value", "taxableValue"), "Taxable value and total invoice value must be greater than zero");
        BigDecimal totalValue = positive(first(payload, "total_invoice_value", "totalInvoiceValue"), "Taxable value and total invoice value must be greater than zero");
        Long workspaceId = asLong(current.get("workspace_id"));
        Long companyId = asLong(current.get("company_id"));
        Long entityBookId = asLong(current.get("entity_book_id"));
        try {
            if (invoiceExists(workspaceId, companyId, entityBookId, invoiceNumber, invoiceId)) {
                throw new ApiException(HttpStatus.CONFLICT, "Invoice number already exists");
            }
            jdbc().update("""
                    UPDATE books_sales_invoices
                    SET invoice_number = ?, invoice_date = ?, customer_name = ?, customer_gstin = ?,
                        customer_address = ?, description = ?, taxable_value = ?, gst_rate = ?, cgst = ?,
                        sgst = ?, igst = ?, total_invoice_value = ?, payment_status = ?, remarks = ?, updated_at = now()
                    WHERE id = ?
                    """,
                    invoiceNumber,
                    date(first(payload, "invoice_date", "invoiceDate")),
                    customerName,
                    upper(first(payload, "customer_gstin", "customerGstin")),
                    clean(first(payload, "customer_address", "customerAddress")),
                    clean(first(payload, "description")),
                    taxableValue,
                    clean(first(payload, "gst_rate", "gstRate")),
                    number(first(payload, "cgst")),
                    number(first(payload, "sgst")),
                    number(first(payload, "igst")),
                    totalValue,
                    clean(first(payload, "payment_status", "paymentStatus")).isBlank() ? "Draft" : clean(first(payload, "payment_status", "paymentStatus")),
                    clean(first(payload, "remarks")),
                    invoiceId
            );
            return findById("books_sales_invoices", invoiceId, "Sales invoice not found");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public List<Map<String, Object>> listCreditNotes(Authentication authentication, Long workspaceHint, Long companyId, Long entityBookId) {
        long workspaceId = workspaceId(authentication, workspaceHint);
        try {
            List<Object> params = new ArrayList<>();
            params.add(workspaceId);
            String where = "WHERE workspace_id = ?";
            if (companyId != null) {
                where += " AND company_id = ?";
                params.add(companyId);
            }
            if (entityBookId != null) {
                where += " AND entity_book_id = ?";
                params.add(entityBookId);
            }
            return payloadRows(jdbc().queryForList("""
                    SELECT *
                    FROM books_credit_notes
                    """ + where + """
                    ORDER BY credit_note_date DESC, id DESC
                    """, params.toArray()));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createCreditNote(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long workspaceId = workspaceId(authentication, workspaceHint);
        String creditNoteNumber = requireText(first(payload, "credit_note_number", "creditNoteNumber"), "Credit note number, original invoice number, and customer name are required");
        String originalInvoiceNumber = requireText(first(payload, "original_invoice_number", "originalInvoiceNumber"), "Credit note number, original invoice number, and customer name are required");
        String customerName = requireText(first(payload, "customer_name", "customerName"), "Credit note number, original invoice number, and customer name are required");
        BigDecimal taxableReduction = positive(first(payload, "taxable_value_reduction", "taxableValueReduction"), "Taxable value reduction and total credit note value must be greater than zero");
        BigDecimal totalReduction = positive(first(payload, "total_credit_note_value", "totalCreditNoteValue"), "Taxable value reduction and total credit note value must be greater than zero");
        Long companyId = asLong(first(payload, "company_id", "companyId"));
        Long entityBookId = asLong(first(payload, "entity_book_id", "entityBookId"));
        try {
            if (creditNoteExists(workspaceId, companyId, entityBookId, creditNoteNumber)) {
                throw new ApiException(HttpStatus.CONFLICT, "Credit note number already exists");
            }
            Long id = jdbc().queryForObject("""
                    INSERT INTO books_credit_notes (
                        workspace_id, company_id, entity_book_id, credit_note_number, credit_note_date,
                        original_invoice_number, customer_name, reason, taxable_value_reduction,
                        gst_reduction, total_credit_note_value, created_by_user_id, created_by, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                    RETURNING id
                    """, Long.class,
                    workspaceId,
                    companyId,
                    entityBookId,
                    creditNoteNumber,
                    date(first(payload, "credit_note_date", "creditNoteDate")),
                    originalInvoiceNumber,
                    customerName,
                    clean(first(payload, "reason")),
                    taxableReduction,
                    number(first(payload, "gst_reduction", "gstReduction")),
                    totalReduction,
                    user.id(),
                    user.username()
            );
            return findById("books_credit_notes", Objects.requireNonNull(id), "Credit note not found");
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public List<Map<String, Object>> listKycEntities(Authentication authentication, Long workspaceHint) {
        long workspaceId = workspaceId(authentication, workspaceHint);
        try {
            return payloadRows(jdbc().queryForList("""
                    SELECT c.id, c.workspace_id, c.display_name, c.entity_code, tg.name AS group_name,
                           c.pan, c.gstin, c.is_active
                    FROM companies c
                    LEFT JOIN tenant_groups tg ON tg.id = c.group_id
                    WHERE c.workspace_id = ?
                    ORDER BY lower(c.display_name), c.id
                    """, workspaceId));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> kycOverview(Authentication authentication, Long workspaceHint, Long entityId) {
        Map<String, Object> entity = entity(authentication, workspaceHint, entityId);
        return map(
                "entity", entity,
                "registrations", statusCounts("kyc_registrations", entityId, "is_active"),
                "vendors", partyCounts(entityId, "vendor"),
                "customers", partyCounts(entityId, "customer"),
                "contacts", statusCounts("kyc_contacts", entityId, "is_active"),
                "team", map("total", 0, "active", 0)
        );
    }

    public Map<String, Object> kycBackfill(Authentication authentication, Long workspaceHint, Long entityId) {
        entity(authentication, workspaceHint, entityId);
        return map(
                "entity_id", entityId,
                "sources", List.of(),
                "ledgers_scanned", 0,
                "vouchers_scanned", 0,
                "seeded_count", 0,
                "created_count", 0,
                "blocked_count", 0,
                "review_links", List.of(),
                "note", "Java route is active; deep KYC backfill remains a parity-hardening item."
        );
    }

    public List<Map<String, Object>> listKycRegistrations(Authentication authentication, Long workspaceHint, Long entityId, String registrationType) {
        entity(authentication, workspaceHint, entityId);
        try {
            List<Object> params = new ArrayList<>();
            params.add(entityId);
            String where = "WHERE entity_id = ?";
            if (!clean(registrationType).isBlank()) {
                where += " AND registration_type = ?";
                params.add(clean(registrationType).toLowerCase(Locale.ROOT));
            }
            return payloadRows(jdbc().queryForList("""
                    SELECT *
                    FROM kyc_registrations
                    """ + where + """
                    ORDER BY registration_type ASC, id ASC
                    """, params.toArray())).stream().map(row -> withKycRegistrationStatus(row)).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createKycRegistration(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        Long entityId = requireLong(first(payload, "entity_id", "entityId"), "entity_id is required");
        long workspaceId = workspaceId(authentication, workspaceHint);
        entity(authentication, workspaceId, entityId);
        String registrationType = requireText(first(payload, "registration_type", "registrationType"), "registration_type is required").toLowerCase(Locale.ROOT);
        try {
            Long id = jdbc().queryForObject("""
                    INSERT INTO kyc_registrations (
                        workspace_id, entity_id, registration_type, display_name, registration_number,
                        issuing_authority, login_id, effective_date, expiry_date, is_active,
                        remarks, attachments, extra_details, source, created_by, updated_by, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS json), CAST(? AS json), 'manual', ?, ?, now(), now())
                    RETURNING id
                    """, Long.class,
                    workspaceId,
                    entityId,
                    registrationType,
                    clean(first(payload, "display_name", "displayName")),
                    normalizedRegistrationNumber(registrationType, first(payload, "registration_number", "registrationNumber")),
                    clean(first(payload, "issuing_authority", "issuingAuthority")),
                    clean(first(payload, "login_id", "loginId")),
                    nullableDate(first(payload, "effective_date", "effectiveDate")),
                    nullableDate(first(payload, "expiry_date", "expiryDate")),
                    asBoolean(first(payload, "is_active", "isActive"), true),
                    clean(first(payload, "remarks")),
                    json(first(payload, "attachments"), List.of()),
                    json(first(payload, "extra_details", "extraDetails"), Map.of()),
                    user.id(),
                    user.id()
            );
            return withKycRegistrationStatus(findById("kyc_registrations", Objects.requireNonNull(id), "Registration not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateKycRegistration(Authentication authentication, Long registrationId, Map<String, Object> payload) {
        Map<String, Object> current = findById("kyc_registrations", registrationId, "Registration not found");
        entity(authentication, null, asLong(current.get("entity_id")));
        String registrationType = clean(current.get("registration_type")).toLowerCase(Locale.ROOT);
        try {
            jdbc().update("""
                    UPDATE kyc_registrations
                    SET display_name = ?, registration_number = ?, issuing_authority = ?, login_id = ?,
                        effective_date = ?, expiry_date = ?, is_active = ?, remarks = ?,
                        attachments = CAST(? AS json), extra_details = CAST(? AS json), updated_at = now()
                    WHERE id = ?
                    """,
                    valueOrCurrent(payload, current, "display_name", "displayName"),
                    normalizedRegistrationNumber(registrationType, first(payload, "registration_number", "registrationNumber", "registration_number")),
                    valueOrCurrent(payload, current, "issuing_authority", "issuingAuthority"),
                    valueOrCurrent(payload, current, "login_id", "loginId"),
                    nullableDate(payload.containsKey("effective_date") || payload.containsKey("effectiveDate") ? first(payload, "effective_date", "effectiveDate") : current.get("effective_date")),
                    nullableDate(payload.containsKey("expiry_date") || payload.containsKey("expiryDate") ? first(payload, "expiry_date", "expiryDate") : current.get("expiry_date")),
                    payload.containsKey("is_active") || payload.containsKey("isActive") ? asBoolean(first(payload, "is_active", "isActive"), true) : asBoolean(current.get("is_active"), true),
                    valueOrCurrent(payload, current, "remarks"),
                    json(payload.containsKey("attachments") ? payload.get("attachments") : current.get("attachments"), List.of()),
                    json(payload.containsKey("extra_details") ? payload.get("extra_details") : payload.getOrDefault("extraDetails", current.get("extra_details")), Map.of()),
                    registrationId
            );
            return withKycRegistrationStatus(findById("kyc_registrations", registrationId, "Registration not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public void deleteKycRegistration(Authentication authentication, Long registrationId) {
        Map<String, Object> current = findById("kyc_registrations", registrationId, "Registration not found");
        entity(authentication, null, asLong(current.get("entity_id")));
        jdbc().update("DELETE FROM kyc_registrations WHERE id = ?", registrationId);
    }

    public List<Map<String, Object>> listKycParties(Authentication authentication, Long workspaceHint, Long entityId, String partyType, String status, String source, String search) {
        entity(authentication, workspaceHint, entityId);
        String normalizedPartyType = clean(partyType).isBlank() ? "vendor" : clean(partyType).toLowerCase(Locale.ROOT);
        try {
            List<Object> params = new ArrayList<>();
            params.add(entityId);
            params.add(normalizedPartyType);
            String where = "WHERE entity_id = ? AND party_type = ?";
            if (!clean(source).isBlank()) {
                where += " AND lower(source) = ?";
                params.add(clean(source).toLowerCase(Locale.ROOT));
            }
            if (!clean(search).isBlank()) {
                where += " AND (lower(legal_name) LIKE ? OR lower(coalesce(trade_name,'')) LIKE ? OR lower(coalesce(gstin,'')) LIKE ? OR lower(coalesce(pan,'')) LIKE ? OR lower(coalesce(email,'')) LIKE ?)";
                String like = "%" + clean(search).toLowerCase(Locale.ROOT) + "%";
                params.add(like);
                params.add(like);
                params.add(like);
                params.add(like);
                params.add(like);
            }
            List<Map<String, Object>> rows = payloadRows(jdbc().queryForList("""
                    SELECT *
                    FROM kyc_parties
                    """ + where + """
                    ORDER BY is_active DESC, lower(legal_name), id
                    """, params.toArray())).stream().map(row -> withKycPartyStatus(row)).toList();
            if (!clean(status).isBlank()) {
                String wanted = clean(status).toLowerCase(Locale.ROOT).replace("-", "_");
                rows = rows.stream().filter(row -> wanted.equals(row.get("kyc_status")) || ("blocked".equals(wanted) && asBoolean(row.get("is_blocked"), false))).toList();
            }
            return rows;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createKycParty(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        Long entityId = requireLong(first(payload, "entity_id", "entityId"), "entity_id is required");
        long workspaceId = workspaceId(authentication, workspaceHint);
        entity(authentication, workspaceId, entityId);
        String legalName = requireText(first(payload, "legal_name", "legalName"), "legal_name is required");
        String partyType = requireText(first(payload, "party_type", "partyType"), "party_type is required").toLowerCase(Locale.ROOT);
        try {
            Long id = jdbc().queryForObject("""
                    INSERT INTO kyc_parties (
                        workspace_id, entity_id, party_type, legal_name, trade_name, gstin, pan, tan,
                        state, address, email, mobile, contact_person, is_non_party, is_non_gst,
                        msme_status, tds_applicable, gst_status, bank_name, bank_account_number, bank_ifsc,
                        payment_terms, credit_terms, source, source_reference, last_transaction_date,
                        reviewed_at, is_active, remarks, attachments, extra_details, created_by, updated_by,
                        created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), ?, ?, CAST(? AS json), CAST(? AS json), ?, ?, now(), now())
                    RETURNING id
                    """, Long.class,
                    workspaceId,
                    entityId,
                    partyType,
                    legalName,
                    clean(first(payload, "trade_name", "tradeName")),
                    upper(first(payload, "gstin")),
                    upper(first(payload, "pan")),
                    upper(first(payload, "tan")),
                    clean(first(payload, "state")),
                    clean(first(payload, "address")),
                    clean(first(payload, "email")),
                    clean(first(payload, "mobile")),
                    clean(first(payload, "contact_person", "contactPerson")),
                    asBoolean(first(payload, "is_non_party", "isNonParty"), false),
                    asBoolean(first(payload, "is_non_gst", "isNonGst"), false),
                    clean(first(payload, "msme_status", "msmeStatus")),
                    asBoolean(first(payload, "tds_applicable", "tdsApplicable"), false),
                    clean(first(payload, "gst_status", "gstStatus")),
                    clean(first(payload, "bank_name", "bankName")),
                    clean(first(payload, "bank_account_number", "bankAccountNumber")),
                    upper(first(payload, "bank_ifsc", "bankIfsc")),
                    clean(first(payload, "payment_terms", "paymentTerms")),
                    clean(first(payload, "credit_terms", "creditTerms")),
                    clean(first(payload, "source")).isBlank() ? "manual" : clean(first(payload, "source")).toLowerCase(Locale.ROOT),
                    clean(first(payload, "source_reference", "sourceReference")),
                    nullableDate(first(payload, "last_transaction_date", "lastTransactionDate")),
                    asBoolean(first(payload, "is_active", "isActive"), true),
                    clean(first(payload, "remarks")),
                    json(first(payload, "attachments"), List.of()),
                    json(first(payload, "extra_details", "extraDetails"), Map.of()),
                    user.id(),
                    user.id()
            );
            return withKycPartyStatus(findById("kyc_parties", Objects.requireNonNull(id), "Party not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateKycParty(Authentication authentication, Long partyId, Map<String, Object> payload) {
        Map<String, Object> current = findById("kyc_parties", partyId, "Party not found");
        entity(authentication, null, asLong(current.get("entity_id")));
        Map<String, Object> merged = new LinkedHashMap<>(current);
        for (Map.Entry<String, Object> entry : payload.entrySet()) {
            merged.put(camelToSnake(entry.getKey()), entry.getValue());
        }
        if (payload.containsKey("legal_name") || payload.containsKey("legalName")) {
            requireText(first(payload, "legal_name", "legalName"), "legal_name is required");
        }
        try {
            jdbc().update("""
                    UPDATE kyc_parties
                    SET legal_name = ?, trade_name = ?, gstin = ?, pan = ?, tan = ?, state = ?, address = ?,
                        email = ?, mobile = ?, contact_person = ?, is_non_party = ?, is_non_gst = ?,
                        msme_status = ?, tds_applicable = ?, gst_status = ?, bank_name = ?, bank_account_number = ?,
                        bank_ifsc = ?, payment_terms = ?, credit_terms = ?, source_reference = ?,
                        last_transaction_date = ?, is_active = ?, remarks = ?, attachments = CAST(? AS json),
                        extra_details = CAST(? AS json), reviewed_at = now(), updated_at = now()
                    WHERE id = ?
                    """,
                    clean(merged.get("legal_name")),
                    clean(merged.get("trade_name")),
                    upper(merged.get("gstin")),
                    upper(merged.get("pan")),
                    upper(merged.get("tan")),
                    clean(merged.get("state")),
                    clean(merged.get("address")),
                    clean(merged.get("email")),
                    clean(merged.get("mobile")),
                    clean(merged.get("contact_person")),
                    asBoolean(merged.get("is_non_party"), false),
                    asBoolean(merged.get("is_non_gst"), false),
                    clean(merged.get("msme_status")),
                    asBoolean(merged.get("tds_applicable"), false),
                    clean(merged.get("gst_status")),
                    clean(merged.get("bank_name")),
                    clean(merged.get("bank_account_number")),
                    upper(merged.get("bank_ifsc")),
                    clean(merged.get("payment_terms")),
                    clean(merged.get("credit_terms")),
                    clean(merged.get("source_reference")),
                    nullableDate(merged.get("last_transaction_date")),
                    asBoolean(merged.get("is_active"), true),
                    clean(merged.get("remarks")),
                    json(merged.get("attachments"), List.of()),
                    json(merged.get("extra_details"), Map.of()),
                    partyId
            );
            return withKycPartyStatus(findById("kyc_parties", partyId, "Party not found"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public void deactivateKycParty(Authentication authentication, Long partyId) {
        Map<String, Object> current = findById("kyc_parties", partyId, "Party not found");
        entity(authentication, null, asLong(current.get("entity_id")));
        jdbc().update("UPDATE kyc_parties SET is_active = FALSE, updated_at = now() WHERE id = ?", partyId);
    }

    public Map<String, Object> kycPartyUsage(Authentication authentication, Long workspaceHint, Long entityId, String partyType, Long partyId, String gstin, String pan) {
        List<Map<String, Object>> parties = listKycParties(authentication, workspaceHint, entityId, partyType, null, null, null);
        Map<String, Object> party = parties.stream()
                .filter(row -> partyId != null && Objects.equals(asLong(row.get("id")), partyId)
                        || (!clean(gstin).isBlank() && clean(gstin).equalsIgnoreCase(clean(row.get("gstin"))))
                        || (!clean(pan).isBlank() && clean(pan).equalsIgnoreCase(clean(row.get("pan")))))
                .findFirst()
                .orElse(null);
        if (party == null) {
            return map("can_use", false, "reason", "kyc_not_found", "detail", "Party KYC is not available for this entity.", "missing_fields", List.of("party KYC"));
        }
        boolean canUse = asBoolean(party.get("is_active"), true) && !asBoolean(party.get("is_blocked"), false);
        return map(
                "can_use", canUse,
                "reason", canUse ? "ok" : party.get("kyc_status"),
                "detail", canUse ? "Party can be used." : "Party is blocked until KYC is completed.",
                "party", party,
                "missing_fields", party.getOrDefault("missing_fields", List.of())
        );
    }

    public List<Map<String, Object>> listKycContacts(Authentication authentication, Long workspaceHint, Long entityId, String contactType, String search) {
        entity(authentication, workspaceHint, entityId);
        try {
            List<Object> params = new ArrayList<>();
            params.add(entityId);
            String where = "WHERE kc.entity_id = ?";
            if (!clean(contactType).isBlank()) {
                where += " AND kc.contact_type = ?";
                params.add(clean(contactType).toLowerCase(Locale.ROOT));
            }
            if (!clean(search).isBlank()) {
                where += " AND (lower(kc.name) LIKE ? OR lower(coalesce(kc.email,'')) LIKE ? OR lower(coalesce(kc.mobile,'')) LIKE ? OR lower(coalesce(kc.department,'')) LIKE ?)";
                String like = "%" + clean(search).toLowerCase(Locale.ROOT) + "%";
                params.add(like);
                params.add(like);
                params.add(like);
                params.add(like);
            }
            return payloadRows(jdbc().queryForList("""
                    SELECT kc.*, kp.legal_name AS linked_party_name
                    FROM kyc_contacts kc
                    LEFT JOIN kyc_parties kp ON kp.id = kc.linked_party_id
                    """ + where + """
                    ORDER BY kc.is_active DESC, lower(kc.name), kc.id
                    """, params.toArray()));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> createKycContact(Authentication authentication, Long workspaceHint, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        Long entityId = requireLong(first(payload, "entity_id", "entityId"), "entity_id is required");
        long workspaceId = workspaceId(authentication, workspaceHint);
        entity(authentication, workspaceId, entityId);
        String name = requireText(first(payload, "name"), "name is required");
        try {
            Long id = jdbc().queryForObject("""
                    INSERT INTO kyc_contacts (
                        workspace_id, entity_id, contact_type, linked_party_id, linked_user_id, name,
                        designation, department, mobile, email, is_active, remarks, extra_details,
                        created_by, updated_by, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS json), ?, ?, now(), now())
                    RETURNING id
                    """, Long.class,
                    workspaceId,
                    entityId,
                    clean(first(payload, "contact_type", "contactType")).isBlank() ? "other" : clean(first(payload, "contact_type", "contactType")).toLowerCase(Locale.ROOT),
                    asLong(first(payload, "linked_party_id", "linkedPartyId")),
                    asLong(first(payload, "linked_user_id", "linkedUserId")),
                    name,
                    clean(first(payload, "designation")),
                    clean(first(payload, "department")),
                    clean(first(payload, "mobile")),
                    clean(first(payload, "email")),
                    asBoolean(first(payload, "is_active", "isActive"), true),
                    clean(first(payload, "remarks")),
                    json(first(payload, "extra_details", "extraDetails"), Map.of()),
                    user.id(),
                    user.id()
            );
            return findById("kyc_contacts", Objects.requireNonNull(id), "Contact not found");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> updateKycContact(Authentication authentication, Long contactId, Map<String, Object> payload) {
        Map<String, Object> current = findById("kyc_contacts", contactId, "Contact not found");
        entity(authentication, null, asLong(current.get("entity_id")));
        Map<String, Object> merged = new LinkedHashMap<>(current);
        for (Map.Entry<String, Object> entry : payload.entrySet()) {
            merged.put(camelToSnake(entry.getKey()), entry.getValue());
        }
        if (payload.containsKey("name")) {
            requireText(payload.get("name"), "name is required");
        }
        try {
            jdbc().update("""
                    UPDATE kyc_contacts
                    SET contact_type = ?, linked_party_id = ?, linked_user_id = ?, name = ?, designation = ?,
                        department = ?, mobile = ?, email = ?, is_active = ?, remarks = ?,
                        extra_details = CAST(? AS json), updated_at = now()
                    WHERE id = ?
                    """,
                    clean(merged.get("contact_type")).isBlank() ? "other" : clean(merged.get("contact_type")).toLowerCase(Locale.ROOT),
                    asLong(merged.get("linked_party_id")),
                    asLong(merged.get("linked_user_id")),
                    clean(merged.get("name")),
                    clean(merged.get("designation")),
                    clean(merged.get("department")),
                    clean(merged.get("mobile")),
                    clean(merged.get("email")),
                    asBoolean(merged.get("is_active"), true),
                    clean(merged.get("remarks")),
                    json(merged.get("extra_details"), Map.of()),
                    contactId
            );
            return findById("kyc_contacts", contactId, "Contact not found");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public void deactivateKycContact(Authentication authentication, Long contactId) {
        Map<String, Object> current = findById("kyc_contacts", contactId, "Contact not found");
        entity(authentication, null, asLong(current.get("entity_id")));
        jdbc().update("UPDATE kyc_contacts SET is_active = FALSE, updated_at = now() WHERE id = ?", contactId);
    }

    public List<Map<String, Object>> kycTeam(Authentication authentication, Long workspaceHint, Long entityId) {
        entity(authentication, workspaceHint, entityId);
        return List.of();
    }

    public Map<String, Object> reportsDashboard(Long companyId) {
        return map(
                "total_companies", count("companies", companyId == null ? null : "id = " + companyId),
                "active_companies", count("companies", companyId == null ? "is_active = TRUE" : "id = " + companyId + " AND is_active = TRUE"),
                "total_vouchers", count("voucher_header", companyId == null ? null : "company_id = " + companyId),
                "total_ledgers", count("ledger_master", companyId == null ? null : "company_id = " + companyId),
                "total_stock_items", count("stock_item_master", companyId == null ? null : "company_id = " + companyId),
                "last_sync", null,
                "recent_syncs", tableExists("sync_runs") ? payloadRows(jdbc().queryForList("""
                        SELECT *
                        FROM sync_runs
                        """ + (companyId == null ? "" : "WHERE company_id = " + companyId) + """
                        ORDER BY id DESC
                        LIMIT 10
                        """)) : List.of(),
                "voucher_type_counts", voucherTypeCounts(companyId)
        );
    }

    public Map<String, Object> listVouchers(Map<String, Object> filters) {
        if (!tableExists("voucher_header")) {
            return paged(List.of(), 0, asInt(filters.get("page"), 1), asInt(filters.get("page_size"), 50));
        }
        try {
            List<Object> params = new ArrayList<>();
            String where = voucherWhere(filters, params);
            int page = Math.max(1, asInt(filters.get("page"), 1));
            int pageSize = Math.max(1, Math.min(500, asInt(filters.get("page_size"), 50)));
            Integer total = jdbc().queryForObject("SELECT COUNT(*) FROM voucher_header " + where, Integer.class, params.toArray());
            params.add(pageSize);
            params.add((page - 1) * pageSize);
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM voucher_header
                    """ + where + """
                    ORDER BY voucher_date DESC, id DESC
                    LIMIT ? OFFSET ?
                    """, params.toArray());
            return paged(payloadRows(rows), total == null ? 0 : total, page, pageSize);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> getVoucher(Long voucherId) {
        Map<String, Object> header = findById("voucher_header", voucherId, "Voucher not found");
        return map(
                "voucher", header,
                "ledger_lines", rowsIfTable("voucher_ledger_lines", "voucher_id", voucherId),
                "inventory_lines", rowsIfTable("voucher_inventory_lines", "voucher_id", voucherId),
                "tax_lines", rowsIfTable("voucher_tax_lines", "voucher_id", voucherId),
                "cost_allocations", rowsIfTable("voucher_cost_allocations", "voucher_id", voucherId)
        );
    }

    public Map<String, Object> registers(Map<String, Object> filters) {
        Map<String, Object> vouchers = listVouchers(filters);
        return map(
                "meta", map("register_type", filters.getOrDefault("register_type", "sale"), "company_id", filters.get("company_id")),
                "total", vouchers.get("total"),
                "page", vouchers.get("page"),
                "page_size", vouchers.get("page_size"),
                "totals", map("taxable_amount", 0, "cgst_amount", 0, "sgst_amount", 0, "igst_amount", 0, "cess_amount", 0, "total_tax_amount", 0, "debit_amount", 0, "credit_amount", 0, "total_amount", 0),
                "items", vouchers.get("items")
        );
    }

    public Map<String, Object> listLedgers(Long companyId, String search, int page, int pageSize) {
        if (!tableExists("ledger_master")) {
            return paged(List.of(), 0, page, pageSize);
        }
        try {
            List<Object> params = new ArrayList<>();
            String where = "WHERE 1 = 1";
            if (companyId != null) {
                where += " AND company_id = ?";
                params.add(companyId);
            }
            if (!clean(search).isBlank()) {
                where += " AND lower(name) LIKE ?";
                params.add("%" + clean(search).toLowerCase(Locale.ROOT) + "%");
            }
            Integer total = jdbc().queryForObject("SELECT COUNT(*) FROM ledger_master " + where, Integer.class, params.toArray());
            params.add(pageSize);
            params.add(Math.max(0, page - 1) * pageSize);
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT *
                    FROM ledger_master
                    """ + where + """
                    ORDER BY lower(name), id
                    LIMIT ? OFFSET ?
                    """, params.toArray());
            return paged(payloadRows(rows), total == null ? 0 : total, page, pageSize);
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public Map<String, Object> ledgerMovement(Long companyId, String ledgerName) {
        if (!tableExists("voucher_ledger_lines")) {
            return map("ledger_name", clean(ledgerName), "items", List.of(), "total", 0);
        }
        List<Object> params = new ArrayList<>();
        String where = "WHERE 1 = 1";
        if (companyId != null) {
            where += " AND vh.company_id = ?";
            params.add(companyId);
        }
        if (!clean(ledgerName).isBlank()) {
            where += " AND lower(vll.ledger_name) = ?";
            params.add(clean(ledgerName).toLowerCase(Locale.ROOT));
        }
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT vll.*, vh.voucher_number, vh.voucher_date, vh.voucher_type, vh.party_name
                FROM voucher_ledger_lines vll
                JOIN voucher_header vh ON vh.id = vll.voucher_id
                """ + where + """
                ORDER BY vh.voucher_date DESC, vh.id DESC
                LIMIT 500
                """, params.toArray());
        return map("ledger_name", clean(ledgerName), "items", payloadRows(rows), "total", rows.size());
    }

    public Map<String, Object> bookData(Long companyId) {
        return map(
                "company_id", companyId,
                "vouchers", listVouchers(map("company_id", companyId, "page", 1, "page_size", 25)).get("items"),
                "ledgers", listLedgers(companyId, null, 1, 25).get("items")
        );
    }

    public Map<String, Object> reportShell(String reportKey, Map<String, Object> filters) {
        return map("success", true, "report", reportKey, "filters", filters, "items", List.of(), "totals", Map.of());
    }

    public Map<String, Object> booksClosureSummary(Long companyId, Long entityBookId, Integer year, Integer month) {
        return map(
                "company_id", companyId,
                "entity_book_id", entityBookId,
                "period_year", year,
                "period_month", month,
                "periods", tableExists("books_closure_periods") ? rowsByCompany("books_closure_periods", companyId, entityBookId, 100) : List.of(),
                "tasks", tableExists("books_closure_tasks") && companyId != null ? payloadRows(jdbc().queryForList("SELECT * FROM books_closure_tasks WHERE company_id = ? ORDER BY id DESC LIMIT 100", companyId)) : List.of(),
                "status_counts", Map.of()
        );
    }

    public List<Map<String, Object>> booksClosurePeriods(Long companyId, Long entityBookId) {
        if (!tableExists("books_closure_periods") || companyId == null) {
            return List.of();
        }
        return rowsByCompany("books_closure_periods", companyId, entityBookId, 200);
    }

    public Map<String, Object> ensureBooksClosurePeriod(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        Long companyId = requireLong(first(payload, "company_id", "companyId"), "company_id is required");
        Integer year = asInt(first(payload, "period_year", "year"), LocalDate.now().getYear());
        Integer month = asInt(first(payload, "period_month", "month"), LocalDate.now().getMonthValue());
        Long entityBookId = asLong(first(payload, "entity_book_id", "entityBookId"));
        if (!tableExists("books_closure_periods")) {
            return map("id", null, "company_id", companyId, "entity_book_id", entityBookId, "period_year", year, "period_month", month, "status", "Not Started", "created_by", user.username());
        }
        Long id = jdbc().queryForObject("""
                INSERT INTO books_closure_periods (company_id, entity_book_id, period_year, period_month, period_quarter, status, created_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'Not Started', ?, now(), now())
                ON CONFLICT (company_id, entity_book_id, period_year, period_month)
                DO UPDATE SET updated_at = now()
                RETURNING id
                """, Long.class, companyId, entityBookId, year, month, quarter(month), user.username());
        return findById("books_closure_periods", Objects.requireNonNull(id), "Closure period not found");
    }

    public Map<String, Object> updateBooksClosurePeriod(Long periodId, Map<String, Object> payload) {
        if (!tableExists("books_closure_periods")) {
            return map("id", periodId, "status", payload.getOrDefault("status", "Not Started"), "notes", payload.get("notes"));
        }
        jdbc().update("""
                UPDATE books_closure_periods
                SET status = COALESCE(?, status), notes = COALESCE(?, notes), updated_at = now()
                WHERE id = ?
                """, blankToNull(first(payload, "status")), blankToNull(first(payload, "notes")), periodId);
        return findById("books_closure_periods", periodId, "Closure period not found");
    }

    public Map<String, Object> closeBooksClosurePeriod(Authentication authentication, Long periodId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        if (tableExists("books_closure_periods")) {
            jdbc().update("UPDATE books_closure_periods SET status = 'Closed', closed_by = ?, closed_at = now(), updated_at = now() WHERE id = ?", user.username(), periodId);
            return findById("books_closure_periods", periodId, "Closure period not found");
        }
        return map("id", periodId, "status", "Closed", "closed_by", user.username());
    }

    public List<Map<String, Object>> listBooksClosureMasters(Long companyId, Long entityBookId) {
        return tableExists("books_closure_masters") && companyId != null ? rowsByCompany("books_closure_masters", companyId, entityBookId, 300) : List.of();
    }

    public Map<String, Object> createBooksClosureMaster(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        if (!tableExists("books_closure_masters")) {
            Map<String, Object> copy = new LinkedHashMap<>(payload == null ? Map.of() : payload);
            copy.put("id", null);
            copy.put("created_by", user.username());
            return copy;
        }
        Long id = jdbc().queryForObject("""
                INSERT INTO books_closure_masters (company_id, entity_book_id, master_type, code, name, description, config, is_active, created_by, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, CAST(? AS json), ?, ?, now(), now())
                RETURNING id
                """, Long.class,
                requireLong(first(payload, "company_id", "companyId"), "company_id is required"),
                asLong(first(payload, "entity_book_id", "entityBookId")),
                clean(first(payload, "master_type", "masterType")).isBlank() ? "review" : clean(first(payload, "master_type", "masterType")),
                clean(first(payload, "code")),
                requireText(first(payload, "name"), "name is required"),
                clean(first(payload, "description")),
                json(first(payload, "config"), Map.of()),
                asBoolean(first(payload, "is_active", "isActive"), true),
                user.username()
        );
        return findById("books_closure_masters", Objects.requireNonNull(id), "Closure master not found");
    }

    public Map<String, Object> updateBooksClosureMaster(Long masterId, Map<String, Object> payload) {
        if (!tableExists("books_closure_masters")) {
            Map<String, Object> copy = new LinkedHashMap<>(payload == null ? Map.of() : payload);
            copy.put("id", masterId);
            return copy;
        }
        jdbc().update("""
                UPDATE books_closure_masters
                SET code = COALESCE(?, code), name = COALESCE(?, name), description = COALESCE(?, description),
                    config = COALESCE(CAST(? AS json), config), is_active = ?, updated_at = now()
                WHERE id = ?
                """,
                blankToNull(first(payload, "code")),
                blankToNull(first(payload, "name")),
                blankToNull(first(payload, "description")),
                json(first(payload, "config"), Map.of()),
                asBoolean(first(payload, "is_active", "isActive"), true),
                masterId);
        return findById("books_closure_masters", masterId, "Closure master not found");
    }

    public void deleteRow(String table, Long id) {
        if (tableExists(table)) {
            jdbc().update("DELETE FROM " + table + " WHERE id = ?", id);
        }
    }

    public List<Map<String, Object>> ledgerOptions(Long companyId, boolean bankOnly) {
        if (!tableExists("ledger_master") || companyId == null) {
            return List.of();
        }
        List<Map<String, Object>> rows = jdbc().queryForList("""
                SELECT id, name, parent, primary_group, closing_balance
                FROM ledger_master
                WHERE company_id = ?
                ORDER BY lower(name)
                LIMIT 500
                """, companyId);
        if (bankOnly) {
            rows = rows.stream().filter(row -> clean(row.get("name")).toLowerCase(Locale.ROOT).contains("bank")
                    || clean(row.get("parent")).toLowerCase(Locale.ROOT).contains("bank")).toList();
        }
        return payloadRows(rows);
    }

    public List<Map<String, Object>> bankAccounts(Long companyId, Long entityBookId) {
        return tableExists("books_closure_bank_accounts") && companyId != null ? rowsByCompany("books_closure_bank_accounts", companyId, entityBookId, 200) : List.of();
    }

    public Map<String, Object> createBankAccount(Authentication authentication, Map<String, Object> payload) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        if (!tableExists("books_closure_bank_accounts")) {
            Map<String, Object> copy = new LinkedHashMap<>(payload == null ? Map.of() : payload);
            copy.put("id", null);
            copy.put("created_by", user.username());
            return copy;
        }
        Long id = jdbc().queryForObject("""
                INSERT INTO books_closure_bank_accounts (
                    company_id, entity_book_id, ledger_id, ledger_name, account_name, bank_name,
                    account_number, ifsc, branch_name, account_type, opening_balance, is_active,
                    notes, created_by, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())
                RETURNING id
                """, Long.class,
                requireLong(first(payload, "company_id", "companyId"), "company_id is required"),
                asLong(first(payload, "entity_book_id", "entityBookId")),
                asLong(first(payload, "ledger_id", "ledgerId")),
                clean(first(payload, "ledger_name", "ledgerName")),
                requireText(first(payload, "account_name", "accountName"), "account_name is required"),
                clean(first(payload, "bank_name", "bankName")),
                clean(first(payload, "account_number", "accountNumber")),
                upper(first(payload, "ifsc")),
                clean(first(payload, "branch_name", "branchName")),
                clean(first(payload, "account_type", "accountType")),
                number(first(payload, "opening_balance", "openingBalance")),
                asBoolean(first(payload, "is_active", "isActive"), true),
                clean(first(payload, "notes")),
                user.username()
        );
        return findById("books_closure_bank_accounts", Objects.requireNonNull(id), "Bank account not found");
    }

    public List<Map<String, Object>> bankStatements(Long companyId, Long entityBookId) {
        return tableExists("books_closure_bank_statements") && companyId != null ? rowsByCompany("books_closure_bank_statements", companyId, entityBookId, 200) : List.of();
    }

    public List<Map<String, Object>> tableRows(String table, String fk, Long value) {
        return tableExists(table) && value != null ? rowsIfTable(table, fk, value) : List.of();
    }

    public Map<String, Object> debtorsHealth() {
        return map("status", "ok", "module", "debtors_followup", "runtime", "java-spring-boot");
    }

    public Map<String, Object> debtorsDashboard(Authentication authentication, Long workspaceHint) {
        long workspaceId = workspaceId(authentication, workspaceHint);
        return map(
                "workspace_id", workspaceId,
                "customers", count("debtor_customers", "workspace_id = " + workspaceId),
                "open_transactions", count("debtor_transactions", "workspace_id = " + workspaceId + " AND status = 'open'"),
                "followups", count("debtor_followup_history", "workspace_id = " + workspaceId),
                "outstanding_amount", scalarNumber("SELECT COALESCE(SUM(outstanding_amount), 0) FROM debtor_transactions WHERE workspace_id = ?", workspaceId)
        );
    }

    public List<Map<String, Object>> listDebtorTable(Authentication authentication, Long workspaceHint, String table) {
        long workspaceId = workspaceId(authentication, workspaceHint);
        if (!tableExists(table)) {
            return List.of();
        }
        return payloadRows(jdbc().queryForList("SELECT * FROM " + table + " WHERE workspace_id = ? ORDER BY id DESC LIMIT 500", workspaceId));
    }

    public Map<String, Object> getDebtorRow(Authentication authentication, Long workspaceHint, String table, Long id, String detail) {
        workspaceId(authentication, workspaceHint);
        return findById(table, id, detail);
    }

    public Map<String, Object> createDebtorSimple(Authentication authentication, Long workspaceHint, String table, Map<String, Object> payload) {
        long workspaceId = workspaceId(authentication, workspaceHint);
        if (!tableExists(table)) {
            Map<String, Object> copy = new LinkedHashMap<>(payload == null ? Map.of() : payload);
            copy.put("id", null);
            copy.put("workspace_id", workspaceId);
            return copy;
        }
        Map<String, Object> values = debtorValues(table, workspaceId, payload == null ? Map.of() : payload);
        Long id = insertDynamic(table, values);
        return findById(table, id, "Row not found");
    }

    public Map<String, Object> updateDebtorSimple(Authentication authentication, Long workspaceHint, String table, Long id, Map<String, Object> payload) {
        workspaceId(authentication, workspaceHint);
        if (!tableExists(table)) {
            Map<String, Object> copy = new LinkedHashMap<>(payload == null ? Map.of() : payload);
            copy.put("id", id);
            return copy;
        }
        Map<String, Object> values = debtorValues(table, null, payload == null ? Map.of() : payload);
        updateDynamic(table, id, values);
        return findById(table, id, "Row not found");
    }

    public void deleteDebtorSimple(Authentication authentication, Long workspaceHint, String table, Long id) {
        workspaceId(authentication, workspaceHint);
        if (tableExists(table)) {
            jdbc().update("DELETE FROM " + table + " WHERE id = ?", id);
        }
    }

    public Map<String, Object> debtorsReport(Authentication authentication, Long workspaceHint, String reportKey) {
        long workspaceId = workspaceId(authentication, workspaceHint);
        return map("workspace_id", workspaceId, "report", reportKey, "items", List.of(), "totals", Map.of());
    }

    public List<Map<String, Object>> financeRows(String table, Long companyId, int limit) {
        if (!tableExists(table)) {
            return List.of();
        }
        String where = companyId == null ? "" : "WHERE company_id = ?";
        Object[] args = companyId == null ? new Object[]{} : new Object[]{companyId};
        return payloadRows(jdbc().queryForList("SELECT * FROM " + table + " " + where + " ORDER BY id DESC LIMIT " + Math.max(1, Math.min(limit, 500)), args));
    }

    public Map<String, Object> financeShell(String key, Map<String, Object> filters) {
        return map("success", true, "key", key, "filters", filters, "items", List.of(), "totals", Map.of());
    }

    public List<Map<String, Object>> masterTypes() {
        return BOOKS_CLOSURE_MASTER_TYPES.stream().map(type -> map("key", type, "label", title(type))).toList();
    }

    private Map<String, Object> entity(Authentication authentication, Long workspaceHint, Long entityId) {
        long workspaceId = workspaceId(authentication, workspaceHint);
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("""
                    SELECT c.id, c.workspace_id, c.display_name, c.entity_code, tg.name AS group_name,
                           c.pan, c.gstin, c.is_active
                    FROM companies c
                    LEFT JOIN tenant_groups tg ON tg.id = c.group_id
                    WHERE c.id = ?
                      AND (? IS NULL OR c.workspace_id = ?)
                    LIMIT 1
                    """, entityId, workspaceId, workspaceId);
            if (rows.isEmpty()) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Entity not found");
            }
            return payloadRow(rows.get(0));
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private boolean invoiceExists(Long workspaceId, Long companyId, Long entityBookId, String invoiceNumber, Long excludeId) {
        List<Object> params = new ArrayList<>();
        params.add(invoiceNumber.toLowerCase(Locale.ROOT));
        params.add(workspaceId);
        String sql = "SELECT 1 FROM books_sales_invoices WHERE lower(invoice_number) = ? AND workspace_id = ?";
        if (companyId == null) {
            sql += " AND company_id IS NULL";
        } else {
            sql += " AND company_id = ?";
            params.add(companyId);
        }
        if (entityBookId == null) {
            sql += " AND entity_book_id IS NULL";
        } else {
            sql += " AND entity_book_id = ?";
            params.add(entityBookId);
        }
        if (excludeId != null) {
            sql += " AND id <> ?";
            params.add(excludeId);
        }
        sql += " LIMIT 1";
        return !jdbc().queryForList(sql, params.toArray()).isEmpty();
    }

    private boolean creditNoteExists(Long workspaceId, Long companyId, Long entityBookId, String creditNoteNumber) {
        List<Object> params = new ArrayList<>();
        params.add(creditNoteNumber.toLowerCase(Locale.ROOT));
        params.add(workspaceId);
        String sql = "SELECT 1 FROM books_credit_notes WHERE lower(credit_note_number) = ? AND workspace_id = ?";
        if (companyId == null) {
            sql += " AND company_id IS NULL";
        } else {
            sql += " AND company_id = ?";
            params.add(companyId);
        }
        if (entityBookId == null) {
            sql += " AND entity_book_id IS NULL";
        } else {
            sql += " AND entity_book_id = ?";
            params.add(entityBookId);
        }
        sql += " LIMIT 1";
        return !jdbc().queryForList(sql, params.toArray()).isEmpty();
    }

    private Map<String, Object> partyCounts(Long entityId, String type) {
        if (!tableExists("kyc_parties")) {
            return map("total", 0, "complete", 0, "pending", 0, "blocked", 0);
        }
        List<Map<String, Object>> rows = payloadRows(jdbc().queryForList("SELECT * FROM kyc_parties WHERE entity_id = ? AND party_type = ?", entityId, type));
        long blocked = rows.stream().map(this::withKycPartyStatus).filter(row -> asBoolean(row.get("is_blocked"), false)).count();
        return map("total", rows.size(), "complete", Math.max(0, rows.size() - blocked), "pending", blocked, "blocked", blocked);
    }

    private Map<String, Object> statusCounts(String table, Long entityId, String activeColumn) {
        if (!tableExists(table)) {
            return map("total", 0, "active", 0);
        }
        Integer total = jdbc().queryForObject("SELECT COUNT(*) FROM " + table + " WHERE entity_id = ?", Integer.class, entityId);
        Integer active = jdbc().queryForObject("SELECT COUNT(*) FROM " + table + " WHERE entity_id = ? AND " + activeColumn + " = TRUE", Integer.class, entityId);
        return map("total", total == null ? 0 : total, "active", active == null ? 0 : active);
    }

    private Map<String, Object> withKycRegistrationStatus(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>(row);
        List<String> missing = new ArrayList<>();
        if (clean(row.get("registration_number")).isBlank()) {
            missing.add("registration_number");
        }
        String status = asBoolean(row.get("is_active"), true) ? (missing.isEmpty() ? "active" : "incomplete") : "inactive";
        out.put("status", status);
        out.put("missing_fields", missing);
        return out;
    }

    private Map<String, Object> withKycPartyStatus(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>(row);
        List<String> missing = new ArrayList<>();
        if (clean(row.get("legal_name")).isBlank()) {
            missing.add("legal_name");
        }
        boolean nonGst = asBoolean(row.get("is_non_gst"), false);
        if (!nonGst && clean(row.get("gstin")).isBlank()) {
            missing.add("gstin");
        }
        if (clean(row.get("pan")).isBlank()) {
            missing.add("pan");
        }
        String status = !asBoolean(row.get("is_active"), true) ? "inactive" : (missing.isEmpty() ? "complete" : "incomplete");
        out.put("kyc_status", status);
        out.put("is_blocked", "incomplete".equals(status));
        out.put("missing_fields", missing);
        return out;
    }

    private String voucherWhere(Map<String, Object> filters, List<Object> params) {
        String where = "WHERE 1 = 1";
        for (String key : List.of("company_id", "entity_id", "branch_id", "entity_gstin_id", "entity_book_id")) {
            Long value = asLong(filters.get(key));
            if (value != null) {
                where += " AND " + key + " = ?";
                params.add(value);
            }
        }
        if (!clean(filters.get("date_from")).isBlank()) {
            where += " AND voucher_date >= CAST(? AS date)";
            params.add(clean(filters.get("date_from")));
        }
        if (!clean(filters.get("date_to")).isBlank()) {
            where += " AND voucher_date <= CAST(? AS date)";
            params.add(clean(filters.get("date_to")));
        }
        if (!clean(filters.get("voucher_type")).isBlank()) {
            where += " AND lower(voucher_type) LIKE ?";
            params.add("%" + clean(filters.get("voucher_type")).toLowerCase(Locale.ROOT).replace("-", " ") + "%");
        }
        if (!clean(filters.get("search")).isBlank()) {
            where += " AND (lower(coalesce(party_name,'')) LIKE ? OR lower(coalesce(voucher_number,'')) LIKE ? OR lower(coalesce(narration,'')) LIKE ?)";
            String like = "%" + clean(filters.get("search")).toLowerCase(Locale.ROOT) + "%";
            params.add(like);
            params.add(like);
            params.add(like);
        }
        return where;
    }

    private Map<String, Object> voucherTypeCounts(Long companyId) {
        if (!tableExists("voucher_header")) {
            return Map.of();
        }
        String where = companyId == null ? "" : "WHERE company_id = ?";
        Object[] args = companyId == null ? new Object[]{} : new Object[]{companyId};
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map<String, Object> row : jdbc().queryForList("SELECT voucher_type, COUNT(*) AS count FROM voucher_header " + where + " GROUP BY voucher_type ORDER BY voucher_type", args)) {
            out.put(clean(row.get("voucher_type")), row.get("count"));
        }
        return out;
    }

    private List<Map<String, Object>> rowsByCompany(String table, Long companyId, Long entityBookId, int limit) {
        List<Object> params = new ArrayList<>();
        params.add(companyId);
        String where = "WHERE company_id = ?";
        if (entityBookId != null) {
            where += " AND entity_book_id = ?";
            params.add(entityBookId);
        }
        return payloadRows(jdbc().queryForList("SELECT * FROM " + table + " " + where + " ORDER BY id DESC LIMIT " + limit, params.toArray()));
    }

    private List<Map<String, Object>> rowsIfTable(String table, String column, Long value) {
        if (!tableExists(table)) {
            return List.of();
        }
        return payloadRows(jdbc().queryForList("SELECT * FROM " + table + " WHERE " + column + " = ? ORDER BY id DESC LIMIT 500", value));
    }

    private Long insertDynamic(String table, Map<String, Object> values) {
        List<String> columns = new ArrayList<>(values.keySet());
        String placeholders = String.join(", ", columns.stream().map(ignored -> "?").toList());
        String sql = "INSERT INTO " + table + " (" + String.join(", ", columns) + ", created_at, updated_at) VALUES (" + placeholders + ", now(), now()) RETURNING id";
        return Objects.requireNonNull(jdbc().queryForObject(sql, Long.class, columns.stream().map(values::get).toArray()));
    }

    private void updateDynamic(String table, Long id, Map<String, Object> values) {
        if (values.isEmpty()) {
            return;
        }
        List<String> columns = new ArrayList<>(values.keySet());
        String set = String.join(", ", columns.stream().map(column -> column + " = ?").toList());
        List<Object> params = new ArrayList<>(columns.stream().map(values::get).toList());
        params.add(id);
        jdbc().update("UPDATE " + table + " SET " + set + ", updated_at = now() WHERE id = ?", params.toArray());
    }

    private Map<String, Object> debtorValues(String table, Long workspaceId, Map<String, Object> payload) {
        Map<String, Object> values = new LinkedHashMap<>();
        if (workspaceId != null) {
            values.put("workspace_id", workspaceId);
        }
        Set<String> allowed = switch (table) {
            case "debtor_sales_reps" -> Set.of("name", "email", "mobile", "employee_code", "location", "designation", "notes", "status");
            case "debtor_customers" -> Set.of("customer_name", "customer_code", "legal_name", "gstin", "pan", "location", "customer_type", "primary_contact_name", "primary_mobile", "primary_email", "address", "city", "state", "pincode", "assigned_sales_rep_id", "credit_limit", "payment_terms", "opening_outstanding", "notes", "status");
            case "debtor_followup_categories" -> Set.of("category_key", "category_name", "description", "default_next_followup_days", "escalation_flag", "color_code", "status");
            case "debtor_aging_buckets" -> Set.of("bucket_name", "min_days", "max_days", "display_order");
            case "debtor_holidays" -> Set.of("holiday_date", "holiday_name", "description");
            case "debtor_exclusion_rules" -> Set.of("rule_name", "customer_id", "min_amount", "max_amount", "from_invoice_date", "to_invoice_date", "reason", "is_active");
            default -> Set.of();
        };
        for (String key : allowed) {
            Object value = first(payload, key, snakeToCamel(key));
            if (value != null) {
                values.put(key, convertValue(key, value));
            }
        }
        if (!values.containsKey("status") && Set.of("debtor_sales_reps", "debtor_customers", "debtor_followup_categories").contains(table)) {
            values.put("status", "active");
        }
        return values;
    }

    private Object convertValue(String key, Object value) {
        if (key.endsWith("_date") || key.equals("holiday_date")) {
            return nullableDate(value);
        }
        if (key.contains("amount") || key.contains("limit") || key.equals("opening_outstanding")) {
            return number(value);
        }
        if (key.startsWith("is_") || key.endsWith("_flag")) {
            return asBoolean(value, false);
        }
        if (key.endsWith("_id") || key.equals("min_days") || key.equals("max_days") || key.equals("display_order") || key.equals("default_next_followup_days")) {
            return asLong(value);
        }
        return clean(value);
    }

    private Map<String, Object> findById(String table, Long id, String detail) {
        if (!tableExists(table)) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Required table is not available for Java route: " + table);
        }
        List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM " + table + " WHERE id = ? LIMIT 1", id);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, detail);
        }
        return payloadRow(rows.get(0));
    }

    private long workspaceId(Authentication authentication, Long workspaceHint) {
        if (workspaceHint != null && workspaceHint > 0) {
            corePlatformService.requireAuthenticated(authentication);
            return workspaceHint;
        }
        return corePlatformService.currentWorkspaceId(authentication, workspaceHint);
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

    private long count(String table, String where) {
        if (!tableExists(table)) {
            return 0;
        }
        String sql = "SELECT COUNT(*) FROM " + table + (where == null || where.isBlank() ? "" : " WHERE " + where);
        Long value = jdbc().queryForObject(sql, Long.class);
        return value == null ? 0 : value;
    }

    private BigDecimal scalarNumber(String sql, Object... args) {
        try {
            BigDecimal value = jdbc().queryForObject(sql, BigDecimal.class, args);
            return value == null ? BigDecimal.ZERO : value;
        } catch (DataAccessException exc) {
            return BigDecimal.ZERO;
        }
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is not configured for this Java route.");
        }
        return jdbcTemplate;
    }

    private ApiException databaseUnavailable(Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database temporarily unavailable. Please retry.");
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

    private String valueOrCurrent(Map<String, Object> payload, Map<String, Object> current, String... keys) {
        Object value = first(payload, keys);
        if (value != null) {
            return clean(value);
        }
        for (String key : keys) {
            if (current.containsKey(key)) {
                return clean(current.get(key));
            }
        }
        return "";
    }

    private String clean(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    private Object blankToNull(Object value) {
        String text = clean(value);
        return text.isBlank() ? null : text;
    }

    private String upper(Object value) {
        String text = clean(value);
        return text.isBlank() ? null : text.toUpperCase(Locale.ROOT);
    }

    private String requireText(Object value, String detail) {
        String text = clean(value);
        if (text.isBlank()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, detail);
        }
        return text;
    }

    private Long requireLong(Object value, String detail) {
        Long parsed = asLong(value);
        if (parsed == null) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, detail);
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

    private BigDecimal positive(Object value, String detail) {
        BigDecimal number = number(value);
        if (number.compareTo(BigDecimal.ZERO) <= 0) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, detail);
        }
        return number;
    }

    private Date date(Object value) {
        Date parsed = nullableDate(value);
        if (parsed == null) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Valid date is required");
        }
        return parsed;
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
            if (text.matches("\\d{2}-\\d{2}-\\d{4}")) {
                String[] parts = text.split("-");
                return Date.valueOf(LocalDate.of(Integer.parseInt(parts[2]), Integer.parseInt(parts[1]), Integer.parseInt(parts[0])));
            }
            return Date.valueOf(LocalDate.parse(text));
        } catch (RuntimeException exc) {
            return null;
        }
    }

    private String normalizedRegistrationNumber(String registrationType, Object value) {
        String text = clean(value);
        if (text.isBlank()) {
            return null;
        }
        return Set.of("gst", "pan", "tan").contains(registrationType) ? text.toUpperCase(Locale.ROOT) : text;
    }

    private Map<String, Object> paged(List<Map<String, Object>> items, int total, int page, int pageSize) {
        return map("total", total, "page", page, "page_size", pageSize, "items", items);
    }

    private int quarter(int month) {
        return Math.max(1, Math.min(4, ((month - 1) / 3) + 1));
    }

    private String camelToSnake(String key) {
        return key.replaceAll("([a-z])([A-Z])", "$1_$2").toLowerCase(Locale.ROOT);
    }

    private String snakeToCamel(String key) {
        StringBuilder builder = new StringBuilder();
        boolean upperNext = false;
        for (char ch : key.toCharArray()) {
            if (ch == '_') {
                upperNext = true;
            } else if (upperNext) {
                builder.append(Character.toUpperCase(ch));
                upperNext = false;
            } else {
                builder.append(ch);
            }
        }
        return builder.toString();
    }

    private String title(String key) {
        String[] parts = key.replace("-", "_").split("_");
        List<String> words = new ArrayList<>();
        for (String part : parts) {
            if (!part.isBlank()) {
                words.add(part.substring(0, 1).toUpperCase(Locale.ROOT) + part.substring(1));
            }
        }
        return String.join(" ", words);
    }

    public static Map<String, Object> map(Object... pairs) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int i = 0; i + 1 < pairs.length; i += 2) {
            out.put(String.valueOf(pairs[i]), pairs[i + 1]);
        }
        return out;
    }
}
