package com.jnb.edox.browseragent;

import com.microsoft.playwright.Browser;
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
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

public final class BrowserRuntime {
    private static final Map<String, String> PORTAL_URLS = Map.of(
            "gst", "https://services.gst.gov.in/services/login",
            "traces", "https://traces.tdscpc.gov.in/auth/login/loginScreen",
            "income_tax", "https://eportal.incometax.gov.in/iec/foservices/#/login"
    );

    private final AgentConfig config;

    public BrowserRuntime(AgentConfig config) {
        this.config = config;
    }

    public Map<String, Object> runPortalSmoke(Map<String, Object> job) throws IOException {
        String module = firstText(job.get("module")).toLowerCase(Locale.ROOT).replace("-", "_");
        String action = firstText(job.get("action"));
        String portalUrl = PORTAL_URLS.get(module);
        if (portalUrl == null) {
            throw new BrowserRuntimeException("UNKNOWN_MODULE", "No Java browser runtime module registered for '" + module + "'.", Map.of("module", module));
        }
        if (!action.equals("smoke_open_portal") && !action.equals("open_login")) {
            throw new BrowserRuntimeException("ADAPTER_NOT_WIRED", module + " action '" + action + "' has not been migrated to the Java browser agent yet.", Map.of("module", module, "action", action));
        }
        return openPortal(module, action, portalUrl, job);
    }

    public Map<String, Object> selfTest() throws IOException {
        return openPortal("self_test", "open_local_page", "data:text/html,<title>Edox Java Browser Agent</title><h1>Edox Java Browser Agent</h1>", Map.of());
    }

    private Map<String, Object> openPortal(String module, String action, String url, Map<String, Object> job) throws IOException {
        Files.createDirectories(AgentPaths.screenshotsDir());
        Files.createDirectories(config.downloadDir());
        long started = System.currentTimeMillis();
        boolean headless = jobBoolean(job, "headless", config.defaultHeadless());
        Path screenshot = screenshotPath(module, action);

        try (Playwright playwright = Playwright.create()) {
            BrowserType.LaunchOptions launch = new BrowserType.LaunchOptions()
                    .setHeadless(headless)
                    .setDownloadsPath(config.downloadDir());
            String channel = AgentConfig.clean(config.browserChannel());
            if (!channel.isBlank() && !"chromium".equalsIgnoreCase(channel)) {
                launch.setChannel(channel);
            }
            Browser browser = playwright.chromium().launch(launch);
            try (BrowserContext context = browser.newContext(new Browser.NewContextOptions()
                    .setAcceptDownloads(true))) {
                Page page = context.newPage();
                page.navigate(url, new Page.NavigateOptions()
                        .setWaitUntil(WaitUntilState.DOMCONTENTLOADED)
                        .setTimeout(timeoutMillis(job)));
                page.waitForTimeout(1000);
                page.screenshot(new Page.ScreenshotOptions().setPath(screenshot).setFullPage(true));

                Map<String, Object> result = new LinkedHashMap<>();
                result.put("success", true);
                result.put("module", module);
                result.put("action", action);
                result.put("final_url", page.url());
                result.put("title", safeTitle(page));
                result.put("downloads_dir", config.downloadDir().toString());
                result.put("screenshot_path", screenshot.toString());
                result.put("browser_channel", channel.isBlank() ? "chromium" : channel);
                result.put("headless", headless);
                result.put("duration_ms", System.currentTimeMillis() - started);
                result.put("runtime", "java-playwright");
                return result;
            } finally {
                browser.close();
            }
        } catch (RuntimeException ex) {
            throw new BrowserRuntimeException("BROWSER_RUNTIME_FAILED", ex.getMessage(), Map.of(
                    "module", module,
                    "action", action,
                    "url", url,
                    "screenshot_path", screenshot.toString()
            ), ex);
        }
    }

    private static String safeTitle(Page page) {
        try {
            return page.title();
        } catch (RuntimeException ex) {
            return "";
        }
    }

    private static double timeoutMillis(Map<String, Object> job) {
        Object value = job.get("timeout_ms");
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        try {
            return Double.parseDouble(firstText(value));
        } catch (NumberFormatException ex) {
            return 60000;
        }
    }

    private static boolean jobBoolean(Map<String, Object> job, String key, boolean fallback) {
        Object value = job.get(key);
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = firstText(value).toLowerCase(Locale.ROOT);
        if (text.isBlank()) {
            return fallback;
        }
        return text.equals("1") || text.equals("true") || text.equals("yes") || text.equals("y");
    }

    private static Path screenshotPath(String module, String action) {
        String stamp = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss-SSS").format(OffsetDateTime.now());
        return AgentPaths.screenshotsDir().resolve(safePart(module) + "-" + safePart(action) + "-" + stamp + ".png");
    }

    private static String safePart(String value) {
        String cleaned = firstText(value).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_.-]+", "-");
        return cleaned.isBlank() ? "browser" : cleaned;
    }

    private static String firstText(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }
}
