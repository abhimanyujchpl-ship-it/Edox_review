package com.jnb.edox.files;

import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@Service
public class ReportExportService {

    public ResponseEntity<byte[]> csv(String filename, List<Map<String, Object>> rows) {
        String body = buildCsv(rows == null ? List.of() : rows);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, attachment(filename))
                .contentType(MediaType.parseMediaType("text/csv; charset=utf-8"))
                .body(body.getBytes(StandardCharsets.UTF_8));
    }

    public ResponseEntity<byte[]> pdf(String filename, List<String> lines) {
        byte[] body = buildSimplePdf(lines == null ? List.of() : lines).getBytes(StandardCharsets.ISO_8859_1);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, attachment(filename))
                .contentType(MediaType.APPLICATION_PDF)
                .body(body);
    }

    private String buildCsv(List<Map<String, Object>> rows) {
        if (rows.isEmpty()) {
            return "";
        }
        List<String> headers = new ArrayList<>(rows.getFirst().keySet());
        StringBuilder builder = new StringBuilder();
        builder.append(csvLine(headers));
        for (Map<String, Object> row : rows) {
            List<String> values = new ArrayList<>();
            for (String header : headers) {
                Object value = row.get(header);
                values.add(value == null ? "" : String.valueOf(value));
            }
            builder.append(csvLine(values));
        }
        return builder.toString();
    }

    private String csvLine(List<String> values) {
        StringBuilder builder = new StringBuilder();
        for (int index = 0; index < values.size(); index++) {
            if (index > 0) {
                builder.append(',');
            }
            builder.append(csvCell(values.get(index)));
        }
        builder.append("\r\n");
        return builder.toString();
    }

    private String csvCell(String value) {
        String safe = value == null ? "" : value;
        boolean quote = safe.contains(",") || safe.contains("\"") || safe.contains("\n") || safe.contains("\r");
        safe = safe.replace("\"", "\"\"");
        return quote ? "\"" + safe + "\"" : safe;
    }

    private String buildSimplePdf(List<String> inputLines) {
        List<String> lines = inputLines.isEmpty() ? List.of("No rows available.") : inputLines;
        StringBuilder text = new StringBuilder("BT /F1 10 Tf 50 780 Td ");
        int count = 0;
        for (String line : lines) {
            if (count++ >= 45) {
                break;
            }
            text.append('(').append(escapePdf(line)).append(") Tj 0 -14 Td ");
        }
        text.append("ET");

        String stream = text.toString();
        List<String> objects = List.of(
                "<< /Type /Catalog /Pages 2 0 R >>",
                "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
                "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
                "<< /Length " + stream.getBytes(StandardCharsets.ISO_8859_1).length + " >>\nstream\n" + stream + "\nendstream"
        );
        StringBuilder pdf = new StringBuilder("%PDF-1.4\n");
        List<Integer> offsets = new ArrayList<>();
        for (int i = 0; i < objects.size(); i++) {
            offsets.add(pdf.toString().getBytes(StandardCharsets.ISO_8859_1).length);
            pdf.append(i + 1).append(" 0 obj\n").append(objects.get(i)).append("\nendobj\n");
        }
        int xref = pdf.toString().getBytes(StandardCharsets.ISO_8859_1).length;
        pdf.append("xref\n0 ").append(objects.size() + 1).append("\n0000000000 65535 f \n");
        for (Integer offset : offsets) {
            pdf.append(String.format("%010d 00000 n \n", offset));
        }
        pdf.append("trailer << /Size ").append(objects.size() + 1).append(" /Root 1 0 R >>\n");
        pdf.append("startxref\n").append(xref).append("\n%%EOF\n");
        return pdf.toString();
    }

    private String escapePdf(String value) {
        return (value == null ? "" : value)
                .replace("\\", "\\\\")
                .replace("(", "\\(")
                .replace(")", "\\)");
    }

    private String attachment(String filename) {
        return ContentDisposition.attachment()
                .filename(filename, StandardCharsets.UTF_8)
                .build()
                .toString();
    }
}
