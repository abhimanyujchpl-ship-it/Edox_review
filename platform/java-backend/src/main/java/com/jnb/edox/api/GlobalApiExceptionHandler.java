package com.jnb.edox.api;

import com.jnb.edox.context.RequestContextHolder;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class GlobalApiExceptionHandler {

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<ApiErrorResponse> handleApiException(ApiException exc, HttpServletRequest request) {
        return build(exc.status(), safeDetail(exc.status(), exc.detail()), request);
    }

    @ExceptionHandler({
            MissingServletRequestParameterException.class,
            MethodArgumentTypeMismatchException.class
    })
    public ResponseEntity<ApiErrorResponse> handleBadRequest(Exception exc, HttpServletRequest request) {
        return build(HttpStatus.BAD_REQUEST, exc.getMessage(), request);
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<ApiErrorResponse> handleMethodNotAllowed(
            HttpRequestMethodNotSupportedException exc,
            HttpServletRequest request
    ) {
        return build(HttpStatus.METHOD_NOT_ALLOWED, "Method Not Allowed", request);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<ApiErrorResponse> handleUnsupportedMediaType(
            HttpMediaTypeNotSupportedException exc,
            HttpServletRequest request
    ) {
        return build(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Unsupported Media Type", request);
    }

    @ExceptionHandler({NoHandlerFoundException.class, NoResourceFoundException.class})
    public ResponseEntity<ApiErrorResponse> handleNotFound(Exception exc, HttpServletRequest request) {
        return build(HttpStatus.NOT_FOUND, "Not Found", request);
    }

    private ResponseEntity<ApiErrorResponse> build(HttpStatus status, Object detail, HttpServletRequest request) {
        ApiErrorResponse response = ApiErrorResponse.of(
                detail,
                status.value(),
                status.getReasonPhrase(),
                request.getRequestURI(),
                RequestContextHolder.currentRequestId()
        );
        return ResponseEntity.status(status).body(response);
    }

    private Object safeDetail(HttpStatus status, Object detail) {
        if (status.is5xxServerError()) {
            return "Service temporarily unavailable. Please retry.";
        }
        return detail;
    }
}
