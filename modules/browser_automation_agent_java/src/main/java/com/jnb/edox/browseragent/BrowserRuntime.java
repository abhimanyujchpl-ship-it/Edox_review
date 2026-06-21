package com.jnb.edox.browseragent;

import com.microsoft.playwright.BrowserContext;
import com.microsoft.playwright.BrowserType;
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
    private static final Set<String> SUPPORTED_ACTIONS = Set.of("smoke_open_portal", "open_login", "prepare_login", "login_wait", "download_wait", "gst_returns_dashboard", "gst_ims_download_wait");
    private static final Set<String> CREDENTIAL_AWARE_ACTIONS = Set.of("prepare_login", "login_wait", "download_wait", "gst_returns_dashboard", "gst_ims_download_wait");
    private static final Set<String> GST_POST_LOGIN_ACTIONS = Set.of("gst_returns_dashboard", "gst_ims_download_wait");
    private static final String GST_SERVICES_DASHBOARD_URL = "https://services.gst.gov.in/services/auth/dashboard";
    private static final String GST_SERVICES_FOWELCOME_URL = "https://services.gst.gov.in/services/auth/fowelcome";
    private static final String GST_RETURNS_DASHBOARD_URL = "https://return.gst.gov.in/returns/auth/dashboard";
    private static final String GST_RETURNS_MANAGER_URL = "https://return.gst.gov.in/returns/auth/managertnprofile";
    private static final String GST_IMS_DASHBOARD_URL = "https://return.gst.gov.in/imsweb/auth/imsDashboard";
    private static final String GST_IMS_OFFLINE_DOWNLOAD_URL = "https://return.gst.gov.in/imsweb/auth/imsoffline/download";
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
                if ("prepare_login".equals(action) || "login_wait".equals(action) || GST_POST_LOGIN_ACTIONS.contains(action)) {
                    prefill = prefillCredentials(page, portal, job);
                    long loginWaitMs = loginWaitMillis(job, 45000L);
                    if (shouldWaitForManualLogin(page, portal) && loginWaitMs > 0) {
                        page.waitForTimeout(loginWaitMs);
                        manualWaitMs += loginWaitMs;
                    }
                }
                if (GST_POST_LOGIN_ACTIONS.contains(action)) {
                    gstNavigation = navigateGstPostLogin(page, action, job, attemptedUrls, timeout);
                    long downloadWaitMs = "gst_ims_download_wait".equals(action) ? downloadWaitMillis(job, 60000L) : downloadWaitMillis(job, 15000L);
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
        if ("download_wait".equals(action)) {
            return "Use the visible " + module + " browser window to start the required portal download before the wait window ends.";
        }
        return "Use the visible " + module + " browser window to complete CAPTCHA/OTP and submit login before the wait window ends.";
    }

    private static Map<String, Object> navigateGstPostLogin(Page page, String action, Map<String, Object> job, List<String> attemptedUrls, double timeout) {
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
        if (lastFailure != null && reachedUrl.isBlank()) {
            result.put("last_error", firstText(lastFailure.getMessage(), lastFailure.toString()));
        }
        return result;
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
