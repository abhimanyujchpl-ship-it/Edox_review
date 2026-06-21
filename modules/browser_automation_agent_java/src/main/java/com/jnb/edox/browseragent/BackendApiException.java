package com.jnb.edox.browseragent;

public final class BackendApiException extends RuntimeException {
    private final int statusCode;

    public BackendApiException(int statusCode, String message) {
        super(message);
        this.statusCode = statusCode;
    }

    public int statusCode() {
        return statusCode;
    }
}
