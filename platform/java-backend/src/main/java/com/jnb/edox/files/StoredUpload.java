package com.jnb.edox.files;

import java.nio.file.Path;

public record StoredUpload(
        String originalFileName,
        String storedFileName,
        Path path,
        String mimeType,
        long size
) {
}
