package com.jnb.edox.context;

public final class RequestContextHolder {

    private static final ThreadLocal<RequestContext> CURRENT = new ThreadLocal<>();

    private RequestContextHolder() {
    }

    public static void set(RequestContext context) {
        CURRENT.set(context);
    }

    public static RequestContext current() {
        RequestContext context = CURRENT.get();
        if (context == null) {
            return new RequestContext(null, null, null, null, null, null, null, null, null);
        }
        return context;
    }

    public static String currentRequestId() {
        return current().requestId();
    }

    public static void clear() {
        CURRENT.remove();
    }
}
