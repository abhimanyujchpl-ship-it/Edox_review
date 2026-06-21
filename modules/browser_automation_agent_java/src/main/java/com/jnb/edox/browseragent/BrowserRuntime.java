package com.jnb.edox.browseragent;

import com.microsoft.playwright.BrowserContext;
import com.microsoft.playwright.BrowserType;
import com.microsoft.playwright.Download;
import com.microsoft.playwright.Locator;
import com.microsoft.playwright.Page;
import com.microsoft.playwright.Playwright;
import com.microsoft.playwright.options.WaitUntilState;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

public final class BrowserRuntime {
    private static final Set<String> SUPPORTED_ACTIONS = Set.of(
            "smoke_open_portal",
            "open_login",
            "prepare_login",
            "login_wait",
            "download_wait",
            "gst_returns_dashboard",
            "gst_ims_download_wait",
            "traces_requested_downloads",
            "traces_download_wait",
            "income_tax_form26as",
            "income_tax_form26as_download_wait"
    );
    private static final Set<String> CREDENTIAL_AWARE_ACTIONS = Set.of(
            "prepare_login",
            "login_wait",
            "download_wait",
            "gst_returns_dashboard",
            "gst_ims_download_wait",
            "traces_requested_downloads",
            "traces_download_wait",
            "income_tax_form26as",
            "income_tax_form26as_download_wait"
    );
    private static final Set<String> GST_POST_LOGIN_ACTIONS = Set.of("gst_returns_dashboard", "gst_ims_download_wait");
    private static final Set<String> TRACES_POST_LOGIN_ACTIONS = Set.of("traces_requested_downloads", "traces_download_wait");
    private static final Set<String> INCOME_TAX_POST_LOGIN_ACTIONS = Set.of("income_tax_form26as", "income_tax_form26as_download_wait");
    private static final String GST_SERVICES_DASHBOARD_URL = "https://services.gst.gov.in/services/auth/dashboard";
    private static final String GST_SERVICES_FOWELCOME_URL = "https://services.gst.gov.in/services/auth/fowelcome";
    private static final String GST_RETURNS_DASHBOARD_URL = "https://return.gst.gov.in/returns/auth/dashboard";
    private static final String GST_RETURNS_MANAGER_URL = "https://return.gst.gov.in/returns/auth/managertnprofile";
    private static final String GST_IMS_DASHBOARD_URL = "https://return.gst.gov.in/imsweb/auth/imsDashboard";
    private static final String GST_IMS_OFFLINE_DOWNLOAD_URL = "https://return.gst.gov.in/imsweb/auth/imsoffline/download";
    private static final String TRACES_DEDUCTOR_DASHBOARD_URL = "https://traces.tdscpc.gov.in/app/ded/dashboard.xhtml";
    private static final String TRACES_DEDUCTOR_REQUESTED_DOWNLOADS_URL = "https://traces.tdscpc.gov.in/app/ded/filedownload.xhtml";
    private static final String TRACES_TAXPAYER_REQUESTED_DOWNLOADS_URL = "https://traces.tdscpc.gov.in/app/tap/tpfiledwnld.xhtml";
    private static final List<String> INCOME_TAX_FORM26AS_URLS = List.of(
            "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/e-file/income-tax-returns/view-form-26as",
            "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/e-file/view-form-26as",
            "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/viewForm26AS",
            "https://eportal.incometax.gov.in/iec/foservices/#/dashboard/form26as",
            "https://traces61services.tdscpc.gov.in/serv/tapn/view26ASThrdPrty.xhtml"
    );
    private static final List<String> GST_IMS_AVAILABLE_DOWNLOAD_SELECTORS = List.of(
            "a:has-text(\"Click here to download file\")",
            "a:has-text(\"Download File\")",
            "a[href*=\"download\" i]",
            "button:has-text(\"Download File\")",
            "input[type=\"button\"][value*=\"Download\" i]",
            "input[type=\"submit\"][value*=\"Download\" i]"
    );
    private static final List<String> GST_IMS_GENERATE_JSON_SELECTORS = List.of(
            "button:has-text(\"Generate JSON\")",
            "a:has-text(\"Generate JSON\")",
            "button:has-text(\"Generate\")",
            "a:has-text(\"Generate\")",
            "input[type=\"button\"][value*=\"Generate\" i]",
            "input[type=\"submit\"][value*=\"Generate\" i]"
    );
    private static final List<String> TRACES_REQUEST_NUMBER_SELECTORS = List.of("#reqNo", "#requestno", "#requestNo", "input[name*=\"req\" i]");
    private static final List<String> TRACES_REQUEST_SEARCH_SELECTORS = List.of("#getListByReqId", "#btnsearch", "input[type=\"button\"][value*=\"Go\" i]", "button:has-text(\"Go\")", "button:has-text(\"Search\")");
    private static final List<String> TRACES_REQUEST_ROW_SELECTORS = List.of("tr.jqgrow", "#reqList tr", "#requestTable tr", "table tbody tr");
    private static final List<String> TRACES_DOWNLOAD_BUTTON_SELECTORS = List.of("#downloadhttp", "input[type=\"button\"][value*=\"Download\" i]", "button:has-text(\"Download\")", "a:has-text(\"Download\")");
    private static final List<String> FORM26AS_ASSESSMENT_YEAR_SELECTORS = List.of("#AssessmentYearDropDown", "select[name*=\"Assessment\" i]", "select[id*=\"Assessment\" i]");
    private static final List<String> FORM26AS_VIEW_AS_SELECTORS = List.of("#viewType", "select[name*=\"view\" i]", "select[id*=\"view\" i]");
    private static final List<String> FORM26AS_VIEW_DOWNLOAD_SELECTORS = List.of("#btnSubmit", "input[value*=\"View / Download\" i]", "button:has-text(\"View / Download\")", "a:has-text(\"View / Download\")");
    private static final List<String> FORM26AS_DOWNLOAD_SELECTORS = List.of("#pdfBtn", "button:has-text(\"Export as PDF\")", "button:has-text(\"Download\")", "a:has-text(\"Download\")", "input[type=\"button\"][value*=\"Download\" i]");
    private static final Map<String, PortalDefinition> PORTALS = Map.of(
            "gst", new PortalDefinition("gst", "gst-open-login-2026-05-26", WaitUntilState.DOMCONTENTLOADED, List.of(
                    "https://services.gst.gov.in/services/login"
            ), new LoginSelectors(
                    List.of("#username", "input[name='username']", "input[id*='user' i]", "input[placeholder*='user' i]"),
                    List.of("#user_pass", "input[name='user_pass']", "input[type='password']", "input[id*='pass' i]"),
                    List.of("input[name*='captcha' i]", "input[id*='captcha' i]", "img[src*='captcha' i]", "[class*='captcha' i]"),
                    List.of("button[type='submit']", "input[type='submit']", "button:has-text('Login')", "input[value*='Login' i]")
            )),
            "traces", new PortalDefinition("traces", "traces-open-login-2026-05-26", WaitUntilState.DOMCONTENTLOADED, List.of(
                    "https://traces.tdscpc.gov.in/auth/login/loginScreen"
            ), new LoginSelectors(
                    List.of("#userId", "#username", "#j_username", "input[name*='user' i]", "input[id*='user' i]", "input[placeholder*='User' i]", "input[placeholder*='TAN' i]"),
                    List.of("#password", "#j_password", "input[type='password']", "input[name*='pass' i]", "input[id*='pass' i]"),
                    List.of("input[name*='captcha' i]", "input[id*='captcha' i]", "img[src*='captcha' i]", "[class*='captcha' i]"),
                    List.of("button[type='submit']", "input[type='submit']", "button:has-text('Login')", "input[value*='Login' i]")
            )),
            "income_tax", new PortalDefinition("income_tax", "income-tax-open-login-2026-05-26", WaitUntilState.COMMIT, List.of(
                    "https://eportal.incometax.gov.in/iec/foservices/#/login",
                    "https://www.incometax.gov.in/iec/foportal/"
            ), new LoginSelectors(
                    List.of("input[id*='panAdhaarUserId' i]", "input[name='panAdhaarUserId']", "input[name*='userId' i]", "input[formcontrolname*='user' i]", "input[placeholder='PAN/ Aadhaar/ Other User ID']", "input[placeholder*='Other User ID' i]", "input[placeholder*='User ID' i]", "input[placeholder*='PAN' i]", "input[aria-label*='User ID' i]", "input[aria-label*='PAN' i]"),
                    List.of("input[name='loginPasswordField']", "input[name='password']", "input[type='password']", "input[placeholder*='Password' i]", "input[aria-label*='Password' i]"),
                    List.of("input[name*='captcha' i]", "input[id*='captcha' i]", "img[src*='captcha' i]", "[aria-description*='captcha' i]", "[aria-label*='captcha' i]", "flt-semantics[aria-description*='captcha' i]"),
                    List.of("button[type='submit']", "input[type='submit']", "button:has-text('Continue')", "button:has-text('Login')", "input[value*='Login' i]")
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
        if (!SUPPORTED_ACTIONS.contains(action)) {
            throw new BrowserRuntimeException("ADAPTER_NOT_WIRED", module + " action '" + action + "' has not been migrated to the Java browser agent yet.", Map.of("module", module, "action", action));
        }
        return openPortal(portal, action, job);
    }

    public Map<String, Object> selfTest() throws IOException {
        return openPortal(new PortalDefinition("self_test", "self-test", WaitUntilState.DOMCONTENTLOADED, List.of(
                "data:text/html,<title>Edox Java Browser Agent</title><h1>Edox Java Browser Agent</h1>"
        ), new LoginSelectors(List.of(), List.of(), List.of(), List.of())), "open_local_page", Map.of("id", "self-test-" + System.currentTimeMillis()));
    }

    public Map<String, Object> gstImsSelfTest() throws IOException {
        long started = System.currentTimeMillis();
        String jobId = "gst-ims-self-test-" + System.currentTimeMillis();
        Path runDir = AgentPaths.runDir(jobId);
        Path profileDir = runDir.resolve("profile");
        Path downloadsDir = runDir.resolve("downloads");
        Path screenshotsDir = runDir.resolve("screenshots");
        Files.createDirectories(profileDir);
        Files.createDirectories(downloadsDir);
        Files.createDirectories(screenshotsDir);

        List<Map<String, Object>> downloadsBefore = listDownloadFiles(downloadsDir);
        try (Playwright playwright = Playwright.create()) {
            BrowserType.LaunchPersistentContextOptions launch = new BrowserType.LaunchPersistentContextOptions()
                    .setHeadless(config.defaultHeadless())
                    .setAcceptDownloads(true)
                    .setDownloadsPath(downloadsDir)
                    .setIgnoreHTTPSErrors(true)
                    .setViewportSize(1200, 800)
                    .setArgs(List.of("--disable-dev-shm-usage"));
            String channel = AgentConfig.clean(config.browserChannel());
            if (!channel.isBlank() && !"chromium".equalsIgnoreCase(channel)) {
                launch.setChannel(channel);
            }
            try (BrowserContext context = playwright.chromium().launchPersistentContext(profileDir, launch)) {
                context.setDefaultTimeout(5000);
                context.setDefaultNavigationTimeout(5000);
                Page page = activePage(context, null);

                page.setContent(gstImsAvailableDownloadFixtureHtml());
                Map<String, Object> availableResult = triggerGstImsOfflineDownload(page, Map.of(
                        "download_mode", "download_available",
                        "manual_download_wait_ms", 3000,
                        "ims_auto_click", true
                ), downloadsDir, 5000);
                Path availableScreenshot = screenshotPath(screenshotsDir, "gst-ims-self-test", "available-download");
                page.screenshot(new Page.ScreenshotOptions().setPath(availableScreenshot).setFullPage(true));

                page.setContent(gstImsGenerateDownloadFixtureHtml());
                Map<String, Object> generateResult = triggerGstImsOfflineDownload(page, Map.of(
                        "download_mode", "generate_latest",
                        "manual_download_wait_ms", 3000,
                        "ims_auto_click", true
                ), downloadsDir, 5000);
                Path generateScreenshot = screenshotPath(screenshotsDir, "gst-ims-self-test", "generate-download");
                page.screenshot(new Page.ScreenshotOptions().setPath(generateScreenshot).setFullPage(true));

                List<Map<String, Object>> downloadsAfter = listDownloadFiles(downloadsDir);
                List<Map<String, Object>> newDownloads = newDownloadFiles(downloadsBefore, downloadsAfter);
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("success", true);
                result.put("module", "gst");
                result.put("action", "gst_ims_self_test");
                result.put("runtime", "java-playwright");
                result.put("browser_channel", channel.isBlank() ? "chromium" : channel);
                result.put("headless", config.defaultHeadless());
                result.put("duration_ms", System.currentTimeMillis() - started);
                result.put("run_dir", runDir.toString());
                result.put("profile_dir", profileDir.toString());
                result.put("downloads_dir", downloadsDir.toString());
                result.put("available_screenshot_path", availableScreenshot.toString());
                result.put("generate_screenshot_path", generateScreenshot.toString());
                result.put("available_download_result", availableResult);
                result.put("generate_download_result", generateResult);
                result.put("downloaded_files", newDownloads);
                result.put("download_file_count", newDownloads.size());
                result.put("self_test_scope", "local_fixture_no_portal_credentials");
                return result;
            }
        }
    }

    public Map<String, Object> tracesDownloadSelfTest() throws IOException {
        long started = System.currentTimeMillis();
        String jobId = "traces-download-self-test-" + System.currentTimeMillis();
        Path runDir = AgentPaths.runDir(jobId);
        Path profileDir = runDir.resolve("profile");
        Path downloadsDir = runDir.resolve("downloads");
        Path screenshotsDir = runDir.resolve("screenshots");
        Files.createDirectories(profileDir);
        Files.createDirectories(downloadsDir);
        Files.createDirectories(screenshotsDir);

        List<Map<String, Object>> downloadsBefore = listDownloadFiles(downloadsDir);
        try (Playwright playwright = Playwright.create()) {
            BrowserType.LaunchPersistentContextOptions launch = new BrowserType.LaunchPersistentContextOptions()
                    .setHeadless(config.defaultHeadless())
                    .setAcceptDownloads(true)
                    .setDownloadsPath(downloadsDir)
                    .setIgnoreHTTPSErrors(true)
                    .setViewportSize(1200, 800)
                    .setArgs(List.of("--disable-dev-shm-usage"));
            String channel = AgentConfig.clean(config.browserChannel());
            if (!channel.isBlank() && !"chromium".equalsIgnoreCase(channel)) {
                launch.setChannel(channel);
            }
            try (BrowserContext context = playwright.chromium().launchPersistentContext(profileDir, launch)) {
                context.setDefaultTimeout(5000);
                context.setDefaultNavigationTimeout(5000);
                Page page = activePage(context, null);

                page.setContent(tracesRequestedDownloadFixtureHtml());
                Map<String, Object> downloadResult = triggerTracesRequestedDownload(page, Map.of(
                        "request_number", "REQ123456",
                        "manual_download_wait_ms", 3000,
                        "traces_auto_click", true
                ), downloadsDir, 5000);
                Path screenshot = screenshotPath(screenshotsDir, "traces-download-self-test", "requested-download");
                page.screenshot(new Page.ScreenshotOptions().setPath(screenshot).setFullPage(true));

                List<Map<String, Object>> downloadsAfter = listDownloadFiles(downloadsDir);
                List<Map<String, Object>> newDownloads = newDownloadFiles(downloadsBefore, downloadsAfter);
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("success", true);
                result.put("module", "traces");
                result.put("action", "traces_download_self_test");
                result.put("runtime", "java-playwright");
                result.put("browser_channel", channel.isBlank() ? "chromium" : channel);
                result.put("headless", config.defaultHeadless());
                result.put("duration_ms", System.currentTimeMillis() - started);
                result.put("run_dir", runDir.toString());
                result.put("profile_dir", profileDir.toString());
                result.put("downloads_dir", downloadsDir.toString());
                result.put("screenshot_path", screenshot.toString());
                result.put("download_result", downloadResult);
                result.put("downloaded_files", newDownloads);
                result.put("download_file_count", newDownloads.size());
                result.put("self_test_scope", "local_fixture_no_portal_credentials");
                return result;
            }
        }
    }

    public Map<String, Object> incomeTaxForm26asSelfTest() throws IOException {
        long started = System.currentTimeMillis();
        String jobId = "income-tax-26as-self-test-" + System.currentTimeMillis();
        Path runDir = AgentPaths.runDir(jobId);
        Path profileDir = runDir.resolve("profile");
        Path downloadsDir = runDir.resolve("downloads");
        Path screenshotsDir = runDir.resolve("screenshots");
        Files.createDirectories(profileDir);
        Files.createDirectories(downloadsDir);
        Files.createDirectories(screenshotsDir);

        List<Map<String, Object>> downloadsBefore = listDownloadFiles(downloadsDir);
        try (Playwright playwright = Playwright.create()) {
            BrowserType.LaunchPersistentContextOptions launch = new BrowserType.LaunchPersistentContextOptions()
                    .setHeadless(config.defaultHeadless())
                    .setAcceptDownloads(true)
                    .setDownloadsPath(downloadsDir)
                    .setIgnoreHTTPSErrors(true)
                    .setViewportSize(1200, 800)
                    .setArgs(List.of("--disable-dev-shm-usage"));
            String channel = AgentConfig.clean(config.browserChannel());
            if (!channel.isBlank() && !"chromium".equalsIgnoreCase(channel)) {
                launch.setChannel(channel);
            }
            try (BrowserContext context = playwright.chromium().launchPersistentContext(profileDir, launch)) {
                context.setDefaultTimeout(5000);
                context.setDefaultNavigationTimeout(5000);
                Page page = activePage(context, null);

                page.setContent(incomeTaxForm26asFixtureHtml());
                Map<String, Object> downloadResult = triggerIncomeTaxForm26asDownload(page, Map.of(
                        "assessment_year", "2025-26",
                        "view_as", "PDF",
                        "manual_download_wait_ms", 3000,
                        "income_tax_auto_click", true
                ), downloadsDir, 5000);
                Path screenshot = screenshotPath(screenshotsDir, "income-tax-26as-self-test", "form26as-download");
                page.screenshot(new Page.ScreenshotOptions().setPath(screenshot).setFullPage(true));

                List<Map<String, Object>> downloadsAfter = listDownloadFiles(downloadsDir);
                List<Map<String, Object>> newDownloads = newDownloadFiles(downloadsBefore, downloadsAfter);
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("success", true);
                result.put("module", "income_tax");
                result.put("action", "income_tax_26as_self_test");
                result.put("runtime", "java-playwright");
                result.put("browser_channel", channel.isBlank() ? "chromium" : channel);
                result.put("headless", config.defaultHeadless());
                result.put("duration_ms", System.currentTimeMillis() - started);
                result.put("run_dir", runDir.toString());
                result.put("profile_dir", profileDir.toString());
                result.put("downloads_dir", downloadsDir.toString());
                result.put("screenshot_path", screenshot.toString());
                result.put("download_result", downloadResult);
                result.put("downloaded_files", newDownloads);
                result.put("download_file_count", newDownloads.size());
                result.put("self_test_scope", "local_fixture_no_portal_credentials");
                return result;
            }
        }
    }

    private Map<String, Object> openPortal(PortalDefinition portal, String action, Map<String, Object> job) throws IOException {
        Files.createDirectories(AgentPaths.screenshotsDir());
        long started = System.currentTimeMillis();
        boolean headless = jobBoolean(job, "headless", config.defaultHeadless());
        double timeout = timeoutMillis(job);
        String jobId = safePart(firstText(job.get("id"), portal.moduleKey() + "-" + System.currentTimeMillis()));
        Path runDir = AgentPaths.runDir(jobId);
        String profileKey = profileKey(portal, action, job);
        boolean persistentProfile = CREDENTIAL_AWARE_ACTIONS.contains(action);
        Path profileDir = persistentProfile
                ? AgentPaths.rootDir().resolve("portal-profiles").resolve(profileKey)
                : runDir.resolve("profile");
        Path downloadsDir = runDir.resolve("downloads");
        Path screenshotsDir = runDir.resolve("screenshots");
        Files.createDirectories(profileDir);
        Files.createDirectories(downloadsDir);
        Files.createDirectories(screenshotsDir);

        List<String> attemptedUrls = new ArrayList<>();
        List<Map<String, Object>> downloadsBefore = listDownloadFiles(downloadsDir);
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

                Map<String, Object> prefill = Map.of();
                long manualWaitMs = 0L;
                Map<String, Object> gstNavigation = Map.of();
                Map<String, Object> tracesNavigation = Map.of();
                Map<String, Object> incomeTaxNavigation = Map.of();
                if ("prepare_login".equals(action) || "login_wait".equals(action) || GST_POST_LOGIN_ACTIONS.contains(action) || TRACES_POST_LOGIN_ACTIONS.contains(action) || INCOME_TAX_POST_LOGIN_ACTIONS.contains(action)) {
                    prefill = prefillCredentials(page, portal, job);
                    long loginWaitMs = loginWaitMillis(job, 45000L);
                    if (shouldWaitForManualLogin(page, portal) && loginWaitMs > 0) {
                        page.waitForTimeout(loginWaitMs);
                        manualWaitMs += loginWaitMs;
                    }
                }
                if (GST_POST_LOGIN_ACTIONS.contains(action)) {
                    gstNavigation = navigateGstPostLogin(page, action, job, attemptedUrls, timeout, downloadsDir);
                    long downloadWaitMs = "gst_ims_download_wait".equals(action) ? downloadWaitMillis(job, 60000L) : downloadWaitMillis(job, 15000L);
                    if (downloadWaitMs > 0) {
                        page.waitForTimeout(downloadWaitMs);
                        manualWaitMs += downloadWaitMs;
                    }
                } else if (TRACES_POST_LOGIN_ACTIONS.contains(action)) {
                    tracesNavigation = navigateTracesPostLogin(page, action, job, attemptedUrls, timeout, downloadsDir);
                    long downloadWaitMs = "traces_download_wait".equals(action) ? downloadWaitMillis(job, 60000L) : downloadWaitMillis(job, 15000L);
                    if (downloadWaitMs > 0) {
                        page.waitForTimeout(downloadWaitMs);
                        manualWaitMs += downloadWaitMs;
                    }
                } else if (INCOME_TAX_POST_LOGIN_ACTIONS.contains(action)) {
                    incomeTaxNavigation = navigateIncomeTaxPostLogin(page, action, job, attemptedUrls, timeout, downloadsDir);
                    long downloadWaitMs = "income_tax_form26as_download_wait".equals(action) ? downloadWaitMillis(job, 60000L) : downloadWaitMillis(job, 15000L);
                    if (downloadWaitMs > 0) {
                        page.waitForTimeout(downloadWaitMs);
                        manualWaitMs += downloadWaitMs;
                    }
                } else if ("download_wait".equals(action)) {
                    long downloadWaitMs = downloadWaitMillis(job, 60000L);
                    if (downloadWaitMs > 0) {
                        page.waitForTimeout(downloadWaitMs);
                        manualWaitMs += downloadWaitMs;
                    }
                }

                Path screenshot = screenshotPath(screenshotsDir, portal.moduleKey(), action);
                page.screenshot(new Page.ScreenshotOptions().setPath(screenshot).setFullPage(true));
                List<Map<String, Object>> downloadsAfter = listDownloadFiles(downloadsDir);
                List<Map<String, Object>> newDownloads = newDownloadFiles(downloadsBefore, downloadsAfter);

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
                result.put("profile_key", profileKey);
                result.put("profile_mode", persistentProfile ? "persistent_session" : "per_job");
                result.put("portal_state", portalState(page, portal));
                result.put("downloaded_files", newDownloads);
                result.put("download_file_count", newDownloads.size());
                if (!gstNavigation.isEmpty()) {
                    result.put("gst_navigation", gstNavigation);
                }
                if (!tracesNavigation.isEmpty()) {
                    result.put("traces_navigation", tracesNavigation);
                }
                if (!incomeTaxNavigation.isEmpty()) {
                    result.put("income_tax_navigation", incomeTaxNavigation);
                }
                if (CREDENTIAL_AWARE_ACTIONS.contains(action)) {
                    result.put("manual_step_required", true);
                    result.put("manual_step", manualStep(action, portal.moduleKey()));
                    result.put("manual_wait_ms", manualWaitMs);
                    result.put("prefill", prefill);
                    result.put("sensitive_values_redacted", true);
                }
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

    private static Map<String, Object> prefillCredentials(Page page, PortalDefinition portal, Map<String, Object> job) {
        String username = usernameFor(portal.moduleKey(), job);
        String password = passwordFor(job);
        FillOutcome usernameOutcome = fillFirst(page, portal.loginSelectors().usernameSelectors(), username);
        FillOutcome passwordOutcome = fillFirst(page, portal.loginSelectors().passwordSelectors(), password);

        List<String> providedFields = new ArrayList<>();
        List<String> filledFields = new ArrayList<>();
        List<String> missingPayloadFields = new ArrayList<>();
        List<String> missingSelectorFields = new ArrayList<>();

        collectPrefillState("username", usernameOutcome, providedFields, filledFields, missingPayloadFields, missingSelectorFields);
        collectPrefillState("password", passwordOutcome, providedFields, filledFields, missingPayloadFields, missingSelectorFields);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("provided_fields", providedFields);
        result.put("filled_fields", filledFields);
        result.put("missing_payload_fields", missingPayloadFields);
        result.put("missing_selector_fields", missingSelectorFields);
        result.put("username_filled", usernameOutcome.filled());
        result.put("password_filled", passwordOutcome.filled());
        result.put("sensitive_values_redacted", true);
        return result;
    }

    private static void collectPrefillState(
            String field,
            FillOutcome outcome,
            List<String> providedFields,
            List<String> filledFields,
            List<String> missingPayloadFields,
            List<String> missingSelectorFields
    ) {
        if (!outcome.provided()) {
            missingPayloadFields.add(field);
            return;
        }
        providedFields.add(field);
        if (outcome.filled()) {
            filledFields.add(field);
        } else {
            missingSelectorFields.add(field);
        }
    }

    private static FillOutcome fillFirst(Page page, List<String> selectors, String value) {
        if (firstText(value).isBlank()) {
            return new FillOutcome(false, false, "", "missing_value");
        }
        RuntimeException lastFailure = null;
        for (String selector : selectors) {
            try {
                Locator locator = page.locator(selector);
                int count = Math.min(locator.count(), 8);
                for (int index = 0; index < count; index++) {
                    Locator candidate = locator.nth(index);
                    if (!candidate.isVisible()) {
                        continue;
                    }
                    candidate.scrollIntoViewIfNeeded(new Locator.ScrollIntoViewIfNeededOptions().setTimeout(1000));
                    candidate.fill(value, new Locator.FillOptions().setTimeout(5000));
                    return new FillOutcome(true, true, selector, "");
                }
            } catch (RuntimeException ex) {
                lastFailure = ex;
            }
        }
        return new FillOutcome(true, false, "", lastFailure == null ? "selector_not_found" : firstText(lastFailure.getMessage(), lastFailure.toString()));
    }

    private static Map<String, Object> portalState(Page page, PortalDefinition portal) {
        Map<String, Object> state = new LinkedHashMap<>();
        boolean usernameVisible = visibleAny(page, portal.loginSelectors().usernameSelectors());
        boolean passwordVisible = visibleAny(page, portal.loginSelectors().passwordSelectors());
        boolean challengeVisible = visibleAny(page, portal.loginSelectors().challengeSelectors());
        boolean submitVisible = visibleAny(page, portal.loginSelectors().submitSelectors());
        state.put("username_field_visible", usernameVisible);
        state.put("password_field_visible", passwordVisible);
        state.put("captcha_or_otp_visible", challengeVisible);
        state.put("login_submit_visible", submitVisible);
        state.put("login_page_likely", usernameVisible || passwordVisible || challengeVisible || submitVisible);
        return state;
    }

    private static boolean visibleAny(Page page, List<String> selectors) {
        for (String selector : selectors) {
            try {
                Locator locator = page.locator(selector);
                int count = Math.min(locator.count(), 8);
                for (int index = 0; index < count; index++) {
                    if (locator.nth(index).isVisible()) {
                        return true;
                    }
                }
            } catch (RuntimeException ignored) {
                // Selector support varies between portals and browser engines; absence should not fail diagnostics.
            }
        }
        return false;
    }

    private static List<Map<String, Object>> listDownloadFiles(Path downloadsDir) throws IOException {
        if (!Files.isDirectory(downloadsDir)) {
            return List.of();
        }
        List<Map<String, Object>> files = new ArrayList<>();
        try (Stream<Path> stream = Files.list(downloadsDir)) {
            for (Path path : stream.filter(Files::isRegularFile).sorted().toList()) {
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("file_name", path.getFileName().toString());
                item.put("path", path.toString());
                item.put("size_bytes", Files.size(path));
                item.put("modified_at_epoch_ms", Files.getLastModifiedTime(path).toMillis());
                files.add(item);
            }
        }
        return files;
    }

    private static List<Map<String, Object>> newDownloadFiles(List<Map<String, Object>> before, List<Map<String, Object>> after) {
        Set<String> previousNames = new HashSet<>();
        for (Map<String, Object> item : before) {
            previousNames.add(firstText(item.get("file_name")));
        }
        List<Map<String, Object>> created = new ArrayList<>();
        for (Map<String, Object> item : after) {
            if (!previousNames.contains(firstText(item.get("file_name")))) {
                created.add(item);
            }
        }
        return created;
    }

    private static String usernameFor(String module, Map<String, Object> job) {
        return switch (module) {
            case "gst" -> firstText(
                    credentialValue(job, "gst_username"),
                    credentialValue(job, "gstUserName"),
                    credentialValue(job, "portal_user_id"),
                    credentialValue(job, "portalUserId"),
                    credentialValue(job, "username"),
                    credentialValue(job, "user_id"),
                    credentialValue(job, "userId")
            );
            case "traces" -> firstText(
                    credentialValue(job, "traces_user_id"),
                    credentialValue(job, "tracesUserId"),
                    credentialValue(job, "tan"),
                    credentialValue(job, "portal_user_id"),
                    credentialValue(job, "portalUserId"),
                    credentialValue(job, "username"),
                    credentialValue(job, "user_id"),
                    credentialValue(job, "userId")
            );
            case "income_tax" -> firstText(
                    credentialValue(job, "pan"),
                    credentialValue(job, "income_tax_user_id"),
                    credentialValue(job, "incomeTaxUserId"),
                    credentialValue(job, "portal_user_id"),
                    credentialValue(job, "portalUserId"),
                    credentialValue(job, "username"),
                    credentialValue(job, "user_id"),
                    credentialValue(job, "userId")
            );
            default -> firstText(credentialValue(job, "username"), credentialValue(job, "user_id"), credentialValue(job, "userId"));
        };
    }

    private static String passwordFor(Map<String, Object> job) {
        return firstText(
                credentialValue(job, "portal_password"),
                credentialValue(job, "portalPassword"),
                credentialValue(job, "gst_password"),
                credentialValue(job, "gstPassword"),
                credentialValue(job, "traces_password"),
                credentialValue(job, "tracesPassword"),
                credentialValue(job, "income_tax_password"),
                credentialValue(job, "incomeTaxPassword"),
                credentialValue(job, "password")
        );
    }

    private static Object credentialValue(Map<String, Object> job, String key) {
        Object direct = jobValue(job, key);
        if (direct != null) {
            return direct;
        }
        Object payload = job.get("payload");
        if (payload instanceof Map<?, ?> payloadMap) {
            Object credentials = payloadMap.get("credentials");
            if (credentials instanceof Map<?, ?> credentialMap) {
                return credentialMap.get(key);
            }
        }
        return null;
    }

    private static String profileKey(PortalDefinition portal, String action, Map<String, Object> job) {
        if (!CREDENTIAL_AWARE_ACTIONS.contains(action)) {
            return safePart(firstText(job.get("id"), portal.moduleKey() + "-" + System.currentTimeMillis()));
        }
        return safePart(portal.moduleKey() + "-" + firstText(
                jobValue(job, "session_key"),
                jobValue(job, "sessionKey"),
                credentialValue(job, "gstin"),
                credentialValue(job, "pan"),
                credentialValue(job, "tan"),
                "default"
        ));
    }

    private static String manualStep(String action, String module) {
        if ("gst_ims_download_wait".equals(action)) {
            return "Complete GST login if required, then use the visible GST IMS page to generate or download the selected IMS file before the wait window ends.";
        }
        if ("gst_returns_dashboard".equals(action)) {
            return "Complete GST login if required; the agent will open the GST returns dashboard using the same visible browser profile.";
        }
        if ("traces_download_wait".equals(action)) {
            return "Complete TRACES login if required; the agent will open Requested Downloads, select the request when provided, and wait for the download.";
        }
        if ("traces_requested_downloads".equals(action)) {
            return "Complete TRACES login if required; the agent will open the Requested Downloads page using the same visible browser profile.";
        }
        if ("income_tax_form26as_download_wait".equals(action)) {
            return "Complete Income Tax login if required; the agent will open Form 26AS, select assessment year and view type, then wait for the download.";
        }
        if ("income_tax_form26as".equals(action)) {
            return "Complete Income Tax login if required; the agent will open the Form 26AS page using the same visible browser profile.";
        }
        if ("download_wait".equals(action)) {
            return "Use the visible " + module + " browser window to start the required portal download before the wait window ends.";
        }
        return "Use the visible " + module + " browser window to complete CAPTCHA/OTP and submit login before the wait window ends.";
    }

    private static Map<String, Object> navigateGstPostLogin(Page page, String action, Map<String, Object> job, List<String> attemptedUrls, double timeout, Path downloadsDir) {
        String requestedTarget = firstText(jobValue(job, "gst_target"), jobValue(job, "gstTarget"), jobValue(job, "target"));
        List<String> targets = gstTargetUrls(action, requestedTarget);
        List<Map<String, Object>> attempts = new ArrayList<>();
        RuntimeException lastFailure = null;
        String reachedUrl = "";

        for (String url : targets) {
            attemptedUrls.add(url);
            Map<String, Object> attempt = new LinkedHashMap<>();
            attempt.put("url", url);
            try {
                page.navigate(url, new Page.NavigateOptions()
                        .setWaitUntil(WaitUntilState.DOMCONTENTLOADED)
                        .setTimeout(timeout));
                waitForBody(page);
                page.waitForTimeout(1000);
                reachedUrl = safeUrl(page);
                attempt.put("success", true);
                attempt.put("final_url", reachedUrl);
                attempts.add(attempt);
                if (!gstLoginPageLikely(page)) {
                    break;
                }
            } catch (RuntimeException ex) {
                lastFailure = ex;
                attempt.put("success", false);
                attempt.put("error", firstText(ex.getMessage(), ex.toString()));
                attempts.add(attempt);
            }
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("action", action);
        result.put("target", firstText(requestedTarget, "gst_ims_download_wait".equals(action) ? "ims_offline_download" : "returns_dashboard"));
        result.put("attempts", attempts);
        result.put("final_url", firstText(reachedUrl, safeUrl(page)));
        result.put("auth_status", gstAuthStatus(page));
        if ("gst_ims_download_wait".equals(action)) {
            result.put("ims_download_automation", triggerGstImsOfflineDownload(page, job, downloadsDir, timeout));
        }
        if (lastFailure != null && reachedUrl.isBlank()) {
            result.put("last_error", firstText(lastFailure.getMessage(), lastFailure.toString()));
        }
        return result;
    }

    private static Map<String, Object> triggerGstImsOfflineDownload(Page page, Map<String, Object> job, Path downloadsDir, double timeout) {
        Map<String, Object> result = new LinkedHashMap<>();
        String mode = normalizeGstImsDownloadMode(firstText(
                jobValue(job, "download_mode"),
                jobValue(job, "downloadMode"),
                jobValue(job, "ims_download_mode"),
                jobValue(job, "imsDownloadMode")
        ));
        result.put("enabled", gstImsAutoClickEnabled(job));
        result.put("mode", mode);
        result.put("started_url", safeUrl(page));
        if (!gstImsAutoClickEnabled(job)) {
            result.put("status", "skipped_disabled");
            return result;
        }
        if (gstLoginPageLikely(page)) {
            result.put("status", "skipped_login_required");
            return result;
        }

        double waitMs = Math.min(timeout, downloadWaitMillis(job, 30000L));
        Map<String, Object> availability = probeFirstVisible(page, GST_IMS_AVAILABLE_DOWNLOAD_SELECTORS, "available_download");
        result.put("availability_before", availability);

        Map<String, Object> availableClick = Map.of("clicked", false);
        if (asBoolean(availability.get("available"), false) && "download_available".equals(mode)) {
            availableClick = clickFirstVisibleAndCaptureDownload(page, GST_IMS_AVAILABLE_DOWNLOAD_SELECTORS, downloadsDir, waitMs, "available_file");
            result.put("available_download_click", availableClick);
            if (asBoolean(availableClick.get("downloaded"), false)) {
                result.put("status", "downloaded_available_file");
                return result;
            }
            if (asBoolean(availableClick.get("clicked"), false)) {
                result.put("status", "available_file_clicked_without_download_event");
                return result;
            }
        }

        Map<String, Object> generateClick = clickFirstVisibleAndCaptureDownload(page, GST_IMS_GENERATE_JSON_SELECTORS, downloadsDir, Math.min(waitMs, 10000), "generate_json");
        result.put("generate_click", generateClick);
        if (asBoolean(generateClick.get("downloaded"), false)) {
            result.put("status", "downloaded_generated_file");
            return result;
        }

        page.waitForTimeout(1500);
        Map<String, Object> availabilityAfterGenerate = probeFirstVisible(page, GST_IMS_AVAILABLE_DOWNLOAD_SELECTORS, "available_after_generate");
        result.put("availability_after_generate", availabilityAfterGenerate);
        if (asBoolean(availabilityAfterGenerate.get("available"), false)) {
            Map<String, Object> afterGenerateClick = clickFirstVisibleAndCaptureDownload(page, GST_IMS_AVAILABLE_DOWNLOAD_SELECTORS, downloadsDir, waitMs, "available_after_generate");
            result.put("after_generate_download_click", afterGenerateClick);
            if (asBoolean(afterGenerateClick.get("downloaded"), false)) {
                result.put("status", "downloaded_after_generate");
                return result;
            }
            if (asBoolean(afterGenerateClick.get("clicked"), false)) {
                result.put("status", "after_generate_clicked_without_download_event");
                return result;
            }
        }

        if (asBoolean(generateClick.get("clicked"), false)) {
            result.put("status", "generate_clicked_download_not_ready");
        } else {
            result.put("status", "no_download_or_generate_control_found");
        }
        return result;
    }

    private static Map<String, Object> probeFirstVisible(Page page, List<String> selectors, String source) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("source", source);
        result.put("available", false);
        result.put("attempted_selectors", selectors);
        for (String selector : selectors) {
            try {
                Locator locator = page.locator(selector);
                int count = Math.min(locator.count(), 10);
                for (int index = 0; index < count; index++) {
                    Locator candidate = locator.nth(index);
                    if (!candidate.isVisible()) {
                        continue;
                    }
                    result.put("available", true);
                    result.put("selector", selector);
                    result.put("index", index);
                    result.put("text", locatorText(candidate));
                    result.put("href", firstText(candidate.getAttribute("href")));
                    return result;
                }
            } catch (RuntimeException ignored) {
                // Selector probes are diagnostics only; portal DOM variation should not fail the workflow.
            }
        }
        return result;
    }

    private static Map<String, Object> clickFirstVisibleAndCaptureDownload(Page page, List<String> selectors, Path downloadsDir, double waitMs, String source) {
        Map<String, Object> result = new LinkedHashMap<>();
        List<Map<String, Object>> attempts = new ArrayList<>();
        result.put("source", source);
        result.put("clicked", false);
        result.put("downloaded", false);
        result.put("attempts", attempts);
        for (String selector : selectors) {
            try {
                Locator locator = page.locator(selector);
                int count = Math.min(locator.count(), 10);
                for (int index = 0; index < count; index++) {
                    Locator candidate = locator.nth(index);
                    if (!candidate.isVisible()) {
                        continue;
                    }
                    candidate.scrollIntoViewIfNeeded(new Locator.ScrollIntoViewIfNeededOptions().setTimeout(1000));
                    Map<String, Object> attempt = new LinkedHashMap<>();
                    attempt.put("selector", selector);
                    attempt.put("index", index);
                    attempt.put("text", locatorText(candidate));
                    attempt.put("href", firstText(candidate.getAttribute("href")));
                    attempts.add(attempt);
                    try {
                        Download download = page.waitForDownload(new Page.WaitForDownloadOptions().setTimeout(waitMs), () ->
                                candidate.click(new Locator.ClickOptions().setTimeout(Math.min(waitMs, 10000)))
                        );
                        Map<String, Object> savedDownload = saveDownload(download, downloadsDir, source);
                        attempt.put("clicked", true);
                        attempt.put("downloaded", true);
                        attempt.put("saved_download", savedDownload);
                        result.put("clicked", true);
                        result.put("downloaded", true);
                        result.put("selector", selector);
                        result.put("index", index);
                        result.put("saved_download", savedDownload);
                        return result;
                    } catch (RuntimeException | IOException ex) {
                        attempt.put("clicked", true);
                        attempt.put("downloaded", false);
                        attempt.put("error", firstText(ex.getMessage(), ex.toString()));
                        result.put("clicked", true);
                        result.put("selector", selector);
                        result.put("index", index);
                        result.put("last_error", firstText(ex.getMessage(), ex.toString()));
                        if (downloadWaitTimedOut(ex)) {
                            return result;
                        }
                    }
                }
            } catch (RuntimeException ex) {
                Map<String, Object> attempt = new LinkedHashMap<>();
                attempt.put("selector", selector);
                attempt.put("error", firstText(ex.getMessage(), ex.toString()));
                attempts.add(attempt);
            }
        }
        return result;
    }

    private static Map<String, Object> saveDownload(Download download, Path downloadsDir, String source) throws IOException {
        Files.createDirectories(downloadsDir);
        String fileName = safeDownloadFileName(firstText(download.suggestedFilename(), source + ".bin"));
        Path target = uniqueDownloadPath(downloadsDir, fileName);
        download.saveAs(target);
        long sizeBytes = Files.isRegularFile(target) ? Files.size(target) : 0L;
        deleteDownloadTempFile(download, target);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("file_name", target.getFileName().toString());
        result.put("path", target.toString());
        result.put("suggested_file_name", firstText(download.suggestedFilename()));
        result.put("source", source);
        result.put("size_bytes", sizeBytes);
        return result;
    }

    private static void deleteDownloadTempFile(Download download, Path savedTarget) {
        try {
            Path tempPath = download.path();
            if (tempPath != null && !tempPath.toAbsolutePath().normalize().equals(savedTarget.toAbsolutePath().normalize())) {
                download.delete();
            }
        } catch (RuntimeException ignored) {
            // Best-effort cleanup only. The saved target is the source of truth for result payloads.
        }
    }

    private static Path uniqueDownloadPath(Path downloadsDir, String fileName) {
        Path target = downloadsDir.resolve(fileName);
        if (!Files.exists(target)) {
            return target;
        }
        String base = fileName;
        String extension = "";
        int dot = fileName.lastIndexOf('.');
        if (dot > 0) {
            base = fileName.substring(0, dot);
            extension = fileName.substring(dot);
        }
        for (int counter = 2; counter < 1000; counter++) {
            Path candidate = downloadsDir.resolve(base + "-" + counter + extension);
            if (!Files.exists(candidate)) {
                return candidate;
            }
        }
        return downloadsDir.resolve(base + "-" + System.currentTimeMillis() + extension);
    }

    private static String safeDownloadFileName(String value) {
        String cleaned = firstText(value).replaceAll("[\\\\/:*?\"<>|]+", "-").replaceAll("\\s+", " ").trim();
        return cleaned.isBlank() ? "download.bin" : cleaned;
    }

    private static String locatorText(Locator locator) {
        return firstText(
                safeLocatorText(locator),
                safeLocatorAttribute(locator, "value"),
                safeLocatorAttribute(locator, "aria-label"),
                safeLocatorAttribute(locator, "title")
        );
    }

    private static String safeLocatorText(Locator locator) {
        try {
            return firstText(locator.textContent()).replaceAll("\\s+", " ").trim();
        } catch (RuntimeException ex) {
            return "";
        }
    }

    private static String safeLocatorAttribute(Locator locator, String attribute) {
        try {
            return firstText(locator.getAttribute(attribute)).replaceAll("\\s+", " ").trim();
        } catch (RuntimeException ex) {
            return "";
        }
    }

    private static boolean downloadWaitTimedOut(Exception ex) {
        return firstText(ex.getMessage(), ex.toString()).toLowerCase(Locale.ROOT).contains("timeout");
    }

    private static String normalizeGstImsDownloadMode(String value) {
        String raw = firstText(value).toLowerCase(Locale.ROOT).replace("-", "_");
        if (Set.of("generate", "generate_latest", "latest", "new").contains(raw)) {
            return "generate_latest";
        }
        return "download_available";
    }

    private static boolean gstImsAutoClickEnabled(Map<String, Object> job) {
        String value = firstText(jobValue(job, "ims_auto_click"), jobValue(job, "imsAutoClick"), jobValue(job, "auto_click"), jobValue(job, "autoClick"));
        if (value.isBlank()) {
            return true;
        }
        return Set.of("1", "true", "yes", "y", "on").contains(value.toLowerCase(Locale.ROOT));
    }

    private static Map<String, Object> navigateTracesPostLogin(Page page, String action, Map<String, Object> job, List<String> attemptedUrls, double timeout, Path downloadsDir) {
        String requestedTarget = firstText(jobValue(job, "traces_target"), jobValue(job, "tracesTarget"), jobValue(job, "target"));
        List<String> targets = tracesTargetUrls(job, requestedTarget);
        List<Map<String, Object>> attempts = new ArrayList<>();
        RuntimeException lastFailure = null;
        String reachedUrl = "";

        for (String url : targets) {
            attemptedUrls.add(url);
            Map<String, Object> attempt = new LinkedHashMap<>();
            attempt.put("url", url);
            try {
                page.navigate(url, new Page.NavigateOptions()
                        .setWaitUntil(WaitUntilState.DOMCONTENTLOADED)
                        .setTimeout(timeout));
                waitForBody(page);
                page.waitForTimeout(1000);
                reachedUrl = safeUrl(page);
                attempt.put("success", true);
                attempt.put("final_url", reachedUrl);
                attempts.add(attempt);
                if (!tracesLoginPageLikely(page)) {
                    break;
                }
            } catch (RuntimeException ex) {
                lastFailure = ex;
                attempt.put("success", false);
                attempt.put("error", firstText(ex.getMessage(), ex.toString()));
                attempts.add(attempt);
            }
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("action", action);
        result.put("target", firstText(requestedTarget, "requested_downloads"));
        result.put("session_type", tracesSessionType(job));
        result.put("attempts", attempts);
        result.put("final_url", firstText(reachedUrl, safeUrl(page)));
        result.put("auth_status", tracesAuthStatus(page));
        if ("traces_download_wait".equals(action)) {
            result.put("requested_download_automation", triggerTracesRequestedDownload(page, job, downloadsDir, timeout));
        }
        if (lastFailure != null && reachedUrl.isBlank()) {
            result.put("last_error", firstText(lastFailure.getMessage(), lastFailure.toString()));
        }
        return result;
    }

    private static Map<String, Object> triggerTracesRequestedDownload(Page page, Map<String, Object> job, Path downloadsDir, double timeout) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("enabled", tracesAutoClickEnabled(job));
        result.put("started_url", safeUrl(page));
        String requestNumber = tracesRequestNumber(job);
        result.put("request_number", requestNumber);
        if (!tracesAutoClickEnabled(job)) {
            result.put("status", "skipped_disabled");
            return result;
        }
        if (tracesLoginPageLikely(page)) {
            result.put("status", "skipped_login_required");
            return result;
        }

        if (!requestNumber.isBlank()) {
            FillOutcome input = fillFirst(page, TRACES_REQUEST_NUMBER_SELECTORS, requestNumber);
            result.put("request_number_input", Map.of(
                    "provided", input.provided(),
                    "filled", input.filled(),
                    "selector", input.selector(),
                    "reason", input.reason()
            ));
            Map<String, Object> searchClick = clickFirstVisibleNoDownload(page, TRACES_REQUEST_SEARCH_SELECTORS, "request_number_search");
            result.put("request_number_search", searchClick);
            page.waitForTimeout(800);
        }

        Map<String, Object> rowSelection = selectTracesRequestedDownloadRow(page, requestNumber);
        result.put("row_selection", rowSelection);

        double waitMs = Math.min(timeout, downloadWaitMillis(job, 60000L));
        Map<String, Object> downloadClick = clickFirstVisibleAndCaptureDownload(page, TRACES_DOWNLOAD_BUTTON_SELECTORS, downloadsDir, waitMs, "traces_requested_download");
        result.put("download_click", downloadClick);
        if (asBoolean(downloadClick.get("downloaded"), false)) {
            result.put("status", "downloaded_requested_file");
        } else if (asBoolean(downloadClick.get("clicked"), false)) {
            result.put("status", "download_clicked_without_download_event");
        } else if (requestNumber.isBlank()) {
            result.put("status", "request_number_missing_manual_download_required");
        } else {
            result.put("status", "download_control_not_found");
        }
        return result;
    }

    private static Map<String, Object> clickFirstVisibleNoDownload(Page page, List<String> selectors, String source) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("source", source);
        result.put("clicked", false);
        List<Map<String, Object>> attempts = new ArrayList<>();
        result.put("attempts", attempts);
        for (String selector : selectors) {
            try {
                Locator locator = page.locator(selector);
                int count = Math.min(locator.count(), 10);
                for (int index = 0; index < count; index++) {
                    Locator candidate = locator.nth(index);
                    if (!candidate.isVisible()) {
                        continue;
                    }
                    candidate.scrollIntoViewIfNeeded(new Locator.ScrollIntoViewIfNeededOptions().setTimeout(1000));
                    candidate.click(new Locator.ClickOptions().setTimeout(5000));
                    Map<String, Object> attempt = new LinkedHashMap<>();
                    attempt.put("selector", selector);
                    attempt.put("index", index);
                    attempt.put("text", locatorText(candidate));
                    attempt.put("clicked", true);
                    attempts.add(attempt);
                    result.put("clicked", true);
                    result.put("selector", selector);
                    result.put("index", index);
                    return result;
                }
            } catch (RuntimeException ex) {
                Map<String, Object> attempt = new LinkedHashMap<>();
                attempt.put("selector", selector);
                attempt.put("error", firstText(ex.getMessage(), ex.toString()));
                attempts.add(attempt);
            }
        }
        return result;
    }

    private static Map<String, Object> selectTracesRequestedDownloadRow(Page page, String requestNumber) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("selected", false);
        List<String> rowSelectors = new ArrayList<>();
        if (!requestNumber.isBlank()) {
            rowSelectors.add("tr:has-text(\"" + cssTextLiteral(requestNumber) + "\")");
        }
        rowSelectors.addAll(TRACES_REQUEST_ROW_SELECTORS);
        for (String selector : rowSelectors) {
            try {
                Locator locator = page.locator(selector);
                int count = Math.min(locator.count(), 10);
                for (int index = 0; index < count; index++) {
                    Locator row = locator.nth(index);
                    if (!row.isVisible()) {
                        continue;
                    }
                    if (!requestNumber.isBlank() && !locatorText(row).contains(requestNumber)) {
                        continue;
                    }
                    row.scrollIntoViewIfNeeded(new Locator.ScrollIntoViewIfNeededOptions().setTimeout(1000));
                    row.click(new Locator.ClickOptions().setTimeout(5000));
                    result.put("selected", true);
                    result.put("selector", selector);
                    result.put("index", index);
                    result.put("text", locatorText(row));
                    return result;
                }
            } catch (RuntimeException ex) {
                result.put("last_error", firstText(ex.getMessage(), ex.toString()));
            }
        }
        return result;
    }

    private static List<String> tracesTargetUrls(Map<String, Object> job, String requestedTarget) {
        String sessionType = tracesSessionType(job);
        String target = firstText(requestedTarget).toLowerCase(Locale.ROOT).replace("-", "_");
        if ("taxpayer".equals(sessionType)) {
            return List.of(TRACES_TAXPAYER_REQUESTED_DOWNLOADS_URL);
        }
        if (Set.of("dashboard", "deductor_dashboard").contains(target)) {
            return List.of(TRACES_DEDUCTOR_DASHBOARD_URL);
        }
        return List.of(TRACES_DEDUCTOR_REQUESTED_DOWNLOADS_URL, TRACES_DEDUCTOR_DASHBOARD_URL);
    }

    private static String tracesAuthStatus(Page page) {
        if (tracesLoginPageLikely(page)) {
            return "login_required";
        }
        String url = safeUrl(page).toLowerCase(Locale.ROOT);
        if (url.contains("/app/ded/") || url.contains("/app/tap/") || url.contains("dashboard")) {
            return "authenticated_or_portal_page";
        }
        return "unknown";
    }

    private static boolean tracesLoginPageLikely(Page page) {
        String url = safeUrl(page).toLowerCase(Locale.ROOT);
        if (url.contains("/auth/login") || url.contains("loginscreen") || url.contains("/login")) {
            return true;
        }
        try {
            return page.locator("#userId, #username, #j_username, input[name*='user' i], input[placeholder*='TAN' i]").count() > 0;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static String tracesSessionType(Map<String, Object> job) {
        String value = firstText(jobValue(job, "session_type"), jobValue(job, "sessionType")).toLowerCase(Locale.ROOT).replace("-", "_");
        return Set.of("taxpayer", "tax_payer").contains(value) ? "taxpayer" : "deductor";
    }

    private static String tracesRequestNumber(Map<String, Object> job) {
        return firstText(jobValue(job, "request_number"), jobValue(job, "requestNumber"), jobValue(job, "req_no"), jobValue(job, "reqNo"));
    }

    private static boolean tracesAutoClickEnabled(Map<String, Object> job) {
        String value = firstText(jobValue(job, "traces_auto_click"), jobValue(job, "tracesAutoClick"), jobValue(job, "auto_click"), jobValue(job, "autoClick"));
        if (value.isBlank()) {
            return true;
        }
        return Set.of("1", "true", "yes", "y", "on").contains(value.toLowerCase(Locale.ROOT));
    }

    private static String cssTextLiteral(String value) {
        return firstText(value).replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static Map<String, Object> navigateIncomeTaxPostLogin(Page page, String action, Map<String, Object> job, List<String> attemptedUrls, double timeout, Path downloadsDir) {
        List<Map<String, Object>> attempts = new ArrayList<>();
        RuntimeException lastFailure = null;
        String reachedUrl = "";

        for (String url : INCOME_TAX_FORM26AS_URLS) {
            attemptedUrls.add(url);
            Map<String, Object> attempt = new LinkedHashMap<>();
            attempt.put("url", url);
            try {
                page.navigate(url, new Page.NavigateOptions()
                        .setWaitUntil(WaitUntilState.DOMCONTENTLOADED)
                        .setTimeout(timeout));
                waitForBody(page);
                page.waitForTimeout(1000);
                reachedUrl = safeUrl(page);
                attempt.put("success", true);
                attempt.put("final_url", reachedUrl);
                attempts.add(attempt);
                if (!incomeTaxLoginPageLikely(page)) {
                    break;
                }
            } catch (RuntimeException ex) {
                lastFailure = ex;
                attempt.put("success", false);
                attempt.put("error", firstText(ex.getMessage(), ex.toString()));
                attempts.add(attempt);
            }
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("action", action);
        result.put("target", "form26as");
        result.put("attempts", attempts);
        result.put("final_url", firstText(reachedUrl, safeUrl(page)));
        result.put("auth_status", incomeTaxAuthStatus(page));
        if ("income_tax_form26as_download_wait".equals(action)) {
            result.put("form26as_download_automation", triggerIncomeTaxForm26asDownload(page, job, downloadsDir, timeout));
        }
        if (lastFailure != null && reachedUrl.isBlank()) {
            result.put("last_error", firstText(lastFailure.getMessage(), lastFailure.toString()));
        }
        return result;
    }

    private static Map<String, Object> triggerIncomeTaxForm26asDownload(Page page, Map<String, Object> job, Path downloadsDir, double timeout) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("enabled", incomeTaxAutoClickEnabled(job));
        result.put("started_url", safeUrl(page));
        String assessmentYear = firstText(
                jobValue(job, "assessment_year"),
                jobValue(job, "assessmentYear"),
                jobValue(job, "assessment_year_label"),
                jobValue(job, "assessmentYearLabel")
        );
        String viewAs = normalizeForm26asViewAs(firstText(jobValue(job, "view_as"), jobValue(job, "viewAs"), jobValue(job, "view_type"), jobValue(job, "viewType"), "PDF"));
        result.put("assessment_year", assessmentYear);
        result.put("view_as", viewAs);
        if (!incomeTaxAutoClickEnabled(job)) {
            result.put("status", "skipped_disabled");
            return result;
        }
        if (incomeTaxLoginPageLikely(page)) {
            result.put("status", "skipped_login_required");
            return result;
        }

        Map<String, Object> assessmentSelection = selectFirstMatchingOption(page, FORM26AS_ASSESSMENT_YEAR_SELECTORS, assessmentYear, "assessment_year");
        result.put("assessment_year_selection", assessmentSelection);
        Map<String, Object> viewSelection = selectFirstMatchingOption(page, FORM26AS_VIEW_AS_SELECTORS, viewAs, "view_as");
        result.put("view_as_selection", viewSelection);

        Map<String, Object> viewDownloadClick = clickFirstVisibleNoDownload(page, FORM26AS_VIEW_DOWNLOAD_SELECTORS, "form26as_view_download");
        result.put("view_download_click", viewDownloadClick);
        page.waitForTimeout(1200);

        double waitMs = Math.min(timeout, downloadWaitMillis(job, 60000L));
        Map<String, Object> downloadClick = clickFirstVisibleAndCaptureDownload(page, FORM26AS_DOWNLOAD_SELECTORS, downloadsDir, waitMs, "income_tax_form26as");
        result.put("download_click", downloadClick);
        if (asBoolean(downloadClick.get("downloaded"), false)) {
            result.put("status", "downloaded_form26as_file");
        } else if (asBoolean(downloadClick.get("clicked"), false)) {
            result.put("status", "download_clicked_without_download_event");
        } else if (!asBoolean(viewDownloadClick.get("clicked"), false)) {
            result.put("status", "view_download_control_not_found");
        } else {
            result.put("status", "download_control_not_found");
        }
        return result;
    }

    private static Map<String, Object> selectFirstMatchingOption(Page page, List<String> selectors, String requested, String source) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("source", source);
        result.put("requested", requested);
        result.put("selected", false);
        List<Map<String, Object>> attempts = new ArrayList<>();
        result.put("attempts", attempts);
        for (String selector : selectors) {
            try {
                Locator locator = page.locator(selector);
                int count = Math.min(locator.count(), 5);
                for (int index = 0; index < count; index++) {
                    Locator candidate = locator.nth(index);
                    if (!candidate.isVisible()) {
                        continue;
                    }
                    Object evaluated = candidate.evaluate("""
                            (select, requestedValue) => {
                              const clean = (value) => String(value || '').replace(/^A\\.Y\\.\\s*/i, '').replace(/\\s+/g, ' ').trim();
                              const compact = (value) => clean(value).toLowerCase();
                              if (!(select instanceof HTMLSelectElement)) {
                                return { selected: false, reason: 'not_select' };
                              }
                              const requested = compact(requestedValue);
                              const options = Array.from(select.options || []).filter((option) =>
                                !option.disabled && clean(option.value || option.textContent || option.label)
                              );
                              let option = null;
                              if (requested) {
                                option = options.find((candidate) =>
                                  compact(candidate.value) === requested ||
                                  compact(candidate.textContent) === requested ||
                                  compact(candidate.label) === requested
                                ) || options.find((candidate) =>
                                  compact(candidate.value).includes(requested) ||
                                  compact(candidate.textContent).includes(requested) ||
                                  compact(candidate.label).includes(requested)
                                );
                              }
                              option = option || options[0] || null;
                              if (!option) return { selected: false, reason: 'no_options' };
                              select.value = option.value;
                              select.dispatchEvent(new Event('input', { bubbles: true }));
                              select.dispatchEvent(new Event('change', { bubbles: true }));
                              return {
                                selected: true,
                                value: String(option.value || ''),
                                label: clean(option.textContent || option.label || option.value)
                              };
                            }
                            """, requested);
                    Map<String, Object> attempt = normalizeJsMap(evaluated);
                    attempt.put("selector", selector);
                    attempt.put("index", index);
                    attempts.add(attempt);
                    if (asBoolean(attempt.get("selected"), false)) {
                        result.put("selected", true);
                        result.put("selector", selector);
                        result.put("index", index);
                        result.put("value", firstText(attempt.get("value")));
                        result.put("label", firstText(attempt.get("label")));
                        return result;
                    }
                }
            } catch (RuntimeException ex) {
                Map<String, Object> attempt = new LinkedHashMap<>();
                attempt.put("selector", selector);
                attempt.put("error", firstText(ex.getMessage(), ex.toString()));
                attempts.add(attempt);
            }
        }
        return result;
    }

    private static Map<String, Object> normalizeJsMap(Object value) {
        Map<String, Object> normalized = new LinkedHashMap<>();
        if (value instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                normalized.put(String.valueOf(entry.getKey()), entry.getValue());
            }
        }
        return normalized;
    }

    private static String incomeTaxAuthStatus(Page page) {
        if (incomeTaxLoginPageLikely(page)) {
            return "login_required";
        }
        String url = safeUrl(page).toLowerCase(Locale.ROOT);
        if (url.contains("dashboard") || url.contains("view26as") || url.contains("view26asthrdprty") || url.contains("tdscpc.gov.in")) {
            return "authenticated_or_portal_page";
        }
        return "unknown";
    }

    private static boolean incomeTaxLoginPageLikely(Page page) {
        String url = safeUrl(page).toLowerCase(Locale.ROOT);
        if (url.contains("/login")) {
            return true;
        }
        try {
            return page.locator("input[id*='panAdhaarUserId' i], input[name*='userId' i], input[placeholder*='PAN' i], input[type='password']").count() > 0;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static String normalizeForm26asViewAs(String value) {
        String normalized = firstText(value, "PDF").toUpperCase(Locale.ROOT);
        return Set.of("HTML", "TEXT", "PDF").contains(normalized) ? normalized : "PDF";
    }

    private static boolean incomeTaxAutoClickEnabled(Map<String, Object> job) {
        String value = firstText(jobValue(job, "income_tax_auto_click"), jobValue(job, "incomeTaxAutoClick"), jobValue(job, "auto_click"), jobValue(job, "autoClick"));
        if (value.isBlank()) {
            return true;
        }
        return Set.of("1", "true", "yes", "y", "on").contains(value.toLowerCase(Locale.ROOT));
    }

    private static String gstImsAvailableDownloadFixtureHtml() {
        return """
                <!doctype html>
                <html>
                <head>
                  <title>GST IMS Available Download Fixture</title>
                </head>
                <body>
                  <h1>GST IMS Offline Download</h1>
                  <p>Generated JSON file is ready.</p>
                  <a id="available-download"
                     href="data:application/json,%7B%22source%22%3A%22available%22%2C%22module%22%3A%22gst%22%7D"
                     download="ims-available.json">Click here to download file</a>
                </body>
                </html>
                """;
    }

    private static String gstImsGenerateDownloadFixtureHtml() {
        return """
                <!doctype html>
                <html>
                <head>
                  <title>GST IMS Generate Download Fixture</title>
                </head>
                <body>
                  <h1>GST IMS Offline Download</h1>
                  <p>No generated file is available yet.</p>
                  <button id="generate-json" type="button">Generate JSON</button>
                  <div id="download-area"></div>
                  <script>
                    document.getElementById('generate-json').addEventListener('click', function () {
                      var existing = document.getElementById('generated-download');
                      if (existing) return;
                      var anchor = document.createElement('a');
                      anchor.id = 'generated-download';
                      anchor.textContent = 'Click here to download file';
                      anchor.download = 'ims-generated.json';
                      anchor.href = 'data:application/json,' + encodeURIComponent(JSON.stringify({ source: 'generated', module: 'gst' }));
                      document.getElementById('download-area').appendChild(anchor);
                    });
                  </script>
                </body>
                </html>
                """;
    }

    private static String tracesRequestedDownloadFixtureHtml() {
        return """
                <!doctype html>
                <html>
                <head>
                  <title>TRACES Requested Downloads Fixture</title>
                  <style>
                    tr.selected { outline: 2px solid #d33; background: #ffecec; }
                  </style>
                </head>
                <body>
                  <h1>Requested Downloads</h1>
                  <label for="reqNo">Request Number</label>
                  <input id="reqNo" value="" />
                  <button id="getListByReqId" type="button">Go</button>
                  <table id="reqList">
                    <tbody>
                      <tr class="jqgrow" data-request-number="REQ123456">
                        <td>REQ123456</td>
                        <td>Form 16A</td>
                        <td>Available</td>
                      </tr>
                    </tbody>
                  </table>
                  <a id="downloadhttp"
                     href="data:application/zip,%50%4B%05%06%00%00%00%00%00%00%00%00%00%00%00%00%00%00%00%00%00%00"
                     download="traces-requested-download.zip">Download HTTP</a>
                  <script>
                    document.getElementById('getListByReqId').addEventListener('click', function () {
                      var requested = document.getElementById('reqNo').value || '';
                      Array.prototype.forEach.call(document.querySelectorAll('tr.jqgrow'), function (row) {
                        row.style.display = row.textContent.indexOf(requested) >= 0 ? '' : 'none';
                      });
                    });
                    Array.prototype.forEach.call(document.querySelectorAll('tr.jqgrow'), function (row) {
                      row.addEventListener('click', function () {
                        Array.prototype.forEach.call(document.querySelectorAll('tr.jqgrow'), function (other) {
                          other.classList.remove('selected');
                        });
                        row.classList.add('selected');
                        row.setAttribute('aria-selected', 'true');
                      });
                    });
                  </script>
                </body>
                </html>
                """;
    }

    private static String incomeTaxForm26asFixtureHtml() {
        return """
                <!doctype html>
                <html>
                <head>
                  <title>Income Tax Form 26AS Fixture</title>
                </head>
                <body>
                  <h1>Form 26AS</h1>
                  <label for="AssessmentYearDropDown">Assessment Year</label>
                  <select id="AssessmentYearDropDown">
                    <option value="">--Select--</option>
                    <option value="2024">A.Y. 2024-25</option>
                    <option value="2025">A.Y. 2025-26</option>
                  </select>
                  <label for="viewType">View As</label>
                  <select id="viewType">
                    <option value="HTML">HTML</option>
                    <option value="TEXT">TEXT</option>
                    <option value="PDF">PDF</option>
                  </select>
                  <button id="btnSubmit" type="button">View / Download</button>
                  <div id="download-area"></div>
                  <script>
                    document.getElementById('btnSubmit').addEventListener('click', function () {
                      var existing = document.getElementById('pdfBtn');
                      if (existing) return;
                      var anchor = document.createElement('a');
                      anchor.id = 'pdfBtn';
                      anchor.textContent = 'Export as PDF';
                      anchor.download = 'form26as-2025-26.pdf';
                      anchor.href = 'data:application/pdf,%25PDF-1.4%0A%25Edox%20Form26AS%20fixture%0A';
                      document.getElementById('download-area').appendChild(anchor);
                    });
                  </script>
                </body>
                </html>
                """;
    }

    private static List<String> gstTargetUrls(String action, String requestedTarget) {
        String target = firstText(requestedTarget).toLowerCase(Locale.ROOT).replace("-", "_");
        if ("gst_ims_download_wait".equals(action) || Set.of("ims", "ims_dashboard", "ims_offline_download", "offline_download").contains(target)) {
            return List.of(GST_SERVICES_DASHBOARD_URL, GST_RETURNS_DASHBOARD_URL, GST_IMS_DASHBOARD_URL, GST_IMS_OFFLINE_DOWNLOAD_URL);
        }
        if (Set.of("services", "services_dashboard", "dashboard").contains(target)) {
            return List.of(GST_SERVICES_DASHBOARD_URL, GST_SERVICES_FOWELCOME_URL);
        }
        return List.of(GST_SERVICES_DASHBOARD_URL, GST_RETURNS_MANAGER_URL, GST_RETURNS_DASHBOARD_URL);
    }

    private static String gstAuthStatus(Page page) {
        if (gstLoginPageLikely(page)) {
            return "login_required";
        }
        String url = safeUrl(page).toLowerCase(Locale.ROOT);
        if (url.contains("/auth/") || url.contains("return.gst.gov.in")) {
            return "authenticated_or_portal_page";
        }
        return "unknown";
    }

    private static boolean gstLoginPageLikely(Page page) {
        String url = safeUrl(page).toLowerCase(Locale.ROOT);
        if (url.contains("/services/login") || url.contains("#/login")) {
            return true;
        }
        try {
            return page.locator("#username, #user_pass, input[name='username'], input[name='user_pass']").count() > 0;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static boolean shouldWaitForManualLogin(Page page, PortalDefinition portal) {
        if ("gst".equals(portal.moduleKey()) && gstLoginPageLikely(page)) {
            return true;
        }
        Object loginPageLikely = portalState(page, portal).get("login_page_likely");
        return loginPageLikely instanceof Boolean bool && bool;
    }

    private static long loginWaitMillis(Map<String, Object> job, long fallback) {
        return configuredMillis(job, fallback, "manual_login_wait_ms", "login_wait_ms", "manualWaitMs", "manual_wait_ms");
    }

    private static long downloadWaitMillis(Map<String, Object> job, long fallback) {
        return configuredMillis(job, fallback, "manual_download_wait_ms", "download_wait_ms", "manualWaitMs", "manual_wait_ms");
    }

    private static long configuredMillis(Map<String, Object> job, long fallback, String... keys) {
        for (String key : keys) {
            String text = firstText(jobValue(job, key));
            if (text.isBlank()) {
                continue;
            }
            try {
                return Math.max(0L, Long.parseLong(text));
            } catch (NumberFormatException ignored) {
                return fallback;
            }
        }
        return fallback;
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

    private static boolean asBoolean(Object value, boolean fallback) {
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = firstText(value).toLowerCase(Locale.ROOT);
        if (text.isBlank()) {
            return fallback;
        }
        if (Set.of("1", "true", "yes", "y", "on").contains(text)) {
            return true;
        }
        if (Set.of("0", "false", "no", "n", "off").contains(text)) {
            return false;
        }
        return fallback;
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

    private record PortalDefinition(String moduleKey, String workflowVersion, WaitUntilState waitUntil, List<String> urls, LoginSelectors loginSelectors) {
    }

    private record LoginSelectors(List<String> usernameSelectors, List<String> passwordSelectors, List<String> challengeSelectors, List<String> submitSelectors) {
    }

    private record NavigationResult(Page page, String openedUrl) {
    }

    private record FillOutcome(boolean provided, boolean filled, String selector, String reason) {
    }

    private static final class PageRef {
        private Page page;
    }
}
