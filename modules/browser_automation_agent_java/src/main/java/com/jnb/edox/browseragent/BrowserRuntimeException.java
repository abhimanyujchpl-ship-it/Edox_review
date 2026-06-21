package com.jnb.edox.browseragent;

import java.util.Map;

public final class BrowserRuntimeException extends RuntimeException {
    private final String code;
    private final Map<String, Object> details;

    public BrowserRuntimeException(String code, String message, Map<String, Object> details) {
        super(message);
        this.code = code;
        this.details = details == null ? Map.of() : details;
    }

    public BrowserRuntimeException(String code, String message, Map<String, Object> details, Throwable cause) {
        super(message, cause);
        this.code = code;
        this.details = details == null ? Map.of() : details;
    }

    public String code() {
        return code;
    }

    public Map<String, Object> details() {
        return details;
    }
}
