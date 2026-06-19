package com.jnb.edox.files;

import com.jnb.edox.api.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.net.URLConnection;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

@Service
public class FileStorageService {

    private final Path uploadRoot;
    private final Path exportRoot;
    private final Path downloadRoot;

    public FileStorageService(
            @Value("${edox.files.upload-root:}") String uploadRoot,
            @Value("${edox.files.export-root:}") String exportRoot,
            @Value("${edox.files.download-root:}") String downloadRoot
    ) {
        this.uploadRoot = configuredRoot(uploadRoot, "uploads");
        this.exportRoot = configuredRoot(exportRoot, "exports");
        this.downloadRoot = configuredRoot(downloadRoot, "downloads");
    }

    public Path uploadRoot() {
        return uploadRoot;
    }

    public StoredUpload storeUpload(
            String module,
            MultipartFile upload,
            Set<String> allowedExtensions,
            Set<String> allowedMimePrefixes,
            long maxBytes
    ) {
        if (upload == null) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "No file was uploaded.");
        }
        String extension = extension(upload.getOriginalFilename());
        if (!allowedExtensions.contains(extension)) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Unsupported file type: " + (extension.isBlank() ? "unknown" : extension) + ".");
        }
        String storedName = UUID.randomUUID().toString().replace("-", "") + extension;
        String originalName = sanitizeOriginalFilename(upload.getOriginalFilename(), storedName);
        if (!mimeAllowed(originalName, upload.getContentType(), allowedMimePrefixes)) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Uploaded file type does not match the allowed attachment types.");
        }

        byte[] content;
        try {
            content = upload.getBytes();
        } catch (IOException exc) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Uploaded file could not be read.");
        }
        if (content.length == 0) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, originalName + " is empty.");
        }
        if (content.length > maxBytes) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, originalName + " exceeds the 10MB limit.");
        }

        Path directory = uploadRoot.resolve(sanitizePathSegment(module)).normalize();
        ensureInside(directory, uploadRoot);
        try {
            Files.createDirectories(directory);
            Path target = directory.resolve(storedName).normalize();
            ensureInside(target, uploadRoot);
            Files.write(target, content, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
            return new StoredUpload(originalName, storedName, target, bestMimeType(originalName, upload.getContentType()), content.length);
        } catch (IOException exc) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Uploaded file could not be stored.");
        }
    }

    public Path resolveStoredPath(String filePath) {
        if (filePath == null || filePath.isBlank()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Attachment file not found.");
        }
        try {
            Path candidate = Path.of(filePath);
            if (!candidate.isAbsolute()) {
                candidate = uploadRoot.resolve(candidate);
            }
            Path normalized = candidate.toAbsolutePath().normalize();
            Set<Path> roots = new LinkedHashSet<>();
            roots.add(uploadRoot);
            roots.add(exportRoot);
            roots.add(downloadRoot);
            for (Path root : roots) {
                if (normalized.startsWith(root)) {
                    return normalized;
                }
            }
        } catch (InvalidPathException exc) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Attachment file not found.");
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Attachment file not found.");
    }

    public String sanitizeOriginalFilename(String filename, String fallback) {
        String cleaned = filename == null ? "" : filename.replace("\\", "/");
        int lastSlash = cleaned.lastIndexOf('/');
        if (lastSlash >= 0) {
            cleaned = cleaned.substring(lastSlash + 1);
        }
        cleaned = cleaned.replace("\u0000", "").trim();
        cleaned = cleaned.replaceAll("[^A-Za-z0-9._()\\[\\] -]", "_");
        if (cleaned.length() > 180) {
            cleaned = cleaned.substring(0, 180);
        }
        return cleaned.isBlank() ? fallback : cleaned;
    }

    private Path configuredRoot(String configured, String area) {
        String value = configured == null ? "" : configured.trim();
        if (value.isBlank()) {
            value = Path.of(System.getProperty("java.io.tmpdir"), "edox-java-files", area).toString();
        }
        return Path.of(value).toAbsolutePath().normalize();
    }

    private String sanitizePathSegment(String module) {
        String cleaned = module == null ? "" : module.trim().toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9._-]", "_");
        return cleaned.isBlank() ? "shared" : cleaned;
    }

    private String extension(String filename) {
        String safeName = sanitizeOriginalFilename(filename, "");
        int dot = safeName.lastIndexOf('.');
        if (dot < 0 || dot == safeName.length() - 1) {
            return "";
        }
        return safeName.substring(dot).toLowerCase(Locale.ROOT);
    }

    private boolean mimeAllowed(String filename, String submittedType, Set<String> allowedPrefixes) {
        String guessedType = bestMimeType(filename, null);
        Set<String> candidates = new LinkedHashSet<>();
        if (guessedType != null && !guessedType.isBlank()) {
            candidates.add(guessedType.toLowerCase(Locale.ROOT));
        }
        if (submittedType != null && !submittedType.isBlank()) {
            candidates.add(submittedType.toLowerCase(Locale.ROOT));
        }
        if (candidates.isEmpty()) {
            return true;
        }
        for (String candidate : candidates) {
            boolean allowed = false;
            for (String prefix : allowedPrefixes) {
                if (candidate.equals(prefix) || candidate.startsWith(prefix)) {
                    allowed = true;
                    break;
                }
            }
            if (!allowed) {
                return false;
            }
        }
        return true;
    }

    private String bestMimeType(String filename, String fallback) {
        String guessed = URLConnection.guessContentTypeFromName(filename);
        if (guessed != null && !guessed.isBlank()) {
            return guessed;
        }
        if (fallback == null) {
            return null;
        }
        return fallback.isBlank() ? "application/octet-stream" : fallback;
    }

    private void ensureInside(Path candidate, Path root) {
        if (!candidate.toAbsolutePath().normalize().startsWith(root)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Attachment file not found.");
        }
    }
}
