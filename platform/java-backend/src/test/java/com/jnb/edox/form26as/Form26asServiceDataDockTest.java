package com.jnb.edox.form26as;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import com.jnb.edox.platform.CorePlatformService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class Form26asServiceDataDockTest {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final TypeReference<Map<String, Object>> STATE_TYPE = new TypeReference<>() {
    };

    @Test
    void zipUploadPreviewAndSaveMatchPythonContract() throws Exception {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26", "assessmentYear", "2026-27"))
        ));
        Form26asService service = service(state);
        MockMultipartFile file = new MockMultipartFile(
                "file",
                "26as.zip",
                "application/zip",
                zipBytes("form26as.txt", """
                        TAN|DEDUCTOR|SECTION|TRANSACTION_DATE|BOOKING_DATE|AMOUNT|TDS|DEPOSITED|QUARTER|REMARKS
                        ABCD12345E|ABC Deductor|194J|2025-04-10|2025-04-11|1000|100|100|Q1|Booked
                        """)
        );

        Map<String, Object> upload = service.uploadForm26asZip(null, file, Map.of(
                "import_batch_id", "ZIPBATCH1",
                "client_id", "C1",
                "client_year_id", "Y1",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "pan", "ABCDE1234F",
                "financial_year", "2025-26",
                "assessment_year", "2026-27"
        ));

        assertThat(upload).containsEntry("import_batch_id", "ZIPBATCH1");
        assertThat(row(upload, "summary", 0)).containsEntry("record_count", 1);
        assertThat(row(state.get(), "form26ASImportBatch", 0)).containsEntry("parse_status", "Parsed");
        assertThat(row(state.get(), "form26ASDocument", 0)).containsEntry("extracted_file_name", "form26as.txt");

        Map<String, Object> preview = service.form26asPreviewByBatch("ZIPBATCH1");
        assertThat(row(map(preview, "normalized"), "tds", 0)).containsEntry("deductor_name", "ABC Deductor");

        Map<String, Object> saved = service.saveForm26asPreview(null, Map.of(
                "import_batch_id", "ZIPBATCH1",
                "duplicate_action", "append",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "client_id", "C1",
                "client_year_id", "Y1",
                "financial_year", "2025-26",
                "assessment_year", "2026-27"
        ));
        assertThat(saved).containsEntry("saved", true);
        assertThat(row(state.get(), "form26ASData", 0)).containsEntry("source_type", "ZIP Upload");
    }

    @Test
    void previewSaveImportBatchesAndExportMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26")),
                "form26ASImportBatch", List.of(importBatch()),
                "form26ASDocument", List.of(Map.of("id", "DOC1", "import_batch_id", "BATCH1", "parsed_json", parsedFixture())),
                "form26ASData", List.of(existingTdsRow())
        ));
        Form26asService service = service(state);

        assertThat(service.form26asImportBatches().getFirst()).containsEntry("import_batch_id", "BATCH1");
        assertThat(map(service.form26asPreviewByBatch("BATCH1"), "header")).containsEntry("pan", "ABCDE1234F");

        Map<String, Object> scopedPreview = service.form26asPreview(Map.of(
                "client_id", "C1",
                "client_year_id", "Y1",
                "entity_id", "E1",
                "financial_year", "2025-26"
        ));
        assertThat(scopedPreview).containsEntry("preview_source", "parsed_batch");

        Map<String, Object> duplicateWarning = service.saveForm26asPreview(null, Map.of(
                "import_batch_id", "BATCH1",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "client_id", "C1",
                "client_year_id", "Y1",
                "financial_year", "2025-26",
                "assessment_year", "2026-27"
        ));
        assertThat(duplicateWarning)
                .containsEntry("duplicate_warning", true)
                .containsEntry("duplicate_count", 1);

        Map<String, Object> saved = service.saveForm26asPreview(null, Map.of(
                "import_batch_id", "BATCH1",
                "duplicate_action", "overwrite_all",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "client_id", "C1",
                "client_year_id", "Y1",
                "financial_year", "2025-26",
                "assessment_year", "2026-27"
        ));
        assertThat(saved)
                .containsEntry("saved", true)
                .containsEntry("duplicate_count", 1);
        assertThat(row(state.get(), "form26ASImportBatch", 0)).containsEntry("save_status", "Saved");
        assertThat(list(state.get(), "form26ASData")).hasSize(1);
        assertThat(list(state.get(), "form26ASTCSData")).hasSize(1);
        assertThat(list(state.get(), "form26ASDefaultData")).hasSize(1);
        assertThat(lastAuditAction(state.get())).isEqualTo("FORM26AS_RECORDS_SAVED");

        Form26asService.FileResponse exported = service.downloadForm26asExcel(null, "BATCH1");
        assertThat(exported.contentType()).contains("spreadsheetml");
        assertThat(new String(exported.content(), StandardCharsets.UTF_8)).contains("\"ABC Deductor\"");
        assertThat(lastAuditAction(state.get())).isEqualTo("FORM26AS_DOWNLOAD_EXCEL");
    }

    @Test
    void savedDbPreviewFallbackMatchesPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26")),
                "form26ASData", List.of(existingTdsRow("SAVED1"))
        ));
        Form26asService service = service(state);

        Map<String, Object> preview = service.form26asPreview(Map.of(
                "client_id", "C1",
                "client_year_id", "Y1",
                "entity_id", "E1",
                "financial_year", "2025-26",
                "pan", "ABCDE1234F"
        ));

        assertThat(preview).containsEntry("preview_source", "saved_db");
        assertThat(row(map(preview, "normalized"), "tds", 0)).containsEntry("deductor_name", "ABC Deductor");
        assertThat(row(preview, "summary", 0)).containsEntry("record_count", 1);
    }

    @Test
    void tracesParseAndExportMatchPythonContract() {
        Form26asService service = service(stateReference(stateMap()));
        String tracesText = """
                FH^1^01042025
                BH^ABCD12345E^ABC Deductor^Address
                CD^CH1^BSR1^02042025^1000^100
                DD^1^Customer One^ABCDE1234F^194J^03042025^1000^100^100
                """;
        MockMultipartFile file = new MockMultipartFile(
                "file",
                "traces.txt",
                "text/plain",
                tracesText.getBytes(StandardCharsets.UTF_8)
        );

        Map<String, Object> parsed = service.parseTracesTdsFile(file);

        assertThat(map(parsed, "fileHeader"))
                .containsEntry("fileVersion", "1")
                .containsEntry("fileCreationDate", "2025-04-01");
        assertThat(row(parsed, "batches", 0)).containsEntry("tan", "ABCD12345E");
        assertThat(map(parsed, "summary"))
                .containsEntry("challanCount", 1)
                .containsEntry("deducteeCount", 1)
                .containsEntry("totalTax", 100.0);
        assertThat(row(parsed, "exportRows", 0))
                .containsEntry("deductee_name", "Customer One")
                .containsEntry("transaction_date", "2025-04-03");

        Form26asService.FileResponse exported = service.exportTracesTdsFile(file);
        String body = new String(exported.content(), StandardCharsets.UTF_8);
        assertThat(exported.contentType()).contains("spreadsheetml");
        assertThat(exported.filename()).isEqualTo("traces.xlsx");
        assertThat(body)
                .contains("batch_tan,batch_name,challan_number")
                .contains("\"Customer One\"");
    }

    @Test
    void reconHubSavedTableMatchesPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap());
        Form26asService service = service(state);

        Map<String, Object> saved = service.saveReconHubSavedTable(null, stateMap(
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "client_id", "C1",
                "client_year_id", "Y1",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "visible_columns", List.of("partyName", "tdsAmount"),
                "table", stateMap("rows", List.of(stateMap("id", "ROW1", "partyName", "Customer One", "tdsAmount", 100))),
                "dashboard", stateMap("totalRows", 1)
        ));

        assertThat(saved)
                .containsEntry("saved", true)
                .containsEntry("persisted", true);
        assertThat(map(saved, "record")).containsEntry("entity_id", "E1");
        assertThat(lastAuditAction(state.get())).isEqualTo("RECONHUB_TABLE_SAVE");

        Map<String, Object> latest = service.reconHubSavedTable(Map.of(
                "entity_id", "E1",
                "client_year_id", "Y1",
                "financial_year", "2025-26"
        ));
        assertThat(latest).containsEntry("found", true);
        List<?> visibleColumns = (List<?>) map(latest, "record").get("visible_columns");
        assertThat(visibleColumns.stream().map(String::valueOf).toList()).contains("partyName");
        assertThat(row(map(map(latest, "record"), "table"), "rows", 0)).containsEntry("partyName", "Customer One");
    }

    @Test
    void credilinkReadRoutesMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26", "assessmentYear", "2026-27")),
                "booksDataEntries", List.of(creditLinkBookRow()),
                "form26ASData", List.of(creditLinkDockRow()),
                "taxBridgeMappings", List.of(creditLinkMapping()),
                "auditLogs", List.of(stateMap(
                        "id", "AUD1",
                        "entityName", "TaxBridgeMapping",
                        "entityId", "MAP1",
                        "action", "TAXBRIDGE_MAPPING_SAVE",
                        "timestamp", "2026-01-02T00:00:00Z"
                ))
        ));
        Form26asService service = service(state);
        Map<String, String> params = Map.of(
                "entity_id", "E1",
                "client_id", "C1",
                "client_year_id", "Y1",
                "financial_year", "2025-26",
                "books_source", "edox_connector"
        );

        Map<String, Object> workspace = service.credilinkWorkspace(params);

        assertThat(map(workspace, "scope")).containsEntry("financialYear", "2025-26");
        assertThat(map(workspace, "dashboard"))
                .containsEntry("connectedAmount", 100.0)
                .containsEntry("progress", 100.0);
        assertThat(row(map(workspace, "books"), "rows", 0)).containsEntry("status", "Connected");
        assertThat(row(map(workspace, "dataDock"), "rows", 0)).containsEntry("status", "Linked");
        assertThat(row(workspace, "mappings", 0)).containsEntry("id", "MAP1");

        Map<String, Object> report = service.credilinkReport(params);
        assertThat(map(report, "summary"))
                .containsEntry("booksMapped", 1)
                .containsEntry("dataDockMapped", 1)
                .containsEntry("booksMappedTds", 100.0);

        Map<String, Object> audit = service.credilinkAudit(params);
        assertThat(row(audit, "audit", 0)).containsEntry("entityId", "MAP1");

        Form26asService.FileResponse exported = service.exportCredilink(params);
        String body = new String(exported.content(), StandardCharsets.UTF_8);
        assertThat(exported.contentType()).isEqualTo("text/csv; charset=utf-8");
        assertThat(exported.filename()).isEqualTo("taxbridge-creditlink-2025-26.csv");
        assertThat(body)
                .contains("\"Date\",\"Branch\",\"EDOX ID\",\"Vch Type\"")
                .contains("\"Customer One\"")
                .contains("\"Connected\"");
    }

    @Test
    void credilinkMappingMutationsMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26", "assessmentYear", "2026-27")),
                "booksDataEntries", List.of(creditLinkBookRow()),
                "form26ASData", List.of(creditLinkDockRow())
        ));
        Form26asService service = service(state);

        Map<String, Object> saved = service.saveCredilinkMapping(null, stateMap(
                "entity_id", "E1",
                "client_id", "C1",
                "client_year_id", "Y1",
                "financial_year", "2025-26",
                "books_source", "edox_connector",
                "action", "split-connect",
                "booksIds", List.of("BOOK1"),
                "dataDockIds", List.of("DOCK1"),
                "notes", "Reviewed"
        ));

        assertThat(saved)
                .containsEntry("saved", true)
                .containsEntry("persisted", true);
        Map<String, Object> mapping = map(saved, "mapping");
        assertThat(mapping)
                .containsEntry("action", "split_connect")
                .containsEntry("status", "Partial")
                .containsEntry("mapping_type", "One-to-one")
                .containsEntry("confidence", 100)
                .containsEntry("books_amount", 100.0)
                .containsEntry("data_dock_amount", 100.0)
                .containsEntry("variance", 0.0);
        assertThat(mapping.get("books_ids")).isEqualTo(List.of("BOOK1"));
        assertThat(mapping.get("data_dock_ids")).isEqualTo(List.of("DOCK1"));
        assertThat(row(mapping, "allocations", 0))
                .containsEntry("data_dock_id", "DOCK1")
                .containsEntry("amount", 100.0)
                .containsEntry("notes", "Auto allocation from selected 26AS row amount");
        assertThat(list(state.get(), "taxBridgeMappings")).hasSize(1);
        assertThat(row(state.get(), "taxBridgeSplitAllocations", 0))
                .containsEntry("mapping_id", mapping.get("id"))
                .containsEntry("data_dock_id", "DOCK1")
                .containsEntry("amount", 100.0);
        assertThat(lastAuditAction(state.get())).isEqualTo("TAXBRIDGE_MAPPING_SAVE");

        Map<String, Object> deleted = service.deleteCredilinkMapping(null, String.valueOf(mapping.get("id")));

        assertThat(deleted)
                .containsEntry("deleted", true)
                .containsEntry("persisted", true);
        assertThat(map(deleted, "mapping")).containsEntry("id", mapping.get("id"));
        assertThat(list(state.get(), "taxBridgeMappings")).isEmpty();
        assertThat(list(state.get(), "taxBridgeSplitAllocations")).isEmpty();
        assertThat(lastAuditAction(state.get())).isEqualTo("TAXBRIDGE_MAPPING_DELETE");
    }

    @Test
    void credilinkMappingValidationMatchesPythonContract() {
        Form26asService service = service(stateReference(stateMap()));

        assertThatThrownBy(() -> service.saveCredilinkMapping(null, stateMap("entity_id", "E1")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.deleteCredilinkMapping(null, "MISSING"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void reconciliationRoutesMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(Map.of("id", "Y1", "clientId", "C1", "financialYear", "2025-26", "assessmentYear", "2026-27")),
                "booksDataEntries", List.of(creditLinkBookRow()),
                "form26ASData", List.of(creditLinkDockRow())
        ));
        Form26asService service = service(state);

        Map<String, Object> run = service.runReconciliation(null, stateMap(
                "entity_id", "E1",
                "clientId", "C1",
                "clientYearId", "Y1",
                "financial_year", "2025-26",
                "books_source", "edox_connector",
                "preset", "standard",
                "config", stateMap("tdsTolerance", 1)
        ));

        assertThat(run)
                .containsEntry("status", "Completed")
                .containsEntry("total26Rows", 1)
                .containsEntry("totalBooksRows", 1)
                .containsEntry("matchedCount", 1)
                .containsEntry("mismatchCount", 0)
                .containsEntry("matchPercentage", 100.0);
        assertThat(list(state.get(), "reconciliationRuns")).hasSize(1);
        assertThat(list(state.get(), "matchResults")).hasSize(1);
        assertThat(list(state.get(), "mismatches")).isEmpty();
        assertThat(lastAuditAction(state.get())).isEqualTo("RECONCILIATION_RUN");

        String runId = String.valueOf(run.get("id"));
        List<Map<String, Object>> runs = service.listReconciliationRuns(Map.of("clientId", "C1", "clientYearId", "Y1"));
        assertThat(runs).hasSize(1);
        assertThat(runs.getFirst()).containsEntry("id", runId);

        Map<String, Object> metrics = service.reconciliationMetrics(runId);
        assertThat(metrics)
                .containsEntry("matchedCount", 1)
                .containsEntry("missingBooksCount", 0)
                .containsEntry("missing26ASCount", 0)
                .containsEntry("total26ASTDS", 100.0)
                .containsEntry("totalBooksTDS", 100.0)
                .containsEntry("riskLevel", "Low");

        Map<String, Object> dashboard = service.reconciliationDashboard(Map.of("clientId", "C1", "clientYearId", "Y1"));
        assertThat(dashboard)
                .containsEntry("matchedCount", 1)
                .containsEntry("total26Rows", 1)
                .containsEntry("totalBooksRows", 1)
                .containsEntry("claimableTDS", 0)
                .containsEntry("blockedTDS", 0);
        assertThat(map(dashboard, "run")).containsEntry("id", runId);

        Map<String, Object> results = service.reconciliationResults(runId);
        assertThat(map(results, "run")).containsEntry("id", runId);
        Map<String, Object> match = row(results, "matches", 0);
        assertThat(match)
                .containsEntry("rowBooksId", "BOOK1")
                .containsEntry("row26ASId", "DOCK1")
                .containsEntry("matchingType", "Auto match")
                .containsEntry("confidence", 100);
        assertThat(service.reconciliationMatch(String.valueOf(match.get("id")))).containsEntry("id", match.get("id"));

        Map<String, Object> rejected = service.rejectReconciliationMatch(null, String.valueOf(match.get("id")), stateMap("reason", "Check manually"));
        assertThat(rejected)
                .containsEntry("status", "Needs Review")
                .containsEntry("manualOverride", true)
                .containsEntry("rejectionReason", "Check manually");
        assertThat(lastAuditAction(state.get())).isEqualTo("MANUAL_MATCH_REJECT");

        Map<String, Object> confirmed = service.confirmReconciliationMatch(null, String.valueOf(match.get("id")), stateMap("clientId", "C1"));
        assertThat(confirmed)
                .containsEntry("status", "Matched")
                .containsEntry("manualOverride", true);
        assertThat(lastAuditAction(state.get())).isEqualTo("MANUAL_MATCH_OVERRIDE");

        Map<String, Object> manualUnmatch = service.manualUnmatch(null, stateMap("matchResultId", match.get("id")));
        assertThat(manualUnmatch)
                .containsEntry("status", "Needs Review")
                .containsEntry("matchingType", "Manual unmatch")
                .containsEntry("manualOverride", true);
        assertThat(lastAuditAction(state.get())).isEqualTo("MANUAL_UNMATCH");

        Map<String, Object> manualMatch = service.createManualMatch(null, stateMap("runId", runId, "rowBooksId", "BOOK1", "row26ASId", "DOCK1"));
        assertThat(manualMatch)
                .containsEntry("runId", runId)
                .containsEntry("matchType", "Manual")
                .containsEntry("matchingType", "Manual match")
                .containsEntry("status", "Matched")
                .containsEntry("confidence", 100)
                .containsEntry("finalScore", 100)
                .containsEntry("explanation", "Manual override")
                .containsEntry("trace", "Manual override");
        assertThat(lastAuditAction(state.get())).isEqualTo("MANUAL_MATCH");
    }

    @Test
    void reconciliationValidationMatchesPythonContract() {
        Form26asService service = service(stateReference(stateMap()));

        assertThat(service.reconciliationDashboard(Map.of()))
                .containsEntry("total26Rows", 0)
                .containsEntry("matchedCount", 0)
                .containsEntry("riskLevel", "Low");
        assertThatThrownBy(() -> service.reconciliationMetrics("MISSING"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.reconciliationResults("MISSING"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.reconciliationMatch("MISSING"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.confirmReconciliationMatch(null, "MISSING", stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.rejectReconciliationMatch(null, "MISSING", stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.manualUnmatch(null, stateMap("matchResultId", "MISSING")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void gapRoutesMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "mismatches", List.of(gapRow("GAP1"), gapRow("GAP2", "Low", "Duplicate", 25))
        ));
        Form26asService service = service(state);

        List<Map<String, Object>> filtered = service.listGaps(Map.of(
                "runId", "RUN1",
                "risk", "High",
                "type", "Missing Books",
                "status", "Needs Review",
                "owner", "owner1",
                "priority", "P1",
                "section", "194J",
                "deductor", "Customer",
                "minImpact", "50",
                "maxImpact", "150"
        ));
        assertThat(filtered).hasSize(1);
        assertThat(filtered.getFirst()).containsEntry("id", "GAP1");

        Map<String, Object> reviewed = service.reviewGap(null, "GAP1", stateMap("comment", "Start review"));
        assertThat(reviewed)
                .containsEntry("workflowStatus", "In Review")
                .containsEntry("status", "In Review")
                .containsEntry("reviewed", true);
        assertThat(reviewed.get("reviewerComments")).isEqualTo(List.of("Start review"));
        assertThat(lastAuditAction(state.get())).isEqualTo("GAP_STATUS_CHANGED");

        Map<String, Object> assigned = service.assignGap(null, "GAP1", stateMap("assignedTo", "owner2"));
        assertThat(assigned).containsEntry("assignedTo", "owner2");
        assertThat(lastAuditAction(state.get())).isEqualTo("GAP_ASSIGNED");

        Map<String, Object> commented = service.commentGap(null, "GAP1", stateMap("comment", "Need Form 26AS"));
        assertThat(commented.get("reviewerComments")).isEqualTo(List.of("Start review", "Need Form 26AS"));
        assertThat(lastAuditAction(state.get())).isEqualTo("REVIEWER_COMMENT_ADDED");

        Map<String, Object> ignored = service.ignoreGap(null, "GAP1", stateMap("reason", "Timing difference"));
        assertThat(ignored)
                .containsEntry("ignored", true)
                .containsEntry("ignoreReason", "Timing difference")
                .containsEntry("workflowStatus", "Ignored")
                .containsEntry("status", "Ignored");
        assertThat(lastAuditAction(state.get())).isEqualTo("GAP_STATUS_CHANGED");

        Map<String, Object> resolved = service.resolveGap(null, "GAP2", stateMap("reason", "Matched externally"));
        assertThat(resolved)
                .containsEntry("workflowStatus", "Resolved")
                .containsEntry("status", "Resolved")
                .containsEntry("resolutionReason", "Matched externally")
                .containsEntry("reviewed", true);

        Map<String, Object> bulk = service.bulkUpdateGaps(null, stateMap("ids", List.of("GAP1", "GAP2"), "action", "review", "comment", "Bulk review"));
        assertThat(bulk).containsEntry("updatedCount", 2);
        assertThat(row(bulk, "rows", 0)).containsEntry("workflowStatus", "In Review");
        assertThat(lastAuditAction(state.get())).isEqualTo("GAP_BULK_UPDATED");

        Form26asService.FileResponse exported = service.exportGaps(stateMap("ids", List.of("GAP1")));
        String body = new String(exported.content(), StandardCharsets.UTF_8);
        assertThat(exported.contentType()).isEqualTo("text/csv; charset=utf-8");
        assertThat(exported.filename()).isEqualTo("gaps_export.csv");
        assertThat(body)
                .contains("Gap ID,Type,Risk,Status")
                .contains("\"GAP1\"")
                .doesNotContain("\"GAP2\"");
    }

    @Test
    void gapValidationMatchesPythonContract() {
        Form26asService service = service(stateReference(stateMap()));

        assertThatThrownBy(() -> service.reviewGap(null, "MISSING", stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.ignoreGap(null, "MISSING", stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.resolveGap(null, "MISSING", stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.commentGap(null, "MISSING", stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.bulkUpdateGaps(null, stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.bulkUpdateGaps(null, stateMap("ids", List.of("GAP1"), "action", "bad")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void tdsReceivablesRoutesMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "tdsReceivablesFinalRows", List.of(stateMap(
                        "id", "TDSR1",
                        "company_id", "E1",
                        "entity_id", "E1",
                        "financial_year", "2025-26",
                        "books_source", "edox_connector",
                        "rows", List.of(
                                stateMap(
                                        "record_key", "ROW1",
                                        "accounting_date", "2025-04-10",
                                        "branch", "Bengaluru",
                                        "voucher_type", "Journal",
                                        "voucher_no", "JV-1",
                                        "ref_type", "Invoice",
                                        "ref_no", "INV-1",
                                        "party_name", "Customer One",
                                        "party_tan", "ABCD12345E",
                                        "party_pan", "ABCDE1234F",
                                        "tds_ledger_name", "TDS Receivable",
                                        "nature_of_transaction_ledger_name", "Professional Fees",
                                        "section_map", "194J",
                                        "taxable_value", 1000,
                                        "tds_accounted", 100,
                                        "books_source", "edox_connector",
                                        "remarks", "Booked"
                                ),
                                stateMap(
                                        "record_key", "ROW2",
                                        "accounting_date", "2025-05-11",
                                        "branch", "Bengaluru",
                                        "party_name", "",
                                        "tds_ledger_name", "TDS Receivable",
                                        "taxable_value", 500,
                                        "tds_accounted", 50,
                                        "books_source", "edox_connector"
                                )
                        )
                )),
                "tdsReceivablesSectionMaps", List.of(stateMap(
                        "id", "MAP1",
                        "company_id", "E1",
                        "record_key", "RCV|ROW1",
                        "tds_ledger_name", "TDS Receivable",
                        "section_map", "194J",
                        "section_map_status", "Manual",
                        "updatedAt", "2026-01-01T00:00:00Z"
                ))
        ));
        Form26asService service = service(state);

        Map<String, Object> transactions = service.tdsReceivablesTransactions(Map.of(
                "company_id", "E1",
                "financial_year", "2025-26",
                "books_source", "edox_connector"
        ));
        assertThat(transactions)
                .containsEntry("count", 2);
        assertThat(map(transactions, "summary"))
                .containsEntry("total_tds_deducted", 150.0)
                .containsEntry("deducted_final_count", 1);
        assertThat(row(transactions, "rows", 0))
                .containsEntry("record_key", "RCV|ROW1")
                .containsEntry("section", "194J")
                .containsEntry("tds_receivable_amount", 100.0);
        assertThat(String.valueOf(map(transactions, "options").get("financial_years"))).contains("2025-26");

        Map<String, Object> finalSubview = service.tdsReceivablesDeducted(Map.of("company_id", "E1", "deducted_subview", "final"));
        assertThat(finalSubview).containsEntry("count", 1);
        assertThat(row(finalSubview, "rows", 0)).containsEntry("record_key", "RCV|ROW1");

        Map<String, Object> withoutExpense = service.tdsReceivablesDeducted(Map.of("company_id", "E1", "deducted_subview", "without_expense"));
        assertThat(withoutExpense).containsEntry("count", 1);
        assertThat(row(withoutExpense, "rows", 0)).containsEntry("record_key", "RCV|ROW2");

        assertThat(service.tdsReceivablesPaid(Map.of("company_id", "E1"))).containsEntry("count", 0);
        Map<String, Object> reconciliation = service.tdsReceivablesReconciliation(Map.of("company_id", "E1"));
        assertThat(reconciliation).containsEntry("count", 2);
        assertThat(row(reconciliation, "rows", 0)).containsEntry("reconciliation_status", "Mismatch");

        Map<String, Object> chart = service.tdsReceivablesChartOfAccounts(Map.of("company_id", "E1", "search", "receivable"));
        assertThat(chart)
                .containsEntry("found", true)
                .containsEntry("count", 2)
                .containsEntry("mapping_count", 1);

        Map<String, Object> savedMaps = service.tdsReceivablesSectionMaps(Map.of("company_id", "E1"));
        assertThat(row(savedMaps, "rows", 0)).containsEntry("record_key", "RCV|ROW1");

        Form26asService.FileResponse exported = service.exportTdsReceivables(Map.of("company_id", "E1", "format", "csv"));
        String body = new String(exported.content(), StandardCharsets.UTF_8);
        assertThat(exported.contentType()).isEqualTo("text/csv; charset=utf-8");
        assertThat(exported.filename()).isEqualTo("tds_receivables_all.csv");
        assertThat(body)
                .contains("Date,Branch,Voucher Type")
                .contains("\"Customer One\"")
                .contains("\"TDS Receivable\"");
    }

    @Test
    void tdsReceivablesMutationsAndValidationMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap());
        Form26asService service = service(state);

        Map<String, Object> savedFinal = service.saveTdsReceivablesFinalRows(null, stateMap(
                "company_id", "E2",
                "financial_year", "2025-26",
                "books_source", "edox_connector",
                "rows", List.of(stateMap(
                        "record_key", "ROW3",
                        "accounting_date", "2025-06-12",
                        "party_name", "Customer Two",
                        "tds_ledger_name", "TDS Receivable",
                        "section_map", "194J",
                        "taxable_value", 700,
                        "tds_accounted", 70
                ))
        ), Map.of());
        assertThat(savedFinal)
                .containsEntry("received", 1)
                .containsEntry("saved", 1)
                .containsEntry("company_id", "E2");
        assertThat(lastAuditAction(state.get())).isEqualTo("TDS_RECEIVABLES_FINAL_ROWS_SAVE");

        Map<String, Object> withoutExpense = service.saveTdsReceivablesWithoutExpenseTags(null, stateMap(
                "company_id", "E2",
                "rows", List.of(stateMap(
                        "record_key", "RCV|ROW3",
                        "nature_of_transaction_ledger_name", "Professional Fees",
                        "remarks", "Tagged"
                ))
        ), Map.of());
        assertThat(withoutExpense)
                .containsEntry("detail", "Saved")
                .containsEntry("updated", 1);
        assertThat(lastAuditAction(state.get())).isEqualTo("TDS_RECEIVABLES_WITHOUT_EXPENSE_TAGS_SAVE");

        Map<String, Object> savedMaps = service.saveTdsReceivablesSectionMaps(null, stateMap(
                "company_id", "E2",
                "rows", List.of(stateMap(
                        "record_key", "RCV|ROW3",
                        "tds_ledger_name", "TDS Receivable",
                        "section_map", "194J",
                        "taxable_value", 700,
                        "tds_accounted", 70
                ))
        ), Map.of());
        assertThat(savedMaps)
                .containsEntry("received", 1)
                .containsEntry("inserted", 1);
        assertThat(row(savedMaps, "rows", 0)).containsEntry("record_key", "RCV|ROW3");
        assertThat(lastAuditAction(state.get())).isEqualTo("create");

        Map<String, Object> transactions = service.tdsReceivablesTransactions(Map.of("company_id", "E2"));
        assertThat(row(transactions, "rows", 0))
                .containsEntry("nature_of_transaction_ledger_name", "Professional Fees")
                .containsEntry("remarks", "Tagged");

        assertThatThrownBy(() -> service.saveTdsReceivablesFinalRows(null, stateMap("rows", List.of()), Map.of()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.saveTdsReceivablesSectionMaps(null, stateMap("rows", List.of()), Map.of()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.saveTdsReceivablesWithoutExpenseTags(null, stateMap("rows", List.of()), Map.of()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void portalForm26asSyncRoutesMatchPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap(
                "clientYears", List.of(stateMap("id", "Y1", "clientId", "C1", "financialYear", "2025-26"))
        ));
        Form26asService service = service(state);

        assertThat(String.valueOf(service.portalForm26asStatuses().get("statuses"))).contains("CAPTCHA Required", "Manual Upload Required", "Saved");

        Map<String, Object> session = service.startPortalForm26asSync(null, stateMap(
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "client_id", "C1",
                "financial_year", "2025-26",
                "pan", "ABCDE1234F",
                "portal_type", "TRACES",
                "password", "secret",
                "save_credentials", true
        ));
        String sessionId = String.valueOf(session.get("id"));
        String syncBatchId = String.valueOf(session.get("sync_batch_id"));
        assertThat(session)
                .containsEntry("status", "Login Required")
                .containsEntry("client_year_id", "Y1")
                .containsEntry("source_type", "TRACES Portal");
        assertThat(syncBatchId).startsWith("SYNC-");
        assertThat(list(state.get(), "portalConsents")).hasSize(1);
        assertThat(row(state.get(), "portalCredentialVault", 0)).containsEntry("session_id", sessionId);
        assertThat(lastAuditAction(state.get())).isEqualTo("PORTAL_SYNC_TRIGGER");

        Map<String, Object> loginStep = service.progressPortalForm26asSync(null, sessionId, stateMap("step", "login"));
        assertThat(loginStep).containsEntry("status", "CAPTCHA Required");
        assertThat(lastAuditAction(state.get())).isEqualTo("PORTAL_SYNC_STEP");

        Map<String, Object> retryStep = service.progressPortalForm26asSync(null, sessionId, stateMap("step", "otp", "otp", "12"));
        assertThat(retryStep)
                .containsEntry("status", "Retry Required")
                .containsEntry("error_message", "OTP failure");

        Map<String, Object> captchaStep = service.progressPortalForm26asSync(null, sessionId, stateMap("step", "captcha", "captcha", "ABCD"));
        assertThat(captchaStep).containsEntry("status", "Downloading");

        MockMultipartFile file = new MockMultipartFile(
                "file",
                "portal26as.txt",
                "text/plain",
                """
                        TAN|DEDUCTOR|SECTION|TRANSACTION_DATE|BOOKING_DATE|AMOUNT|TDS|DEPOSITED|QUARTER|REMARKS
                        ABCD12345E|ABC Deductor|194J|2025-04-10|2025-04-11|1000|100|100|Q1|Booked
                        """.getBytes(StandardCharsets.UTF_8)
        );
        Map<String, Object> upload = service.uploadPortalForm26asFallback(null, sessionId, file, "Manual Upload");
        assertThat(map(upload, "session"))
                .containsEntry("status", "Preview Ready")
                .containsEntry("record_count", 1);
        assertThat(row(upload, "parsedRows", 0))
                .containsEntry("tan", "ABCD12345E")
                .containsEntry("save_state", "Preview");
        assertThat(row(state.get(), "form26ASSourceFiles", 0)).containsEntry("sync_batch_id", syncBatchId);
        assertThat(row(state.get(), "uploadedDocuments", 0)).containsEntry("sourceTag", "Manual Upload");
        assertThat(lastAuditAction(state.get())).isEqualTo("PORTAL_SYNC_PARSED");

        Map<String, Object> preview = service.portalForm26asPreview(Map.of(
                "entity_id", "E1",
                "financial_year", "2025-26",
                "search", "deductor",
                "pageSize", "10"
        ));
        assertThat(preview)
                .containsEntry("total", 1)
                .containsEntry("page", 1)
                .containsEntry("pageSize", 10);
        assertThat(row(preview, "rows", 0)).containsEntry("deductor_name", "ABC Deductor");

        Map<String, Object> sourceFile = service.portalForm26asSourceFile(syncBatchId);
        assertThat(sourceFile)
                .containsEntry("source_file_name", "portal26as.txt")
                .containsEntry("source_type", "Manual Upload");

        Map<String, Object> saved = service.savePortalForm26asBatch(null, stateMap("syncBatchId", syncBatchId));
        assertThat(saved)
                .containsEntry("status", "Saved")
                .containsEntry("recordsSaved", 1);
        assertThat(row(state.get(), "form26ASData", 0)).containsEntry("save_state", "Saved");
        assertThat(lastAuditAction(state.get())).isEqualTo("FORM26AS_SAVE");

        Form26asService.FileResponse download = service.downloadPortalForm26asBatch(syncBatchId, "xlsx");
        String body = new String(download.content(), StandardCharsets.UTF_8);
        assertThat(download.contentType()).isEqualTo("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        assertThat(download.filename()).contains("26AS_2025-26_Acme_Ltd.xlsx");
        assertThat(body)
                .contains("TAN,Deductor Name,Section")
                .contains("\"ABC Deductor\"");

        Form26asService.FileResponse pdf = service.downloadPortalForm26asBatch(syncBatchId, "pdf");
        assertThat(pdf.contentType()).isEqualTo("application/pdf");
        assertThat(new String(pdf.content(), StandardCharsets.UTF_8)).contains("Form 26AS Export", "ABC Deductor");

        Map<String, Object> retry = service.retryPortalForm26asSync(null, sessionId, stateMap("errorMessage", "Retry from user"));
        assertThat(retry)
                .containsEntry("status", "Retry Required")
                .containsEntry("error_message", "Retry from user");
        assertThat(lastAuditAction(state.get())).isEqualTo("PORTAL_SYNC_RETRY");

        Map<String, Object> automation = service.startPortalForm26asAutomation(null, stateMap("sessionId", sessionId));
        String runId = String.valueOf(automation.get("id"));
        assertThat(automation)
                .containsEntry("session_id", sessionId)
                .containsEntry("status", "Manual Upload Required");
        assertThat(String.valueOf(automation.get("message"))).contains("workstation agent");
        assertThat(service.portalForm26asAutomationStatus(runId)).containsEntry("id", runId);

        Map<String, Object> failedOtp = service.submitPortalForm26asAutomationOtp(null, runId, stateMap("otp", "1"));
        assertThat(failedOtp)
                .containsEntry("status", "Failed")
                .containsEntry("error", "OTP failure");
        Map<String, Object> acceptedOtp = service.submitPortalForm26asAutomationOtp(null, runId, stateMap("otp", "1234"));
        assertThat(acceptedOtp).containsEntry("status", "CAPTCHA Required");
        Map<String, Object> acceptedCaptcha = service.submitPortalForm26asAutomationCaptcha(null, runId, stateMap("captcha", "ABCD"));
        assertThat(acceptedCaptcha).containsEntry("status", "Manual Upload Required");
        assertThat(lastAuditAction(state.get())).isEqualTo("PORTAL_AUTOMATION_UPDATED");

        Map<String, Object> history = service.portalForm26asHistory();
        assertThat(list(history, "sessions")).hasSize(1);
        assertThat(list(history, "history")).isNotEmpty();
        assertThat(list(history, "audit")).isNotEmpty();

        Map<String, Object> deleted = service.deletePortalForm26asCredentials(null, sessionId);
        assertThat(deleted)
                .containsEntry("deleted", 1)
                .containsEntry("session_id", sessionId);
        assertThat(list(state.get(), "portalCredentialVault")).isEmpty();
        assertThat(lastAuditAction(state.get())).isEqualTo("PORTAL_CREDENTIAL_DELETED");
    }

    @Test
    void portalForm26asValidationMatchesPythonContract() {
        AtomicReference<Map<String, Object>> state = stateReference(stateMap());
        Form26asService service = service(state);
        MockMultipartFile file = new MockMultipartFile("file", "portal.txt", "text/plain", "row".getBytes(StandardCharsets.UTF_8));

        assertThatThrownBy(() -> service.startPortalForm26asSync(null, stateMap("pan", "ABCDE1234F")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.startPortalForm26asSync(null, stateMap("financial_year", "2025-26")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.progressPortalForm26asSync(null, "MISSING", stateMap("step", "login")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);

        Map<String, Object> session = service.startPortalForm26asSync(null, stateMap("financial_year", "2025-26", "pan", "ABCDE1234F"));
        String sessionId = String.valueOf(session.get("id"));
        assertThatThrownBy(() -> service.progressPortalForm26asSync(null, sessionId, stateMap("step", "bad")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.uploadPortalForm26asFallback(null, sessionId, null, "Manual Upload"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.uploadPortalForm26asFallback(null, "MISSING", file, "Manual Upload"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.savePortalForm26asBatch(null, stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.savePortalForm26asBatch(null, stateMap("sync_batch_id", "MISSING")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.downloadPortalForm26asBatch("MISSING", "xlsx"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.portalForm26asSourceFile("MISSING"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.retryPortalForm26asSync(null, "MISSING", stateMap()))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.portalForm26asAutomationStatus("MISSING"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.submitPortalForm26asAutomationOtp(null, "MISSING", stateMap("otp", "1234")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThatThrownBy(() -> service.submitPortalForm26asAutomationCaptcha(null, "MISSING", stateMap("captcha", "ABCD")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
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

    private byte[] zipBytes(String filename, String content) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(output)) {
            zip.putNextEntry(new ZipEntry(filename));
            zip.write(content.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return output.toByteArray();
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

    private Map<String, Object> importBatch() {
        return stateMap(
                "id", "IB1",
                "import_batch_id", "BATCH1",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "client_id", "C1",
                "client_year_id", "Y1",
                "pan", "ABCDE1234F",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "uploaded_file_name", "26as.zip",
                "createdAt", "2026-01-01T00:00:00Z",
                "updatedAt", "2026-01-01T00:00:00Z"
        );
    }

    private Map<String, Object> existingTdsRow() {
        return existingTdsRow("OLD_BATCH");
    }

    private Map<String, Object> creditLinkBookRow() {
        return stateMap(
                "id", "BOOK1",
                "entity_id", "E1",
                "clientId", "C1",
                "clientYearId", "Y1",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "accounting_date", "2025-04-10",
                "party_name", "Customer One",
                "party_pan", "ABCDE1234F",
                "party_tan", "ABCD12345E",
                "section", "194J",
                "taxable_value", 1000,
                "tds_receivable_amount", 100,
                "voucher_type", "Journal",
                "voucher_no", "JV-1",
                "ref_type", "Invoice",
                "ref_no", "INV-1",
                "edox_id", "EDOX-1",
                "branch", "Bengaluru",
                "data_source", "edox_connector"
        );
    }

    private Map<String, Object> creditLinkDockRow() {
        return stateMap(
                "id", "DOCK1",
                "entity_id", "E1",
                "client_id", "C1",
                "client_year_id", "Y1",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "pan", "ABCDE1234F",
                "deductor_name", "Customer One",
                "tan", "ABCD12345E",
                "section_code", "194J",
                "transaction_date", "2025-04-10",
                "amount_paid_or_credited", 1000,
                "tds_deducted", 100,
                "tds_deposited", 100,
                "import_batch_id", "BATCH1"
        );
    }

    private Map<String, Object> creditLinkMapping() {
        return stateMap(
                "id", "MAP1",
                "entity_id", "E1",
                "client_id", "C1",
                "client_year_id", "Y1",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "books_source", "edox_connector",
                "action", "connect",
                "status", "Connected",
                "mapping_type", "One-to-one",
                "confidence", 100,
                "books_ids", List.of("BOOK1"),
                "data_dock_ids", List.of("DOCK1"),
                "books_amount", 100,
                "data_dock_amount", 100,
                "variance", 0,
                "createdAt", "2026-01-01T00:00:00Z",
                "updatedAt", "2026-01-01T00:00:00Z"
        );
    }

    private Map<String, Object> gapRow(String id) {
        return gapRow(id, "High", "Missing Books", 100);
    }

    private Map<String, Object> gapRow(String id, String risk, String type, int impact) {
        return stateMap(
                "id", id,
                "runId", "RUN1",
                "type", type,
                "gapType", type,
                "riskLevel", risk,
                "workflowStatus", "Needs Review",
                "status", "Needs Review",
                "assignedTo", "owner1",
                "priority", "P1",
                "sectionGroup", "194J",
                "deductorGroup", "Customer One",
                "financialImpact", impact,
                "tdsImpact", impact,
                "description", "Gap needs review",
                "suggestedAction", "Review evidence"
        );
    }

    private Map<String, Object> existingTdsRow(String batchId) {
        return stateMap(
                "id", "OLD1",
                "entity_id", "E1",
                "entity_name", "Acme Ltd",
                "client_id", "C1",
                "client_year_id", "Y1",
                "pan", "ABCDE1234F",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "import_batch_id", batchId,
                "deductor_name", "ABC Deductor",
                "tan", "ABCD12345E",
                "section_code", "194J",
                "transaction_date", "2026-04-01",
                "booking_status", "Booked",
                "booking_date", "2026-04-02",
                "remarks", "",
                "amount_paid_or_credited", 1000,
                "tds_deducted", 100,
                "tds_deposited", 100,
                "status", "Saved",
                "updatedAt", "2026-01-01T00:00:00Z"
        );
    }

    private Map<String, Object> parsedFixture() {
        Map<String, Object> parsed = new LinkedHashMap<>();
        parsed.put("header", stateMap(
                "pan", "ABCDE1234F",
                "financial_year", "2025-26",
                "assessment_year", "2026-27",
                "name_of_assessee", "Acme Ltd"
        ));
        parsed.put("parts", List.of(
                stateMap(
                        "part_name", "PART-I",
                        "part_title", "TDS Details",
                        "status", "HAS_DATA",
                        "order_no", 1,
                        "tables", List.of(stateMap(
                                "table_name", "Data",
                                "columns", List.of("deductor_name", "tan", "section_code"),
                                "rows", List.of(stateMap("deductor_name", "ABC Deductor", "tan", "ABCD12345E", "section_code", "194J", "raw_row", "tds-raw"))
                        ))
                ),
                stateMap(
                        "part_name", "PART-VI",
                        "part_title", "TCS Details",
                        "status", "HAS_DATA",
                        "order_no", 2,
                        "tables", List.of(stateMap(
                                "table_name", "Data",
                                "columns", List.of("collector_name", "tan", "section_code"),
                                "rows", List.of(stateMap("collector_name", "XYZ Collector", "tan", "BCDE12345F", "section_code", "206C", "raw_row", "tcs-raw"))
                        ))
                )
        ));
        parsed.put("summary", List.of(
                stateMap("part_name", "PART-I", "part_title", "TDS Details", "status", "HAS_DATA", "table_count", 1, "record_count", 1),
                stateMap("part_name", "PART-VI", "part_title", "TCS Details", "status", "HAS_DATA", "table_count", 1, "record_count", 1)
        ));
        parsed.put("normalized", stateMap(
                "tds", List.of(stateMap(
                        "deductor_name", "ABC Deductor",
                        "tan", "ABCD12345E",
                        "section_code", "194J",
                        "transaction_date", "2026-04-01",
                        "booking_status", "Booked",
                        "booking_date", "2026-04-02",
                        "remarks", "",
                        "amount_paid_or_credited", 1000,
                        "tds_deducted", 100,
                        "tds_deposited", 100,
                        "raw_row", "tds-raw"
                )),
                "tcs", List.of(stateMap(
                        "collector_name", "XYZ Collector",
                        "tan", "BCDE12345F",
                        "section_code", "206C",
                        "transaction_date", "2026-04-03",
                        "booking_status", "Booked",
                        "booking_date", "2026-04-04",
                        "remarks", "",
                        "amount_paid_or_debited", 500,
                        "tax_collected", 50,
                        "tcs_deposited", 50,
                        "raw_row", "tcs-raw"
                )),
                "defaults", List.of(stateMap(
                        "financial_year", "2025-26",
                        "tan", "ABCD12345E",
                        "short_payment", 1,
                        "short_deduction_or_collection", 2,
                        "interest_payment_default", 3,
                        "interest_deduction_collection_default", 4,
                        "late_filing_fee_234e", 5,
                        "interest_220_2", 6,
                        "total_default", 21,
                        "raw_row", "default-raw"
                ))
        ));
        return parsed;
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
