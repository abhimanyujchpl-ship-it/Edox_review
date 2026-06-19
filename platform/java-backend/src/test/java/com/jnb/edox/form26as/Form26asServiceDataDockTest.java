package com.jnb.edox.form26as;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.platform.CorePlatformService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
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
