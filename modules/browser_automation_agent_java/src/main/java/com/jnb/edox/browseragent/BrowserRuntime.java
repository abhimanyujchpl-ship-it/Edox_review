package com.jnb.edox.browseragent;

import com.microsoft.playwright.BrowserContext;
import com.microsoft.playwright.BrowserType;
import com.microsoft.playwright.Page;
import com.microsoft.playwright.Playwright;
import com.microsoft.playwright.options.WaitUntilState;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public final class BrowserRuntime {
    private static final Map<String, PortalDefinition> PORTALS = Map.of(
            "gst", new PortalDefinition("gst", "gst-open-login-2026-05-26", WaitUntilState.DOMCONTENTLOADED, List.of(
                    "https://services.gst.gov.in/services/login"
            )),
            "traces", new PortalDefinition("traces", "traces-open-login-2026-05-26", WaitUntilState.DOMCONTENTLOADED, List.of(
                    "https://traces.tdscpc.gov.in/auth/login/loginScreen"
            )),
            "income_tax", new PortalDefinition("income_tax", "income-tax-open-login-2026-05-26", WaitUntilState.COMMIT, List.of(
                    "https://eportal.incometax.gov.in/iec/foservices/#/login",
                    "https://www.incometax.gov.in/iec/foportal/"
            ))
    );

    private final AgentConfig config;

    public BrowserRuntime(AgentConfig config) {
        this.config = config;
    }

    public Map<String, Object> runPortalSmoke(Map<String, Object> job) throws IOException {
        String module = firstText(job.get("module")).toLowerCase(Locale.ROOT).replace("-", "_");
        String action = firstText(job.get("action"));
        PortalDefinition portal = PORTALS.get(module);
        if (portal == null) {
            throw new BrowserRuntimeException("UNKNOWN_MODULE", "No Java browser runtime module registered for '" + module + "'.", Map.of("module", module));
        }
        if (!action.equals("smoke_open_portal") && !action.equals("open_login")) {
            throw new BrowserRuntimeException("ADAPTER_NOT_WIRED", module + " action '" + action + "' has not been migrated to the Java browser agent yet.", Map.of("module", module, "action", action));
        }
        return openPortal(portal, action, job);
    }

    public Map<String, Object> selfTest() throws IOException {
        return openPortal(new PortalDefinition("self_test", "self-test", WaitUntilState.DOMCONTENTLOADED, List.of(
                "data:text/html,<title>Edox Java Browser Agent</title><h1>Edox Java Browser Agent</h1>"
        )), "open_local_page", Map.of("id", "self-test-" + System.currentTimeMillis()));
    }

    private Map<String, Object> openPortal(PortalDefinition portal, String action, Map<String, Object> job) throws IOException {
        Files.createDirectories(AgentPaths.screenshotsDir());
        long started = System.currentTimeMillis();
        boolean headless = jobBoolean(job, "headless", config.defaultHeadless());
        double timeout = timeoutMillis(job);
        String jobId = safePart(firstText(job.get("id"), portal.moduleKey() + "-" + System.currentTimeMillis()));
        Path runDir = AgentPaths.runDir(jobId);
        Path profileDir = runDir.resolve("profile");
        Path downloadsDir = runDir.resolve("downloads");
        Path screenshotsDir = runDir.resolve("screenshots");
        Files.createDirectories(profileDir);
        Files.createDirectories(downloadsDir);
        Files.createDirectories(screenshotsDir);

        List<String> attemptedUrls = new ArrayList<>();
        PageRef pageRef = new PageRef();

        try (Playwright playwright = Playwright.create()) {
            BrowserType.LaunchPersistentContextOptions launch = new BrowserType.LaunchPersistentContextOptions()
                    .setHeadless(headless)
                    .setAcceptDownloads(true)
                    .setDownloadsPath(downloadsDir)
                    .setIgnoreHTTPSErrors(true)
                    .setViewportSize(1366, 768)
                    .setArgs(List.of("--disable-blink-features=AutomationControlled", "--disable-dev-shm-usage"));
            String channel = AgentConfig.clean(config.browserChannel());
            if (!channel.isBlank() && !"chromium".equalsIgnoreCase(channel)) {
                launch.setChannel(channel);
            }
            try (BrowserContext context = playwright.chromium().launchPersistentContext(profileDir, launch)) {
                context.setDefaultTimeout(timeout);
                context.setDefaultNavigationTimeout(timeout);
                pageRef.page = activePage(context, null);
                NavigationResult navigation = navigateWithFallback(context, pageRef, portal, attemptedUrls, timeout);
                Page page = navigation.page();
                page.waitForTimeout(settleMillis(job));

                Path screenshot = screenshotPath(screenshotsDir, portal.moduleKey(), action);
                page.screenshot(new Page.ScreenshotOptions().setPath(screenshot).setFullPage(true));

                Map<String, Object> result = new LinkedHashMap<>();
                result.put("success", true);
                result.put("module", portal.moduleKey());
                result.put("action", action);
                result.put("final_url", page.url());
                result.put("title", safeTitle(page));
                result.put("downloads_dir", downloadsDir.toString());
                result.put("screenshot_path", screenshot.toString());
                result.put("browser_channel", channel.isBlank() ? "chromium" : channel);
                result.put("headless", headless);
                result.put("duration_ms", System.currentTimeMillis() - started);
                result.put("runtime", "java-playwright");
                result.put("workflow_version", portal.workflowVersion());
                result.put("portal_url", navigation.openedUrl());
                result.put("attempted_urls", attemptedUrls);
                result.put("run_dir", runDir.toString());
                result.put("profile_dir", profileDir.toString());
                return result;
            } catch (RuntimeException ex) {
                String failureScreenshot = captureFailureScreenshot(pageRef.page, screenshotsDir, portal.moduleKey(), action);
                throw new BrowserRuntimeException(errorCode(ex), firstText(ex.getMessage(), ex.toString()), Map.of(
                        "module", portal.moduleKey(),
                        "action", action,
                        "attempted_urls", attemptedUrls,
                        "screenshot_path", failureScreenshot,
                        "run_dir", runDir.toString(),
                        "profile_dir", profileDir.toString(),
                        "final_url", safeUrl(pageRef.page),
                        "error_class", ex.getClass().getName()
                ), ex);
            }
        } catch (BrowserRuntimeException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            String failureScreenshot = captureFailureScreenshot(pageRef.page, screenshotsDir, portal.moduleKey(), action);
            throw new BrowserRuntimeException(errorCode(ex), firstText(ex.getMessage(), ex.toString()), Map.of(
                    "module", portal.moduleKey(),
                    "action", action,
                    "attempted_urls", attemptedUrls,
                    "screenshot_path", failureScreenshot,
                    "run_dir", runDir.toString(),
                    "profile_dir", profileDir.toString(),
                    "final_url", safeUrl(pageRef.page),
                    "error_class", ex.getClass().getName()
            ), ex);
        }
    }

    private static NavigationResult navigateWithFallback(BrowserContext context, PageRef pageRef, PortalDefinition portal, List<String> attemptedUrls, double timeout) {
        RuntimeException lastFailure = null;
        for (String url : portal.urls()) {
            attemptedUrls.add(url);
            try {
                Page page = activePage(context, pageRef.page);
                pageRef.page = page;
                page.navigate(url, new Page.NavigateOptions()
                        .setWaitUntil(portal.waitUntil())
                        .setTimeout(timeout));
                waitForBody(page);
                if (page.isClosed()) {
                    throw new IllegalStateException("Portal page closed after navigation.");
                }
                String finalUrl = safeUrl(page);
                if (finalUrl.startsWith("chrome-error://")) {
                    throw new IllegalStateException("Portal navigation landed on browser error page: " + finalUrl);
                }
                return new NavigationResult(page, url);
            } catch (RuntimeException ex) {
                lastFailure = ex;
                if (context.isClosed()) {
                    break;
                }
                pageRef.page = null;
            }
        }
        throw lastFailure == null ? new IllegalStateException("Portal navigation failed.") : lastFailure;
    }

    private static Page activePage(BrowserContext context, Page preferredPage) {
        if (preferredPage != null && !preferredPage.isClosed()) {
            return preferredPage;
        }
        for (Page candidate : context.pages()) {
            if (!candidate.isClosed()) {
                return candidate;
            }
        }
        return context.newPage();
    }

    private static void waitForBody(Page page) {
        try {
            page.waitForSelector("body", new Page.WaitForSelectorOptions().setTimeout(15000));
        } catch (RuntimeException ignored) {
            // Some government portals render shells slowly; URL/title/screenshot still provide useful smoke diagnostics.
        }
    }

    private static String captureFailureScreenshot(Page page, Path screenshotsDir, String module, String action) {
        if (page == null || page.isClosed()) {
            return "";
        }
        try {
            Files.createDirectories(screenshotsDir);
            Path screenshot = screenshotPath(screenshotsDir, module, action + "-failed");
            page.screenshot(new Page.ScreenshotOptions().setPath(screenshot).setFullPage(true));
            return screenshot.toString();
        } catch (RuntimeException | IOException ignored) {
            return "";
        }
    }

    private static String safeUrl(Page page) {
        if (page == null || page.isClosed()) {
            return "";
        }
        try {
            return firstText(page.url());
        } catch (RuntimeException ex) {
            return "";
        }
    }

    private static String errorCode(RuntimeException ex) {
        String text = firstText(ex.getMessage(), ex.toString()).toLowerCase(Locale.ROOT);
        if (text.contains("chrome-error://") || text.contains("err_name_not_resolved") || text.contains("err_connection") || text.contains("err_timed_out")) {
            return "PORTAL_NETWORK_UNAVAILABLE";
        }
        return "BROWSER_RUNTIME_FAILED";
    }

    private static String safeTitle(Page page) {
        try {
            return page.title();
        } catch (RuntimeException ex) {
            return "";
        }
    }

    private static double timeoutMillis(Map<String, Object> job) {
        Object value = jobValue(job, "timeout_ms");
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        try {
            return Double.parseDouble(firstText(value));
        } catch (NumberFormatException ex) {
            return 60000;
        }
    }

    private static double settleMillis(Map<String, Object> job) {
        Object value = jobValue(job, "settle_ms");
        if (value instanceof Number number) {
            return Math.max(0, number.doubleValue());
        }
        try {
            return Math.max(0, Double.parseDouble(firstText(value)));
        } catch (NumberFormatException ex) {
            return 1000;
        }
    }

    private static boolean jobBoolean(Map<String, Object> job, String key, boolean fallback) {
        Object value = jobValue(job, key);
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = firstText(value).toLowerCase(Locale.ROOT);
        if (text.isBlank()) {
            return fallback;
        }
        return text.equals("1") || text.equals("true") || text.equals("yes") || text.equals("y");
    }

    private static Object jobValue(Map<String, Object> job, String key) {
        Object direct = job.get(key);
        if (direct != null) {
            return direct;
        }
        Object payload = job.get("payload");
        if (payload instanceof Map<?, ?> map) {
            return map.get(key);
        }
        return null;
    }

    private static Path screenshotPath(Path screenshotsDir, String module, String action) {
        String stamp = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss-SSS").format(OffsetDateTime.now());
        return screenshotsDir.resolve(safePart(module) + "-" + safePart(action) + "-" + stamp + ".png");
    }

    private static String safePart(String value) {
        String cleaned = firstText(value).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_.-]+", "-");
        return cleaned.isBlank() ? "browser" : cleaned;
    }

    private static String firstText(Object... values) {
        for (Object value : values) {
            String text = value == null ? "" : String.valueOf(value).trim();
            if (!text.isBlank()) {
                return text;
            }
        }
        return "";
    }

    private record PortalDefinition(String moduleKey, String workflowVersion, WaitUntilState waitUntil, List<String> urls) {
    }

    private record NavigationResult(Page page, String openedUrl) {
    }

    private static final class PageRef {
        private Page page;
    }
}
