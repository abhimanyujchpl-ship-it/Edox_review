package com.jnb.edox.api;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.OffsetDateTime;

public record ApiErrorResponse(
        Object detail,
        int status,
        String error,
        String path,
        @JsonProperty("request_id") String requestId,
        String timestamp
) {
    public static ApiErrorResponse of(Object detail, int status, String error, String path, String requestId) {
        return new ApiErrorResponse(
                detail,
                status,
                error,
                path,
                requestId,
                OffsetDateTime.now().toString()
        );
    }
}
