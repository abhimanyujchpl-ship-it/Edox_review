package com.jnb.edox.api;

import com.jnb.edox.context.RequestContextHolder;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ApiFallbackController {

    @RequestMapping("/api/{*path}")
    public ResponseEntity<ApiErrorResponse> apiNotFound(HttpServletRequest request) {
        String requestId = RequestContextHolder.currentRequestId();
        ApiErrorResponse response = ApiErrorResponse.of(
                "Not Found",
                HttpStatus.NOT_FOUND.value(),
                HttpStatus.NOT_FOUND.getReasonPhrase(),
                request.getRequestURI(),
                requestId
        );
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(response);
    }
}
