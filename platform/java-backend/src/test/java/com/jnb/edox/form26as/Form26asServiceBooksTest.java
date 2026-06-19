package com.jnb.edox.form26as;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.platform.CorePlatformService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class Form26asServiceBooksTest {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final TypeReference<Map<String, Object>> STATE_TYPE = new TypeReference<>() {
    };

    @Test
    void booksTemplatePreviewSavedPatchExportAndDeleteMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26")),
                "booksDataEntries", List.of(bookRow("B1", "JV-001", "INV-001", "ABC Traders", 12000))
        ));
        Form26asService service = service(state);

        Form26asService.FileResponse template = service.booksTemplate("csv");
        assertThat(template.contentType()).contains("text/csv");
        assertThat(new String(template.content(), StandardCharsets.UTF_8)).contains("Accounting date,Vch type,vch no");

        Map<String, Object> preview = service.booksPreview(Map.of(
                "client_id", "C1",
                "client_year_id", "Y1",
                "entity_id", "E1",
                "financial_year", "2025-26"
        ));
        assertThat(preview).containsEntry("preview_source", "saved_db");
        assertThat(row(preview, "rows", 0)).containsEntry("_source", "saved_db");

        Map<String, Object> listed = service.savedBooks(Map.of("client_id", "C1", "financial_year", "2025-26"));
        assertThat(listed).containsEntry("total_rows", 1);
        assertThat(map(listed, "totals")).containsEntry("total_invoice_amount", 12000.0);

        Map<String, Object> patched = service.updateSavedBooksRow("B1", Map.of("party_name", "ABC Updated"));
        assertThat(patched).containsEntry("party_name", "ABC Updated");

        Form26asService.FileResponse exported = service.exportSavedBooks("csv", Map.of("client_id", "C1", "financial_year", "2025-26"));
        assertThat(exported.contentType()).contains("text/csv");
        assertThat(new String(exported.content(), StandardCharsets.UTF_8)).contains("\"ABC Updated\"");

        Map<String, Object> deleted = service.deleteSavedBooksRow("B1");
        assertThat(deleted).containsEntry("deleted", 1);
        assertThat(list(state.get(), "booksDataEntries")).isEmpty();
    }

    @Test
    void booksSaveSummaryCommitAndDraftSaveMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26")),
                "booksDataEntries", List.of(
                        bookRow("B1", "JV-001", "INV-001", "ABC Traders", 118),
                        bookRow("B2", "JV-003", "INV-003", "Delete Me", 59)
                ),
                "booksUploadDrafts", List.of(draftRow())
        ));
        Form26asService service = service(state);
        List<Map<String, Object>> rows = List.of(
                booksPayload("modified", "JV-001", "INV-001", "ABC Traders", 100, 20, 120, "Updated", false),
                booksPayload("new", "JV-002", "INV-002", "New Party", 300, 54, 354, "New", false),
                booksPayload("deleted", "JV-003", "INV-003", "Delete Me", 50, 9, 59, "Delete", true),
                invalidBooksPayload()
        );

        Map<String, Object> summary = service.booksSaveSummary(Map.of(
                "clientId", "C1",
                "clientYearId", "Y1",
                "entity_id", "E1",
                "financial_year", "2025-26",
                "rows", rows
        ));
        Map<String, Object> counts = map(summary, "counts");
        assertThat(counts)
                .containsEntry("modified", 1)
                .containsEntry("new", 1)
                .containsEntry("deleted", 1)
                .containsEntry("invalid", 1);

        Map<String, Object> commit = service.commitBooksSummary(null, Map.of(
                "clientId", "C1",
                "clientYearId", "Y1",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "selected_local_ids", List.of("modified", "new", "deleted"),
                "items", summary.get("summary_rows")
        ));
        assertThat(commit)
                .containsEntry("updated", 1)
                .containsEntry("inserted", 1)
                .containsEntry("deleted", 1);
        assertThat(list(state.get(), "booksDataEntries")).hasSize(2);
        assertThat(lastAuditAction(state.get())).isEqualTo("BOOKS_DATA_COMMIT_SUMMARY");

        Map<String, Object> saved = service.saveBooksDraft(null, Map.of(
                "draft_id", "D1",
                "clientId", "C1",
                "clientYearId", "Y1",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "financial_year", "2025-26",
                "assessment_year", "2026-27"
        ));
        assertThat(saved).containsEntry("saved_count", 1);
        assertThat(list(state.get(), "booksDataEntries")).hasSize(3);
        assertThat(lastAuditAction(state.get())).isEqualTo("BOOKS_DATA_SAVE");
    }

    @Test
    void booksCsvUploadPreviewStoresValidatedDraft() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26", "assessmentYear", "2026-27"))
        ));
        Form26asService service = service(state);
        String booksCsv = """
                Accounting date,Vch type,vch no,Invoice date,Invoice no,Party name,Party PAN,Party TAN,Party A/cs Classification,Party - Head Classification,Books Ledger Name,Expense A/cs Classification,Expense - Head Classification,taxable value,gst amount,other,Total invoice amount,TDS Payable amount,TDS Receivable amount,narration
                2025-04-01,Journal,JV-001,2025-04-01,INV-001,ABC Deductor,ABCDE1234F,ABCD12345E,Trade,Operations,ABC Ledger,Direct Expense,194J,1000,100,0,1100,100,100,Parsed upload
                """;
        MockMultipartFile file = new MockMultipartFile("file", "books.csv", "text/csv", booksCsv.getBytes(StandardCharsets.UTF_8));

        Map<String, Object> preview = service.uploadBooksPreview(null, file, Map.of(
                "clientId", "C1",
                "clientYearId", "Y1",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "preview_session_id", "SESSION1",
                "data_source", "edox_books"
        ));

        assertThat(preview)
                .containsEntry("preview_session_id", "SESSION1")
                .containsEntry("total_rows", 1)
                .containsEntry("error_count", 0);
        assertThat(list(state.get(), "booksUploadDrafts")).hasSize(1);
        assertThat(row(preview, "rows", 0)).containsEntry("_is_valid", true);
    }

    @SuppressWarnings("unchecked")
    private Form26asService service(AtomicReference<Map<String, Object>> state) {
        JdbcTemplate jdbcTemplate = new JdbcTemplate() {
            @Override
            public List<Map<String, Object>> queryForList(String sql, Object... args) {
                return List.of(Map.of("data", state.get()));
            }

            @Override
            public int update(String sql, Object... args) {
                try {
                    state.set(OBJECT_MAPPER.readValue(String.valueOf(args[1]), STATE_TYPE));
                } catch (Exception exc) {
                    throw new IllegalStateException(exc);
                }
                return 1;
            }
        };
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(jdbcTemplate);
        return new Form26asService(provider, mock(CorePlatformService.class));
    }

    private AtomicReference<Map<String, Object>> stateReference(Map<String, Object> initial) {
        return new AtomicReference<>(new LinkedHashMap<>(initial));
    }

    private Map<String, Object> stateMap(Object... values) {
        Map<String, Object> row = new LinkedHashMap<>();
        for (int index = 0; index < values.length - 1; index += 2) {
            row.put(String.valueOf(values[index]), values[index + 1]);
        }
        return row;
    }

    private Map<String, Object> bookRow(String id, String voucherNo, String invoiceNo, String partyName, int totalInvoiceAmount) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", id);
        row.put("clientId", "C1");
        row.put("clientYearId", "Y1");
        row.put("entity_id", "E1");
        row.put("financial_year", "2025-26");
        row.put("accounting_date", voucherNo.equals("JV-003") ? "2026-04-03" : "2026-04-01");
        row.put("voucher_type", "Journal");
        row.put("voucher_no", voucherNo);
        row.put("invoice_date", voucherNo.equals("JV-003") ? "2026-04-03" : "2026-04-01");
        row.put("invoice_no", invoiceNo);
        row.put("party_name", partyName);
        row.put("party_pan", "ABCDE1234F");
        row.put("party_tan", "ABCD12345E");
        row.put("taxable_value", totalInvoiceAmount == 59 ? 50 : 10000);
        row.put("gst_amount", totalInvoiceAmount == 59 ? 9 : 1800);
        row.put("other", totalInvoiceAmount == 59 ? 0 : 200);
        row.put("total_invoice_amount", totalInvoiceAmount);
        row.put("tds_payable_amount", totalInvoiceAmount == 59 ? 5 : 1000);
        row.put("tds_receivable_amount", 0);
        row.put("narration", "Sample narration");
        row.put("data_source", "edox_books");
        return row;
    }

    private Map<String, Object> draftRow() {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("accounting_date", "2026-04-04");
        row.put("voucher_type", "Journal");
        row.put("voucher_no", "JV-004");
        row.put("invoice_date", "2026-04-04");
        row.put("invoice_no", "INV-004");
        row.put("party_name", "Draft Party");
        row.put("party_pan", "ABCDE1234F");
        row.put("party_tan", "ABCD12345E");
        row.put("taxable_value", 200);
        row.put("gst_amount", 36);
        row.put("other", 0);
        row.put("total_invoice_amount", 236);
        row.put("tds_payable_amount", 20);
        row.put("tds_receivable_amount", 0);
        row.put("narration", "Draft");
        row.put("data_source", "edox_books");
        row.put("_is_valid", true);

        Map<String, Object> draft = new LinkedHashMap<>();
        draft.put("id", "D1");
        draft.put("clientId", "C1");
        draft.put("clientYearId", "Y1");
        draft.put("rows", List.of(row));
        return draft;
    }

    private Map<String, Object> booksPayload(String localId, String voucherNo, String invoiceNo, String partyName, int taxable, int gst, int total, String narration, boolean deleted) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("_local_id", localId);
        row.put("_row_deleted", deleted);
        row.put("accounting_date", voucherNo.equals("JV-003") ? "2026-04-03" : voucherNo.equals("JV-002") ? "2026-04-02" : "2026-04-01");
        row.put("voucher_type", "Journal");
        row.put("voucher_no", voucherNo);
        row.put("invoice_date", row.get("accounting_date"));
        row.put("invoice_no", invoiceNo);
        row.put("party_name", partyName);
        row.put("party_pan", "ABCDE1234F");
        row.put("party_tan", "ABCD12345E");
        row.put("taxable_value", taxable);
        row.put("gst_amount", gst);
        row.put("other", 0);
        row.put("total_invoice_amount", total);
        row.put("tds_payable_amount", total / 10);
        row.put("tds_receivable_amount", 0);
        row.put("narration", narration);
        return row;
    }

    private Map<String, Object> invalidBooksPayload() {
        Map<String, Object> row = booksPayload("invalid", "JV-005", "INV-005", "Invalid Party", 1, 1, 2, "Invalid", false);
        row.put("accounting_date", "bad-date");
        row.put("invoice_date", "2026-04-05");
        row.put("party_pan", "BADPAN");
        return row;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> list(Map<String, Object> state, String key) {
        return (List<Map<String, Object>>) state.getOrDefault(key, List.of());
    }

    private Map<String, Object> row(Map<String, Object> body, String key, int index) {
        return list(body, key).get(index);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Map<String, Object> body, String key) {
        return (Map<String, Object>) body.getOrDefault(key, Map.of());
    }

    private String lastAuditAction(Map<String, Object> state) {
        List<Map<String, Object>> auditLogs = list(state, "auditLogs");
        return String.valueOf(auditLogs.get(auditLogs.size() - 1).get("action"));
    }
}
