package com.jnb.edox.files;

import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

import java.nio.charset.StandardCharsets;

public final class FileResponseSupport {

    private FileResponseSupport() {
    }

    public static HttpHeaders attachmentHeaders(String filename, String contentType) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentDisposition(ContentDisposition.attachment()
                .filename(safeFilename(filename), StandardCharsets.UTF_8)
                .build());
        headers.setContentType(mediaType(contentType));
        return headers;
    }

    public static String attachment(String filename) {
        return ContentDisposition.attachment()
                .filename(safeFilename(filename), StandardCharsets.UTF_8)
                .build()
                .toString();
    }

    public static MediaType mediaType(String contentType) {
        if (contentType == null || contentType.isBlank()) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
        try {
            return MediaType.parseMediaType(contentType);
        } catch (RuntimeException exc) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
    }

    public static String safeFilename(String filename) {
        String cleaned = filename == null ? "" : filename.replace("\\", "/");
        int lastSlash = cleaned.lastIndexOf('/');
        if (lastSlash >= 0) {
            cleaned = cleaned.substring(lastSlash + 1);
        }
        cleaned = cleaned.replace('\u0000', '_')
                .replace('\r', '_')
                .replace('\n', '_')
                .replace('"', '_')
                .trim();
        cleaned = cleaned.replaceAll("[^A-Za-z0-9._()\\[\\] -]", "_");
        if (cleaned.length() > 180) {
            cleaned = cleaned.substring(0, 180);
        }
        return cleaned.isBlank() ? "download.bin" : cleaned;
    }
}
