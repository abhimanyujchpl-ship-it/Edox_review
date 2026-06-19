package com.jnb.edox.context;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/java-backend")
public class RequestContextController {

    @GetMapping("/request-context")
    public RequestContext requestContext() {
        return RequestContextHolder.current();
    }
}
