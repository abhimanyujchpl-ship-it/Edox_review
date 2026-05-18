from __future__ import annotations

import asyncio
import base64
import os
import re
import shutil
import tempfile
import time
from datetime import timedelta
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from ..models.session_store import TracesBrowserSession, TracesSessionStore, utcnow

TRACES_LOGIN_URL = "https://traces.tdscpc.gov.in/auth/login/loginScreen"
LOGIN_URL_MARKERS = ("auth/login", "loginscreen")
INVALID_CAPTCHA_PATTERNS = (
    "invalid captcha",
    "incorrect captcha",
    "captcha is not valid",
    "captcha mismatch",
    "enter valid captcha",
)
INVALID_CREDENTIAL_PATTERNS = (
    "invalid user id",
    "invalid userid",
    "invalid password",
    "user id or password is invalid",
)
CAPTCHA_SELECTORS = (
    "img[src*='captcha' i]",
    "img[id*='captcha' i]",
    "img[name*='captcha' i]",
    "img[alt*='captcha' i]",
    "canvas",
    "#captcha",
    ".captcha",
    "[id*='Captcha']",
    "[class*='captcha' i]",
)
CAPTCHA_PAGE_SETTLE_MS = 1400
CAPTCHA_NETWORK_IDLE_TIMEOUT_MS = 3500
CAPTCHA_SELECTOR_VISIBLE_TIMEOUT_MS = 1200
CAPTCHA_SEARCH_TIMEOUT_MS = 20000
CAPTCHA_FAST_DOM_READY_TIMEOUT_MS = 2200
CAPTCHA_FAST_NETWORK_IDLE_TIMEOUT_MS = 900
CAPTCHA_FAST_PAGE_SETTLE_MS = 250
CAPTCHA_FAST_SEARCH_TIMEOUT_MS = 2500
CAPTCHA_FIXED_CLIP_X1 = 174
CAPTCHA_FIXED_CLIP_Y1 = 687
CAPTCHA_FIXED_CLIP_X2 = 545
CAPTCHA_FIXED_CLIP_Y2 = 737
CAPTCHA_FIXED_CLIP_MIN_BYTES = 1200
TRACES_CAPTCHA_ENTRY_FOCUS_X = 199.0
TRACES_CAPTCHA_ENTRY_FOCUS_Y = 550.0
TRACES_CAPTCHA_REFRESH_FOCUS_X = 580.0
TRACES_CAPTCHA_REFRESH_FOCUS_Y = 510.0
FAST_LOGIN_BOOT_WAIT_MS = 2000
FIELD_SELECTOR_VISIBLE_TIMEOUT_MS = 800
FIELD_SELECTOR_DISCOVERY_RETRIES = 1
FLUTTER_FOCUS_TIMEOUT_MS = 500
FLUTTER_TAB_PRESSES = 1
FLUTTER_LABEL_CLICK_MAX_POINTS = 12
FLUTTER_BOOTSTRAP_WAIT_MS = 2500
FAST_INTERACTION_WAIT_MS = 60
FAST_KEYBOARD_TYPE_DELAY_MS = 18
FAST_SELECTOR_ATTEMPT_TIMEOUT_MS = 220
TRACES_TAB_NAVIGATION_WAIT_MS = 110
TRACES_TAB_TO_LOGIN_MAX_STEPS = 14
TRACES_TABS_AFTER_USER_TO_PASSWORD = 2
TRACES_TABS_AFTER_CAPTCHA_TO_LOGIN = 2
CAPTCHA_REFRESH_CAPTURE_ATTEMPTS = 2
CAPTCHA_REFRESH_CAPTURE_TIMEOUT_MS = 3200
CAPTCHA_REFRESH_CAPTURE_PAUSE_MS = 280
CAPTCHA_REFRESH_QUICK_CLIP_ATTEMPTS = 3
CAPTCHA_REFRESH_QUICK_CLIP_PAUSE_MS = 180
FAST_CLICK_OFFSETS = (
    (0, 0),
    (12, 0),
    (-12, 0),
    (0, 10),
    (0, -10),
)
FIXED_FOCUS_BASE_VIEWPORT_WIDTH = 1366.0
FIXED_FOCUS_BASE_VIEWPORT_HEIGHT = 768.0
FIXED_FOCUS_PROBE_STEP_X = 20.0
FIXED_FOCUS_PROBE_STEP_Y = 15.0
FIXED_FOCUS_PROBE_RADIUS_X = 40.0
FIXED_FOCUS_PROBE_RADIUS_Y = 30.0
TRACES_VIEWPORT_WIDTH = 1366
TRACES_VIEWPORT_HEIGHT = 768
TRACES_USER_FOCUS_X = 196.0
TRACES_USER_FOCUS_Y = 191.0
TRACES_PASSWORD_FOCUS_X = 193.0
TRACES_PASSWORD_FOCUS_Y = 393.0
SERVICE_BUILD = "traces-service-2026-05-12v"


class TracesAutomationService:
    def __init__(
        self,
        session_store: TracesSessionStore,
        *,
        session_ttl_minutes: int = 25,
        headless: bool | None = None,
    ) -> None:
        self._session_store = session_store
        self._session_ttl = timedelta(minutes=max(5, int(session_ttl_minutes)))
        self._headless = bool(headless if headless is not None else os.getenv("TRACES_PLAYWRIGHT_HEADLESS", "true").lower() != "false")
        self._default_timeout_ms = int(os.getenv("TRACES_PLAYWRIGHT_TIMEOUT_MS", "30000"))
        self._navigation_timeout_ms = int(os.getenv("TRACES_PLAYWRIGHT_NAV_TIMEOUT_MS", "90000"))
        self._enable_slow_field_scan = os.getenv("TRACES_ENABLE_SLOW_FIELD_SCAN", "false").strip().lower() == "true"
        self._start_captcha_capture_timeout_ms = int(os.getenv("TRACES_START_CAPTCHA_CAPTURE_TIMEOUT_MS", "3500"))
        self._user_data_root = Path(tempfile.gettempdir()) / "edox_traces_browser_profiles"
        self._user_data_root.mkdir(parents=True, exist_ok=True)
        self._cleanup_lock = asyncio.Lock()
        self._captcha_prefetch_tasks: dict[str, asyncio.Task[Any]] = {}

    async def start_session(self, tan: str, password: str, actor: str, show_browser: bool = False) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._session_store.get_or_create(actor=actor, tan=tan, user_data_root=self._user_data_root)
        desired_headless = not bool(show_browser)

        async with session.lock:
            session.service_build = SERVICE_BUILD
            if session.headless is None:
                session.headless = desired_headless
            elif session.headless != desired_headless:
                await self._close_session_resources(
                    session=session,
                    reason="Reopening TRACES browser with updated visibility mode.",
                    remove_from_store=False,
                )
                session.headless = desired_headless

            try:
                session.captcha_image = ""
                self._push_session_event(session, state="starting", message="Initializing TRACES browser session.")
                await self._session_store.update(session)
                await self._ensure_browser_session(session)
                page = self._require_page(session)
                try:
                    await page.context.clear_cookies()
                except Exception:
                    # If cookie clear fails, continue and refresh through login page directly.
                    pass

                self._push_session_event(session, state="opening_login", message="Opening TRACES login page.", page=page)
                await self._session_store.update(session)
                await self._open_login_and_fill(
                    page=page,
                    tan=tan,
                    password=password,
                    session=session,
                    autofill_credentials=False,
                )
                self._push_session_event(
                    session,
                    state="awaiting_manual_credentials",
                    message="TRACES opened. Fill User ID and Password manually in portal, then continue with CAPTCHA.",
                    page=page,
                )
                session.captcha_image = ""

                self._push_session_event(session, state="capturing_captcha", message="Capturing captcha from TRACES login page.", page=page)
                captcha_image: str | None = None
                quick_clip = await self._capture_fixed_captcha_region(page)
                if quick_clip:
                    captcha_image = f"data:image/png;base64,{base64.b64encode(quick_clip).decode('ascii')}"
                    self._push_session_event(
                        session,
                        state="capturing_captcha",
                        message="Captcha preview captured quickly from fixed region.",
                        page=page,
                    )
                if not captcha_image:
                    captcha_image = await self._capture_captcha_image(
                        page,
                        allow_missing=True,
                        session=session,
                        timeout_ms=max(1200, self._start_captcha_capture_timeout_ms),
                        fast_mode=True,
                    )
                if captcha_image:
                    session.captcha_image = captcha_image
                    self._push_session_event(
                        session,
                        state="awaiting_captcha",
                        message="Captcha is ready. Enter captcha and continue authentication.",
                        page=page,
                    )
                else:
                    self._push_session_event(
                        session,
                        state="awaiting_captcha",
                        message="Captcha is loading on TRACES. You can refresh CAPTCHA and continue.",
                        page=page,
                    )
                    self._schedule_captcha_prefetch(session.session_id)
                session.authenticated = False
                session.touch()
                await self._session_store.update(session)

                return {
                    "success": True,
                    "sessionId": session.session_id,
                    "captchaImage": session.captcha_image,
                    "state": session.state,
                    "message": session.message,
                    "currentUrl": session.current_url,
                    "updatedAt": session.updated_at.isoformat(),
                    "alreadyAuthenticated": False,
                    "browserVisible": not bool(session.headless),
                    "serviceBuild": session.service_build or SERVICE_BUILD,
                    "events": session.debug_events[-20:],
                }
            except HTTPException as exc:
                self._push_session_event(
                    session,
                    state="start_failed",
                    message=self._extract_error_detail(exc),
                    page=session.page,
                )
                session.authenticated = False
                await self._session_store.update(session)
                return {
                    "success": False,
                    "sessionId": session.session_id,
                    "captchaImage": session.captcha_image,
                    "state": session.state,
                    "message": session.message,
                    "currentUrl": session.current_url,
                    "updatedAt": session.updated_at.isoformat(),
                    "alreadyAuthenticated": False,
                    "browserVisible": not bool(session.headless),
                    "serviceBuild": session.service_build or SERVICE_BUILD,
                    "events": session.debug_events[-20:],
                }

    async def submit_captcha(
        self,
        session_id: str,
        captcha: str,
        actor: str,
        password: str = "",
        auto_login: bool = True,
    ) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._get_session_for_actor(session_id=session_id, actor=actor)

        async with session.lock:
            page = self._require_page(session)
            captcha_value = str(captcha or "").strip()
            if not captcha_value:
                raise HTTPException(status_code=400, detail="Captcha is required")
            password_value = str(password or "")
            if auto_login and not password_value.strip():
                raise HTTPException(status_code=400, detail="Password is required for TRACES auto login")

            self._push_session_event(session, state="submitting_captcha", message="Submitting captcha on TRACES.", page=page)
            await self._session_store.update(session)
            login_submitted = False
            if auto_login:
                login_submitted = await self._submit_login_using_tab_sequence(
                    page=page,
                    tan=session.tan,
                    password=password_value,
                    captcha_value=captcha_value,
                    session=session,
                )
                if not login_submitted:
                    self._push_session_event(
                        session,
                        state="auto_login_tab_fallback",
                        message=(
                            "Tab-sequence autofill could not submit login. "
                            "Retrying with selector/coordinate fallback."
                        ),
                        page=page,
                    )

            if not login_submitted:
                await self._fill_login_credentials_for_manual_submit(
                    page=page,
                    tan=session.tan,
                    password=password_value,
                    session=session,
                )
                await self._fill_captcha(page, captcha_value, session=session)

                if not auto_login:
                    self._push_session_event(
                        session,
                        state="ready_for_manual_login",
                        message=(
                            "User ID, password, and CAPTCHA are filled in TRACES portal. "
                            "Click Login in the portal window to continue."
                        ),
                        page=page,
                    )
                    session.authenticated = False
                    session.touch()
                    await self._session_store.update(session)
                    return {
                        "success": True,
                        "sessionId": session.session_id,
                        "captchaImage": session.captcha_image,
                        "state": session.state,
                        "message": session.message,
                        "currentUrl": session.current_url,
                        "updatedAt": session.updated_at.isoformat(),
                        "browserVisible": not bool(session.headless),
                        "serviceBuild": session.service_build or SERVICE_BUILD,
                        "events": session.debug_events[-20:],
                    }

                await self._click_login(page)

            outcome = await self._evaluate_login_outcome(page)
            self._push_session_event(
                session,
                state=str(outcome.get("state") or "failed"),
                message=str(outcome.get("message") or "Authentication did not complete."),
                page=page,
            )
            session.authenticated = bool(outcome.get("success"))
            if session.authenticated:
                session.captcha_image = ""
            session.touch()
            await self._session_store.update(session)

            outcome_state = str(outcome.get("state") or "").strip().lower()
            payload: dict[str, Any] = {
                "success": bool(outcome.get("success")),
                "sessionId": session.session_id,
                "captchaImage": session.captcha_image,
                "state": session.state,
                "message": session.message,
                "currentUrl": session.current_url,
                "updatedAt": session.updated_at.isoformat(),
                "browserVisible": not bool(session.headless),
                "serviceBuild": session.service_build or SERVICE_BUILD,
                "events": session.debug_events[-20:],
            }
            if not payload["success"]:
                if outcome_state == "captcha_invalid":
                    self._push_session_event(
                        session,
                        state="refreshing_captcha",
                        message="Invalid captcha detected. Refreshing captcha for retry.",
                        page=page,
                    )
                    refreshed = await self._click_captcha_refresh(page, session=session)
                    if refreshed:
                        await page.wait_for_timeout(1200)
                        payload["message"] = "Invalid captcha. A new captcha is ready; please retry."
                captcha_image = await self._capture_captcha_image(page, allow_missing=True, session=session)
                if captcha_image:
                    session.captcha_image = captcha_image
                    session.touch()
                    await self._session_store.update(session)
                    payload["captchaImage"] = captcha_image
                else:
                    self._schedule_captcha_prefetch(session.session_id)
            return payload

    async def refresh_captcha(self, session_id: str, actor: str) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._get_session_for_actor(session_id=session_id, actor=actor)

        async with session.lock:
            page = self._require_page(session)
            self._push_session_event(session, state="refreshing_captcha", message="Refreshing captcha image.", page=page)
            await self._session_store.update(session)
            previous_captcha_image = str(session.captcha_image or "")
            refreshed = await self._click_captcha_refresh(page, session=session)
            if not refreshed:
                self._push_session_event(
                    session,
                    state="refreshing_captcha",
                    message="Captcha refresh control not found. Retrying captcha capture from current page.",
                    page=page,
                )
            await page.wait_for_timeout(CAPTCHA_REFRESH_CAPTURE_PAUSE_MS)

            captcha_image = await self._capture_captcha_after_refresh(
                page=page,
                session=session,
                previous_captcha_image=previous_captcha_image,
            )

            if (not captcha_image) or (previous_captcha_image and captcha_image == previous_captcha_image):
                self._push_session_event(
                    session,
                    state="refreshing_captcha",
                    message="Captcha image unchanged after refresh click. Retrying with forced refresh coordinate click.",
                    page=page,
                )
                forced_refreshed = await self._click_captcha_refresh(page, session=session, force_coordinate=True)
                if forced_refreshed:
                    await page.wait_for_timeout(CAPTCHA_REFRESH_CAPTURE_PAUSE_MS + 250)
                    captcha_image = await self._capture_captcha_after_refresh(
                        page=page,
                        session=session,
                        previous_captcha_image=previous_captcha_image,
                    )

            if captcha_image:
                session.captcha_image = captcha_image
                refresh_message = "Captcha refreshed from TRACES portal. Enter the new captcha and continue."
            else:
                session.captcha_image = previous_captcha_image
                refresh_message = (
                    "Captcha refresh click was sent to TRACES portal, but updated captcha image is still loading. "
                    "Click Refresh CAPTCHA once more."
                )
                self._schedule_captcha_prefetch(session.session_id)

            self._push_session_event(
                session,
                state="awaiting_captcha",
                message=refresh_message,
                page=page,
            )
            session.touch()
            await self._session_store.update(session)
            return {
                "success": True,
                "sessionId": session.session_id,
                "captchaImage": session.captcha_image,
                "state": session.state,
                "message": session.message,
                "currentUrl": session.current_url,
                "updatedAt": session.updated_at.isoformat(),
                "browserVisible": not bool(session.headless),
                "serviceBuild": session.service_build or SERVICE_BUILD,
                "events": session.debug_events[-20:],
            }

    async def _capture_captcha_after_refresh(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None,
        previous_captcha_image: str,
    ) -> str | None:
        previous = str(previous_captcha_image or "")
        for attempt in range(1, CAPTCHA_REFRESH_QUICK_CLIP_ATTEMPTS + 1):
            quick_clip = await self._capture_fixed_captcha_region(page)
            if quick_clip:
                quick_image = f"data:image/png;base64,{base64.b64encode(quick_clip).decode('ascii')}"
                if (not previous) or quick_image != previous:
                    if session:
                        self._push_session_event(
                            session,
                            state="capturing_captcha",
                            message=f"Quick captcha clip captured after refresh (attempt {attempt}).",
                            page=page,
                        )
                    return quick_image
                if session:
                    self._push_session_event(
                        session,
                        state="capturing_captcha",
                        message=f"Quick captcha clip unchanged after refresh (attempt {attempt}).",
                        page=page,
                    )
            elif session:
                self._push_session_event(
                    session,
                    state="capturing_captcha",
                    message=f"Quick captcha clip unavailable after refresh (attempt {attempt}).",
                    page=page,
                )

            if attempt < CAPTCHA_REFRESH_QUICK_CLIP_ATTEMPTS:
                await page.wait_for_timeout(CAPTCHA_REFRESH_QUICK_CLIP_PAUSE_MS)

        for attempt in range(1, CAPTCHA_REFRESH_CAPTURE_ATTEMPTS + 1):
            captcha_image = await self._capture_captcha_image(
                page,
                allow_missing=True,
                session=session,
                timeout_ms=CAPTCHA_REFRESH_CAPTURE_TIMEOUT_MS,
                fast_mode=True,
            )
            if captcha_image and captcha_image != previous:
                return captcha_image

            if session:
                if captcha_image and previous and captcha_image == previous:
                    msg = f"Captcha capture attempt {attempt} returned unchanged image."
                elif captcha_image:
                    msg = f"Captcha capture attempt {attempt} returned image."
                else:
                    msg = f"Captcha capture attempt {attempt} found no image yet."
                self._push_session_event(
                    session,
                    state="capturing_captcha",
                    message=msg,
                    page=page,
                )

            if attempt < CAPTCHA_REFRESH_CAPTURE_ATTEMPTS:
                await page.wait_for_timeout(CAPTCHA_REFRESH_CAPTURE_PAUSE_MS + (attempt * 180))
        return None

    async def get_status(self, session_id: str, actor: str) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._get_session_for_actor(session_id=session_id, actor=actor)
        normalized_state = str(session.state or "").strip().lower()
        if (not session.authenticated) and (not session.captcha_image) and normalized_state in {
            "capturing_captcha",
            "awaiting_captcha",
            "credentials_filled",
            "opening_login",
        }:
            self._schedule_captcha_prefetch(session.session_id)
        return {
            "success": True,
            "sessionId": session.session_id,
            "state": session.state,
            "message": session.message,
            "authenticated": session.authenticated,
            "captchaImage": session.captcha_image,
            "currentUrl": session.current_url,
            "createdAt": session.created_at.isoformat(),
            "updatedAt": session.updated_at.isoformat(),
            "browserVisible": not bool(session.headless),
            "serviceBuild": session.service_build or SERVICE_BUILD,
            "events": session.debug_events[-20:],
        }

    async def stop_session(self, session_id: str, actor: str) -> dict[str, Any]:
        session = await self._get_session_for_actor(session_id=session_id, actor=actor)
        build = session.service_build or SERVICE_BUILD
        async with session.lock:
            await self._close_session_resources(session=session, reason="Session stopped by user", remove_from_store=True)
        return {
            "success": True,
            "sessionId": session_id,
            "state": "stopped",
            "message": "TRACES session stopped.",
            "serviceBuild": build,
        }

    async def cleanup_expired_sessions(self) -> None:
        async with self._cleanup_lock:
            sessions = await self._session_store.list_sessions()
            if not sessions:
                return
            now = utcnow()
            for session in sessions:
                async with session.lock:
                    if now - session.updated_at <= self._session_ttl:
                        continue
                    await self._close_session_resources(
                        session=session,
                        reason="Session expired due to inactivity.",
                        remove_from_store=True,
                    )

    async def _get_session_for_actor(self, session_id: str, actor: str) -> TracesBrowserSession:
        clean_id = str(session_id or "").strip()
        if not clean_id:
            raise HTTPException(status_code=400, detail="sessionId is required")
        session = await self._session_store.get_for_actor(clean_id, actor)
        if not session:
            raise HTTPException(status_code=404, detail="TRACES session not found")
        return session

    async def _ensure_browser_session(self, session: TracesBrowserSession) -> None:
        if session.page and session.context and session.playwright:
            try:
                _ = session.page.url
                return
            except Exception:
                await self._close_session_resources(session=session, reason="Resetting stale browser session", remove_from_store=False)

        async_playwright = self._get_async_playwright()
        try:
            playwright = await async_playwright().start()
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Unable to initialize Playwright runtime: {exc}") from exc

        try:
            headless_mode = self._headless if session.headless is None else bool(session.headless)
            launch_args = [
                "--disable-blink-features=AutomationControlled",
                "--disable-dev-shm-usage",
                "--no-first-run",
                "--no-default-browser-check",
            ]
            launch_options: dict[str, Any] = {
                "user_data_dir": str(session.user_data_dir),
                "headless": headless_mode,
                "args": launch_args,
            }
            if headless_mode:
                launch_options["viewport"] = {"width": TRACES_VIEWPORT_WIDTH, "height": TRACES_VIEWPORT_HEIGHT}
                launch_args.append(f"--window-size={TRACES_VIEWPORT_WIDTH},{TRACES_VIEWPORT_HEIGHT}")
            else:
                # Keep a real browser window for coordinate automation.
                launch_options["no_viewport"] = True
                launch_args.append("--start-maximized")

            context = await playwright.chromium.launch_persistent_context(**launch_options)
        except Exception as exc:
            try:
                await playwright.stop()
            except Exception:
                pass
            raise HTTPException(
                status_code=500,
                detail=(
                    "Unable to launch Playwright Chromium context. "
                    "Ensure `playwright` package is installed and Chromium is provisioned."
                ),
            ) from exc

        page = context.pages[0] if context.pages else await context.new_page()
        if headless_mode:
            try:
                await page.set_viewport_size({"width": TRACES_VIEWPORT_WIDTH, "height": TRACES_VIEWPORT_HEIGHT})
            except Exception:
                pass
        else:
            try:
                await page.evaluate(
                    """
                    () => {
                      try {
                        window.moveTo(0, 0);
                        window.resizeTo(screen.availWidth, screen.availHeight);
                      } catch (_) {
                        // Ignore browser window-management restrictions.
                      }
                    }
                    """
                )
            except Exception:
                pass
        page.set_default_timeout(self._default_timeout_ms)
        page.set_default_navigation_timeout(self._navigation_timeout_ms)

        session.playwright = playwright
        session.context = context
        session.page = page
        self._push_session_event(session, state="browser_ready", message="Browser session ready.", page=page)
        session.touch()

    def _get_async_playwright(self):  # type: ignore[no-untyped-def]
        try:
            from playwright.async_api import async_playwright
        except Exception as exc:
            raise HTTPException(
                status_code=500,
                detail=(
                    "Playwright dependency is unavailable. "
                    "Install backend dependency `playwright` and run `playwright install chromium`."
                ),
            ) from exc
        return async_playwright

    async def _open_login_and_fill(
        self,
        *,
        page: Any,
        tan: str,
        password: str,
        session: TracesBrowserSession | None = None,
        autofill_credentials: bool = True,
    ) -> None:
        portal_open_start = time.perf_counter()
        last_error: Exception | None = None
        for attempt in range(1, 4):
            try:
                await page.goto(TRACES_LOGIN_URL, wait_until="domcontentloaded", timeout=self._navigation_timeout_ms)
                break
            except Exception as exc:
                last_error = exc
                if attempt >= 3:
                    raise HTTPException(status_code=502, detail=f"Unable to open TRACES login page: {exc}") from exc
                await page.wait_for_timeout(min(600, FAST_INTERACTION_WAIT_MS * attempt * 2))
        if last_error and page.url == "":
            raise HTTPException(status_code=502, detail="Unable to open TRACES login page")

        await self._wait_for_fast_login_boot(page=page, session=session)
        portal_elapsed_ms = int((time.perf_counter() - portal_open_start) * 1000)
        if session:
            self._push_session_event(
                session,
                state="opening_login",
                message=f"TRACES portal open/boot ready in {portal_elapsed_ms}ms.",
                page=page,
            )

        await self._guard_traces_page(page)
        await self._enforce_browser_zoom_100(page)

        deductor_clicked = await self._click_first(
            page,
            [
                page.get_by_role("tab", name=re.compile(r"deductor(?:\s*/\s*collector)?", re.IGNORECASE)),
                page.get_by_role("button", name=re.compile(r"deductor(?:\s*/\s*collector)?", re.IGNORECASE)),
                page.get_by_text(re.compile(r"\bDeductor(?:\s*/\s*Collector)?\b", re.IGNORECASE)),
                page.locator("[role='tab']:has-text('Deductor')"),
                page.locator("button:has-text('Deductor')"),
                page.locator("a:has-text('Deductor')"),
                page.locator("a:has-text('Deductor/Collector')"),
                page.locator("label:has-text('Deductor')"),
            ],
            action_name="Deductor tab",
            required=False,
        )
        if deductor_clicked:
            await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)

        contexts = self._contexts_for_page(page)
        if session:
            self._push_session_event(
                session,
                state="opening_login",
                message=f"Detected {len(contexts)} page context(s) for autofill.",
                page=page,
            )
        await self._set_sub_user_no(page, contexts=contexts)
        if not autofill_credentials:
            if session:
                self._push_session_event(
                    session,
                    state="opening_login",
                    message="Skipping TAN/password autofill. Manual entry mode is enabled.",
                    page=page,
                )
            await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)
            return

        if session:
            self._push_session_event(session, state="filling_user_id", message="Locating TAN/User ID field.", page=page)
        tan_start = time.perf_counter()
        tan_value = str(tan or "").strip().upper()
        user_filled = await self._try_flutter_field_fill(
            page=page,
            contexts=contexts,
            value=tan_value,
            field_name="TAN/User ID",
            focus_hints=("user id", "userid", "tan", "deductor", "collector"),
            fixed_focus_point=(TRACES_USER_FOCUS_X, TRACES_USER_FOCUS_Y),
            session=session,
            attempt_state="flutter_autofill_user_attempt",
            success_message="TAN/User ID autofilled via Flutter fallback.",
            failure_message="Flutter fallback could not locate TAN/User ID field.",
            prefer_password_editor=False,
        )
        tan_elapsed_ms = int((time.perf_counter() - tan_start) * 1000)
        if not user_filled:
            if session:
                self._push_session_event(
                    session,
                    state="filling_user_id",
                    message=f"TAN/User ID autofill failed after {tan_elapsed_ms}ms.",
                    page=page,
                )
            hint = await self._page_hint(page)
            raise HTTPException(
                status_code=502,
                detail=(
                    f"Unable to focus and type TAN/User ID on TRACES page using selectors and coordinate fallback "
                    f"({hint}) [{SERVICE_BUILD}]"
                ),
            )
        if session:
            self._push_session_event(
                session,
                state="filling_user_id",
                message=f"TAN/User ID autofilled in {tan_elapsed_ms}ms.",
                page=page,
            )

        if session:
            self._push_session_event(session, state="filling_password", message="Locating password field.", page=page)
        password_value = str(password or "")
        if password_value.strip():
            password_start = time.perf_counter()
            password_filled = await self._try_flutter_field_fill(
                page=page,
                contexts=contexts,
                value=password_value,
                field_name="Password",
                focus_hints=("password", "pass code", "passcode"),
                fixed_focus_point=(TRACES_PASSWORD_FOCUS_X, TRACES_PASSWORD_FOCUS_Y),
                session=session,
                attempt_state="flutter_autofill_password_attempt",
                success_message="Password autofilled via Flutter fallback.",
                failure_message="Flutter fallback could not locate password field.",
                prefer_password_editor=True,
            )
            password_elapsed_ms = int((time.perf_counter() - password_start) * 1000)
            if not password_filled:
                if session:
                    self._push_session_event(
                        session,
                        state="filling_password",
                        message=f"Password autofill failed after {password_elapsed_ms}ms.",
                        page=page,
                    )
                hint = await self._page_hint(page)
                raise HTTPException(
                    status_code=502,
                    detail=(
                        f"Unable to focus and type Password on TRACES page using selectors and coordinate fallback "
                        f"({hint}) [{SERVICE_BUILD}]"
                    ),
                )
            if session:
                self._push_session_event(
                    session,
                    state="filling_password",
                    message=f"Password autofilled in {password_elapsed_ms}ms.",
                    page=page,
                )
        elif session:
            self._push_session_event(
                session,
                state="filling_password",
                message="Password not provided. TRACES opened; enter password manually in portal if needed.",
                page=page,
            )
        await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)

    async def _wait_for_fast_login_boot(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> None:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + (FAST_LOGIN_BOOT_WAIT_MS / 1000)
        while loop.time() < deadline:
            try:
                readiness = await page.evaluate(
                    """
                    () => {
                      const hasSemantics = !!document.querySelector(
                        "flt-semantics[aria-label], flt-semantics[role], flt-semantics-placeholder[aria-label], input, textarea, [role='textbox']"
                      );
                      const txt = String(document.body?.innerText || "").toLowerCase();
                      const hasLoginText = (
                        txt.includes("deductor")
                        || txt.includes("collector")
                        || txt.includes("tan")
                        || txt.includes("user id")
                        || txt.includes("password")
                        || txt.includes("captcha")
                        || txt.includes("verification code")
                      );
                      return { hasSemantics, hasLoginText };
                    }
                    """
                )
            except Exception:
                readiness = None

            if isinstance(readiness, dict):
                if bool(readiness.get("hasSemantics")) or bool(readiness.get("hasLoginText")):
                    return

            remaining_ms = int((deadline - loop.time()) * 1000)
            if remaining_ms <= 0:
                break
            await page.wait_for_timeout(min(80, max(20, remaining_ms)))

        if session:
            self._push_session_event(
                session,
                state="opening_login",
                message=f"Fast login boot wait reached {FAST_LOGIN_BOOT_WAIT_MS}ms timeout.",
                page=page,
            )

    async def _ensure_flutter_semantics_enabled(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None,
    ) -> None:
        async def _has_interactive_nodes() -> bool:
            try:
                result = await page.evaluate(
                    """
                    () => {
                      const inputCount = document.querySelectorAll("input, textarea, [contenteditable='true']").length;
                      const semanticsCount = document.querySelectorAll("flt-semantics[aria-label], flt-semantics[role]").length;
                      return inputCount > 0 || semanticsCount > 0;
                    }
                    """
                )
                return bool(result)
            except Exception:
                return False

        if await _has_interactive_nodes():
            return

        if session:
            self._push_session_event(
                session,
                state="opening_login",
                message="Enabling TRACES accessibility layer for field detection.",
                page=page,
            )

        for _ in range(3):
            try:
                await page.evaluate(
                    """
                    () => {
                      const placeholder = document.querySelector("flt-semantics-placeholder[aria-label*='Enable accessibility' i]")
                        || document.querySelector("flt-semantics-placeholder");
                      if (!placeholder) return false;
                      const trigger = (type, init) => placeholder.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, ...(init || {}) }));
                      placeholder.click();
                      placeholder.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
                      placeholder.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
                      placeholder.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
                      trigger("focus");
                      return true;
                    }
                    """
                )
            except Exception:
                pass
            await page.wait_for_timeout(80)
            if await _has_interactive_nodes():
                return

        # TRACES Flutter shell sometimes takes additional time to mount editable nodes
        # even after DOMContentLoaded. Poll briefly before giving up.
        bootstrap_deadline = int(FLUTTER_BOOTSTRAP_WAIT_MS)
        waited_ms = 0
        while waited_ms < bootstrap_deadline:
            await page.wait_for_timeout(80)
            waited_ms += 80
            if await _has_interactive_nodes():
                return

    async def _set_sub_user_no(self, page: Any, *, contexts: list[Any] | None = None) -> None:
        search_contexts = contexts or self._contexts_for_page(page)
        radio_candidates: list[Any] = []
        for context in search_contexts:
            radio_candidates.extend(
                [
                    context.get_by_label(re.compile(r"sub[\s-]*user.*no", re.IGNORECASE)),
                    context.locator("input[type='radio'][value='N']"),
                    context.locator("input[type='radio'][value='No']"),
                    context.locator("input[type='radio'][id*='sub' i][id*='no' i]"),
                    context.locator("input[type='radio'][name*='sub' i][value='0']"),
                ]
            )
        selected = await self._check_first(page, radio_candidates)
        if selected:
            return

        for context in search_contexts:
            select_candidates = [
                context.get_by_label(re.compile(r"sub[\s-]*user", re.IGNORECASE)),
                context.locator("select[name*='sub' i]"),
                context.locator("select[id*='sub' i]"),
            ]
            for candidate in select_candidates:
                try:
                    target = candidate.first
                    await target.wait_for(state="visible", timeout=800)
                    await target.select_option(label="No")
                    return
                except Exception:
                    try:
                        await target.select_option(value="N")
                        return
                    except Exception:
                        continue

    def _contexts_for_page(self, page: Any) -> list[Any]:
        contexts: list[Any] = [page]
        main_frame = getattr(page, "main_frame", None)
        frames = list(getattr(page, "frames", []) or [])
        max_extra_contexts = 6
        for frame in frames:
            if frame == main_frame:
                continue
            try:
                frame_url = str(frame.url or "").strip().lower()
            except Exception:
                frame_url = ""
            if frame_url:
                if not (
                    "tdscpc.gov.in" in frame_url
                    or "traces" in frame_url
                    or frame_url.startswith("about:blank")
                ):
                    continue
            contexts.append(frame)
            if len(contexts) - 1 >= max_extra_contexts:
                break
        return contexts

    async def _enforce_browser_zoom_100(self, page: Any) -> None:
        # Keep page scale stable so fixed-coordinate captcha crop remains predictable.
        try:
            cdp = await page.context.new_cdp_session(page)
            await cdp.send("Emulation.setPageScaleFactor", {"pageScaleFactor": 1})
        except Exception:
            pass
        for combo in ("Control+0", "ControlOrMeta+0"):
            try:
                await page.keyboard.press(combo)
            except Exception:
                continue
        try:
            await page.evaluate(
                """
                () => {
                  document.documentElement.style.zoom = "100%";
                  if (document.body) document.body.style.zoom = "100%";
                }
                """
            )
        except Exception:
            pass

    async def _capture_fixed_captcha_region(self, page: Any) -> bytes | None:
        try:
            await page.evaluate("() => window.scrollTo(0, 0)")
        except Exception:
            pass
        await page.wait_for_timeout(60)

        viewport_width = 0
        viewport_height = 0
        try:
            viewport_size = getattr(page, "viewport_size", None) or {}
            viewport_width = int(viewport_size.get("width") or 0)
            viewport_height = int(viewport_size.get("height") or 0)
        except Exception:
            viewport_width = 0
            viewport_height = 0
        if viewport_width <= 0 or viewport_height <= 0:
            try:
                metrics = await page.evaluate(
                    """
                    () => ({
                      w: Math.max(window.innerWidth || 0, document.documentElement?.clientWidth || 0),
                      h: Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0),
                    })
                    """
                )
                viewport_width = int((metrics or {}).get("w") or 0)
                viewport_height = int((metrics or {}).get("h") or 0)
            except Exception:
                viewport_width = 0
                viewport_height = 0
        if viewport_width <= 0 or viewport_height <= 0:
            # last fallback to context default viewport used at launch
            viewport_width = TRACES_VIEWPORT_WIDTH
            viewport_height = TRACES_VIEWPORT_HEIGHT

        clip_x = max(0.0, float(CAPTCHA_FIXED_CLIP_X1))
        clip_y = max(0.0, float(CAPTCHA_FIXED_CLIP_Y1))
        clip_width = max(1.0, float(CAPTCHA_FIXED_CLIP_X2 - CAPTCHA_FIXED_CLIP_X1))
        clip_height = max(1.0, float(CAPTCHA_FIXED_CLIP_Y2 - CAPTCHA_FIXED_CLIP_Y1))

        if clip_x >= float(viewport_width) or clip_y >= float(viewport_height):
            return None

        clip_width = min(clip_width, float(viewport_width) - clip_x)
        clip_height = min(clip_height, float(viewport_height) - clip_y)
        if clip_width < 2 or clip_height < 2:
            return None

        try:
            clipped = await page.screenshot(
                type="png",
                clip={
                    "x": clip_x,
                    "y": clip_y,
                    "width": clip_width,
                    "height": clip_height,
                },
            )
            if not clipped:
                return None
            # Reject obviously invalid crops (usually blank/empty region).
            if len(clipped) < CAPTCHA_FIXED_CLIP_MIN_BYTES:
                return None
            return clipped
        except Exception:
            return None

    async def _capture_captcha_image(
        self,
        page: Any,
        *,
        allow_missing: bool = False,
        session: TracesBrowserSession | None = None,
        timeout_ms: int | None = None,
        fast_mode: bool = False,
    ) -> str | None:
        try:
            capture_coro = self.find_and_capture_captcha(page, session=session, fast_mode=fast_mode)
            if timeout_ms is not None and timeout_ms > 0:
                image_bytes = await asyncio.wait_for(capture_coro, timeout=max(0.2, float(timeout_ms) / 1000.0))
            else:
                image_bytes = await capture_coro
        except asyncio.TimeoutError:
            if allow_missing:
                return None
            raise HTTPException(status_code=504, detail="Captcha capture timed out. Please retry.")
        except HTTPException:
            if allow_missing:
                return None
            raise

        encoded = base64.b64encode(image_bytes).decode("ascii")
        return f"data:image/png;base64,{encoded}"

    def _schedule_captcha_prefetch(self, session_id: str) -> None:
        clean_id = str(session_id or "").strip()
        if not clean_id:
            return
        existing = self._captcha_prefetch_tasks.get(clean_id)
        if existing and not existing.done():
            return

        task = asyncio.create_task(self._prefetch_captcha_for_session(clean_id))
        self._captcha_prefetch_tasks[clean_id] = task

        def _cleanup(_: asyncio.Task[Any]) -> None:
            current = self._captcha_prefetch_tasks.get(clean_id)
            if current is task:
                self._captcha_prefetch_tasks.pop(clean_id, None)

        task.add_done_callback(_cleanup)

    def _cancel_captcha_prefetch(self, session_id: str) -> None:
        clean_id = str(session_id or "").strip()
        if not clean_id:
            return
        task = self._captcha_prefetch_tasks.pop(clean_id, None)
        if task and not task.done():
            task.cancel()

    async def _prefetch_captcha_for_session(self, session_id: str) -> None:
        try:
            # Let the start-session response return first, then try a full capture in background.
            await asyncio.sleep(0.08)
            session = await self._session_store.get(session_id)
            if not session:
                return
            async with session.lock:
                if session.authenticated or not session.page:
                    return
                if session.captcha_image:
                    return
                page = self._require_page(session)
                self._push_session_event(
                    session,
                    state="capturing_captcha",
                    message="Retrying captcha capture in background.",
                    page=page,
                )
                await self._session_store.update(session)
                captcha_image = await self._capture_captcha_image(
                    page,
                    allow_missing=True,
                    session=session,
                    timeout_ms=30000,
                    fast_mode=False,
                )
                if captcha_image:
                    session.captcha_image = captcha_image
                    self._push_session_event(
                        session,
                        state="awaiting_captcha",
                        message="Captcha is ready. Enter captcha and continue authentication.",
                        page=page,
                    )
                else:
                    self._push_session_event(
                        session,
                        state="awaiting_captcha",
                        message="Captcha is still loading on TRACES. Click Refresh CAPTCHA to retry.",
                        page=page,
                    )
                session.touch()
                await self._session_store.update(session)
        except asyncio.CancelledError:
            raise
        except Exception:
            return

    async def find_and_capture_captcha(
        self,
        page: Any,
        *,
        session: TracesBrowserSession | None = None,
        fast_mode: bool = False,
    ) -> bytes:
        capture_start = time.perf_counter()
        dom_ready_timeout_ms = CAPTCHA_FAST_DOM_READY_TIMEOUT_MS if fast_mode else 15000
        network_idle_timeout_ms = CAPTCHA_FAST_NETWORK_IDLE_TIMEOUT_MS if fast_mode else CAPTCHA_NETWORK_IDLE_TIMEOUT_MS
        page_settle_ms = CAPTCHA_FAST_PAGE_SETTLE_MS if fast_mode else CAPTCHA_PAGE_SETTLE_MS
        search_timeout_ms = CAPTCHA_FAST_SEARCH_TIMEOUT_MS if fast_mode else CAPTCHA_SEARCH_TIMEOUT_MS

        # TRACES can hydrate captcha late; wait for DOM + network settle before probing selectors.
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=dom_ready_timeout_ms)
        except Exception:
            pass
        try:
            await page.wait_for_load_state("networkidle", timeout=network_idle_timeout_ms)
        except Exception:
            pass
        if page_settle_ms > 0:
            await page.wait_for_timeout(page_settle_ms)

        await self._enforce_browser_zoom_100(page)
        clipped = await self._capture_fixed_captcha_region(page)
        if clipped:
            if session:
                capture_elapsed_ms = int((time.perf_counter() - capture_start) * 1000)
                self._push_session_event(
                    session,
                    state="capturing_captcha",
                    message=(
                        "Captcha captured from fixed region "
                        f"({CAPTCHA_FIXED_CLIP_X1},{CAPTCHA_FIXED_CLIP_Y1})-({CAPTCHA_FIXED_CLIP_X2},{CAPTCHA_FIXED_CLIP_Y2}) "
                        f"at 100% zoom in {capture_elapsed_ms}ms."
                    ),
                    page=page,
                )
            return clipped

        locator = await self._find_visible_captcha_locator(page, search_timeout_ms=search_timeout_ms)
        if locator:
            try:
                locator_image = await locator.screenshot(type="png")
                if session:
                    capture_elapsed_ms = int((time.perf_counter() - capture_start) * 1000)
                    self._push_session_event(
                        session,
                        state="capturing_captcha",
                        message=f"Captcha captured from selector fallback in {capture_elapsed_ms}ms.",
                        page=page,
                    )
                return locator_image
            except Exception:
                # Continue to debug screenshot fallback for better diagnostics.
                pass

        debug_path = await self._save_debug_login_screenshot(page, session=session)
        if session:
            capture_elapsed_ms = int((time.perf_counter() - capture_start) * 1000)
            debug_note = (
                f"Captcha not loaded on TRACES page after {capture_elapsed_ms}ms. Debug screenshot: {debug_path}"
                if debug_path
                else f"Captcha not loaded on TRACES page after {capture_elapsed_ms}ms. Debug screenshot capture failed."
            )
            self._push_session_event(session, state="captcha_not_found", message=debug_note, page=page)
        raise HTTPException(status_code=502, detail="Captcha not loaded. Please retry.")

    async def _find_visible_captcha_locator(self, page: Any, *, search_timeout_ms: int = CAPTCHA_SEARCH_TIMEOUT_MS) -> Any | None:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + (max(200, int(search_timeout_ms)) / 1000)

        main_locator = await self._find_visible_captcha_locator_in_context(page, deadline=deadline)
        if main_locator:
            return main_locator

        frames = list(getattr(page, "frames", []) or [])
        main_frame = getattr(page, "main_frame", None)
        for frame in frames:
            if frame == main_frame:
                continue
            frame_locator = await self._find_visible_captcha_locator_in_context(frame, deadline=deadline)
            if frame_locator:
                return frame_locator
        return None

    async def _find_visible_captcha_locator_in_context(self, context: Any, *, deadline: float) -> Any | None:
        loop = asyncio.get_running_loop()
        for selector in CAPTCHA_SELECTORS:
            remaining_ms = int((deadline - loop.time()) * 1000)
            if remaining_ms <= 0:
                return None

            locator = context.locator(selector).first
            try:
                count = await locator.count()
            except Exception:
                continue
            if count < 1:
                continue

            try:
                if await locator.is_visible():
                    if "canvas" in selector and not await self._looks_like_captcha_canvas(locator):
                        continue
                    return locator
                await locator.wait_for(
                    state="visible",
                    timeout=min(CAPTCHA_SELECTOR_VISIBLE_TIMEOUT_MS, max(200, remaining_ms)),
                )
                if "canvas" in selector and not await self._looks_like_captcha_canvas(locator):
                    continue
                return locator
            except Exception:
                continue
        return None

    async def _looks_like_captcha_canvas(self, locator: Any) -> bool:
        try:
            box = await locator.bounding_box()
        except Exception:
            return False
        if not box:
            return False
        width = float(box.get("width") or 0.0)
        height = float(box.get("height") or 0.0)
        # Captcha region is expected to be a relatively small strip.
        if width < 80 or width > 520:
            return False
        if height < 25 or height > 180:
            return False
        return True

    async def _save_debug_login_screenshot(self, page: Any, *, session: TracesBrowserSession | None = None) -> str | None:
        base_dir = session.user_data_dir if session else self._user_data_root
        try:
            base_dir.mkdir(parents=True, exist_ok=True)
        except Exception:
            base_dir = self._user_data_root
        debug_path = base_dir / "debug_traces_login.png"
        try:
            await page.screenshot(path=str(debug_path), full_page=True)
            return str(debug_path)
        except Exception:
            return None

    async def _save_coordinate_debug_screenshot(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None,
        label: str,
    ) -> str | None:
        base_dir = session.user_data_dir if session else self._user_data_root
        try:
            base_dir.mkdir(parents=True, exist_ok=True)
        except Exception:
            base_dir = self._user_data_root

        raw_label = str(label or "coord").strip().lower()
        safe_label = re.sub(r"[^a-z0-9_-]+", "-", raw_label) or "coord"
        ts = int(time.time() * 1000)
        path = base_dir / f"debug-{safe_label}-{ts}.png"
        try:
            await page.screenshot(path=str(path), full_page=True)
            return str(path)
        except Exception:
            return None

    async def _click_captcha_refresh(
        self,
        page: Any,
        *,
        session: TracesBrowserSession | None = None,
        force_coordinate: bool = False,
    ) -> bool:
        clicked = False
        if not force_coordinate:
            clicked = await self._click_first(
                page,
                [
                    page.get_by_role("button", name=re.compile("refresh|new captcha|regenerate", re.IGNORECASE)),
                    page.get_by_role("link", name=re.compile("refresh|new captcha|regenerate", re.IGNORECASE)),
                    page.locator("img[alt*='refresh' i]"),
                    page.locator("[title*='refresh' i]"),
                    page.locator("button:has-text('Refresh')"),
                    page.locator("a:has-text('Refresh')"),
                    page.locator("[onclick*='captcha' i]"),
                ],
                action_name="Captcha refresh",
                required=False,
            )
            if clicked:
                await page.wait_for_timeout(500)
                selector_path = await self._save_coordinate_debug_screenshot(
                    page=page,
                    session=session,
                    label="after-captcha-refresh-selector",
                )
                if session and selector_path:
                    self._push_session_event(
                        session,
                        state="coordinate_after",
                        message=f"Saved post-refresh selector screenshot: {selector_path}",
                        page=page,
                    )
                return True

        x = float(TRACES_CAPTCHA_REFRESH_FOCUS_X)
        y = float(TRACES_CAPTCHA_REFRESH_FOCUS_Y)
        if session:
            self._push_session_event(
                session,
                state="coordinate_click",
                message=(
                    f"Clicking captcha refresh coordinate at ({int(x)},{int(y)})."
                    if force_coordinate
                    else f"Captcha refresh selector not found; clicking fallback coordinate at ({int(x)},{int(y)})."
                ),
                page=page,
            )

        try:
            await page.mouse.click(x, y, delay=10)
            await page.wait_for_timeout(1000)
        except Exception:
            return False

        refresh_path = await self._save_coordinate_debug_screenshot(
            page=page,
            session=session,
            label="after-captcha-refresh",
        )
        if session and refresh_path:
            self._push_session_event(
                session,
                state="coordinate_after",
                message=f"Saved post-refresh coordinate screenshot: {refresh_path}",
                page=page,
            )
        return True

    async def _fill_captcha(
        self,
        page: Any,
        captcha_value: str,
        *,
        session: TracesBrowserSession | None = None,
    ) -> None:
        desired = str(captcha_value or "").strip()
        if not desired:
            raise HTTPException(status_code=400, detail="Captcha is required")

        contexts = self._contexts_for_page(page)
        flutter_filled = await self._try_flutter_field_fill(
            page=page,
            contexts=contexts,
            value=desired,
            field_name="Verification Code",
            focus_hints=("verification code", "enter verification code", "captcha"),
            fixed_focus_point=(TRACES_CAPTCHA_ENTRY_FOCUS_X, TRACES_CAPTCHA_ENTRY_FOCUS_Y),
            session=session,
            attempt_state="captcha_autofill_attempt",
            success_message="Verification code autofilled via Flutter fallback.",
            failure_message="Flutter fallback could not locate verification code field.",
            prefer_password_editor=False,
        )
        if flutter_filled:
            return

        hint = await self._page_hint(page)
        raise HTTPException(
            status_code=502,
            detail=(
                f"Unable to focus and type Verification Code on TRACES page using selectors and coordinate fallback "
                f"({hint}) [{SERVICE_BUILD}]"
            ),
        )

    async def _fill_login_credentials_for_manual_submit(
        self,
        *,
        page: Any,
        tan: str,
        password: str,
        session: TracesBrowserSession | None = None,
    ) -> None:
        contexts = self._contexts_for_page(page)
        tan_value = str(tan or "").strip().upper()
        if tan_value:
            tan_filled = await self._try_flutter_field_fill(
                page=page,
                contexts=contexts,
                value=tan_value,
                field_name="TAN/User ID",
                focus_hints=("user id", "userid", "tan", "deductor", "collector"),
                fixed_focus_point=(TRACES_USER_FOCUS_X, TRACES_USER_FOCUS_Y),
                session=session,
                attempt_state="manual_submit_user_fill",
                success_message="TAN/User ID filled in portal.",
                failure_message="Could not fill TAN/User ID in portal.",
                prefer_password_editor=False,
            )
            if not tan_filled:
                hint = await self._page_hint(page)
                raise HTTPException(
                    status_code=502,
                    detail=(
                        f"Unable to fill TAN/User ID in TRACES portal during manual submit flow "
                        f"({hint}) [{SERVICE_BUILD}]"
                    ),
                )
        elif session:
            self._push_session_event(
                session,
                state="manual_submit_user_fill",
                message="TAN missing in session; skipping TAN autofill.",
                page=page,
            )

        password_value = str(password or "")
        if password_value.strip():
            password_filled = await self._try_flutter_field_fill(
                page=page,
                contexts=contexts,
                value=password_value,
                field_name="Password",
                focus_hints=("password", "pass code", "passcode"),
                fixed_focus_point=(TRACES_PASSWORD_FOCUS_X, TRACES_PASSWORD_FOCUS_Y),
                session=session,
                attempt_state="manual_submit_password_fill",
                success_message="Password filled in portal.",
                failure_message="Could not fill password in portal.",
                prefer_password_editor=True,
            )
            if not password_filled:
                hint = await self._page_hint(page)
                raise HTTPException(
                    status_code=502,
                    detail=(
                        f"Unable to fill Password in TRACES portal during manual submit flow "
                        f"({hint}) [{SERVICE_BUILD}]"
                    ),
                )
        elif session:
            self._push_session_event(
                session,
                state="manual_submit_password_fill",
                message="Password was blank; skipping password autofill.",
                page=page,
            )

    async def _submit_login_using_tab_sequence(
        self,
        *,
        page: Any,
        tan: str,
        password: str,
        captcha_value: str,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        tan_value = str(tan or "").strip().upper()
        pass_value = str(password or "")
        captcha = str(captcha_value or "").strip()
        if not tan_value or not pass_value.strip() or not captcha:
            return False

        if session:
            self._push_session_event(
                session,
                state="tab_sequence_login",
                message="Trying tab-sequence autofill: TAN -> Password -> CAPTCHA -> Login.",
                page=page,
            )

        await self._enforce_browser_zoom_100(page)
        try:
            await page.evaluate("() => window.scrollTo(0, 0)")
        except Exception:
            pass
        await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)

        user_filled = await self._focus_by_fixed_coordinate(
            page=page,
            focus_point=(TRACES_USER_FOCUS_X, TRACES_USER_FOCUS_Y),
            prefer_password_editor=False,
            value=tan_value,
            session=session,
            field_name="tab-seq-user-id",
        )
        if not user_filled:
            return False

        for step in range(1, TRACES_TABS_AFTER_USER_TO_PASSWORD + 1):
            await page.keyboard.press("Tab")
            await page.wait_for_timeout(TRACES_TAB_NAVIGATION_WAIT_MS)
            if session:
                self._push_session_event(
                    session,
                    state="tab_sequence_login",
                    message=f"Tab after User ID: {step}/{TRACES_TABS_AFTER_USER_TO_PASSWORD} (towards Password).",
                    page=page,
                )

        password_typed = await self._try_fill_with_flutter_or_active_editor(
            page=page,
            value=pass_value,
            prefer_password_editor=True,
            keyboard_first=True,
        )
        if not password_typed:
            password_coord_filled = await self._focus_by_fixed_coordinate(
                page=page,
                focus_point=(TRACES_PASSWORD_FOCUS_X, TRACES_PASSWORD_FOCUS_Y),
                prefer_password_editor=True,
                value=pass_value,
                session=session,
                field_name="tab-seq-password",
            )
            if not password_coord_filled:
                return False

        captcha_typed = await self._focus_by_fixed_coordinate(
            page=page,
            focus_point=(TRACES_CAPTCHA_ENTRY_FOCUS_X, TRACES_CAPTCHA_ENTRY_FOCUS_Y),
            prefer_password_editor=False,
            value=captcha,
            session=session,
            field_name="tab-seq-captcha",
        )
        if not captcha_typed:
            return False

        for step in range(1, TRACES_TABS_AFTER_CAPTCHA_TO_LOGIN + 1):
            await page.keyboard.press("Tab")
            await page.wait_for_timeout(TRACES_TAB_NAVIGATION_WAIT_MS)
            if session:
                self._push_session_event(
                    session,
                    state="tab_sequence_login",
                    message=f"Tab after captcha: {step}/{TRACES_TABS_AFTER_CAPTCHA_TO_LOGIN} (towards Login).",
                    page=page,
                )
            if await self._activate_login_if_focused(page=page, session=session, step=step):
                return True

        if session:
            self._push_session_event(
                session,
                state="tab_sequence_login",
                message=(
                    "Login was not focused after the configured tab sequence. "
                    "Trying additional tab scan and then selector click fallback."
                ),
                page=page,
            )

        for step in range(1, TRACES_TAB_TO_LOGIN_MAX_STEPS + 1):
            await page.keyboard.press("Tab")
            await page.wait_for_timeout(TRACES_TAB_NAVIGATION_WAIT_MS)
            if await self._activate_login_if_focused(
                page=page,
                session=session,
                step=TRACES_TABS_AFTER_CAPTCHA_TO_LOGIN + step,
            ):
                return True

        try:
            await self._click_login(page)
            return True
        except Exception:
            return False

    async def _activate_login_if_focused(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None,
        step: int,
    ) -> bool:
        info: dict[str, Any] = {}
        try:
            raw = await page.evaluate(
                """
                () => {
                  const el = document.activeElement;
                  if (!el) {
                    return { isLogin: false, label: "", tag: "", role: "", type: "" };
                  }
                  const textBits = [
                    el.getAttribute?.("aria-label") || "",
                    el.getAttribute?.("title") || "",
                    el.textContent || "",
                    (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) ? (el.value || "") : "",
                  ];
                  const normalized = String(textBits.join(" ").replace(/\\s+/g, " ").trim());
                  const lower = normalized.toLowerCase();
                  const role = String(el.getAttribute?.("role") || "").toLowerCase();
                  const tag = String(el.tagName || "").toLowerCase();
                  const type = String((el instanceof HTMLInputElement) ? (el.type || "") : "").toLowerCase();
                  const loginLike = /(login|sign\\s*in)/i.test(lower);
                  const actionable = (
                    tag === "button"
                    || tag === "a"
                    || type === "submit"
                    || role === "button"
                  );
                  return {
                    isLogin: Boolean(loginLike && actionable),
                    label: normalized.slice(0, 140),
                    tag,
                    role,
                    type,
                  };
                }
                """
            )
            if isinstance(raw, dict):
                info = raw
        except Exception:
            info = {}

        if not bool(info.get("isLogin")):
            return False

        if session:
            label = str(info.get("label") or "").strip() or "login-control"
            self._push_session_event(
                session,
                state="tab_sequence_login",
                message=f"Login control focused via tab at step {int(step)} ({label}). Activating login.",
                page=page,
            )
        try:
            await page.keyboard.press("Enter")
            await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS + 20)
            return True
        except Exception:
            try:
                await page.keyboard.press("Space")
                await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS + 20)
                return True
            except Exception:
                return False

    async def _click_login(self, page: Any) -> None:
        clicked = await self._click_first(
            page,
            [
                page.get_by_role("button", name=re.compile("login|sign in", re.IGNORECASE)),
                page.get_by_role("link", name=re.compile("^login$", re.IGNORECASE)),
                page.locator("button[type='submit']"),
                page.locator("input[type='submit']"),
                page.locator("button:has-text('Login')"),
                page.locator("a:has-text('Login')"),
            ],
            action_name="Login button",
            required=True,
        )
        if clicked:
            await page.wait_for_timeout(80)

    async def _evaluate_login_outcome(self, page: Any) -> dict[str, Any]:
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=10000)
        except Exception:
            pass
        try:
            await page.wait_for_load_state("networkidle", timeout=6000)
        except Exception:
            pass

        current_url = str(page.url or "").lower()
        body_text = (await self._safe_body_text(page)).lower()

        if "servfeatureexpiry" in current_url or "permission denied" in body_text:
            return {
                "success": False,
                "state": "permission_denied",
                "message": "TRACES returned permission denied or service is unavailable.",
            }

        if any(pattern in body_text for pattern in INVALID_CAPTCHA_PATTERNS):
            return {
                "success": False,
                "state": "captcha_invalid",
                "message": "Invalid captcha. Please retry with the refreshed captcha.",
            }

        if any(pattern in body_text for pattern in INVALID_CREDENTIAL_PATTERNS):
            return {
                "success": False,
                "state": "invalid_credentials",
                "message": "TRACES rejected TAN/User ID or password.",
            }

        if self._is_authenticated(current_url=current_url, body_text=body_text):
            return {
                "success": True,
                "state": "authenticated_session_ready",
                "message": "Logged in successfully",
            }

        if any(marker in current_url for marker in LOGIN_URL_MARKERS):
            return {
                "success": False,
                "state": "still_on_login",
                "message": "Authentication did not complete. Check captcha and try again.",
            }

        return {
            "success": False,
            "state": "unknown_login_state",
            "message": "Could not verify login state on TRACES. Please retry.",
        }

    def _is_authenticated(self, *, current_url: str, body_text: str) -> bool:
        if "servfeatureexpiry" in current_url:
            return False
        if any(marker in current_url for marker in LOGIN_URL_MARKERS):
            return False
        if "logout" in body_text or "log out" in body_text:
            return True
        if "dashboard" in current_url or "home" in current_url:
            return True
        # If URL moved away from login and no explicit error text is present, treat as authenticated.
        if "invalid" not in body_text and "captcha" not in body_text:
            return True
        return False

    async def _guard_traces_page(self, page: Any) -> None:
        current_url = str(page.url or "").lower()
        if "servfeatureexpiry" in current_url:
            raise HTTPException(status_code=503, detail="TRACES portal is currently unavailable (service expiry page).")
        title_text = ""
        try:
            title_text = str(await page.title() or "").lower()
        except Exception:
            title_text = ""
        body_text = (await self._safe_body_text(page)).lower()
        if "access denied" in title_text or "access denied" in body_text:
            raise HTTPException(
                status_code=503,
                detail=(
                    "TRACES portal returned access denied for this browser session. "
                    "Retry with visible browser mode."
                ),
            )
        if "permission denied" in body_text:
            raise HTTPException(status_code=503, detail="TRACES portal denied access for the current request.")

    async def _safe_body_text(self, page: Any) -> str:
        try:
            return await page.locator("body").inner_text(timeout=3000)
        except Exception:
            return ""

    async def _fill_first(self, page: Any, candidates: list[Any], *, value: str, field_name: str) -> None:
        locator = await self._first_visible(
            candidates,
            timeout_ms=FIELD_SELECTOR_VISIBLE_TIMEOUT_MS,
            retries=FIELD_SELECTOR_DISCOVERY_RETRIES,
        )
        if not locator:
            hint = await self._page_hint(page)
            raise HTTPException(status_code=502, detail=f"Unable to locate {field_name} on TRACES login page ({hint}) [{SERVICE_BUILD}]")
        filled = await self._write_value(locator, str(value or ""))
        if not filled:
            hint = await self._page_hint(page)
            raise HTTPException(status_code=502, detail=f"Unable to fill {field_name} on TRACES page ({hint}) [{SERVICE_BUILD}]")

    async def _try_flutter_field_fill(
        self,
        *,
        page: Any,
        contexts: list[Any],
        value: str,
        field_name: str,
        focus_hints: tuple[str, ...],
        fixed_focus_point: tuple[float, float] | None,
        session: TracesBrowserSession | None,
        attempt_state: str,
        success_message: str,
        failure_message: str,
        prefer_password_editor: bool,
    ) -> bool:
        desired = str(value or "")
        if not desired:
            return False

        if session:
            self._push_session_event(
                session,
                state=attempt_state,
                message=f"Trying Flutter fallback for {field_name}.",
                page=page,
            )

        # Quick selector pass first; if it works we skip heavier fallback logic.
        focused = False
        try:
            focused = await asyncio.wait_for(
                self._focus_field_by_hints(
                    page=page,
                    contexts=contexts,
                    hints=focus_hints,
                    prefer_password_editor=prefer_password_editor,
                    value=desired,
                ),
                timeout=max(0.12, FAST_SELECTOR_ATTEMPT_TIMEOUT_MS / 1000),
            )
        except asyncio.TimeoutError:
            focused = False
        if focused:
            if session:
                self._push_session_event(session, state=attempt_state, message=success_message, page=page)
            return True

        # Fast coordinate fallback for reliability before deeper semantics probing.
        if fixed_focus_point:
            if session:
                fx, fy = fixed_focus_point
                self._push_session_event(
                    session,
                    state=attempt_state,
                    message=f"Quick coordinate fallback for {field_name} at ({int(fx)},{int(fy)}).",
                    page=page,
                )
            fixed_focused = await self._focus_by_fixed_coordinate(
                page=page,
                focus_point=fixed_focus_point,
                prefer_password_editor=prefer_password_editor,
                value=desired,
                session=session,
                field_name=field_name,
            )
            if fixed_focused:
                if session:
                    self._push_session_event(session, state=attempt_state, message=success_message, page=page)
                return True

        semantics_start = time.perf_counter()
        await self._ensure_flutter_semantics_enabled(page=page, session=session)
        semantics_elapsed_ms = int((time.perf_counter() - semantics_start) * 1000)
        if session:
            self._push_session_event(
                session,
                state=attempt_state,
                message=f"Flutter semantics wait for {field_name} took {semantics_elapsed_ms}ms.",
                page=page,
            )

        focused = False
        try:
            focused = await asyncio.wait_for(
                self._focus_field_by_hints(
                    page=page,
                    contexts=contexts,
                    hints=focus_hints,
                    prefer_password_editor=prefer_password_editor,
                    value=desired,
                ),
                timeout=max(0.2, FIELD_SELECTOR_VISIBLE_TIMEOUT_MS / 1000),
            )
        except asyncio.TimeoutError:
            focused = False
        if focused:
            if session:
                self._push_session_event(session, state=attempt_state, message=success_message, page=page)
            return True

        # Flutter text fields sometimes require keyboard focus cycling before flt-text-editing binds.
        try:
            await page.locator("body").click(timeout=1000)
        except Exception:
            pass
        for _ in range(max(1, FLUTTER_TAB_PRESSES)):
            try:
                await page.keyboard.press("Tab")
            except Exception:
                break
            await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)
            if await self._fast_keyboard_fill(page=page, value=desired):
                if prefer_password_editor:
                    if (
                        await self._active_editable_value_matches(page, desired)
                        or await self._fill_via_flutter_editor(
                            page=page,
                            value=desired,
                            prefer_password_editor=True,
                        )
                    ):
                        if session:
                            self._push_session_event(session, state=attempt_state, message=success_message, page=page)
                        return True
                else:
                    if (
                        await self._active_editable_value_matches(page, desired)
                        or await self._fill_via_flutter_editor(
                            page=page,
                            value=desired,
                            prefer_password_editor=False,
                        )
                    ):
                        if session:
                            self._push_session_event(session, state=attempt_state, message=success_message, page=page)
                        return True
            if await self._try_fill_with_flutter_or_active_editor(
                page=page,
                value=desired,
                prefer_password_editor=prefer_password_editor,
                keyboard_first=True,
            ):
                if session:
                    self._push_session_event(session, state=attempt_state, message=success_message, page=page)
                return True

        if session:
            self._push_session_event(session, state=attempt_state, message=failure_message, page=page)
        return False

    async def _try_fill_with_flutter_or_active_editor(
        self,
        *,
        page: Any,
        value: str,
        prefer_password_editor: bool,
        keyboard_first: bool = False,
    ) -> bool:
        if keyboard_first and await self._fill_active_editable(page=page, value=value, keyboard_only=True):
            return True
        if await self._fill_via_flutter_editor(
            page=page,
            value=value,
            prefer_password_editor=prefer_password_editor,
        ):
            return True
        return await self._fill_active_editable(page=page, value=value)

    async def _focus_field_by_hints(
        self,
        *,
        page: Any,
        contexts: list[Any],
        hints: tuple[str, ...],
        prefer_password_editor: bool,
        value: str | None = None,
    ) -> bool:
        candidates: list[Any] = []
        for context in contexts:
            for raw_hint in hints:
                hint = str(raw_hint or "").strip()
                if not hint:
                    continue
                pattern = re.compile(re.escape(hint), re.IGNORECASE)
                candidates.extend(
                    [
                        context.get_by_label(pattern),
                        context.get_by_placeholder(pattern),
                        context.get_by_role("textbox", name=pattern),
                        context.get_by_text(pattern),
                    ]
                )

                tokens = [token for token in re.split(r"[^a-z0-9]+", hint.lower()) if len(token) >= 3]
                for token in tokens:
                    candidates.extend(
                        [
                            context.locator(f"[aria-label*='{token}' i]"),
                            context.locator(f"[placeholder*='{token}' i]"),
                            context.locator(f"[title*='{token}' i]"),
                            context.locator(f"[id*='{token}' i]"),
                            context.locator(f"[name*='{token}' i]"),
                            context.locator(f"flt-semantics[aria-label*='{token}' i]"),
                            context.locator(f"flt-semantics-placeholder[aria-label*='{token}' i]"),
                        ]
                    )

        target = await self._first_visible(
            candidates,
            timeout_ms=FLUTTER_FOCUS_TIMEOUT_MS,
            retries=1,
        )
        if target:
            try:
                await target.click(timeout=1500)
            except Exception:
                try:
                    await target.click(timeout=1500, force=True)
                except Exception:
                    pass
            await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)
            if value is not None:
                if await self._try_fill_with_flutter_or_active_editor(
                    page=page,
                    value=value,
                    prefer_password_editor=prefer_password_editor,
                    keyboard_first=True,
                ):
                    return True
                if await self._fast_keyboard_fill(page=page, value=value):
                    if prefer_password_editor:
                        if (
                            await self._active_editable_value_matches(page, value)
                            or await self._fill_via_flutter_editor(
                                page=page,
                                value=value,
                                prefer_password_editor=True,
                            )
                        ):
                            return True
                    else:
                        if (
                            await self._active_editable_value_matches(page, value)
                            or await self._fill_via_flutter_editor(
                                page=page,
                                value=value,
                                prefer_password_editor=False,
                            )
                        ):
                            return True
            if value is None and await self._is_expected_editor_focused(
                page=page,
                prefer_password_editor=prefer_password_editor,
            ):
                return True

        return await self._focus_near_visible_label(
            page=page,
            contexts=contexts,
            hints=hints,
            prefer_password_editor=prefer_password_editor,
            value=value,
        )

    async def _focus_near_visible_label(
        self,
        *,
        page: Any,
        contexts: list[Any],
        hints: tuple[str, ...],
        prefer_password_editor: bool,
        value: str | None = None,
    ) -> bool:
        points = await self._collect_label_proximity_points(contexts=contexts, hints=hints)
        for x, y in points:
            try:
                await page.mouse.click(x, y, delay=10)
            except Exception:
                continue
            await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)
            if value is not None:
                if await self._try_fill_with_flutter_or_active_editor(
                    page=page,
                    value=value,
                    prefer_password_editor=prefer_password_editor,
                    keyboard_first=True,
                ):
                    return True
                if await self._fast_keyboard_fill(page=page, value=value):
                    return True
            if value is None and await self._is_expected_editor_focused(
                page=page,
                prefer_password_editor=prefer_password_editor,
            ):
                return True
        return False

    async def _focus_by_fixed_coordinate(
        self,
        *,
        page: Any,
        focus_point: tuple[float, float],
        prefer_password_editor: bool,
        value: str | None = None,
        session: TracesBrowserSession | None = None,
        field_name: str | None = None,
    ) -> bool:
        try:
            await page.evaluate("() => window.scrollTo(0, 0)")
        except Exception:
            pass
        await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)

        label = str(field_name or "field").strip() or "field"
        before_path = await self._save_coordinate_debug_screenshot(
            page=page,
            session=session,
            label=f"before-{label}",
        )
        if session and before_path:
            self._push_session_event(
                session,
                state="coordinate_before",
                message=f"Saved pre-typing coordinate screenshot for {label}: {before_path}",
                page=page,
            )

        base_x = float(focus_point[0] if focus_point else 0.0)
        base_y = float(focus_point[1] if focus_point else 0.0)
        for dx, dy in FAST_CLICK_OFFSETS:
            x = max(2.0, base_x + float(dx))
            y = max(2.0, base_y + float(dy))
            if session:
                self._push_session_event(
                    session,
                    state="coordinate_click",
                    message=f"Coordinate click for {label} at ({int(x)},{int(y)})",
                    page=page,
                )
            try:
                await page.mouse.click(x, y, delay=10)
            except Exception:
                continue

            if value is not None:
                if await self._fast_keyboard_fill(page=page, value=value):
                    if prefer_password_editor and (
                        await self._active_editable_value_matches(page, value)
                        or await self._fill_via_flutter_editor(
                            page=page,
                            value=value,
                            prefer_password_editor=True,
                        )
                    ):
                        after_path = await self._save_coordinate_debug_screenshot(
                            page=page,
                            session=session,
                            label=f"after-{label}",
                        )
                        if session and after_path:
                            self._push_session_event(
                                session,
                                state="coordinate_after",
                                message=f"Saved post-typing coordinate screenshot for {label}: {after_path}",
                                page=page,
                            )
                        return True
                    if (not prefer_password_editor) and (
                        await self._active_editable_value_matches(page, value)
                        or await self._fill_via_flutter_editor(
                            page=page,
                            value=value,
                            prefer_password_editor=False,
                        )
                    ):
                        after_path = await self._save_coordinate_debug_screenshot(
                            page=page,
                            session=session,
                            label=f"after-{label}",
                        )
                        if session and after_path:
                            self._push_session_event(
                                session,
                                state="coordinate_after",
                                message=f"Saved post-typing coordinate screenshot for {label}: {after_path}",
                                page=page,
                            )
                        return True

                # Optional deep probe path is disabled by default for production speed.
                if self._enable_slow_field_scan and await self._try_fill_with_flutter_or_active_editor(
                    page=page,
                    value=value,
                    prefer_password_editor=prefer_password_editor,
                    keyboard_first=True,
                ):
                    return True
                if self._enable_slow_field_scan and await self._type_without_value_validation(page, value):
                    return True
                if self._enable_slow_field_scan:
                    focus_info = await self._focus_element_at_point(page=page, x=x, y=y)
                    if session and focus_info:
                        compact = {
                            "tag": str(focus_info.get("tag", "")).strip(),
                            "type": str(focus_info.get("type", "")).strip(),
                            "role": str(focus_info.get("role", "")).strip(),
                            "aria": str(focus_info.get("aria", "")).strip()[:60],
                            "cls": str(focus_info.get("cls", "")).strip()[:80],
                        }
                        label = str(field_name or "field").strip() or "field"
                        self._push_session_event(
                            session,
                            state="flutter_focus_probe",
                            message=(
                                f"{label} probe ({int(x)},{int(y)}) -> "
                                f"tag={compact['tag'] or '-'} type={compact['type'] or '-'} "
                                f"role={compact['role'] or '-'} aria={compact['aria'] or '-'} cls={compact['cls'] or '-'}"
                            ),
                            page=page,
                        )

            await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)
        failed_path = await self._save_coordinate_debug_screenshot(
            page=page,
            session=session,
            label=f"failed-{label}",
        )
        if session and failed_path:
            self._push_session_event(
                session,
                state="coordinate_failed",
                message=f"Coordinate typing failed for {label}. Screenshot: {failed_path}",
                page=page,
            )
        return False

    async def _focus_element_at_point(self, *, page: Any, x: float, y: float) -> dict[str, str] | None:
        try:
            details = await page.evaluate(
                """
                ([cx, cy]) => {
                  const x = Number(cx || 0);
                  const y = Number(cy || 0);
                  const el = document.elementFromPoint(x, y);
                  if (!el) return null;

                  const candidates = [el];
                  let current = el;
                  for (let i = 0; i < 6; i += 1) {
                    current = current?.parentElement || null;
                    if (!current) break;
                    candidates.push(current);
                  }

                  const isEditable = (node) =>
                    node instanceof HTMLInputElement
                    || node instanceof HTMLTextAreaElement
                    || (node instanceof HTMLElement && node.isContentEditable);

                  let target = candidates.find((node) => isEditable(node))
                    || candidates.find((node) => node instanceof HTMLElement && (
                      node.matches("label")
                      || node.matches("[role='textbox']")
                      || node.matches("flt-semantics")
                      || node.matches("flt-semantics-placeholder")
                      || node.matches("[aria-label]")
                    ))
                    || el;

                  const nestedEditable = target instanceof HTMLElement
                    ? target.querySelector("input, textarea, [contenteditable='true']")
                    : null;
                  if (nestedEditable) target = nestedEditable;

                  if (target instanceof HTMLElement) {
                    target.focus?.();
                    target.click?.();
                    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
                    target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
                    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
                  }

                  const active = document.activeElement;
                  if (!active) return null;
                  return {
                    tag: String(active.tagName || ""),
                    type: String(active.type || ""),
                    cls: String(active.className || ""),
                    aria: String(active.getAttribute?.("aria-label") || ""),
                    role: String(active.getAttribute?.("role") || ""),
                  };
                }
                """,
                [x, y],
            )
        except Exception:
            return None
        if not isinstance(details, dict):
            return None
        return {
            "tag": str(details.get("tag") or ""),
            "type": str(details.get("type") or ""),
            "cls": str(details.get("cls") or ""),
            "aria": str(details.get("aria") or ""),
            "role": str(details.get("role") or ""),
        }

    async def _collect_label_proximity_points(self, *, contexts: list[Any], hints: tuple[str, ...]) -> list[tuple[float, float]]:
        label_candidates: list[Any] = []
        for context in contexts:
            for raw_hint in hints:
                hint = str(raw_hint or "").strip()
                if not hint:
                    continue
                phrase = re.compile(re.escape(hint), re.IGNORECASE)
                label_candidates.extend(
                    [
                        context.get_by_text(phrase),
                        context.locator(f"flt-semantics[aria-label*='{hint}' i]"),
                        context.locator(f"flt-semantics-placeholder[aria-label*='{hint}' i]"),
                    ]
                )
                tokens = [token for token in re.split(r"[^a-z0-9]+", hint.lower()) if len(token) >= 3]
                for token in tokens:
                    token_pattern = re.compile(re.escape(token), re.IGNORECASE)
                    label_candidates.extend(
                        [
                            context.get_by_text(token_pattern),
                            context.locator(f"[aria-label*='{token}' i]"),
                            context.locator(f"[title*='{token}' i]"),
                            context.locator(f"flt-semantics[aria-label*='{token}' i]"),
                            context.locator(f"flt-semantics-placeholder[aria-label*='{token}' i]"),
                        ]
                    )

        points: list[tuple[float, float]] = []
        seen: set[tuple[int, int]] = set()
        for candidate in label_candidates:
            try:
                count = await candidate.count()
            except Exception:
                continue
            if count < 1:
                continue

            for idx in range(min(count, 4)):
                try:
                    probe = candidate.nth(idx)
                except Exception:
                    probe = candidate.first
                try:
                    if not await probe.is_visible():
                        continue
                except Exception:
                    continue
                try:
                    box = await probe.bounding_box()
                except Exception:
                    box = None
                if not box:
                    continue

                x = float(box.get("x", 0.0))
                y = float(box.get("y", 0.0))
                w = max(1.0, float(box.get("width", 0.0)))
                h = max(1.0, float(box.get("height", 0.0)))
                offsets = [
                    (x + w * 0.5, y + h * 0.5),            # on label center
                    (x + w + min(max(w * 0.6, 48.0), 160.0), y + h * 0.5),  # right of label
                    (x + w + min(max(w * 0.6, 48.0), 160.0), y + h + 16.0), # right-below label
                    (x + w * 0.5, y + h + 18.0),           # below label
                ]
                for px, py in offsets:
                    key = (int(round(px)), int(round(py)))
                    if key in seen:
                        continue
                    seen.add(key)
                    points.append((max(2.0, px), max(2.0, py)))
                    if len(points) >= FLUTTER_LABEL_CLICK_MAX_POINTS:
                        return points
        return points

    async def _is_expected_editor_focused(
        self,
        *,
        page: Any,
        prefer_password_editor: bool,
        allow_password_other: bool = False,
    ) -> bool:
        try:
            focused_kind = await page.evaluate(
                """
                () => {
                  const el = document.activeElement;
                  if (!el) return "none";
                  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                    const t = String(el.type || "").toLowerCase();
                    return t === "password" ? "password" : "editable";
                  }
                  if (el instanceof HTMLElement && el.isContentEditable) return "editable";
                  return "other";
                }
                """
            )
        except Exception:
            return False

        normalized = str(focused_kind or "").strip().lower()
        if prefer_password_editor:
            allowed = {"password", "editable"}
            if allow_password_other:
                allowed.add("other")
            return normalized in allowed
        # For non-password fields, avoid treating password-focused editor as valid.
        return normalized == "editable"

    async def _fill_via_flutter_editor(self, *, page: Any, value: str, prefer_password_editor: bool) -> bool:
        editor = await self._find_flutter_text_editor(page, prefer_password_editor=prefer_password_editor)
        if not editor:
            return False

        desired = str(value or "")
        try:
            await editor.wait_for(state="attached", timeout=1200)
        except Exception:
            pass

        if await self._write_value(editor, desired):
            return True

        # Final keyboard fallback for Flutter text editor.
        try:
            await editor.click(timeout=1000)
        except Exception:
            pass
        try:
            await page.keyboard.press("ControlOrMeta+A")
            await page.keyboard.press("Backspace")
        except Exception:
            pass
        try:
            if desired:
                await page.keyboard.type(desired, delay=FAST_KEYBOARD_TYPE_DELAY_MS)
        except Exception:
            return False

        return await self._locator_value_matches(editor, desired)

    async def _fill_active_editable(self, *, page: Any, value: str, keyboard_only: bool = False) -> bool:
        desired = str(value or "")

        # Strategy 1: assign value directly on the active editable element.
        if not keyboard_only:
            try:
                changed = await page.evaluate(
                    """
                    (v) => {
                      const target = document.activeElement;
                      if (!target) return false;
                      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                        if (target.disabled || target.readOnly) return false;
                        target.focus();
                        target.value = "";
                        target.dispatchEvent(new Event("input", { bubbles: true }));
                        target.value = String(v ?? "");
                        target.dispatchEvent(new Event("input", { bubbles: true }));
                        target.dispatchEvent(new Event("change", { bubbles: true }));
                        return true;
                      }
                      if (target instanceof HTMLElement && target.isContentEditable) {
                        target.focus();
                        target.textContent = String(v ?? "");
                        target.dispatchEvent(new Event("input", { bubbles: true }));
                        target.dispatchEvent(new Event("change", { bubbles: true }));
                        return true;
                      }
                      return false;
                    }
                    """,
                    desired,
                )
                if changed and await self._active_editable_value_matches(page, desired):
                    return True
            except Exception:
                pass

        # Strategy 2: keyboard typing into already focused editable control.
        try:
            if not await self._active_editable_value_matches(page, None):
                return False
            await page.keyboard.press("ControlOrMeta+A")
            await page.keyboard.press("Backspace")
            if desired:
                await page.keyboard.type(desired, delay=FAST_KEYBOARD_TYPE_DELAY_MS)
            return await self._active_editable_value_matches(page, desired)
        except Exception:
            return False

    async def _fast_keyboard_fill(self, page: Any, value: str) -> bool:
        try:
            await page.keyboard.press("ControlOrMeta+A")
            await page.keyboard.press("Backspace")
            if value:
                await page.keyboard.type(str(value), delay=FAST_KEYBOARD_TYPE_DELAY_MS)
            await page.wait_for_timeout(60)
            return True
        except Exception:
            return False

    async def _type_without_value_validation(self, page: Any, value: str) -> bool:
        return await self._fast_keyboard_fill(page=page, value=value)

    async def _active_editable_value_matches(self, page: Any, expected: str | None) -> bool:
        try:
            current = await page.evaluate(
                """
                () => {
                  const target = document.activeElement;
                  if (!target) return null;
                  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                    if (target.disabled || target.readOnly) return null;
                    return String(target.value ?? "");
                  }
                  if (target instanceof HTMLElement && target.isContentEditable) {
                    return String(target.textContent ?? "");
                  }
                  return null;
                }
                """
            )
        except Exception:
            return False

        if current is None:
            return False
        if expected is None:
            return True
        return str(current).strip() == str(expected or "").strip()

    async def _find_flutter_text_editor(self, page: Any, *, prefer_password_editor: bool) -> Any | None:
        contexts = self._contexts_for_page(page)

        selectors: list[str] = []
        if prefer_password_editor:
            selectors.extend(
                [
                    "input.flt-text-editing[type='password']",
                    "textarea.flt-text-editing[type='password']",
                ]
            )
        selectors.extend(
            [
                "input.flt-text-editing",
                "textarea.flt-text-editing",
                "input[class*='flt-text-editing']",
                "textarea[class*='flt-text-editing']",
                "input.flt-text-editing.transparentTextEditing",
                "textarea.flt-text-editing.transparentTextEditing",
            ]
        )

        candidates: list[Any] = []
        for context in contexts:
            for selector in selectors:
                candidates.append(context.locator(selector))

        visible_editor = await self._first_visible(
            candidates,
            timeout_ms=FLUTTER_FOCUS_TIMEOUT_MS,
            retries=2,
        )
        if visible_editor:
            return visible_editor

        for candidate in candidates:
            try:
                count = await candidate.count()
            except Exception:
                continue
            if count < 1:
                continue
            try:
                return candidate.first
            except Exception:
                continue
        return None

    async def _write_value(self, locator: Any, value: str) -> bool:
        desired = str(value or "")

        # Strategy 1: standard fill.
        try:
            try:
                await locator.click(timeout=1500)
            except Exception:
                pass
            await locator.fill("", timeout=2500)
            await locator.fill(desired, timeout=4000)
            if await self._locator_value_matches(locator, desired):
                return True
        except Exception:
            pass

        # Strategy 2: keyboard-like typing for fields with custom listeners.
        try:
            try:
                await locator.click(timeout=1500)
            except Exception:
                pass
            try:
                await locator.press("Control+A", timeout=1500)
                await locator.press("Backspace", timeout=1500)
            except Exception:
                pass
            if desired:
                await locator.press_sequentially(desired, delay=FAST_KEYBOARD_TYPE_DELAY_MS, timeout=7000)
            if await self._locator_value_matches(locator, desired):
                return True
        except Exception:
            pass

        # Strategy 3: JS assignment + input/change events.
        try:
            await locator.evaluate(
                """
                (el, v) => {
                  const direct = (
                    el instanceof HTMLInputElement ||
                    el instanceof HTMLTextAreaElement
                  ) ? el : null;
                  const nested = (!direct && el && el.querySelector)
                    ? el.querySelector("input, textarea, [contenteditable='true']")
                    : null;
                  const target = direct || nested;
                  if (!target) return false;
                  target.focus();
                  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                    target.value = "";
                    target.dispatchEvent(new Event("input", { bubbles: true }));
                    target.value = String(v ?? "");
                    target.dispatchEvent(new Event("input", { bubbles: true }));
                    target.dispatchEvent(new Event("change", { bubbles: true }));
                    return true;
                  }
                  if (target.isContentEditable) {
                    target.textContent = String(v ?? "");
                    target.dispatchEvent(new Event("input", { bubbles: true }));
                    target.dispatchEvent(new Event("change", { bubbles: true }));
                    return true;
                  }
                  return false;
                }
                """,
                desired,
            )
            if await self._locator_value_matches(locator, desired):
                return True
        except Exception:
            pass

        return False

    async def _locator_value_matches(self, locator: Any, expected: str) -> bool:
        actual = await self._read_locator_value(locator)
        return actual.strip() == str(expected or "").strip()

    async def _read_locator_value(self, locator: Any) -> str:
        try:
            return str(await locator.input_value(timeout=1500))
        except Exception:
            pass
        try:
            return str(
                await locator.evaluate(
                    """
                    (el) => {
                      const direct = (
                        el instanceof HTMLInputElement ||
                        el instanceof HTMLTextAreaElement ||
                        el instanceof HTMLSelectElement
                      ) ? el : null;
                      const nested = (!direct && el && el.querySelector)
                        ? el.querySelector("input, textarea, select, [contenteditable='true']")
                        : null;
                      const target = direct || nested;
                      if (!target) return "";
                      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
                        return String(target.value ?? "");
                      }
                      if (target.isContentEditable) return String(target.textContent ?? "");
                      return "";
                    }
                    """
                )
            )
        except Exception:
            return ""

    async def _click_first(
        self,
        page: Any,
        candidates: list[Any],
        *,
        action_name: str,
        required: bool,
    ) -> bool:
        locator = await self._first_visible(candidates, timeout_ms=1500, retries=3)
        if not locator:
            if required:
                hint = await self._page_hint(page)
                raise HTTPException(status_code=502, detail=f"Unable to locate {action_name} on TRACES page ({hint}) [{SERVICE_BUILD}]")
            return False
        try:
            await locator.click(timeout=2000)
            return True
        except Exception as exc:
            if required:
                hint = await self._page_hint(page)
                raise HTTPException(status_code=502, detail=f"Unable to click {action_name} on TRACES page ({hint}) [{SERVICE_BUILD}]") from exc
            return False

    async def _check_first(self, page: Any, candidates: list[Any]) -> bool:
        locator = await self._first_visible(candidates, timeout_ms=1200, retries=2)
        if not locator:
            return False
        try:
            await locator.check(timeout=1500)
            return True
        except Exception:
            try:
                await locator.click(timeout=1500)
                return True
            except Exception:
                return False

    async def _first_visible(self, candidates: list[Any], *, timeout_ms: int, retries: int) -> Any | None:
        for _ in range(max(1, retries)):
            attached_targets: list[Any] = []
            for candidate in candidates:
                try:
                    target = candidate
                except Exception:
                    target = candidate
                try:
                    count = await target.count()
                except Exception:
                    continue
                if count < 1:
                    continue

                inspect_indices: list[int] = list(range(min(count, 8)))
                if count > 8:
                    middle_idx = count // 2
                    if middle_idx not in inspect_indices:
                        inspect_indices.append(middle_idx)
                    tail_start = max(8, count - 4)
                    inspect_indices.extend(range(tail_start, count))

                seen_indices: set[int] = set()
                for idx in inspect_indices:
                    if idx < 0 or idx >= count or idx in seen_indices:
                        continue
                    seen_indices.add(idx)
                    try:
                        probe = target.nth(idx)
                    except Exception:
                        probe = target.first
                    attached_targets.append(probe)
                    try:
                        if await probe.is_visible():
                            return probe
                    except Exception:
                        continue

            short_wait_ms = min(max(80, int(timeout_ms)), 700)
            for target in attached_targets:
                try:
                    await target.wait_for(state="visible", timeout=short_wait_ms)
                    return target
                except Exception:
                    continue
            await asyncio.sleep(0.08)
        return None

    def _require_page(self, session: TracesBrowserSession) -> Any:
        if not session.page:
            raise HTTPException(status_code=404, detail="TRACES browser page is not available for this session")
        return session.page

    async def _close_session_resources(self, *, session: TracesBrowserSession, reason: str, remove_from_store: bool) -> None:
        self._cancel_captcha_prefetch(session.session_id)
        try:
            if session.context:
                await session.context.close()
        except Exception:
            pass
        try:
            if session.playwright:
                await session.playwright.stop()
        except Exception:
            pass

        session.page = None
        session.context = None
        session.playwright = None
        session.current_url = ""
        session.captcha_image = ""
        session.authenticated = False
        self._push_session_event(session, state="stopped", message=reason)
        session.touch()

        if remove_from_store:
            await self._session_store.remove(session.session_id)
            try:
                shutil.rmtree(session.user_data_dir, ignore_errors=True)
            except Exception:
                pass
        else:
            await self._session_store.update(session)

    async def _page_hint(self, page: Any) -> str:
        url = ""
        title = ""
        try:
            url = str(page.url or "").strip()
        except Exception:
            url = ""
        try:
            title = str((await page.title()) or "").strip()
        except Exception:
            title = ""
        url_part = f"url={url}" if url else "url=unknown"
        title_part = f"title={title}" if title else "title=unknown"
        return f"{url_part}, {title_part}"

    def _extract_error_detail(self, exc: HTTPException) -> str:
        detail = getattr(exc, "detail", "")
        if isinstance(detail, str):
            return detail
        return str(detail)

    def _push_session_event(self, session: TracesBrowserSession, *, state: str, message: str, page: Any | None = None) -> None:
        clean_state = str(state or "").strip() or "unknown"
        clean_message = str(message or "").strip()
        if page is not None:
            try:
                session.current_url = str(page.url or "")
            except Exception:
                pass
        session.state = clean_state
        session.message = clean_message
        event: dict[str, str] = {
            "at": utcnow().isoformat(),
            "state": clean_state,
            "message": clean_message,
        }
        if session.current_url:
            event["url"] = session.current_url
        session.debug_events = [*session.debug_events, event][-40:]
