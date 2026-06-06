from __future__ import annotations

import asyncio
import base64
import csv
import io
import json
import math
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from ..models.pan_verification_tokens import PanVerificationDownloadRecord, PanVerificationTokenRecord
from ..models.session_store import TracesBrowserSession, TracesSessionStore, utcnow

TRACES_LOGIN_URL = "https://traces.tdscpc.gov.in/auth/login/loginScreen"
LOGIN_URL_MARKERS = ("auth/login", "loginscreen")
INVALID_CAPTCHA_PATTERNS = (
    "invalid captcha",
    "incorrect captcha",
    "captcha is not valid",
    "captcha mismatch",
    "enter valid captcha",
    "verification code entered does not match with image data",
    "verification code entered does not match",
)
INVALID_CREDENTIAL_PATTERNS = (
    "invalid user id",
    "invalid userid",
    "invalid password",
    "user id or password is invalid",
)
EXISTING_SESSION_PROMPT_PATTERNS = (
    "already logged",
    "already login",
    "existing session",
    "active session",
    "another session",
    "continue to login",
    "do you want to continue",
    "previous session",
    "concurrent session",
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
CAPTCHA_FAST_DOM_READY_TIMEOUT_MS = 1200
CAPTCHA_FAST_NETWORK_IDLE_TIMEOUT_MS = 300
CAPTCHA_FAST_PAGE_SETTLE_MS = 250
CAPTCHA_FAST_SEARCH_TIMEOUT_MS = 1000
CAPTCHA_FIXED_CLIP_X1 = 174
CAPTCHA_FIXED_CLIP_Y1 = 687
CAPTCHA_FIXED_CLIP_X2 = 545
CAPTCHA_FIXED_CLIP_Y2 = 737
CAPTCHA_FIXED_CLIP_MIN_BYTES = 1200
CAPTCHA_SEMANTICS_TARGET_WIDTH = 367.0
CAPTCHA_SEMANTICS_TARGET_HEIGHT = 52.0
CAPTCHA_SEMANTICS_MIN_WIDTH = 260.0
CAPTCHA_SEMANTICS_MAX_WIDTH = 520.0
CAPTCHA_SEMANTICS_MIN_HEIGHT = 30.0
CAPTCHA_SEMANTICS_MAX_HEIGHT = 130.0
CAPTCHA_SEMANTICS_SCAN_LIMIT = 80
CAPTCHA_CLIP_MIN_TOTAL_BYTES = 1800
CAPTCHA_CLIP_MIN_IDAT_BYTES = 700
CAPTCHA_CLIP_MIN_ENTROPY = 4.2
TRACES_CAPTCHA_ENTRY_FOCUS_X = 199.0
TRACES_CAPTCHA_ENTRY_FOCUS_Y = 550.0
TRACES_CAPTCHA_REFRESH_FOCUS_X = 580.0
TRACES_CAPTCHA_REFRESH_FOCUS_Y = 510.0
TRACES_USER_ID_INPUT_SELECTOR = (
    "input[data-semantics-role='text-field'][type='text'][aria-label*='user id' i], "
    "input[data-semantics-role='text-field'][type='text'][aria-label*='userid' i], "
    "input[data-semantics-role='text-field'][type='text'][aria-label*='tan' i], "
    "input[data-semantics-role='text-field'][type='text'][placeholder*='user id' i], "
    "input[data-semantics-role='text-field'][type='text'][placeholder*='tan' i], "
    "input[type='text'][aria-label*='enter your user id' i], "
    "input[type='text'][aria-label*='tan' i]"
)
TRACES_PASSWORD_INPUT_SELECTOR = (
    "input[data-semantics-role='text-field'][type='password'][aria-label*='password' i], "
    "input[data-semantics-role='text-field'][type='password'][placeholder*='password' i], "
    "input[type='password'][aria-label*='password' i]"
)
TRACES_CAPTCHA_INPUT_SELECTOR = "input[data-semantics-role='text-field'][type='text'][aria-label*='Enter Verification Code' i]"
TRACES_CAPTCHA_REFRESH_BUTTON_SELECTOR = "flt-semantics[role='button'][aria-description*='refresh the captcha' i], flt-semantics[role='button']:has-text('Reset captcha')"
TRACES_LOGIN_BUTTON_STRICT_SELECTOR = "flt-semantics[role='button'][flt-tappable][tabindex]:has-text('Login')"
TRACES_LOGIN_BUTTON_SELECTOR = "flt-semantics[role='button'][flt-tappable]:has-text('Login'), flt-semantics[role='button'][tabindex]:has-text('Login'), flt-semantics[role='button']:has-text('Login')"
TRACES_LOGIN_BUTTON_FLUTTER_NODE_SELECTOR = "flt-semantics[id^='flt-semantic-node-'][role='button'][flt-tappable][tabindex]"
TRACES_SERVICES_MENU_STRICT_SELECTOR = "flt-semantics[role='button'][flt-tappable][tabindex][aria-owns]:has-text('Services')"
TRACES_SERVICES_MENU_SELECTOR = "flt-semantics[role='button'][flt-tappable]:has-text('Services'), flt-semantics[role='button'][tabindex]:has-text('Services'), flt-semantics[role='button']:has-text('Services')"
TRACES_PAN_VERIFICATION_MENU_SELECTOR = (
    "flt-semantics[role='menuitem']:has-text('PAN Verification'), "
    "flt-semantics[role='button'][flt-tappable]:has-text('PAN Verification'), "
    "flt-semantics[role='button'][tabindex]:has-text('PAN Verification'), "
    "flt-semantics[role='button']:has-text('PAN Verification'), "
    "flt-semantics[role='menuitem']:has-text('Bulk PAN Verification'), "
    "flt-semantics[role='button'][flt-tappable]:has-text('Bulk PAN Verification'), "
    "flt-semantics[role='button'][tabindex]:has-text('Bulk PAN Verification'), "
    "flt-semantics[role='button']:has-text('Bulk PAN Verification')"
)
TRACES_COMPLIANCE_INCOME_TAX_1961_MENU_SELECTOR = (
    "flt-semantics[role='button'][flt-tappable][tabindex]:has-text('Compliance under Income-tax Act, 1961'), "
    "flt-semantics[role='button'][flt-tappable]:has-text('Compliance under Income-tax Act, 1961'), "
    "flt-semantics[role='button'][tabindex]:has-text('Compliance under Income-tax Act, 1961'), "
    "flt-semantics[role='button']:has-text('Compliance under Income-tax Act, 1961'), "
    "flt-semantics[role='link']:has-text('Compliance under Income-tax Act, 1961'), "
    "[role='button']:has-text('Compliance under Income-tax Act, 1961'), "
    "a:has-text('Compliance under Income-tax Act, 1961')"
)
TRACES_COMPLIANCE_PROCEED_BUTTON_SELECTOR = (
    "flt-semantics[role='button'][flt-tappable][tabindex]:has-text('Proceed'), "
    "flt-semantics[role='button'][flt-tappable]:has-text('Proceed'), "
    "flt-semantics[role='button'][tabindex]:has-text('Proceed'), "
    "flt-semantics[role='button']:has-text('Proceed'), "
    "[role='button']:has-text('Proceed'), "
    "button:has-text('Proceed')"
)
TRACES_POST_LOGIN_NAVIGATION_MAX_ATTEMPTS = 4
TRACES_PAN_UPLOAD_DROPZONE_SELECTOR = (
    "a[flt-tappable][aria-label*='drag and drop file' i], "
    "a[flt-tappable][aria-label*='browse files' i], "
    "a:has-text('Browse Files'), "
    "a:has-text('Drag & Drop')"
)
TRACES_PAN_SUBMIT_BUTTON_STRICT_SELECTOR = "flt-semantics[role='button'][flt-tappable][tabindex]:has-text('Submit')"
TRACES_PAN_SUBMIT_BUTTON_SELECTOR = (
    "flt-semantics[role='button'][flt-tappable]:has-text('Submit'), "
    "flt-semantics[role='button'][tabindex]:has-text('Submit'), "
    "flt-semantics[role='button']:has-text('Submit')"
)
TRACES_VIEW_TOKEN_DETAILS_BUTTON_STRICT_SELECTOR = "flt-semantics[role='button'][flt-tappable][tabindex]:has-text('View Token Details')"
TRACES_VIEW_TOKEN_DETAILS_BUTTON_SELECTOR = (
    "flt-semantics[role='button'][flt-tappable]:has-text('View Token Details'), "
    "flt-semantics[role='button'][tabindex]:has-text('View Token Details'), "
    "flt-semantics[role='button']:has-text('View Token Details')"
)
TRACES_TOKEN_NUMBER_INPUT_SELECTOR = (
    "input[data-semantics-role='text-field'][aria-label*='Token Number' i], "
    "input[data-semantics-role='text-field'][aria-label*='Enter Token No' i], "
    "input[aria-label*='Token Number' i], "
    "input[placeholder*='Token Number' i], "
    "input[placeholder*='Token No' i]"
)
TRACES_TOKEN_SEARCH_BUTTON_STRICT_SELECTOR = "flt-semantics[role='button'][flt-tappable][tabindex]:has-text('Search')"
TRACES_TOKEN_SEARCH_BUTTON_SELECTOR = (
    "flt-semantics[role='button'][flt-tappable]:has-text('Search'), "
    "flt-semantics[role='button'][tabindex]:has-text('Search'), "
    "flt-semantics[role='button']:has-text('Search')"
)
TRACES_DOWNLOAD_FILE_BUTTON_STRICT_SELECTOR = "flt-semantics[role='button'][flt-tappable][tabindex]:has-text('Download File')"
TRACES_DOWNLOAD_FILE_BUTTON_SELECTOR = (
    "flt-semantics[role='button'][flt-tappable]:has-text('Download File'), "
    "flt-semantics[role='button'][tabindex]:has-text('Download File'), "
    "flt-semantics[role='button']:has-text('Download File')"
)
TRACES_LOGOUT_BUTTON_SELECTOR = (
    "flt-semantics[role='button'][flt-tappable]:has-text('Logout'), "
    "flt-semantics[role='button'][tabindex]:has-text('Logout'), "
    "flt-semantics[role='button']:has-text('Logout'), "
    "flt-semantics[role='button'][flt-tappable]:has-text('Log Out'), "
    "flt-semantics[role='button'][tabindex]:has-text('Log Out'), "
    "flt-semantics[role='button']:has-text('Log Out')"
)
TRACES_ACCOUNT_MENU_SELECTOR = (
    "flt-semantics[role='button'][flt-tappable]:has-text('Profile'), "
    "flt-semantics[role='button'][tabindex]:has-text('Profile'), "
    "flt-semantics[role='button']:has-text('Profile'), "
    "flt-semantics[role='button'][flt-tappable]:has-text('Account'), "
    "flt-semantics[role='button'][tabindex]:has-text('Account'), "
    "flt-semantics[role='button']:has-text('Account'), "
    "flt-semantics[role='button'][flt-tappable]:has-text('Welcome'), "
    "flt-semantics[role='button'][tabindex]:has-text('Welcome'), "
    "flt-semantics[role='button']:has-text('Welcome')"
)
TRACES_PAN_UPLOAD_MAX_ATTEMPTS = 3
TRACES_PAN_SUBMIT_MAX_ATTEMPTS = 4
TRACES_VIEW_TOKEN_MAX_ATTEMPTS = 3
TRACES_TOKEN_SEARCH_MAX_ATTEMPTS = 3
TRACES_DOWNLOAD_FILE_MAX_ATTEMPTS = 3
TRACES_DOWNLOAD_TIMEOUT_MS = 45000
TRACES_DOWNLOAD_BASE64_MAX_BYTES = 20 * 1024 * 1024
FAST_LOGIN_BOOT_WAIT_MS = 350
FIELD_SELECTOR_VISIBLE_TIMEOUT_MS = 800
FIELD_SELECTOR_DISCOVERY_RETRIES = 1
FLUTTER_FOCUS_TIMEOUT_MS = 500
FLUTTER_TAB_PRESSES = 1
FLUTTER_LABEL_CLICK_MAX_POINTS = 12
FLUTTER_BOOTSTRAP_WAIT_MS = 1500
FAST_INTERACTION_WAIT_MS = 60
FAST_KEYBOARD_TYPE_DELAY_MS = 18
FAST_SELECTOR_ATTEMPT_TIMEOUT_MS = 220
TRACES_TAB_NAVIGATION_WAIT_MS = 110
TRACES_TAB_TO_LOGIN_MAX_STEPS = 14
TRACES_TABS_AFTER_USER_TO_PASSWORD = 2
TRACES_TABS_AFTER_CAPTCHA_TO_LOGIN = 2
TRACES_LOGIN_SUBMIT_MAX_ATTEMPTS = 8
TRACES_LOGIN_ENABLE_TIMEOUT_MS = 2400
TRACES_LOGIN_ENABLE_POLL_MS = 110
CAPTCHA_REFRESH_CAPTURE_ATTEMPTS = 2
CAPTCHA_REFRESH_CAPTURE_TIMEOUT_MS = 1500
CAPTCHA_REFRESH_CAPTURE_PAUSE_MS = 120
CAPTCHA_REFRESH_QUICK_CLIP_ATTEMPTS = 3
CAPTCHA_REFRESH_QUICK_CLIP_PAUSE_MS = 120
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
ACTION_MARKER_DURATION_MS = 2400
SERVICE_BUILD = "traces-service-2026-06-05v1"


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
        retry_attempts_raw = os.getenv("TRACES_LOGIN_SUBMIT_MAX_ATTEMPTS", str(TRACES_LOGIN_SUBMIT_MAX_ATTEMPTS))
        try:
            self._login_submit_max_attempts = max(1, int(retry_attempts_raw))
        except Exception:
            self._login_submit_max_attempts = TRACES_LOGIN_SUBMIT_MAX_ATTEMPTS
        self._enable_slow_field_scan = os.getenv("TRACES_ENABLE_SLOW_FIELD_SCAN", "false").strip().lower() == "true"
        self._start_captcha_capture_timeout_ms = int(os.getenv("TRACES_START_CAPTCHA_CAPTURE_TIMEOUT_MS", "3500"))
        self._show_action_markers = os.getenv("TRACES_SHOW_ACTION_MARKERS", "false").strip().lower() in {
            "1",
            "true",
            "yes",
        }
        self._playwright_channel_fallbacks = self._resolve_playwright_channel_fallbacks()
        preferred_channel = str(os.getenv("TRACES_PLAYWRIGHT_PREFERRED_CHANNEL", "") or "").strip()
        if (not preferred_channel) and self._playwright_channel_fallbacks:
            preferred_channel = str(self._playwright_channel_fallbacks[0] or "").strip()
        self._playwright_preferred_channel = preferred_channel or None
        self._playwright_auto_install_chromium = os.getenv("TRACES_PLAYWRIGHT_AUTO_INSTALL_CHROMIUM", "true").strip().lower() not in {
            "0",
            "false",
            "no",
        }
        install_timeout_raw = os.getenv("TRACES_PLAYWRIGHT_INSTALL_TIMEOUT_MS", "240000")
        try:
            self._playwright_install_timeout_ms = max(30000, int(install_timeout_raw))
        except Exception:
            self._playwright_install_timeout_ms = 240000
        self._user_data_root = Path(tempfile.gettempdir()) / "edox_traces_browser_profiles"
        self._user_data_root.mkdir(parents=True, exist_ok=True)
        self._cleanup_lock = asyncio.Lock()
        self._captcha_prefetch_tasks: dict[str, asyncio.Task[Any]] = {}
        self._playwright_start_lock = asyncio.Lock()
        self._shared_playwright: Any | None = None

    async def warmup_browser_driver(self) -> dict[str, Any]:
        started_at = time.perf_counter()
        playwright = await self._ensure_playwright_driver(session=None)
        elapsed_ms = int((time.perf_counter() - started_at) * 1000)
        return {
            "success": True,
            "ready": bool(playwright),
            "elapsedMs": elapsed_ms,
            "serviceBuild": SERVICE_BUILD,
        }

    async def start_session(
        self,
        tan: str,
        password: str,
        actor: str,
        show_browser: bool = False,
        skip_captcha_capture: bool = False,
    ) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._session_store.get_or_create(actor=actor, tan=tan, user_data_root=self._user_data_root)
        desired_headless = not bool(show_browser)
        if not desired_headless:
            self._show_action_markers = True

        async with session.lock:
            session.service_build = SERVICE_BUILD
            session.suppress_captcha_capture = bool(skip_captcha_capture) and not desired_headless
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
                    skip_captcha_capture=bool(skip_captcha_capture),
                )
                session.captcha_image = ""

                if bool(skip_captcha_capture) and not desired_headless:
                    self._push_session_event(
                        session,
                        state="awaiting_captcha",
                        message=(
                            "TRACES login page is ready. Read the captcha in the visible browser, "
                            "enter it in EDOX, and click Login."
                        ),
                        page=page,
                    )
                else:
                    self._push_session_event(session, state="capturing_captcha", message="Capturing captcha from TRACES login page.", page=page)
                    captcha_image: str | None = None
                    quick_capture_source = ""
                    quick_clip = await self._capture_flutter_semantics_captcha_region(page, session=session)
                    if quick_clip:
                        quick_capture_source = "semantics"
                    if not quick_clip:
                        quick_clip = await self._capture_fixed_captcha_region(page, session=session)
                        if quick_clip:
                            quick_capture_source = "fixed"
                    if quick_clip:
                        captcha_image = f"data:image/png;base64,{base64.b64encode(quick_clip).decode('ascii')}"
                        quick_capture_message = (
                            "Captcha preview captured first from Flutter semantics image."
                            if quick_capture_source == "semantics"
                            else "Captcha preview captured quickly from fixed region."
                        )
                        self._push_session_event(
                            session,
                            state="capturing_captcha",
                            message=quick_capture_message,
                            page=page,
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
                        # Do not block the API response on deep captcha scanning.
                        # Return quickly and let background prefetch fetch/update image.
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
            except Exception as exc:
                message = f"Unexpected TRACES startup error: {exc}"
                self._push_session_event(
                    session,
                    state="start_failed",
                    message=message,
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
        navigation_target: str = "",
    ) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._get_session_for_actor(session_id=session_id, actor=actor)

        async with session.lock:
            page = self._require_page(session)
            if session.headless is False:
                # Keep selector markers visible in headed sessions during login submit diagnostics.
                self._show_action_markers = True
            captcha_value = str(captcha or "").strip()
            if not captcha_value:
                raise HTTPException(status_code=400, detail="Captcha is required")
            password_value = str(password or "")
            if auto_login and not password_value.strip():
                raise HTTPException(status_code=400, detail="Password is required for TRACES auto login")

            self._push_session_event(session, state="submitting_captcha", message="Submitting captcha on TRACES.", page=page)
            await self._session_store.update(session)

            outcome: dict[str, Any]
            if auto_login:
                self._push_session_event(
                    session,
                    state="submitting_captcha",
                    message=(
                        "Using direct portal element flow for User ID, Password, CAPTCHA, and Login. "
                        "Skipping tab-sequence coordinate path."
                    ),
                    page=page,
                )
                outcome = await self._submit_login_with_refill_retries(
                    page=page,
                    tan=session.tan,
                    password=password_value,
                    captcha_value=captcha_value,
                    session=session,
                    post_login_target=navigation_target,
                )
            else:
                await self._fill_login_credentials_for_manual_submit(
                    page=page,
                    tan=session.tan,
                    password=password_value,
                    session=session,
                )
                await self._fill_captcha(page, captcha_value, session=session)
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
                skip_failure_captcha_capture = (
                    str(navigation_target or "").strip().lower().replace("-", "_")
                    in {"conso", "conso_fetch", "tds_conso", "tds_conso_fetch"}
                    and session.headless is False
                )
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
                        payload["message"] = (
                            "Invalid captcha. Read the refreshed captcha in the visible browser and click Login again."
                            if skip_failure_captcha_capture
                            else "Invalid captcha. Refresh CAPTCHA and click Login again."
                        )
                if skip_failure_captcha_capture:
                    session.captcha_image = ""
                    session.touch()
                    await self._session_store.update(session)
                    payload["captchaImage"] = ""
                else:
                    captcha_image = await self._capture_captcha_image(page, allow_missing=True, session=session)
                    if captcha_image:
                        session.captcha_image = captcha_image
                        session.touch()
                        await self._session_store.update(session)
                        payload["captchaImage"] = captcha_image
                    else:
                        self._schedule_captcha_prefetch(session.session_id)
            return payload

    async def refresh_captcha(self, session_id: str, actor: str, skip_captcha_capture: bool = False) -> dict[str, Any]:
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

            if bool(skip_captcha_capture) and session.headless is False:
                session.captcha_image = ""
                self._push_session_event(
                    session,
                    state="awaiting_captcha",
                    message="Captcha refresh clicked in TRACES. Read the captcha in the visible browser and continue.",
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
            quick_clip = await self._capture_flutter_semantics_captcha_region(page, session=session)
            source = "semantics"
            if not quick_clip:
                quick_clip = await self._capture_fixed_captcha_region(page, session=session)
                source = "fixed"
            if quick_clip:
                quick_image = f"data:image/png;base64,{base64.b64encode(quick_clip).decode('ascii')}"
                if (not previous) or quick_image != previous:
                    if session:
                        self._push_session_event(
                            session,
                            state="capturing_captcha",
                            message=f"Quick captcha clip captured from {source} after refresh (attempt {attempt}).",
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

    async def upload_and_submit_pan_verification_csv(
        self,
        *,
        session_id: str,
        entity_id: int,
        rows: list[dict[str, Any]],
        actor: str,
    ) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._get_session_for_actor(session_id=session_id, actor=actor)
        resolved_entity_id = self._normalize_entity_id(entity_id)

        async with session.lock:
            page = self._require_page(session)
            session_rows = self._normalize_pan_verification_rows(rows)
            if not session_rows:
                raise HTTPException(status_code=400, detail="No valid PAN rows available for Bulk PAN upload.")

            if session.headless is False:
                self._show_action_markers = True

            if len(session_rows) > 100:
                session_rows = session_rows[:100]
                self._push_session_event(
                    session,
                    state="pan_csv_prepare",
                    message="More than 100 PAN rows selected. Uploading first 100 rows as per portal limit.",
                    page=page,
                )

            self._push_session_event(
                session,
                state="pan_csv_prepare",
                message=f"Preparing Bulk PAN CSV for {len(session_rows)} row(s).",
                page=page,
            )
            if not await self._is_bulk_pan_verification_page(page):
                self._push_session_event(
                    session,
                    state="navigating_services",
                    message="Bulk PAN page not in focus. Re-opening Services > PAN Verification.",
                    page=page,
                )
                nav_ready = await self._navigate_to_bulk_pan_verification(page=page, session=session)
                if not nav_ready:
                    raise HTTPException(
                        status_code=409,
                        detail="Could not open Bulk PAN Verification page before upload. Retry login and try again.",
                    )

            csv_path = self._build_pan_verification_csv_file(session=session, rows=session_rows)
            try:
                uploaded = await self._upload_pan_csv_to_portal(page=page, csv_path=csv_path, session=session)
                if not uploaded:
                    raise HTTPException(status_code=502, detail="CSV upload control was not detected on Bulk PAN page.")

                submitted = await self._click_pan_submit_button(page=page, session=session)
                if not submitted:
                    raise HTTPException(status_code=502, detail="Submit button could not be clicked after CSV upload.")

                self._push_session_event(
                    session,
                    state="pan_verification_submitted",
                    message="Bulk PAN CSV uploaded and Submit clicked successfully.",
                    page=page,
                )

                synced_rows: list[dict[str, Any]] = []
                try:
                    self._push_session_event(
                        session,
                        state="opening_login",
                        message="Enabling TRACES accessibility layer for View Token Details.",
                        page=page,
                    )
                    await self._ensure_flutter_semantics_enabled(page=page, session=session)
                    opened = await self._open_pan_verification_token_details_view(page=page, session=session)
                    if opened:
                        await page.wait_for_timeout(750)
                        portal_rows = await self._extract_pan_verification_token_rows(page=page, session=session)
                        synced_rows = self._sync_pan_token_rows_for_entity(
                            entity_id=resolved_entity_id,
                            session_id=session.session_id,
                            actor=actor,
                            portal_rows=portal_rows,
                        )
                except Exception as exc:
                    self._push_session_event(
                        session,
                        state="pan_token_sync_warning",
                        message=f"Upload completed, but token sync is still pending: {exc}",
                        page=page,
                    )
                if not synced_rows:
                    synced_rows = self._list_pan_token_rows_for_entity(entity_id=resolved_entity_id)

                pending_count = sum(
                    1 for row in synced_rows if str(row.get("status") or "").strip().lower() != "available"
                )
                available_count = len(synced_rows) - pending_count
                session.state = "pan_verification_submitted"
                session.message = "Bulk PAN CSV uploaded and Submit clicked successfully."
                session.authenticated = True
                session.touch()
                await self._session_store.update(session)
                return {
                    "success": True,
                    "entityId": resolved_entity_id,
                    "sessionId": session.session_id,
                    "state": session.state,
                    "message": session.message,
                    "authenticated": session.authenticated,
                    "captchaImage": session.captcha_image,
                    "currentUrl": session.current_url,
                    "updatedAt": session.updated_at.isoformat(),
                    "browserVisible": not bool(session.headless),
                    "serviceBuild": session.service_build or SERVICE_BUILD,
                    "events": session.debug_events[-20:],
                    "tokenRows": synced_rows,
                    "summary": {
                        "total": len(synced_rows),
                        "pending": pending_count,
                        "available": available_count,
                    },
                }
            finally:
                try:
                    csv_path.unlink(missing_ok=True)
                except Exception:
                    pass

    async def fetch_pan_verification_token_details(
        self,
        *,
        session_id: str,
        entity_id: int,
        actor: str,
        token_number: str = "",
        status: str = "",
    ) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._get_session_for_actor(session_id=session_id, actor=actor)
        resolved_entity_id = self._normalize_entity_id(entity_id)

        async with session.lock:
            page = self._require_page(session)
            if session.headless is False:
                self._show_action_markers = True

            if not await self._is_bulk_pan_verification_page(page):
                self._push_session_event(
                    session,
                    state="navigating_services",
                    message="Bulk PAN page not in focus. Re-opening Services > PAN Verification.",
                    page=page,
                )
                nav_ready = await self._navigate_to_bulk_pan_verification(page=page, session=session)
                if not nav_ready:
                    raise HTTPException(
                        status_code=409,
                        detail="Could not open Bulk PAN Verification page before fetching token details.",
                    )

            self._push_session_event(
                session,
                state="opening_login",
                message="Enabling TRACES accessibility layer for View Token Details.",
                page=page,
            )
            await self._ensure_flutter_semantics_enabled(page=page, session=session)
            opened = await self._open_pan_verification_token_details_view(page=page, session=session)
            if not opened:
                raise HTTPException(status_code=502, detail="View Token Details button was not detected in portal.")

            query_token = self._normalize_token_number(token_number) or str(token_number or "").strip().upper()
            if query_token:
                token_search_clicked = await self._search_pan_verification_token_number(
                    page=page,
                    token_number=query_token,
                    session=session,
                )
                if not token_search_clicked and session:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message=(
                            f"Token search click was not confirmed for {query_token}; "
                            "continuing with token extraction."
                        ),
                        page=page,
                    )

            if session:
                self._push_session_event(
                    session,
                    state="token_details_scan",
                    message="Starting token rows extraction from View Token Details (attempts: 3).",
                    page=page,
                )
            portal_rows: list[dict[str, Any]] = []
            for attempt in range(1, 4):
                await page.wait_for_timeout(760 + ((attempt - 1) * 320))
                scanned_rows = await self._extract_pan_verification_token_rows(page=page, session=session)
                portal_rows = self._merge_pan_token_rows(portal_rows, scanned_rows)
                if portal_rows:
                    try:
                        await page.mouse.wheel(0, 960)
                        await page.wait_for_timeout(380)
                        post_scroll_rows = await self._extract_pan_verification_token_rows(page=page, session=session)
                        portal_rows = self._merge_pan_token_rows(portal_rows, post_scroll_rows)
                    except Exception:
                        pass
                    if session:
                        self._push_session_event(
                            session,
                            state="token_details_scan",
                            message=(
                                f"Token rows detected on attempt {attempt}/3: "
                                f"{len(portal_rows)} unique row(s) accumulated."
                            ),
                            page=page,
                        )
                    break
                # Dynamic list virtualization sometimes paints rows after a scroll tick.
                try:
                    await page.mouse.wheel(0, 840 + ((attempt - 1) * 140))
                    await page.wait_for_timeout(360)
                except Exception:
                    pass
                if session:
                    self._push_session_event(
                        session,
                        state="pan_token_details_empty",
                        message=(
                            f"Token rows not detected on attempt {attempt}/3. "
                            "Waiting briefly and retrying extraction."
                        ),
                        page=page,
                    )
            if not portal_rows:
                self._push_session_event(
                    session,
                    state="pan_token_details_empty",
                    message="View Token Details opened, but no token rows were detected yet.",
                    page=page,
                )
            elif session:
                self._push_session_event(
                    session,
                    state="token_details_scan",
                    message=f"Token extraction produced {len(portal_rows)} row(s) before DB sync.",
                    page=page,
                )

            synced_rows = self._sync_pan_token_rows_for_entity(
                entity_id=resolved_entity_id,
                session_id=session.session_id,
                actor=actor,
                portal_rows=portal_rows,
            )
            filtered_rows = self._filter_token_rows(
                synced_rows,
                token_number=token_number,
                status=status,
            )

            pending_count = 0
            available_count = 0
            for row in filtered_rows:
                row_status = str(row.get("status") or "").strip().lower()
                if row_status == "available":
                    available_count += 1
                else:
                    pending_count += 1

            session.state = "pan_token_details_ready"
            session.message = (
                f"Token details fetched. Pending: {pending_count}, Available: {available_count}."
            )
            session.authenticated = True
            session.touch()
            await self._session_store.update(session)
            return {
                "success": True,
                "entityId": resolved_entity_id,
                "sessionId": session.session_id,
                "state": session.state,
                "message": session.message,
                "authenticated": session.authenticated,
                "captchaImage": session.captcha_image,
                "currentUrl": session.current_url,
                "updatedAt": session.updated_at.isoformat(),
                "browserVisible": not bool(session.headless),
                "serviceBuild": session.service_build or SERVICE_BUILD,
                "events": session.debug_events[-20:],
                "tokenRows": filtered_rows,
                "summary": {
                    "total": len(filtered_rows),
                    "pending": pending_count,
                    "available": available_count,
                },
            }

    async def download_pan_verification_file(
        self,
        *,
        session_id: str,
        entity_id: int,
        actor: str,
        token_number: str = "",
        token_available_at: str = "",
    ) -> dict[str, Any]:
        await self.cleanup_expired_sessions()
        session = await self._get_session_for_actor(session_id=session_id, actor=actor)
        resolved_entity_id = self._normalize_entity_id(entity_id)

        async with session.lock:
            page = self._require_page(session)
            if session.headless is False:
                self._show_action_markers = True

            if not await self._is_bulk_pan_verification_page(page):
                self._push_session_event(
                    session,
                    state="navigating_services",
                    message="Bulk PAN page not in focus. Re-opening Services > PAN Verification.",
                    page=page,
                )
                nav_ready = await self._navigate_to_bulk_pan_verification(page=page, session=session)
                if not nav_ready:
                    raise HTTPException(
                        status_code=409,
                        detail="Could not open Bulk PAN Verification page before download.",
                    )

            self._push_session_event(
                session,
                state="opening_login",
                message="Enabling TRACES accessibility layer for View Token Details.",
                page=page,
            )
            await self._ensure_flutter_semantics_enabled(page=page, session=session)
            opened = await self._open_pan_verification_token_details_view(page=page, session=session)
            if not opened:
                raise HTTPException(status_code=502, detail="View Token Details button was not detected in portal.")

            query_token = self._normalize_token_number(token_number) or str(token_number or "").strip().upper()
            query_available_at = str(token_available_at or "").strip()
            if query_token:
                token_search_clicked = await self._search_pan_verification_token_number(
                    page=page,
                    token_number=query_token,
                    session=session,
                )
                if not token_search_clicked and session:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message=(
                            f"Token search click was not confirmed for {query_token}; "
                            "continuing with token download flow."
                        ),
                        page=page,
                    )

            self._push_session_event(
                session,
                state="downloading_pan_verification_file",
                message="Preparing to click Download File in token details view.",
                page=page,
            )

            download_result = await self._download_pan_verification_file_from_portal(
                page=page,
                session=session,
                token_number=query_token,
            )
            if query_token:
                download_result["tokenNumber"] = query_token
            if query_available_at:
                download_result["tokenAvailableAt"] = query_available_at
            persisted_download = self._upsert_pan_download_file_for_entity(
                entity_id=resolved_entity_id,
                session_id=session.session_id,
                actor=actor,
                download=download_result,
            )
            download_result["tokenNumber"] = str(persisted_download.get("tokenNumber") or query_token or "").strip().upper()
            download_result["fetchedAt"] = str(persisted_download.get("fetchedAt") or "")
            rows = await self._extract_pan_verification_token_rows(page=page, session=session)
            downloaded_file_name = str(download_result.get("fileName") or "").strip()
            if query_token and not any(str(row.get("tokenNumber") or "").strip().upper() == query_token for row in rows):
                iso_now = utcnow().isoformat()
                rows.append(
                    {
                        "tokenNumber": query_token,
                        "status": "available",
                        "submittedAt": iso_now,
                        "availableAt": iso_now,
                        "canDownload": True,
                        "context": (
                            f"Download completed in portal ({downloaded_file_name})."
                            if downloaded_file_name
                            else "Download completed in portal."
                        ),
                    }
                )
            elif query_token:
                iso_now = utcnow().isoformat()
                for row in rows:
                    token = str(row.get("tokenNumber") or "").strip().upper()
                    if token != query_token:
                        continue
                    row["status"] = "available"
                    row["canDownload"] = True
                    row["availableAt"] = str(row.get("availableAt") or row.get("submittedAt") or iso_now)
                    base_context = str(row.get("context") or "").strip()
                    note = (
                        f"Downloaded file: {downloaded_file_name}"
                        if downloaded_file_name
                        else "Downloaded file in portal."
                    )
                    row["context"] = "; ".join([segment for segment in [base_context, note] if segment])[:480]
                    break
            synced_rows = self._sync_pan_token_rows_for_entity(
                entity_id=resolved_entity_id,
                session_id=session.session_id,
                actor=actor,
                portal_rows=rows,
            )

            session.state = "pan_download_ready"
            downloaded_name = str(download_result.get("fileName") or "PAN file")
            session.message = f"Download completed and stored: {downloaded_name}"
            session.authenticated = True
            session.touch()
            await self._session_store.update(session)
            return {
                "success": True,
                "entityId": resolved_entity_id,
                "sessionId": session.session_id,
                "state": session.state,
                "message": session.message,
                "authenticated": session.authenticated,
                "captchaImage": session.captcha_image,
                "currentUrl": session.current_url,
                "updatedAt": session.updated_at.isoformat(),
                "browserVisible": not bool(session.headless),
                "serviceBuild": session.service_build or SERVICE_BUILD,
                "events": session.debug_events[-20:],
                "tokenRows": synced_rows,
                "download": download_result,
            }

    async def list_pan_verification_token_details(
        self,
        *,
        entity_id: int,
        actor: str,
        token_number: str = "",
        status: str = "",
    ) -> dict[str, Any]:
        _ = actor  # Reserved for future entity-level access checks/auditing.
        resolved_entity_id = self._normalize_entity_id(entity_id)
        rows = self._list_pan_token_rows_for_entity(entity_id=resolved_entity_id)
        filtered_rows = self._filter_token_rows(rows, token_number=token_number, status=status)
        pending_count = sum(1 for row in filtered_rows if str(row.get("status") or "").strip().lower() != "available")
        available_count = len(filtered_rows) - pending_count
        return {
            "success": True,
            "entityId": resolved_entity_id,
            "state": "pan_token_details_cached",
            "message": (
                f"Loaded {len(filtered_rows)} saved token row(s) for entity {resolved_entity_id}. "
                f"Pending: {pending_count}, Available: {available_count}."
            ),
            "tokenRows": filtered_rows,
            "summary": {
                "total": len(filtered_rows),
                "pending": pending_count,
                "available": available_count,
            },
        }

    async def list_pan_verification_consolidated_rows(
        self,
        *,
        entity_id: int,
        actor: str,
    ) -> dict[str, Any]:
        _ = actor  # Reserved for future entity-level access checks/auditing.
        resolved_entity_id = self._normalize_entity_id(entity_id)

        db = SessionLocal()
        try:
            token_records = (
                db.query(PanVerificationTokenRecord)
                .filter(PanVerificationTokenRecord.entity_id == resolved_entity_id)
                .order_by(
                    PanVerificationTokenRecord.last_updated_at.desc(),
                    PanVerificationTokenRecord.updated_at.desc(),
                    PanVerificationTokenRecord.id.desc(),
                )
                .all()
            )
            token_available_lookup: dict[str, str] = {}
            for token_record in token_records:
                token = self._normalize_token_number(token_record.token_number) or str(token_record.token_number or "").strip().upper()
                if not token:
                    continue
                candidate_available = str(token_record.available_at or token_record.submitted_at or "").strip()
                existing_available = token_available_lookup.get(token)
                if not existing_available:
                    token_available_lookup[token] = candidate_available
                    continue
                if self._portal_datetime_rank(candidate_available) > self._portal_datetime_rank(existing_available):
                    token_available_lookup[token] = candidate_available

            download_records = (
                db.query(PanVerificationDownloadRecord)
                .filter(PanVerificationDownloadRecord.entity_id == resolved_entity_id)
                .order_by(
                    PanVerificationDownloadRecord.last_updated_at.desc(),
                    PanVerificationDownloadRecord.updated_at.desc(),
                    PanVerificationDownloadRecord.id.desc(),
                )
                .all()
            )

            by_pan: dict[str, dict[str, Any]] = {}
            for record in download_records:
                token = self._normalize_token_number(record.token_number)
                if not token:
                    token = self._normalize_token_number(record.file_name)
                fetched_ts = record.last_updated_at or record.updated_at or record.created_at
                fetched_at = fetched_ts.isoformat() if fetched_ts else ""
                source_file_name = str(record.file_name or "").strip()
                raw_rows = self._decode_pan_status_rows_json(str(record.pan_status_rows_json or "[]"))
                if not token:
                    for raw_row in raw_rows:
                        if not isinstance(raw_row, dict):
                            continue
                        derived = self._normalize_token_number(
                            raw_row.get("tokenNumber")
                            or raw_row.get("token")
                            or raw_row.get("context")
                            or ""
                        )
                        if derived:
                            token = derived
                            break
                for row in raw_rows:
                    if not isinstance(row, dict):
                        continue
                    normalized = self._normalize_consolidated_pan_status_row(
                        row=row,
                        token_number=token,
                        fetched_at=fetched_at,
                        token_available_at=token_available_lookup.get(token, ""),
                        source_file_name=source_file_name,
                    )
                    if not normalized:
                        continue
                    pan = str(normalized.get("pan") or "").strip().upper()
                    if not pan:
                        continue
                    existing = by_pan.get(pan)
                    if not existing or self._should_replace_consolidated_pan_status(existing, normalized):
                        by_pan[pan] = normalized

            rows = list(by_pan.values())
            rows.sort(
                key=lambda item: (
                    -self._portal_datetime_rank(item.get("lastUpdatedAt")),
                    str(item.get("pan") or ""),
                )
            )
            validated_count = sum(1 for row in rows if str(row.get("panValidityStatus") or "") == "validated")
            invalid_count = sum(1 for row in rows if str(row.get("panValidityStatus") or "") == "invalid")
            pending_count = len(rows) - validated_count - invalid_count

            return {
                "success": True,
                "entityId": resolved_entity_id,
                "state": "pan_consolidated_cached",
                "message": (
                    f"Loaded consolidated PAN status rows for entity {resolved_entity_id}: "
                    f"{len(rows)} unique PAN(s)."
                ),
                "rows": rows,
                "summary": {
                    "total": len(rows),
                    "validated": validated_count,
                    "invalid": invalid_count,
                    "pending": pending_count,
                },
            }
        finally:
            db.close()

    async def get_stored_pan_verification_file(
        self,
        *,
        entity_id: int,
        token_number: str,
        actor: str,
    ) -> dict[str, Any]:
        _ = actor  # Reserved for future entity-level access checks/auditing.
        resolved_entity_id = self._normalize_entity_id(entity_id)
        query_token = str(token_number or "").strip().upper()
        if not query_token:
            raise HTTPException(status_code=400, detail="tokenNumber is required.")

        db = SessionLocal()
        try:
            download_record = self._find_pan_download_record(
                db=db,
                entity_id=resolved_entity_id,
                token_number=query_token,
            )
            if not download_record:
                raise HTTPException(
                    status_code=404,
                    detail=(
                        f"No fetched file is saved in database for token {query_token} "
                        f"under entity {resolved_entity_id}. Click Fetch first."
                    ),
                )

            payload = self._serialize_pan_download_record(download_record)
            return {
                "success": True,
                "entityId": resolved_entity_id,
                "tokenNumber": query_token,
                "state": "pan_download_cached",
                "message": f"Loaded fetched file for token {query_token} from database.",
                "download": {
                    "fileName": payload["fileName"],
                    "mimeType": payload["mimeType"],
                    "sizeBytes": payload["sizeBytes"],
                    "base64": payload["base64"],
                    "tokenNumber": payload["tokenNumber"],
                    "fetchedAt": payload["fetchedAt"],
                    "panStatusRows": payload["panStatusRows"],
                },
            }
        finally:
            db.close()

    async def delete_pan_verification_token_detail(
        self,
        *,
        entity_id: int,
        token_number: str,
        actor: str,
    ) -> dict[str, Any]:
        resolved_entity_id = self._normalize_entity_id(entity_id)
        query_token = self._normalize_token_number(token_number) or str(token_number or "").strip().upper()
        if not query_token:
            raise HTTPException(status_code=400, detail="tokenNumber is required.")

        db = SessionLocal()
        try:
            existing = (
                db.query(PanVerificationTokenRecord)
                .filter(
                    PanVerificationTokenRecord.entity_id == resolved_entity_id,
                    PanVerificationTokenRecord.token_number == query_token,
                )
                .first()
            )
            removed_any = False
            if existing:
                db.delete(existing)
                removed_any = True
            token_records = (
                db.query(PanVerificationTokenRecord)
                .filter(PanVerificationTokenRecord.entity_id == resolved_entity_id)
                .all()
            )
            for token_record in token_records:
                normalized = self._normalize_token_number(token_record.token_number)
                if normalized and normalized == query_token:
                    if existing and token_record.id == existing.id:
                        continue
                    db.delete(token_record)
                    removed_any = True
            download_record = self._find_pan_download_record(
                db=db,
                entity_id=resolved_entity_id,
                token_number=query_token,
            )
            if download_record:
                db.delete(download_record)
                removed_any = True
            download_records = (
                db.query(PanVerificationDownloadRecord)
                .filter(PanVerificationDownloadRecord.entity_id == resolved_entity_id)
                .all()
            )
            for download in download_records:
                normalized = self._normalize_token_number(download.token_number) or self._normalize_token_number(download.file_name)
                if normalized and normalized == query_token:
                    if download_record and download.id == download_record.id:
                        continue
                    db.delete(download)
                    removed_any = True
            if removed_any:
                db.commit()

            rows = self._fetch_pan_token_rows_from_db(db=db, entity_id=resolved_entity_id)
            pending_count = sum(1 for row in rows if str(row.get("status") or "").strip().lower() != "available")
            available_count = len(rows) - pending_count
            return {
                "success": True,
                "entityId": resolved_entity_id,
                "state": "pan_token_deleted",
                "message": (
                    f"Token {query_token} deleted from entity {resolved_entity_id} history."
                    if existing
                    else f"Token {query_token} was already absent in entity {resolved_entity_id} history."
                ),
                "actor": str(actor or ""),
                "tokenRows": rows,
                "summary": {
                    "total": len(rows),
                    "pending": pending_count,
                    "available": available_count,
                },
            }
        except HTTPException:
            db.rollback()
            raise
        except Exception as exc:
            db.rollback()
            raise HTTPException(status_code=500, detail=f"Failed to delete PAN token row: {exc}") from exc
        finally:
            db.close()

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
        logged_out = False
        async with session.lock:
            page = session.page
            if page is not None:
                try:
                    logged_out = await self._attempt_traces_logout_before_close(page=page, session=session)
                except Exception:
                    logged_out = False
            await self._close_session_resources(session=session, reason="Session stopped by user", remove_from_store=True)
        return {
            "success": True,
            "sessionId": session_id,
            "state": "stopped",
            "message": (
                "TRACES session logged out and browser closed."
                if logged_out
                else "TRACES browser closed and session stopped."
            ),
            "loggedOut": logged_out,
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

    @staticmethod
    def _normalize_entity_id(entity_id: int | None) -> int:
        try:
            value = int(entity_id or 0)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="entityId must be a valid integer.") from exc
        if value <= 0:
            raise HTTPException(status_code=400, detail="entityId is required for PAN token tracking.")
        return value

    @staticmethod
    def _normalize_token_number(raw_value: Any) -> str:
        raw_text = str(raw_value or "").strip().upper()
        if not raw_text:
            return ""
        if re.fullmatch(r"\d{10,20}", raw_text):
            return raw_text[:11] if len(raw_text) > 11 else raw_text

        matches = [m.group(0) for m in re.finditer(r"\d{10,20}", raw_text)]
        if not matches:
            return ""
        for candidate in matches:
            if len(candidate) == 11:
                return candidate
        for candidate in matches:
            if len(candidate) == 10:
                return candidate
        first = matches[0]
        return first[:11] if len(first) > 11 else first

    @staticmethod
    def _normalize_token_row(row: dict[str, Any]) -> dict[str, Any] | None:
        token = TracesAutomationService._normalize_token_number(row.get("tokenNumber"))
        if not token:
            token = TracesAutomationService._normalize_token_number(row.get("token") or row.get("context") or "")
        if not token:
            return None
        raw_status = str(row.get("status") or "").strip().lower()
        status = "available" if raw_status == "available" else "pending"
        submitted_at = str(row.get("submittedAt") or "").strip()
        available_at = str(row.get("availableAt") or "").strip() or submitted_at
        can_download = bool(row.get("canDownload")) or status == "available"
        return {
            "tokenNumber": token,
            "status": status,
            "submittedAt": submitted_at,
            "availableAt": available_at,
            "canDownload": can_download,
            "context": str(row.get("context") or "").strip()[:500],
        }

    @staticmethod
    def _decode_pan_status_rows_json(raw_value: str) -> list[dict[str, Any]]:
        try:
            parsed = json.loads(str(raw_value or "[]"))
        except Exception:
            return []
        if not isinstance(parsed, list):
            return []
        rows: list[dict[str, Any]] = []
        for item in parsed:
            if isinstance(item, dict):
                rows.append(item)
        return rows

    @classmethod
    def _serialize_pan_download_record(
        cls,
        record: PanVerificationDownloadRecord,
    ) -> dict[str, Any]:
        last_updated = record.last_updated_at or record.updated_at or record.created_at
        raw_token = str(record.token_number or "").strip().upper()
        normalized_token = cls._normalize_token_number(raw_token)
        return {
            "id": int(record.id),
            "entityId": int(record.entity_id),
            "sessionId": str(record.session_id or ""),
            "tokenNumber": normalized_token or raw_token,
            "fileName": str(record.file_name or "").strip(),
            "mimeType": str(record.mime_type or "application/octet-stream"),
            "sizeBytes": int(record.size_bytes or 0),
            "base64": str(record.file_base64 or ""),
            "panStatusRows": cls._decode_pan_status_rows_json(str(record.pan_status_rows_json or "[]")),
            "fetchedAt": last_updated.isoformat() if last_updated else "",
            "updatedAt": record.updated_at.isoformat() if record.updated_at else "",
            "createdAt": record.created_at.isoformat() if record.created_at else "",
        }

    @staticmethod
    def _serialize_pan_token_record(
        record: PanVerificationTokenRecord,
        download_record: PanVerificationDownloadRecord | None = None,
    ) -> dict[str, Any]:
        last_updated = record.last_updated_at or record.updated_at or record.created_at
        raw_token = str(record.token_number or "").strip().upper()
        normalized_token = TracesAutomationService._normalize_token_number(raw_token)
        fetched_at = ""
        stored_file_name = ""
        if download_record:
            fetched_ts = download_record.last_updated_at or download_record.updated_at or download_record.created_at
            fetched_at = fetched_ts.isoformat() if fetched_ts else ""
            stored_file_name = str(download_record.file_name or "").strip()
        return {
            "id": int(record.id),
            "entityId": int(record.entity_id),
            "sessionId": str(record.session_id or ""),
            "tokenNumber": normalized_token or raw_token,
            "status": "available" if str(record.status or "").strip().lower() == "available" else "pending",
            "submittedAt": str(record.submitted_at or ""),
            "availableAt": str(record.available_at or record.submitted_at or ""),
            "canDownload": bool(record.can_download) or str(record.status or "").strip().lower() == "available",
            "context": str(record.context or ""),
            "hasStoredFile": bool(download_record),
            "storedFileName": stored_file_name,
            "storedFileFetchedAt": fetched_at,
            "lastUpdatedAt": last_updated.isoformat() if last_updated else "",
            "updatedAt": record.updated_at.isoformat() if record.updated_at else "",
            "createdAt": record.created_at.isoformat() if record.created_at else "",
        }

    def _build_pan_download_lookup(self, *, db: Session, entity_id: int) -> dict[str, PanVerificationDownloadRecord]:
        records = (
            db.query(PanVerificationDownloadRecord)
            .filter(PanVerificationDownloadRecord.entity_id == entity_id)
            .order_by(
                PanVerificationDownloadRecord.last_updated_at.desc(),
                PanVerificationDownloadRecord.updated_at.desc(),
                PanVerificationDownloadRecord.id.desc(),
            )
            .all()
        )
        lookup: dict[str, PanVerificationDownloadRecord] = {}
        for record in records:
            token = self._normalize_token_number(record.token_number) or self._normalize_token_number(record.file_name)
            if token and token not in lookup:
                lookup[token] = record
        return lookup

    def _find_pan_download_record(
        self,
        *,
        db: Session,
        entity_id: int,
        token_number: str,
    ) -> PanVerificationDownloadRecord | None:
        token = self._normalize_token_number(token_number) or str(token_number or "").strip().upper()
        if not token:
            return None
        exact = (
            db.query(PanVerificationDownloadRecord)
            .filter(
                PanVerificationDownloadRecord.entity_id == entity_id,
                PanVerificationDownloadRecord.token_number == token,
            )
            .first()
        )
        if exact:
            return exact
        records = (
            db.query(PanVerificationDownloadRecord)
            .filter(PanVerificationDownloadRecord.entity_id == entity_id)
            .order_by(PanVerificationDownloadRecord.last_updated_at.desc(), PanVerificationDownloadRecord.id.desc())
            .all()
        )
        for record in records:
            normalized = self._normalize_token_number(record.token_number)
            if normalized and normalized == token:
                return record
        return None

    def _fetch_pan_token_rows_from_db(self, *, db: Session, entity_id: int) -> list[dict[str, Any]]:
        records = (
            db.query(PanVerificationTokenRecord)
            .filter(PanVerificationTokenRecord.entity_id == entity_id)
            .order_by(
                PanVerificationTokenRecord.last_updated_at.desc(),
                PanVerificationTokenRecord.updated_at.desc(),
                PanVerificationTokenRecord.id.desc(),
            )
            .all()
        )
        download_lookup = self._build_pan_download_lookup(db=db, entity_id=entity_id)
        deduped: dict[str, dict[str, Any]] = {}
        for record in records:
            key = self._normalize_token_number(record.token_number)
            if not key:
                continue
            serialized = self._serialize_pan_token_record(
                record,
                download_lookup.get(key),
            )
            serialized["tokenNumber"] = key
            existing = deduped.get(key)
            if not existing:
                deduped[key] = serialized
                continue

            existing_score = (
                1 if str(existing.get("status") or "").strip().lower() == "available" else 0,
                1 if bool(existing.get("canDownload")) else 0,
                1 if bool(str(existing.get("availableAt") or "").strip()) else 0,
                self._portal_datetime_rank(existing.get("availableAt") or existing.get("submittedAt")),
                self._portal_datetime_rank(existing.get("lastUpdatedAt")),
            )
            next_score = (
                1 if str(serialized.get("status") or "").strip().lower() == "available" else 0,
                1 if bool(serialized.get("canDownload")) else 0,
                1 if bool(str(serialized.get("availableAt") or "").strip()) else 0,
                self._portal_datetime_rank(serialized.get("availableAt") or serialized.get("submittedAt")),
                self._portal_datetime_rank(serialized.get("lastUpdatedAt")),
            )
            if next_score > existing_score:
                deduped[key] = serialized
        return list(deduped.values())

    def _upsert_pan_token_rows(
        self,
        *,
        db: Session,
        entity_id: int,
        session_id: str,
        actor: str,
        rows: list[dict[str, Any]],
    ) -> None:
        if not rows:
            return
        now = datetime.utcnow()
        for raw_row in rows:
            normalized = self._normalize_token_row(raw_row)
            if not normalized:
                continue
            token_number = str(normalized["tokenNumber"])
            existing = (
                db.query(PanVerificationTokenRecord)
                .filter(
                    PanVerificationTokenRecord.entity_id == entity_id,
                    PanVerificationTokenRecord.token_number == token_number,
                )
                .first()
            )
            if existing:
                existing.session_id = session_id
                existing.status = str(normalized["status"])
                existing.submitted_at = str(normalized["submittedAt"])
                existing.available_at = str(normalized["availableAt"])
                existing.can_download = bool(normalized["canDownload"])
                existing.context = str(normalized["context"])
                existing.updated_by = str(actor or "system")
                existing.updated_at = now
                existing.last_updated_at = now
                db.add(existing)
                continue

            db.add(
                PanVerificationTokenRecord(
                    entity_id=entity_id,
                    session_id=session_id,
                    token_number=token_number,
                    status=str(normalized["status"]),
                    submitted_at=str(normalized["submittedAt"]),
                    available_at=str(normalized["availableAt"]),
                    can_download=bool(normalized["canDownload"]),
                    context=str(normalized["context"]),
                    created_by=str(actor or "system"),
                    updated_by=str(actor or "system"),
                    created_at=now,
                    updated_at=now,
                    last_updated_at=now,
                )
            )

    def _sync_pan_token_rows_for_entity(
        self,
        *,
        entity_id: int,
        session_id: str,
        actor: str,
        portal_rows: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        db = SessionLocal()
        try:
            self._upsert_pan_token_rows(
                db=db,
                entity_id=entity_id,
                session_id=session_id,
                actor=actor,
                rows=portal_rows,
            )
            db.commit()
            return self._fetch_pan_token_rows_from_db(db=db, entity_id=entity_id)
        except HTTPException:
            db.rollback()
            raise
        except Exception as exc:
            db.rollback()
            raise HTTPException(status_code=500, detail=f"Failed to persist PAN token rows: {exc}") from exc
        finally:
            db.close()

    def _list_pan_token_rows_for_entity(self, *, entity_id: int) -> list[dict[str, Any]]:
        db = SessionLocal()
        try:
            return self._fetch_pan_token_rows_from_db(db=db, entity_id=entity_id)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Failed to load PAN token rows: {exc}") from exc
        finally:
            db.close()

    def _upsert_pan_download_file(
        self,
        *,
        db: Session,
        entity_id: int,
        session_id: str,
        actor: str,
        download: dict[str, Any],
    ) -> dict[str, Any]:
        file_name = str(download.get("fileName") or download.get("filename") or "").strip()
        token_number = self._normalize_token_number(download.get("tokenNumber"))
        if not token_number:
            token_number = self._normalize_token_number(file_name)
        payload_b64 = str(download.get("base64") or "").strip()
        if not token_number:
            raise HTTPException(status_code=400, detail="tokenNumber is required to persist fetched PAN file.")
        if not payload_b64:
            raise HTTPException(
                status_code=400,
                detail=f"Downloaded payload for token {token_number} is empty and cannot be persisted.",
            )

        mime_type = str(download.get("mimeType") or download.get("mime_type") or "application/octet-stream").strip()
        size_bytes = int(download.get("sizeBytes") or download.get("size_bytes") or 0)
        if size_bytes <= 0:
            size_bytes = int(math.ceil((len(payload_b64) * 3) / 4))
        pan_status_rows = download.get("panStatusRows")
        rows_payload = pan_status_rows if isinstance(pan_status_rows, list) else []
        token_available_at = str(download.get("tokenAvailableAt") or "").strip()
        if token_available_at and rows_payload:
            patched_rows: list[dict[str, Any]] = []
            for item in rows_payload:
                if not isinstance(item, dict):
                    continue
                next_item = dict(item)
                if not str(next_item.get("tokenAvailableAt") or "").strip():
                    next_item["tokenAvailableAt"] = token_available_at
                patched_rows.append(next_item)
            if patched_rows:
                rows_payload = patched_rows
        rows_json = json.dumps(rows_payload, ensure_ascii=False)
        now = datetime.utcnow()

        existing = self._find_pan_download_record(
            db=db,
            entity_id=entity_id,
            token_number=token_number,
        )
        if existing:
            existing.session_id = str(session_id or "")
            existing.file_name = file_name or existing.file_name
            existing.mime_type = mime_type or "application/octet-stream"
            existing.size_bytes = max(0, size_bytes)
            existing.file_base64 = payload_b64
            existing.pan_status_rows_json = rows_json
            existing.updated_by = str(actor or "system")
            existing.updated_at = now
            existing.last_updated_at = now
            db.add(existing)
            persisted = existing
        else:
            persisted = PanVerificationDownloadRecord(
                entity_id=entity_id,
                session_id=str(session_id or ""),
                token_number=token_number,
                file_name=file_name,
                mime_type=mime_type or "application/octet-stream",
                size_bytes=max(0, size_bytes),
                file_base64=payload_b64,
                pan_status_rows_json=rows_json,
                created_by=str(actor or "system"),
                updated_by=str(actor or "system"),
                created_at=now,
                updated_at=now,
                last_updated_at=now,
            )
            db.add(persisted)
        db.flush()
        return self._serialize_pan_download_record(persisted)

    def _upsert_pan_download_file_for_entity(
        self,
        *,
        entity_id: int,
        session_id: str,
        actor: str,
        download: dict[str, Any],
    ) -> dict[str, Any]:
        db = SessionLocal()
        try:
            payload = self._upsert_pan_download_file(
                db=db,
                entity_id=entity_id,
                session_id=session_id,
                actor=actor,
                download=download,
            )
            db.commit()
            return payload
        except HTTPException:
            db.rollback()
            raise
        except Exception as exc:
            db.rollback()
            raise HTTPException(status_code=500, detail=f"Failed to persist PAN download file: {exc}") from exc
        finally:
            db.close()

    @staticmethod
    def _merge_pan_token_rows(
        existing_rows: list[dict[str, Any]],
        incoming_rows: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        merged: dict[str, dict[str, Any]] = {}

        def _normalized_row(row: dict[str, Any]) -> dict[str, Any] | None:
            token = TracesAutomationService._normalize_token_number(row.get("tokenNumber"))
            if not token:
                token = TracesAutomationService._normalize_token_number(row.get("token") or row.get("context") or "")
            if not token:
                return None
            status = "available" if str(row.get("status") or "").strip().lower() == "available" else "pending"
            submitted_at = str(row.get("submittedAt") or "").strip()
            available_at = str(row.get("availableAt") or "").strip() or submitted_at
            can_download = bool(row.get("canDownload")) or status == "available"
            return {
                "tokenNumber": token,
                "status": status,
                "submittedAt": submitted_at,
                "availableAt": available_at,
                "canDownload": can_download,
                "context": str(row.get("context") or "").strip(),
            }

        for source_row in list(existing_rows or []) + list(incoming_rows or []):
            if not isinstance(source_row, dict):
                continue
            next_row = _normalized_row(source_row)
            if not next_row:
                continue
            token = str(next_row["tokenNumber"])
            current = merged.get(token)
            if not current:
                merged[token] = next_row
                continue

            current_score = (
                1 if str(current.get("status") or "") == "available" else 0,
                1 if bool(current.get("canDownload")) else 0,
                len(str(current.get("availableAt") or "")),
                len(str(current.get("submittedAt") or "")),
            )
            next_score = (
                1 if str(next_row.get("status") or "") == "available" else 0,
                1 if bool(next_row.get("canDownload")) else 0,
                len(str(next_row.get("availableAt") or "")),
                len(str(next_row.get("submittedAt") or "")),
            )
            if next_score > current_score:
                merged[token] = next_row

        rows = list(merged.values())
        rows.sort(
            key=lambda row: (
                str(row.get("availableAt") or row.get("submittedAt") or ""),
                str(row.get("tokenNumber") or ""),
            ),
            reverse=True,
        )
        return rows

    @staticmethod
    def _filter_token_rows(
        rows: list[dict[str, Any]],
        *,
        token_number: str = "",
        status: str = "",
    ) -> list[dict[str, Any]]:
        query_token = TracesAutomationService._normalize_token_number(token_number) or str(token_number or "").strip().upper()
        query_status = str(status or "").strip().lower()
        filtered_rows: list[dict[str, Any]] = []
        for row in rows:
            token = TracesAutomationService._normalize_token_number(row.get("tokenNumber")) or str(row.get("tokenNumber") or "").strip().upper()
            row_status = str(row.get("status") or "").strip().lower()
            if query_token and query_token not in token:
                continue
            if query_status in {"pending", "available"} and row_status != query_status:
                continue
            filtered_rows.append(row)
        return filtered_rows

    @staticmethod
    def _normalize_pan_validity_status(raw_status: str) -> str:
        text = str(raw_status or "").strip().lower()
        if not text:
            return "pending"
        invalid_markers = (
            "invalid",
            "inoperative",
            "deactivated",
            "deactive",
            "fake",
            "not valid",
            "mismatch",
            "rejected",
            "inactive",
        )
        if any(marker in text for marker in invalid_markers):
            return "invalid"
        valid_markers = (
            "valid",
            "operative",
            "active",
            "matched",
            "success",
        )
        if any(marker in text for marker in valid_markers):
            return "validated"
        return "pending"

    @staticmethod
    def _normalize_portal_date(value: str) -> str:
        raw = str(value or "").strip()
        if not raw:
            return ""
        for fmt in (
            "%Y-%m-%d",
            "%d-%m-%Y",
            "%d/%m/%Y",
            "%d.%m.%Y",
            "%d-%m-%y",
            "%d/%m/%y",
            "%d.%m.%y",
            "%d-%b-%Y",
            "%d/%b/%Y",
            "%d-%B-%Y",
            "%d/%B/%Y",
            "%Y/%m/%d",
            "%Y.%m.%d",
        ):
            try:
                parsed = datetime.strptime(raw, fmt)
                return parsed.strftime("%Y-%m-%d")
            except Exception:
                continue
        parsed_iso = None
        try:
            parsed_iso = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except Exception:
            parsed_iso = None
        if parsed_iso:
            return parsed_iso.strftime("%Y-%m-%d")
        match = re.search(r"(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})", raw)
        if not match:
            return ""
        day = int(match.group(1))
        month = int(match.group(2))
        year = int(match.group(3))
        if year < 100:
            year += 2000
        try:
            parsed = datetime(year, month, day)
            return parsed.strftime("%Y-%m-%d")
        except Exception:
            return ""

    @staticmethod
    def _normalize_portal_text(value: Any) -> str:
        return re.sub(r"\s+", " ", str(value or "").strip())

    @staticmethod
    def _detect_delimiter(sample_line: str) -> str:
        text = str(sample_line or "")
        candidates = [",", "|", "\t", ";"]
        score: dict[str, int] = {}
        for delimiter in candidates:
            score[delimiter] = text.count(delimiter)
        return max(score, key=score.get) if score else ","

    @classmethod
    def _extract_pan_status_rows_from_text(
        cls,
        *,
        text: str,
        token_number: str = "",
    ) -> list[dict[str, Any]]:
        content = str(text or "").replace("\ufeff", "").strip()
        if not content:
            return []
        lines = [line for line in content.splitlines() if str(line or "").strip()]
        if not lines:
            return []
        delimiter = cls._detect_delimiter(lines[0])
        reader = csv.DictReader(io.StringIO(content), delimiter=delimiter)
        if not reader.fieldnames:
            return []

        def key_of(value: str) -> str:
            return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())

        normalized_headers = {name: key_of(name) for name in reader.fieldnames if name}
        header_lookup = {normalized: original for original, normalized in normalized_headers.items()}

        def pick_header(candidates: tuple[str, ...]) -> str | None:
            return next((header_lookup[candidate] for candidate in candidates if candidate in header_lookup), None)

        pan_key = pick_header(("pan", "panno", "pannumber", "pannoorname"))
        status_key = pick_header(("panstatus", "status", "panvalidity", "panvaliditystatus", "remarks", "response"))
        date_key = pick_header(("validationdate", "dateofvalidation", "validatedon", "date", "validationdt"))
        name_key = pick_header((
            "fullnameaspan",
            "fullnameasperpan",
            "nameasperpan",
            "nameaspan",
            "fullname",
            "deducteename",
        ))
        aadhaar_link_key = pick_header((
            "dateofaadhaarpanlinking",
            "aadhaarpanlinkingdate",
            "aadhaarpanlinking",
            "dateofaadharpanlinking",
            "aadharpanlinkingdate",
        ))
        if not pan_key:
            return []

        deduped: dict[str, dict[str, Any]] = {}
        for row in reader:
            if not isinstance(row, dict):
                continue
            pan = str(row.get(pan_key) or "").strip().upper()
            if not re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", pan):
                continue
            raw_status = str(row.get(status_key) or "").strip() if status_key else ""
            normalized_status = cls._normalize_pan_validity_status(raw_status)
            validation_date = cls._normalize_portal_date(str(row.get(date_key) or "")) if date_key else ""
            name_as_per_pan = cls._normalize_portal_text(row.get(name_key) if name_key else "")
            aadhaar_pan_linking_date = cls._normalize_portal_date(str(row.get(aadhaar_link_key) or "")) if aadhaar_link_key else ""
            existing = deduped.get(pan)
            candidate = {
                "pan": pan,
                "panValidityStatus": normalized_status,
                "portalStatus": raw_status or normalized_status,
                "validationDate": validation_date,
                "nameAsPerPan": name_as_per_pan,
                "aadhaarPanLinkingDate": aadhaar_pan_linking_date,
                "tokenNumber": str(token_number or "").strip().upper(),
            }
            if not existing:
                deduped[pan] = candidate
                continue
            if existing.get("panValidityStatus") != "validated" and normalized_status == "validated":
                deduped[pan] = candidate
                continue
            if validation_date and (not existing.get("validationDate")):
                deduped[pan] = candidate
                continue
            if not existing.get("nameAsPerPan") and name_as_per_pan:
                deduped[pan] = candidate
                continue
            if not existing.get("aadhaarPanLinkingDate") and aadhaar_pan_linking_date:
                deduped[pan] = candidate

        return list(deduped.values())

    @classmethod
    def _extract_pan_status_rows_from_download_bytes(
        cls,
        *,
        content: bytes,
        suggested_name: str = "",
        token_number: str = "",
    ) -> list[dict[str, Any]]:
        payload = content or b""
        if not payload:
            return []

        candidates: list[tuple[str, bytes]] = []
        lower_name = str(suggested_name or "").strip().lower()
        if lower_name.endswith(".zip") or zipfile.is_zipfile(io.BytesIO(payload)):
            try:
                with zipfile.ZipFile(io.BytesIO(payload)) as archive:
                    names = [
                        entry
                        for entry in archive.namelist()
                        if str(entry or "").lower().endswith((".csv", ".txt"))
                    ]
                    for name in names[:8]:
                        try:
                            candidates.append((name, archive.read(name)))
                        except Exception:
                            continue
            except Exception:
                candidates = []
        if not candidates:
            candidates.append((suggested_name or "download.csv", payload))

        merged: dict[str, dict[str, Any]] = {}
        for _, blob in candidates:
            text = ""
            for encoding in ("utf-8-sig", "utf-8", "latin-1"):
                try:
                    text = blob.decode(encoding)
                    break
                except Exception:
                    continue
            if not text:
                continue
            rows = cls._extract_pan_status_rows_from_text(text=text, token_number=token_number)
            for row in rows:
                pan = str(row.get("pan") or "").strip().upper()
                if not pan:
                    continue
                existing = merged.get(pan)
                if not existing:
                    merged[pan] = row
                    continue
                if existing.get("panValidityStatus") != "validated" and row.get("panValidityStatus") == "validated":
                    merged[pan] = row
                    continue
                if row.get("validationDate") and not existing.get("validationDate"):
                    merged[pan] = row
        return list(merged.values())

    @classmethod
    def _portal_datetime_rank(cls, value: Any) -> float:
        raw = str(value or "").strip()
        if not raw:
            return 0.0
        try:
            return datetime.fromisoformat(raw.replace("Z", "+00:00")).timestamp()
        except Exception:
            pass
        normalized_date = cls._normalize_portal_date(raw)
        if not normalized_date:
            return 0.0
        try:
            return datetime.strptime(normalized_date, "%Y-%m-%d").timestamp()
        except Exception:
            return 0.0

    @classmethod
    def _normalize_consolidated_pan_status_row(
        cls,
        *,
        row: dict[str, Any],
        token_number: str,
        fetched_at: str,
        token_available_at: str,
        source_file_name: str,
    ) -> dict[str, Any] | None:
        pan = str(row.get("pan") or row.get("PAN") or "").strip().upper()
        if not re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", pan):
            return None

        source_status = cls._normalize_portal_text(
            row.get("portalStatus")
            or row.get("panStatus")
            or row.get("status")
            or row.get("panValidityStatus")
            or ""
        )
        pan_validity_status = cls._normalize_pan_validity_status(source_status or str(row.get("panValidityStatus") or ""))
        validation_date = cls._normalize_portal_date(
            str(
                row.get("validationDate")
                or row.get("last_pan_validation_date")
                or row.get("date")
                or ""
            )
        )
        token_available_date = cls._normalize_portal_date(
            str(row.get("tokenAvailableAt") or token_available_at or "")
        )
        if token_available_date:
            validation_date = token_available_date
        name_as_per_pan = cls._normalize_portal_text(
            row.get("nameAsPerPan")
            or row.get("fullNameAsPan")
            or row.get("full_name_as_pan")
            or row.get("name_as_per_pan")
            or row.get("name")
            or ""
        )
        aadhaar_pan_linking_date = cls._normalize_portal_date(
            str(
                row.get("aadhaarPanLinkingDate")
                or row.get("dateOfAadhaarPanLinking")
                or row.get("date_of_aadhaar_pan_linking")
                or row.get("aadhaar_pan_linking_date")
                or row.get("aadhar_pan_linking_date")
                or ""
            )
        )
        token = cls._normalize_token_number(token_number)
        if not token:
            token = cls._normalize_token_number(row.get("tokenNumber") or row.get("token") or row.get("context") or "")
        if not token:
            token = str(row.get("tokenNumber") or token_number or "").strip().upper()

        raw_last_updated = cls._normalize_portal_text(str(row.get("tokenAvailableAt") or token_available_at or ""))
        if not raw_last_updated and validation_date:
            raw_last_updated = f"{validation_date}T00:00:00"
        normalized_date_only = cls._normalize_portal_date(raw_last_updated)
        if normalized_date_only and "T" not in raw_last_updated:
            raw_last_updated = f"{normalized_date_only}T00:00:00"

        return {
            "pan": pan,
            "nameAsPerPan": name_as_per_pan,
            "portalStatus": source_status or pan_validity_status,
            "panValidityStatus": pan_validity_status,
            "validationDate": validation_date,
            "aadhaarPanLinkingDate": aadhaar_pan_linking_date,
            "lastUpdatedAt": raw_last_updated,
            "tokenNumber": token,
            "sourceFileName": cls._normalize_portal_text(source_file_name),
        }

    @classmethod
    def _should_replace_consolidated_pan_status(
        cls,
        existing: dict[str, Any],
        candidate: dict[str, Any],
    ) -> bool:
        candidate_rank = cls._portal_datetime_rank(candidate.get("lastUpdatedAt"))
        existing_rank = cls._portal_datetime_rank(existing.get("lastUpdatedAt"))
        if candidate_rank != existing_rank:
            return candidate_rank > existing_rank

        if existing.get("panValidityStatus") != "validated" and candidate.get("panValidityStatus") == "validated":
            return True
        if str(candidate.get("validationDate") or "") > str(existing.get("validationDate") or ""):
            return True
        if not existing.get("nameAsPerPan") and candidate.get("nameAsPerPan"):
            return True
        if not existing.get("aadhaarPanLinkingDate") and candidate.get("aadhaarPanLinkingDate"):
            return True
        return False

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
            page_alive = await self._is_page_alive(session.page)
            context_alive = False
            if page_alive:
                try:
                    _ = len(list(getattr(session.context, "pages", []) or []))
                    context_alive = True
                except Exception:
                    context_alive = False
            if page_alive and context_alive:
                return
            await self._close_session_resources(
                session=session,
                reason="Resetting stale or closed browser session.",
                remove_from_store=False,
            )

        try:
            playwright = await self._ensure_playwright_driver(session=session)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=self._format_playwright_startup_error(exc)) from exc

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

            context = await self._launch_chromium_context_with_recovery(
                playwright=playwright,
                launch_options=launch_options,
                session=session,
            )
        except HTTPException:
            raise
        except Exception as exc:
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

    async def _is_page_alive(self, page: Any) -> bool:
        if not page:
            return False
        try:
            is_closed = getattr(page, "is_closed", None)
            if callable(is_closed) and bool(is_closed()):
                return False
        except Exception:
            return False
        try:
            _ = str(page.url or "")
        except Exception:
            return False
        try:
            await page.wait_for_timeout(1)
        except Exception:
            return False
        return True

    def _resolve_playwright_channel_fallbacks(self) -> list[str]:
        configured = str(os.getenv("TRACES_PLAYWRIGHT_CHANNEL_FALLBACKS", "") or "").strip()
        channels: list[str] = []
        if configured:
            seen: set[str] = set()
            for token in configured.split(","):
                channel = token.strip()
                if not channel:
                    continue
                lowered = channel.lower()
                if lowered in seen:
                    continue
                seen.add(lowered)
                channels.append(channel)
            if channels:
                return channels
        if os.name == "nt":
            return ["msedge", "chrome"]
        if sys.platform == "darwin":
            return ["chrome"]
        return []

    def _is_missing_browser_runtime_error(self, exc: Exception) -> bool:
        message = str(exc or "").lower()
        return (
            "executable doesn't exist" in message
            or "browser executable" in message
            or "playwright install" in message
            or "failed to launch browser process" in message
        )

    def _format_playwright_startup_error(self, exc: Exception) -> str:
        error_text = str(exc or "").strip() or exc.__class__.__name__
        detail = f"Unable to initialize Playwright runtime: {error_text}"
        if os.name == "nt" and isinstance(exc, NotImplementedError):
            detail = (
                f"{detail}. Windows uvicorn reload mode uses an event loop that cannot start "
                "Playwright's driver subprocess. Restart the backend without --reload "
                "(leave EDOX_BACKEND_RELOAD unset, or set EDOX_BACKEND_RELOAD=0) and retry."
            )
        return detail

    async def _install_playwright_chromium(self, session: TracesBrowserSession | None = None) -> tuple[bool, str]:
        command = [sys.executable, "-m", "playwright", "install", "chromium"]
        if session:
            self._push_session_event(
                session,
                state="starting",
                message="Playwright Chromium runtime missing. Installing Chromium binaries automatically.",
                page=session.page,
            )

        def _run_install() -> tuple[bool, str]:
            try:
                completed = subprocess.run(
                    command,
                    capture_output=True,
                    text=True,
                    timeout=max(30, int(self._playwright_install_timeout_ms / 1000)),
                    check=False,
                )
            except Exception as run_exc:
                return False, str(run_exc)

            output = (completed.stdout or "").strip()
            error_output = (completed.stderr or "").strip()
            combined = "\n".join(part for part in [output, error_output] if part).strip()
            if completed.returncode == 0:
                return True, combined or "Chromium installed successfully."
            detail = combined or f"Playwright install exited with code {completed.returncode}."
            return False, detail

        return await asyncio.to_thread(_run_install)

    async def _launch_chromium_context_with_recovery(
        self,
        *,
        playwright: Any,
        launch_options: dict[str, Any],
        session: TracesBrowserSession | None = None,
    ) -> Any:
        preferred_channel = str(self._playwright_preferred_channel or "").strip()
        if preferred_channel:
            preferred_options = dict(launch_options)
            preferred_options["channel"] = preferred_channel
            try:
                if session:
                    self._push_session_event(
                        session,
                        state="starting",
                        message=f"Using preferred browser channel '{preferred_channel}' for faster startup.",
                        page=session.page,
                    )
                context = await playwright.chromium.launch_persistent_context(**preferred_options)
                return context
            except Exception as exc:
                if session:
                    self._push_session_event(
                        session,
                        state="starting",
                        message=(
                            f"Preferred browser channel '{preferred_channel}' failed once: {exc}. "
                            "Falling back to bundled/runtime recovery."
                        ),
                        page=session.page,
                    )
                self._playwright_preferred_channel = None

        try:
            context = await playwright.chromium.launch_persistent_context(**launch_options)
            self._playwright_preferred_channel = None
            return context
        except Exception as exc:
            if not self._is_missing_browser_runtime_error(exc):
                raise

            launch_errors: list[str] = [f"default launch failed: {exc}"]

            for channel in self._playwright_channel_fallbacks:
                channel_options = dict(launch_options)
                channel_options["channel"] = channel
                try:
                    if session:
                        self._push_session_event(
                            session,
                            state="starting",
                            message=f"Bundled Chromium unavailable. Trying installed browser channel '{channel}'.",
                            page=session.page,
                        )
                    context = await playwright.chromium.launch_persistent_context(**channel_options)
                    self._playwright_preferred_channel = channel
                    return context
                except Exception as channel_exc:
                    launch_errors.append(f"{channel} launch failed: {channel_exc}")

            if self._playwright_auto_install_chromium:
                install_ok, install_detail = await self._install_playwright_chromium(session=session)
                if install_ok:
                    try:
                        if session:
                            self._push_session_event(
                                session,
                                state="starting",
                                message="Chromium installed. Retrying bundled Playwright Chromium launch.",
                                page=session.page,
                            )
                        return await playwright.chromium.launch_persistent_context(**launch_options)
                    except Exception as retry_exc:
                        launch_errors.append(f"launch after install failed: {retry_exc}")
                else:
                    launch_errors.append(f"automatic install failed: {install_detail}")

            recent_errors = " | ".join(launch_errors[-3:])
            if len(recent_errors) > 500:
                recent_errors = f"{recent_errors[:500]}..."
            detail = (
                "Unable to launch Playwright Chromium context. "
                "Playwright could not find a usable browser runtime. "
                "Install dependencies with `pip install playwright` and run "
                "`python -m playwright install chromium` on the backend host."
            )
            if recent_errors:
                detail = f"{detail} Last launch errors: {recent_errors}"
            raise HTTPException(
                status_code=500,
                detail=detail,
            )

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

    async def _ensure_playwright_driver(self, *, session: TracesBrowserSession | None = None) -> Any:
        if self._shared_playwright is not None:
            return self._shared_playwright

        async with self._playwright_start_lock:
            if self._shared_playwright is not None:
                return self._shared_playwright
            if session:
                self._push_session_event(
                    session,
                    state="starting",
                    message="Starting Playwright driver.",
                    page=session.page,
                )
            started_at = time.perf_counter()
            async_playwright = self._get_async_playwright()
            playwright = await async_playwright().start()
            self._shared_playwright = playwright
            if session:
                elapsed_ms = int((time.perf_counter() - started_at) * 1000)
                self._push_session_event(
                    session,
                    state="starting",
                    message=f"Playwright driver ready in {elapsed_ms}ms.",
                    page=session.page,
                )
            return playwright

    async def _open_login_and_fill(
        self,
        *,
        page: Any,
        tan: str,
        password: str,
        session: TracesBrowserSession | None = None,
        autofill_credentials: bool = True,
        skip_captcha_capture: bool = False,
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

        # Fast path for PAN-check modal startup: open portal and move directly to CAPTCHA capture.
        # Avoid extra pre-actions (tab toggles/probing) that delay first render in the UI.
        if not autofill_credentials:
            if bool(skip_captcha_capture):
                await self._enforce_browser_zoom_100(page)
                await self._wait_for_visible_login_captcha_surface(page=page, session=session)
                resolved_prompt = await self._resolve_existing_session_continue_prompt(page=page, session=session)
                if resolved_prompt:
                    await page.wait_for_timeout(120)
                if session:
                    self._push_session_event(
                        session,
                        state="opening_login",
                        message="Portal loaded in Conso fast mode. Captcha screenshot capture skipped.",
                        page=page,
                    )
                return

            await self._enforce_browser_zoom_100(page)
            await self._ensure_flutter_semantics_enabled(page=page, session=session)
            resolved_prompt = await self._resolve_existing_session_continue_prompt(page=page, session=session)
            if resolved_prompt:
                await page.wait_for_timeout(200)
            if session:
                self._push_session_event(
                    session,
                    state="opening_login",
                    message="Portal loaded with accessibility enabled. Capturing CAPTCHA preview now.",
                    page=page,
                )
            await page.wait_for_timeout(FAST_INTERACTION_WAIT_MS)
            return

        await self._enforce_browser_zoom_100(page)
        await self._ensure_flutter_semantics_enabled(page=page, session=session)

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

    async def _wait_for_visible_login_captcha_surface(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
        timeout_ms: int = 5500,
    ) -> bool:
        started_at = time.perf_counter()
        deadline = started_at + (max(800, int(timeout_ms)) / 1000.0)
        last_probe: dict[str, Any] = {}

        while time.perf_counter() < deadline:
            try:
                raw = await page.evaluate(
                    """
                    () => {
                      const isVisible = (el) => {
                        if (!(el instanceof Element)) return false;
                        const style = window.getComputedStyle(el);
                        if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
                        const rect = el.getBoundingClientRect();
                        return Boolean(rect && rect.width > 2 && rect.height > 2);
                      };
                      const textOf = (node) => [
                        node.textContent || "",
                        node.getAttribute?.("aria-label") || "",
                        node.getAttribute?.("aria-description") || "",
                        node.getAttribute?.("placeholder") || "",
                        node.getAttribute?.("title") || "",
                        node instanceof HTMLInputElement ? (node.value || "") : "",
                      ].join(" ").replace(/\\s+/g, " ").trim().toLowerCase();

                      const inputs = Array.from(document.querySelectorAll("input, textarea, [contenteditable='true']"));
                      const hasUser = inputs.some((node) => isVisible(node) && /user\\s*id|userid|tan/i.test(textOf(node)));
                      const hasPassword = inputs.some((node) => isVisible(node) && /password|pass\\s*code|passcode/i.test(textOf(node)));
                      const hasCaptchaInput = inputs.some((node) => isVisible(node) && /verification\\s*code|captcha/i.test(textOf(node)));

                      const buttons = Array.from(document.querySelectorAll("flt-semantics[role='button'], flt-semantics[flt-tappable], [role='button'], button, input[type='submit'], a"));
                      const hasLogin = buttons.some((node) => isVisible(node) && /^login$/i.test(textOf(node)));

                      const captchaNodes = Array.from(document.querySelectorAll("img, canvas, flt-semantics, [aria-label], [aria-description]"));
                      const hasCaptchaVisual = captchaNodes.some((node) => {
                        if (!isVisible(node)) return false;
                        const txt = textOf(node);
                        const tag = String(node.tagName || "").toLowerCase();
                        const src = String(node.getAttribute?.("src") || "").toLowerCase();
                        if (txt.includes("refresh the captcha") || txt.includes("reset captcha")) return false;
                        return (
                          txt.includes("captcha")
                          || txt.includes("verification")
                          || src.includes("captcha")
                          || tag === "canvas"
                        );
                      });

                      return {
                        ready: Boolean((hasCaptchaInput || hasCaptchaVisual) && (hasLogin || hasUser || hasPassword)),
                        hasUser,
                        hasPassword,
                        hasCaptchaInput,
                        hasCaptchaVisual,
                        hasLogin,
                      };
                    }
                    """
                )
                if isinstance(raw, dict):
                    last_probe = raw
                    if bool(raw.get("ready")):
                        if session:
                            elapsed_ms = int((time.perf_counter() - started_at) * 1000)
                            self._push_session_event(
                                session,
                                state="opening_login",
                                message=(
                                    "TRACES login/captcha surface ready "
                                    f"in {elapsed_ms}ms "
                                    f"(captchaInput={bool(raw.get('hasCaptchaInput'))}, "
                                    f"captchaVisual={bool(raw.get('hasCaptchaVisual'))}, "
                                    f"login={bool(raw.get('hasLogin'))})."
                                ),
                                page=page,
                            )
                        return True
            except Exception:
                pass
            await page.wait_for_timeout(180)

        if session:
            elapsed_ms = int((time.perf_counter() - started_at) * 1000)
            self._push_session_event(
                session,
                state="opening_login",
                message=(
                    "TRACES login/captcha surface was not fully detected before fast-mode timeout "
                    f"({elapsed_ms}ms). Continuing without screenshot capture "
                    f"(captchaInput={bool(last_probe.get('hasCaptchaInput'))}, "
                    f"captchaVisual={bool(last_probe.get('hasCaptchaVisual'))}, "
                    f"login={bool(last_probe.get('hasLogin'))})."
                ),
                page=page,
            )
        return False

    async def _ensure_flutter_semantics_enabled(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None,
    ) -> None:
        async def _probe_semantics_state() -> dict[str, bool]:
            try:
                result = await page.evaluate(
                    """
                    () => {
                      const LOGIN_HINT = /user\\s*id|tan|password|captcha|verification\\s*code/i;
                      const roots = [];
                      const seen = new Set();
                      const stack = [];

                      if (document) {
                        roots.push(document);
                        if (document.documentElement) stack.push(document.documentElement);
                      }

                      while (stack.length) {
                        const node = stack.pop();
                        if (!node || seen.has(node)) continue;
                        seen.add(node);

                        const children = node.children ? Array.from(node.children) : [];
                        for (const child of children) stack.push(child);

                        const shadowRoot = node.shadowRoot || null;
                        if (shadowRoot && !seen.has(shadowRoot)) {
                          roots.push(shadowRoot);
                          const shadowChildren = shadowRoot.children ? Array.from(shadowRoot.children) : [];
                          for (const child of shadowChildren) stack.push(child);
                        }
                      }

                      const findFirstAcrossRoots = (selectors) => {
                        for (const selector of selectors) {
                          for (const root of roots) {
                            const node = root.querySelector(selector);
                            if (node) return node;
                          }
                        }
                        return null;
                      };

                      const enableNode = findFirstAcrossRoots([
                        "flt-semantics-placeholder[aria-label*='Enable accessibility' i]",
                        "flt-semantics-placeholder[aria-label*='accessibility' i]",
                        "[aria-label*='Enable accessibility' i]",
                      ]);

                      const isVisible = (node) => {
                        if (!(node instanceof Element)) return false;
                        const rect = node.getBoundingClientRect();
                        if (!rect || rect.width <= 0 || rect.height <= 0) return false;
                        const style = window.getComputedStyle(node);
                        return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
                      };

                      const hasVisibleLoginInput = roots.some((root) =>
                        Array.from(root.querySelectorAll("input, textarea, [contenteditable='true']")).some((node) => {
                          const attrs = `${node.getAttribute("aria-label") || ""} ${node.getAttribute("placeholder") || ""}`;
                          return isVisible(node) && LOGIN_HINT.test(attrs);
                        }),
                      );

                      const hasSemanticsLoginHints = roots.some((root) =>
                        Array.from(root.querySelectorAll("flt-semantics[aria-label], [aria-label], [aria-description], label"))
                          .some((node) => {
                            const txt = [
                              node.textContent || "",
                              node.getAttribute("aria-label") || "",
                              node.getAttribute("aria-description") || "",
                            ].join(" ");
                            return LOGIN_HINT.test(txt);
                          }),
                      );

                      return {
                        enableNodePresent: Boolean(enableNode),
                        interactiveReady: Boolean(hasVisibleLoginInput || hasSemanticsLoginHints),
                      };
                    }
                    """
                )
                if isinstance(result, dict):
                    return {
                        "enableNodePresent": bool(result.get("enableNodePresent")),
                        "interactiveReady": bool(result.get("interactiveReady")),
                    }
            except Exception:
                pass
            return {"enableNodePresent": False, "interactiveReady": False}

        state = await _probe_semantics_state()
        if state["interactiveReady"] and not state["enableNodePresent"]:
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
                clicked = await page.evaluate(
                    """
                    () => {
                      const roots = [];
                      const seen = new Set();
                      const stack = [];
                      if (document) {
                        roots.push(document);
                        if (document.documentElement) stack.push(document.documentElement);
                      }
                      while (stack.length) {
                        const node = stack.pop();
                        if (!node || seen.has(node)) continue;
                        seen.add(node);
                        const children = node.children ? Array.from(node.children) : [];
                        for (const child of children) stack.push(child);
                        const shadowRoot = node.shadowRoot || null;
                        if (shadowRoot && !seen.has(shadowRoot)) {
                          roots.push(shadowRoot);
                          const shadowChildren = shadowRoot.children ? Array.from(shadowRoot.children) : [];
                          for (const child of shadowChildren) stack.push(child);
                        }
                      }

                      const selectors = [
                        "flt-semantics-placeholder[aria-label*='Enable accessibility' i]",
                        "flt-semantics-placeholder[aria-label*='accessibility' i]",
                        "[aria-label*='Enable accessibility' i]",
                        "flt-semantics-placeholder",
                      ];

                      let placeholder = null;
                      for (const selector of selectors) {
                        for (const root of roots) {
                          const node = root.querySelector(selector);
                          if (node) {
                            placeholder = node;
                            break;
                          }
                        }
                        if (placeholder) break;
                      }

                      if (!placeholder) return false;
                      const opts = { bubbles: true, cancelable: true, composed: true, view: window };
                      placeholder.dispatchEvent(new MouseEvent("pointerdown", opts));
                      placeholder.dispatchEvent(new MouseEvent("mousedown", opts));
                      placeholder.dispatchEvent(new MouseEvent("mouseup", opts));
                      placeholder.dispatchEvent(new MouseEvent("click", opts));
                      if (typeof placeholder.focus === "function") placeholder.focus();
                      placeholder.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
                      placeholder.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
                      try { placeholder.click(); } catch (_) {}
                      return true;
                    }
                    """
                )
                if clicked and session:
                    self._push_session_event(
                        session,
                        state="opening_login",
                        message="Clicked Flutter accessibility toggle on TRACES portal.",
                        page=page,
                    )
            except Exception:
                pass
            await page.wait_for_timeout(80)
            state = await _probe_semantics_state()
            if state["interactiveReady"]:
                return

        # TRACES Flutter shell sometimes takes additional time to mount editable nodes
        # even after DOMContentLoaded. Poll briefly before giving up.
        bootstrap_deadline = int(FLUTTER_BOOTSTRAP_WAIT_MS)
        waited_ms = 0
        while waited_ms < bootstrap_deadline:
            await page.wait_for_timeout(80)
            waited_ms += 80
            state = await _probe_semantics_state()
            if state["interactiveReady"]:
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

    async def _capture_flutter_semantics_captcha_region(
        self,
        page: Any,
        *,
        session: TracesBrowserSession | None = None,
    ) -> bytes | None:
        try:
            await page.wait_for_timeout(60)
        except Exception:
            pass

        try:
            clip = await page.evaluate(
                """
                ({
                  targetWidth,
                  targetHeight,
                  minWidth,
                  maxWidth,
                  minHeight,
                  maxHeight,
                  scanLimit,
                }) => {
                  const roots = [];
                  const seen = new Set();
                  const stack = [];

                  if (document) {
                    roots.push(document);
                    if (document.documentElement) stack.push(document.documentElement);
                  }

                  while (stack.length) {
                    const node = stack.pop();
                    if (!node || seen.has(node)) continue;
                    seen.add(node);

                    const children = node.children ? Array.from(node.children) : [];
                    for (const child of children) stack.push(child);

                    const shadowRoot = node.shadowRoot || null;
                    if (shadowRoot && !seen.has(shadowRoot)) {
                      roots.push(shadowRoot);
                      const shadowChildren = shadowRoot.children ? Array.from(shadowRoot.children) : [];
                      for (const child of shadowChildren) stack.push(child);
                    }
                  }

                  const isVisible = (node) => {
                    if (!(node instanceof Element)) return false;
                    const style = window.getComputedStyle(node);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                      return false;
                    }
                    const rect = node.getBoundingClientRect();
                    return Boolean(rect && rect.width > 0 && rect.height > 0);
                  };

                  const candidates = [];
                  for (const root of roots) {
                    const nodes = root.querySelectorAll("flt-semantics[role='img']");
                    for (const node of nodes) {
                      if (candidates.length >= scanLimit) break;
                      if (!isVisible(node)) continue;
                      const rect = node.getBoundingClientRect();
                      if (!rect) continue;
                      const width = Number(rect.width || 0);
                      const height = Number(rect.height || 0);
                      if (width < minWidth || width > maxWidth || height < minHeight || height > maxHeight) {
                        continue;
                      }
                      const aria = String(node.getAttribute("aria-label") || "").toLowerCase();
                      const text = String(node.textContent || "").toLowerCase();
                      const id = String(node.id || "").toLowerCase();
                      const styleText = String(node.getAttribute("style") || "").toLowerCase();
                      let score = Math.abs(width - targetWidth) * 2.2 + Math.abs(height - targetHeight) * 4.5;
                      if (aria.includes("captcha") || aria.includes("verification")) score -= 90;
                      if (text.includes("captcha") || text.includes("verification")) score -= 40;
                      if (styleText.includes("width: 367px")) score -= 16;
                      if (styleText.includes("height: 52px")) score -= 16;
                      if (id.startsWith("flt-semantic-node-")) score -= 3;
                      candidates.push({
                        x: Number(rect.x || rect.left || 0),
                        y: Number(rect.y || rect.top || 0),
                        width,
                        height,
                        score,
                      });
                    }
                    if (candidates.length >= scanLimit) break;
                  }

                  if (!candidates.length) return null;
                  candidates.sort((a, b) => a.score - b.score);
                  const best = candidates[0];

                  const viewportWidth = Math.max(window.innerWidth || 0, document.documentElement?.clientWidth || 0);
                  const viewportHeight = Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0);
                  if (viewportWidth <= 0 || viewportHeight <= 0) return null;

                  const x = Math.max(0, Math.min(best.x, viewportWidth - 2));
                  const y = Math.max(0, Math.min(best.y, viewportHeight - 2));
                  const width = Math.max(2, Math.min(best.width, viewportWidth - x));
                  const height = Math.max(2, Math.min(best.height, viewportHeight - y));
                  if (width < 2 || height < 2) return null;

                  return { x, y, width, height };
                }
                """,
                {
                    "targetWidth": CAPTCHA_SEMANTICS_TARGET_WIDTH,
                    "targetHeight": CAPTCHA_SEMANTICS_TARGET_HEIGHT,
                    "minWidth": CAPTCHA_SEMANTICS_MIN_WIDTH,
                    "maxWidth": CAPTCHA_SEMANTICS_MAX_WIDTH,
                    "minHeight": CAPTCHA_SEMANTICS_MIN_HEIGHT,
                    "maxHeight": CAPTCHA_SEMANTICS_MAX_HEIGHT,
                    "scanLimit": CAPTCHA_SEMANTICS_SCAN_LIMIT,
                },
            )
        except Exception:
            return None

        if not isinstance(clip, dict):
            return None

        try:
            clip_x = max(0.0, float(clip.get("x") or 0.0))
            clip_y = max(0.0, float(clip.get("y") or 0.0))
            clip_width = max(2.0, float(clip.get("width") or 0.0))
            clip_height = max(2.0, float(clip.get("height") or 0.0))
        except Exception:
            return None

        if clip_width < 2 or clip_height < 2:
            return None

        for attempt in range(1, 4):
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
            except Exception:
                return None

            if self._is_captcha_clip_rendered(clipped):
                return clipped

            if attempt < 3:
                try:
                    await page.wait_for_timeout(120)
                except Exception:
                    return None

        return None

    def _png_idat_payload_bytes(self, image_bytes: bytes) -> int:
        data = bytes(image_bytes or b"")
        if len(data) < 12:
            return 0
        if not data.startswith(b"\x89PNG\r\n\x1a\n"):
            return 0

        index = 8
        total_idat = 0
        data_len = len(data)
        while index + 8 <= data_len:
            try:
                chunk_size = int.from_bytes(data[index : index + 4], "big")
                chunk_type = data[index + 4 : index + 8]
            except Exception:
                break

            chunk_data_start = index + 8
            chunk_data_end = chunk_data_start + chunk_size
            chunk_crc_end = chunk_data_end + 4
            if chunk_data_end > data_len or chunk_crc_end > data_len:
                break

            if chunk_type == b"IDAT":
                total_idat += max(0, chunk_size)
            if chunk_type == b"IEND":
                break
            index = chunk_crc_end

        return total_idat

    def _byte_entropy(self, data: bytes) -> float:
        raw = bytes(data or b"")
        if not raw:
            return 0.0
        counts = [0] * 256
        for value in raw:
            counts[value] += 1
        total = float(len(raw))
        entropy = 0.0
        for count in counts:
            if count <= 0:
                continue
            p = count / total
            entropy -= p * math.log2(p)
        return entropy

    def _is_captcha_clip_rendered(self, image_bytes: bytes | None) -> bool:
        data = bytes(image_bytes or b"")
        if len(data) < max(CAPTCHA_FIXED_CLIP_MIN_BYTES, CAPTCHA_CLIP_MIN_TOTAL_BYTES):
            return False
        idat_payload = self._png_idat_payload_bytes(data)
        if idat_payload < CAPTCHA_CLIP_MIN_IDAT_BYTES:
            return False
        entropy = self._byte_entropy(data)
        if entropy < CAPTCHA_CLIP_MIN_ENTROPY:
            return False
        return True

    async def _capture_fixed_captcha_region(
        self,
        page: Any,
        *,
        session: TracesBrowserSession | None = None,
    ) -> bytes | None:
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

        for attempt in range(1, 4):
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
            except Exception:
                return None

            if self._is_captcha_clip_rendered(clipped):
                return clipped

            if attempt < 3:
                try:
                    await page.wait_for_timeout(120)
                except Exception:
                    return None

        if session:
            self._push_session_event(
                session,
                state="capturing_captcha",
                message=(
                    "Fixed captcha region screenshot looked unrendered/blank. "
                    "Waiting for a proper captcha image."
                ),
                page=page,
            )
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
                if bool(getattr(session, "suppress_captcha_capture", False)):
                    return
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
        semantics_clip = await self._capture_flutter_semantics_captcha_region(page, session=session)
        if semantics_clip:
            if session:
                capture_elapsed_ms = int((time.perf_counter() - capture_start) * 1000)
                self._push_session_event(
                    session,
                    state="capturing_captcha",
                    message=f"Captcha captured from Flutter semantics image in {capture_elapsed_ms}ms.",
                    page=page,
                )
            return semantics_clip

        clipped = await self._capture_fixed_captcha_region(page, session=session)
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

        locator = await self._find_visible_captcha_locator(page, search_timeout_ms=search_timeout_ms, session=session)
        if locator:
            try:
                for attempt in range(1, 4):
                    locator_image = await locator.screenshot(type="png")
                    if self._is_captcha_clip_rendered(locator_image):
                        if session:
                            capture_elapsed_ms = int((time.perf_counter() - capture_start) * 1000)
                            self._push_session_event(
                                session,
                                state="capturing_captcha",
                                message=(
                                    "Captcha captured from selector fallback "
                                    f"in {capture_elapsed_ms}ms (attempt {attempt})."
                                ),
                                page=page,
                            )
                        return locator_image
                    if attempt < 3:
                        await page.wait_for_timeout(120)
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

    async def _find_visible_captcha_locator(
        self,
        page: Any,
        *,
        search_timeout_ms: int = CAPTCHA_SEARCH_TIMEOUT_MS,
        session: TracesBrowserSession | None = None,
    ) -> Any | None:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + (max(200, int(search_timeout_ms)) / 1000)

        main_locator = await self._find_visible_captcha_locator_in_context(page, deadline=deadline, session=session)
        if main_locator:
            return main_locator

        frames = list(getattr(page, "frames", []) or [])
        main_frame = getattr(page, "main_frame", None)
        for frame in frames:
            if frame == main_frame:
                continue
            frame_locator = await self._find_visible_captcha_locator_in_context(frame, deadline=deadline, session=session)
            if frame_locator:
                return frame_locator
        return None

    async def _find_visible_captcha_locator_in_context(
        self,
        context: Any,
        *,
        deadline: float,
        session: TracesBrowserSession | None = None,
    ) -> Any | None:
        loop = asyncio.get_running_loop()
        page_for_event = context if hasattr(context, "url") else getattr(context, "page", None)
        for selector in CAPTCHA_SELECTORS:
            remaining_ms = int((deadline - loop.time()) * 1000)
            if remaining_ms <= 0:
                return None

            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Checking selector [Captcha field]: {selector}",
                    page=page_for_event,
                )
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
                    if session:
                        self._push_session_event(
                            session,
                            state="selector_probe",
                            message=f"Selector matched [Captcha field]: {selector}",
                            page=page_for_event,
                        )
                    return locator
                await locator.wait_for(
                    state="visible",
                    timeout=min(CAPTCHA_SELECTOR_VISIBLE_TIMEOUT_MS, max(200, remaining_ms)),
                )
                if "canvas" in selector and not await self._looks_like_captcha_canvas(locator):
                    continue
                if session:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message=f"Selector matched [Captcha field]: {selector}",
                        page=page_for_event,
                    )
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

    async def _show_action_marker(
        self,
        *,
        page: Any,
        label: str,
        kind: str = "check",
        locator: Any | None = None,
        point: tuple[float, float] | None = None,
    ) -> None:
        if not self._show_action_markers:
            return

        x = None
        y = None
        w = None
        h = None

        if locator is not None:
            try:
                box = await locator.bounding_box()
            except Exception:
                box = None
            if box:
                x = float(box.get("x", 0.0)) + (float(box.get("width", 0.0)) / 2.0)
                y = float(box.get("y", 0.0)) + (float(box.get("height", 0.0)) / 2.0)
                w = float(box.get("width", 0.0))
                h = float(box.get("height", 0.0))

        if (x is None or y is None) and point is not None:
            x = float(point[0])
            y = float(point[1])

        if x is None or y is None:
            return

        payload = {
            "x": max(2.0, x),
            "y": max(2.0, y),
            "w": float(w) if w is not None else None,
            "h": float(h) if h is not None else None,
            "label": str(label or "action")[:70],
            "kind": str(kind or "check"),
            "durationMs": int(ACTION_MARKER_DURATION_MS),
        }

        try:
            await page.evaluate(
                """
                ({ x, y, w, h, label, kind, durationMs }) => {
                  const markerId = `traces-marker-${Date.now()}-${Math.random().toString(16).slice(2)}`;
                  const hue = "#ef4444";
                  const root = document.body || document.documentElement;
                  if (!root) return;

                  const pulse = document.createElement("div");
                  pulse.id = markerId;
                  pulse.style.position = "fixed";
                  pulse.style.left = `${x - 10}px`;
                  pulse.style.top = `${y - 10}px`;
                  pulse.style.width = "20px";
                  pulse.style.height = "20px";
                  pulse.style.border = `3px solid ${hue}`;
                  pulse.style.borderRadius = "9999px";
                  pulse.style.background = `${hue}33`;
                  pulse.style.zIndex = "2147483647";
                  pulse.style.pointerEvents = "none";
                  pulse.style.boxShadow = `0 0 0 2px ${hue}44`;
                  pulse.style.animation = "tracesMarkerPulse 0.9s ease-out";
                  root.appendChild(pulse);

                  if (Number(w || 0) > 4 && Number(h || 0) > 4) {
                    const rect = document.createElement("div");
                    rect.style.position = "fixed";
                    rect.style.left = `${x - (w / 2)}px`;
                    rect.style.top = `${y - (h / 2)}px`;
                    rect.style.width = `${Math.max(8, w)}px`;
                    rect.style.height = `${Math.max(8, h)}px`;
                    rect.style.border = `2px solid ${hue}`;
                    rect.style.borderRadius = "8px";
                    rect.style.background = `${hue}14`;
                    rect.style.zIndex = "2147483646";
                    rect.style.pointerEvents = "none";
                    root.appendChild(rect);
                    setTimeout(() => rect.remove(), durationMs);
                  }

                  const tag = document.createElement("div");
                  tag.textContent = label;
                  tag.style.position = "fixed";
                  tag.style.left = `${x + 14}px`;
                  tag.style.top = `${y - 12}px`;
                  tag.style.padding = "2px 6px";
                  tag.style.borderRadius = "9999px";
                  tag.style.fontSize = "11px";
                  tag.style.fontWeight = "700";
                  tag.style.color = "#fff";
                  tag.style.background = hue;
                  tag.style.zIndex = "2147483647";
                  tag.style.pointerEvents = "none";
                  tag.style.boxShadow = "0 2px 8px rgba(0,0,0,0.25)";
                  root.appendChild(tag);

                  const styleId = "traces-marker-style";
                  if (!document.getElementById(styleId)) {
                    const style = document.createElement("style");
                    style.id = styleId;
                    style.textContent = `
                      @keyframes tracesMarkerPulse {
                        0% { transform: scale(0.75); opacity: 0.85; }
                        100% { transform: scale(1.2); opacity: 0.2; }
                      }
                    `;
                    document.head?.appendChild(style);
                  }

                  setTimeout(() => {
                    pulse.remove();
                    tag.remove();
                  }, durationMs);
                }
                """,
                payload,
            )
            await page.wait_for_timeout(45)
        except Exception:
            return

    async def _click_refresh_via_semantics_dom(self, page: Any) -> bool:
        try:
            result = await page.evaluate(
                """
                () => {
                  const isVisible = (el) => {
                    if (!(el instanceof Element)) return false;
                    const style = window.getComputedStyle(el);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                      return false;
                    }
                    const rect = el.getBoundingClientRect();
                    return Boolean(rect && rect.width > 1 && rect.height > 1);
                  };

                  const nodes = Array.from(document.querySelectorAll("flt-semantics[role='button'], flt-semantics[flt-tappable], [role='button']"));
                  const candidates = [];
                  for (const node of nodes) {
                    if (!isVisible(node)) continue;
                    const text = [
                      node.getAttribute("aria-description") || "",
                      node.getAttribute("aria-label") || "",
                      node.textContent || "",
                    ].join(" ").replace(/\\s+/g, " ").trim().toLowerCase();
                    if (!text) continue;
                    const hasCaptcha = text.includes("captcha");
                    const hasRefresh = text.includes("refresh") || text.includes("reset") || text.includes("regenerate") || text.includes("new");
                    if (!(hasCaptcha && hasRefresh)) continue;
                    const rect = node.getBoundingClientRect();
                    let score = 0;
                    if (text.includes("refresh the captcha")) score += 140;
                    if (text.includes("reset captcha")) score += 70;
                    if (text.includes("icon button")) score += 12;
                    const width = Number(rect.width || 0);
                    const height = Number(rect.height || 0);
                    if (width >= 14 && width <= 40) score += 18;
                    if (height >= 14 && height <= 40) score += 18;
                    if (String(node.getAttribute("role") || "").toLowerCase() === "button") score += 8;
                    candidates.push({ node, score, text, x: rect.x, y: rect.y, w: rect.width, h: rect.height });
                  }

                  if (!candidates.length) return { clicked: false };
                  candidates.sort((a, b) => b.score - a.score);
                  const target = candidates[0];
                  const el = target.node;
                  const opts = { bubbles: true, cancelable: true, view: window };
                  try {
                    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
                  } catch (_) {}
                  try { el.focus?.(); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("click", opts)); } catch (_) {}
                  try { el.click?.(); } catch (_) {}
                  return {
                    clicked: true,
                    x: Number(target.x || 0) + (Number(target.w || 0) / 2),
                    y: Number(target.y || 0) + (Number(target.h || 0) / 2),
                  };
                }
                """
            )
        except Exception:
            return False

        if not isinstance(result, dict) or not bool(result.get("clicked")):
            return False
        try:
            x = float(result.get("x") or 0.0)
            y = float(result.get("y") or 0.0)
            if x > 0 and y > 0:
                await self._show_action_marker(
                    page=page,
                    label="refresh-dom",
                    kind="click",
                    point=(x, y),
                )
        except Exception:
            pass
        try:
            await page.wait_for_timeout(140)
        except Exception:
            pass
        return True

    async def _click_login_via_semantics_dom(self, page: Any) -> bool:
        try:
            result = await page.evaluate(
                """
                () => {
                  const isVisible = (el) => {
                    if (!(el instanceof Element)) return false;
                    const style = window.getComputedStyle(el);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                      return false;
                    }
                    const rect = el.getBoundingClientRect();
                    return Boolean(rect && rect.width > 2 && rect.height > 2);
                  };

                  const nodes = Array.from(document.querySelectorAll("flt-semantics[role='button'], [role='button'], button, input[type='submit'], input[type='button'], a"));
                  const candidates = [];
                  for (const node of nodes) {
                    if (!isVisible(node)) continue;
                    const text = [
                      node.getAttribute("aria-label") || "",
                      node.getAttribute("aria-description") || "",
                      node.textContent || "",
                      node.getAttribute("title") || "",
                      (node instanceof HTMLInputElement ? (node.value || "") : ""),
                    ].join(" ").replace(/\\s+/g, " ").trim().toLowerCase();
                    if (!/(\\blogin\\b|sign\\s*in)/i.test(text)) continue;

                    const disabledAttr = String(node.getAttribute("aria-disabled") || "").trim().toLowerCase();
                    const disabled = disabledAttr === "true" || node.hasAttribute("disabled");
                    if (disabled) continue;

                    const rect = node.getBoundingClientRect();
                    const width = Number(rect.width || 0);
                    const height = Number(rect.height || 0);
                    let score = 0;
                    if (String(node.getAttribute("role") || "").toLowerCase() === "button") score += 40;
                    if (node.hasAttribute("flt-tappable")) score += 25;
                    if (node.hasAttribute("tabindex")) score += 12;
                    if (Math.abs(width - 191.5) <= 48) score += 20;
                    if (Math.abs(height - 36) <= 16) score += 20;
                    if (/^\\s*login\\s*$/i.test(text)) score += 12;
                    if (String(node.tagName || "").toLowerCase() === "flt-semantics") score += 8;

                    candidates.push({
                      node,
                      score,
                      x: rect.x,
                      y: rect.y,
                      w: rect.width,
                      h: rect.height,
                    });
                  }

                  if (!candidates.length) return { clicked: false };
                  candidates.sort((a, b) => b.score - a.score);
                  const target = candidates[0];
                  const el = target.node;
                  const opts = { bubbles: true, cancelable: true, view: window };
                  try {
                    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
                  } catch (_) {}
                  try { el.focus?.(); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("click", opts)); } catch (_) {}
                  try { el.click?.(); } catch (_) {}
                  return {
                    clicked: true,
                    x: Number(target.x || 0) + (Number(target.w || 0) / 2),
                    y: Number(target.y || 0) + (Number(target.h || 0) / 2),
                  };
                }
                """
            )
        except Exception:
            return False

        if not isinstance(result, dict) or not bool(result.get("clicked")):
            return False
        try:
            x = float(result.get("x") or 0.0)
            y = float(result.get("y") or 0.0)
            if x > 0 and y > 0:
                await self._show_action_marker(
                    page=page,
                    label="login-dom",
                    kind="click",
                    point=(x, y),
                )
                await page.mouse.move(x, y)
                await page.mouse.click(x, y, delay=16)
        except Exception:
            pass
        try:
            await page.wait_for_timeout(120)
        except Exception:
            pass
        return True

    async def _click_login_via_exact_flt_semantics_node(
        self,
        page: Any,
        *,
        session: TracesBrowserSession | None = None,
        allow_aria_disabled: bool = False,
    ) -> bool:
        try:
            result = await page.evaluate(
                """
                ({ selector, allowAriaDisabled }) => {
                  const nodes = Array.from(document.querySelectorAll(selector));
                  const isVisible = (el) => {
                    if (!(el instanceof Element)) return false;
                    const style = window.getComputedStyle(el);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
                    const rect = el.getBoundingClientRect();
                    return Boolean(rect && rect.width > 2 && rect.height > 2);
                  };

                  const candidates = [];
                  for (const node of nodes) {
                    if (!isVisible(node)) continue;
                    const txt = String(node.textContent || "").replace(/\\s+/g, " ").trim();
                    const ariaLabel = String(node.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim();
                    const ariaDescription = String(node.getAttribute("aria-description") || "").replace(/\\s+/g, " ").trim();
                    const title = String(node.getAttribute("title") || "").replace(/\\s+/g, " ").trim();
                    const semanticName = [txt, ariaLabel, ariaDescription, title]
                      .filter(Boolean)
                      .join(" ")
                      .replace(/\\s+/g, " ")
                      .trim();
                    const lowerName = semanticName.toLowerCase();
                    const ariaDisabled = String(node.getAttribute("aria-disabled") || "").trim().toLowerCase();
                    const hardDisabled = (
                      ariaDisabled === "true"
                      || node.hasAttribute("disabled")
                      || node.getAttribute("tabindex") === "-1"
                    );
                    if (hardDisabled && !allowAriaDisabled) continue;
                    const loginLike = (
                      /^\\s*login\\s*$/i.test(semanticName)
                      || /\\blogin\\b/i.test(lowerName)
                    );
                    if (!loginLike) continue;
                    if (lowerName.includes("register")) continue;
                    const rect = node.getBoundingClientRect();
                    const width = Number(rect.width || 0);
                    const height = Number(rect.height || 0);
                    const id = String(node.getAttribute("id") || "");
                    const role = String(node.getAttribute("role") || "").toLowerCase();
                    const pointerEvents = String(window.getComputedStyle(node).pointerEvents || "").toLowerCase();
                    let score = 0;
                    if (/^flt-semantic-node-\\d+$/i.test(id)) score += 70;
                    if (role === "button") score += 30;
                    if (node.hasAttribute("flt-tappable")) score += 25;
                    if (node.hasAttribute("tabindex")) score += 20;
                    if (Math.abs(width - 191.5) <= 55) score += 26;
                    if (Math.abs(height - 36) <= 18) score += 26;
                    if (pointerEvents === "all") score += 14;
                    if (/^\\s*login\\s*$/i.test(semanticName)) score += 35;
                    candidates.push({
                      node,
                      id,
                      score,
                      text: semanticName.slice(0, 80),
                      x: Number(rect.x || 0),
                      y: Number(rect.y || 0),
                      w: width,
                      h: height,
                    });
                  }
                  if (!candidates.length) return { clicked: false, checked: nodes.length, reason: "no-login-semantics-candidate" };
                  candidates.sort((a, b) => b.score - a.score);
                  const target = candidates[0];
                  const el = target.node;
                  const opts = { bubbles: true, cancelable: true, composed: true, view: window };
                  try { el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }); } catch (_) {}
                  try { el.focus?.(); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerenter", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("click", opts)); } catch (_) {}
                  try { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); } catch (_) {}
                  try { el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true })); } catch (_) {}
                  try { el.click?.(); } catch (_) {}
                  return {
                    clicked: true,
                    nodeId: String(target.id || ""),
                    score: Number(target.score || 0),
                    checked: candidates.length,
                    x: Number(target.x || 0) + (Number(target.w || 0) / 2),
                    y: Number(target.y || 0) + (Number(target.h || 0) / 2),
                    w: Number(target.w || 0),
                    h: Number(target.h || 0),
                    text: String(target.text || ""),
                  };
                }
                """,
                {
                    "selector": TRACES_LOGIN_BUTTON_FLUTTER_NODE_SELECTOR,
                    "allowAriaDisabled": bool(allow_aria_disabled),
                },
            )
        except Exception:
            return False

        if not isinstance(result, dict) or not bool(result.get("clicked")):
            if session:
                reason = str(result.get("reason") or "not_matched") if isinstance(result, dict) else "evaluation_failed"
                checked = int(result.get("checked") or 0) if isinstance(result, dict) else 0
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Selector failed [Portal login button]: exact Flutter semantics node ({reason}, checked={checked})",
                    page=page,
                )
            return False

        try:
            x = float(result.get("x") or 0.0)
            y = float(result.get("y") or 0.0)
            w = float(result.get("w") or 0.0)
            h = float(result.get("h") or 0.0)
            if x > 0 and y > 0:
                await self._show_action_marker(
                    page=page,
                    label="login-exact-node",
                    kind="click",
                    point=(x, y),
                )
                # Physical click after DOM dispatch improves reliability on Flutter semantics controls.
                await page.mouse.move(x, y)
                await page.mouse.click(x, y, delay=20)
                if w > 30 and h > 20:
                    side_x = x + max(8.0, min(18.0, w / 4.0))
                    await page.mouse.click(side_x, y, delay=20)
                try:
                    await page.keyboard.press("Enter")
                except Exception:
                    pass
        except Exception:
            pass

        if session:
            node_id = str(result.get("nodeId") or "").strip() or "unknown-id"
            score = int(result.get("score") or 0)
            checked = int(result.get("checked") or 0)
            self._push_session_event(
                session,
                state="selector_probe",
                message=(
                    "Selector matched [Portal login button]: exact flt-semantics Login node "
                    f"(id={node_id}, score={score}, checked={checked})."
                ),
                page=page,
            )
        try:
            await page.wait_for_timeout(180)
        except Exception:
            pass
        return True

    async def _click_captcha_refresh(
        self,
        page: Any,
        *,
        session: TracesBrowserSession | None = None,
        force_coordinate: bool = False,
    ) -> bool:
        clicked = False
        if not force_coordinate:
            clicked = await self._click_by_exact_selector(
                page=page,
                selector=TRACES_CAPTCHA_REFRESH_BUTTON_SELECTOR,
                timeout_ms=900,
                session=session,
                action_name="Captcha refresh button",
            )
            if clicked:
                await page.wait_for_timeout(220)
                return True

            clicked = await self._click_refresh_via_semantics_dom(page)
            if clicked:
                if session:
                    self._push_session_event(
                        session,
                        state="refreshing_captcha",
                        message="Captcha refresh clicked via Flutter semantics DOM dispatch.",
                        page=page,
                    )
                await page.wait_for_timeout(240)
                return True

            clicked = await self._click_first(
                page,
                [
                    page.locator(TRACES_CAPTCHA_REFRESH_BUTTON_SELECTOR),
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
                await page.wait_for_timeout(240)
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
            await self._show_action_marker(
                page=page,
                label="captcha-refresh",
                kind="click",
                point=(x, y),
            )
            await page.mouse.click(x, y, delay=10)
            await page.wait_for_timeout(380)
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
        fast_mode: bool = False,
    ) -> None:
        desired = str(captcha_value or "").strip()
        if not desired:
            raise HTTPException(status_code=400, detail="Captcha is required")

        exact_timeout_ms = 650 if fast_mode else 1800
        fast_filled = await self._fill_by_exact_selector(
            page=page,
            selector=TRACES_CAPTCHA_INPUT_SELECTOR,
            value=desired,
            field_name="Verification Code",
            timeout_ms=exact_timeout_ms,
            session=session,
        )
        if fast_filled:
            if session:
                self._push_session_event(
                    session,
                    state="captcha_autofill_attempt",
                    message="Verification code filled directly in TRACES captcha input.",
                    page=page,
            )
            return

        if fast_mode:
            await self._ensure_flutter_semantics_enabled(page=page, session=session)
        contexts = self._contexts_for_page(page)
        flutter_filled = await self._try_flutter_field_fill(
            page=page,
            contexts=contexts,
            value=desired,
            field_name="Verification Code",
            focus_hints=("verification code", "enter verification code", "captcha"),
            fixed_focus_point=None,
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
        fast_mode: bool = False,
    ) -> None:
        if not fast_mode:
            await self._ensure_flutter_semantics_enabled(page=page, session=session)
        contexts: list[Any] = self._contexts_for_page(page) if not fast_mode else []
        exact_timeout_ms = 650 if fast_mode else 1800
        tan_value = str(tan or "").strip().upper()
        if tan_value:
            tan_filled = await self._fill_by_exact_selector(
                page=page,
                selector=TRACES_USER_ID_INPUT_SELECTOR,
                value=tan_value,
                field_name="TAN/User ID",
                timeout_ms=exact_timeout_ms,
                session=session,
            )
            if not tan_filled:
                if fast_mode and not contexts:
                    await self._ensure_flutter_semantics_enabled(page=page, session=session)
                    contexts = self._contexts_for_page(page)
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
            password_filled = await self._fill_by_exact_selector(
                page=page,
                selector=TRACES_PASSWORD_INPUT_SELECTOR,
                value=password_value,
                field_name="Password",
                timeout_ms=exact_timeout_ms,
                session=session,
            )
            if not password_filled:
                if fast_mode and not contexts:
                    await self._ensure_flutter_semantics_enabled(page=page, session=session)
                    contexts = self._contexts_for_page(page)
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

    async def _submit_login_with_refill_retries(
        self,
        *,
        page: Any,
        tan: str,
        password: str,
        captcha_value: str,
        session: TracesBrowserSession | None = None,
        post_login_target: str = "",
    ) -> dict[str, Any]:
        max_attempts = max(1, int(self._login_submit_max_attempts))
        normalized_post_login_target = str(post_login_target or "").strip().lower().replace("-", "_")
        is_conso_fetch_target = normalized_post_login_target in {"conso", "conso_fetch", "tds_conso", "tds_conso_fetch"}
        if is_conso_fetch_target:
            max_attempts = 1
        last_outcome: dict[str, Any] = {
            "success": False,
            "state": "still_on_login",
            "message": "Authentication did not complete. Check captcha and try again.",
        }

        async def _finalize_success(outcome_payload: dict[str, Any]) -> dict[str, Any]:
            if normalized_post_login_target in {"pan_verification", "bulk_pan_verification"}:
                nav_ready = await self._navigate_to_bulk_pan_verification(page=page, session=session)
                if nav_ready:
                    return {
                        "success": True,
                        "state": "authenticated_session_ready",
                        "message": "Logged in successfully. Services > PAN Verification is open.",
                        "navigationReady": True,
                    }
                return {
                    "success": True,
                    "state": "post_login_navigation_failed",
                    "message": (
                        "Login succeeded, but Services > PAN Verification could not be opened automatically. "
                        "Keep the visible browser open and navigate manually if needed."
                    ),
                    "navigationReady": False,
                }
            if is_conso_fetch_target:
                nav_ready = await self._navigate_to_income_tax_compliance_1961(page=page, session=session)
                if nav_ready:
                    return {
                        "success": True,
                        "state": "authenticated_session_ready",
                        "message": "Logged in successfully. Compliance under Income-tax Act, 1961 is open.",
                        "navigationReady": True,
                    }
                return {
                    "success": True,
                    "state": "post_login_navigation_failed",
                    "message": (
                        "Login succeeded, but Compliance under Income-tax Act, 1961 could not be opened automatically. "
                        "Keep the visible browser open and navigate manually if needed."
                    ),
                    "navigationReady": False,
                }
            return outcome_payload

        for attempt in range(1, max_attempts + 1):
            if session:
                self._push_session_event(
                    session,
                    state="submitting_captcha",
                    message=(
                        f"Login attempt {attempt}/{max_attempts}: clearing existing User ID/Password/CAPTCHA "
                        "and refilling values before click."
                    ),
                    page=page,
                )

            if await self._resolve_existing_session_continue_prompt(page=page, session=session):
                await page.wait_for_timeout(240)

            # Always refill on every attempt to avoid stale or partially-updated input state.
            password_fill_failed = False
            try:
                await self._fill_login_credentials_for_manual_submit(
                    page=page,
                    tan=tan,
                    password=password,
                    session=session,
                    fast_mode=is_conso_fetch_target,
                )
            except HTTPException as exc:
                detail = self._extract_error_detail(exc)
                if self._is_password_autofill_failure_detail(detail):
                    password_fill_failed = True
                    if session:
                        self._push_session_event(
                            session,
                            state="manual_submit_password_fill",
                            message=(
                                "Password autofill could not focus the password field; "
                                "continuing to CAPTCHA fill and Login click in case the field was completed manually."
                            ),
                            page=page,
                        )
                else:
                    raise
            captcha_fill_failed = False
            try:
                await self._fill_captcha(page, captcha_value, session=session, fast_mode=is_conso_fetch_target)
            except HTTPException as exc:
                detail = self._extract_error_detail(exc)
                if self._is_captcha_autofill_failure_detail(detail):
                    captcha_fill_failed = True
                    if session:
                        self._push_session_event(
                            session,
                            state="captcha_autofill_attempt",
                            message=(
                                "Captcha autofill could not focus the verification field; "
                                "attempting Login click to let TRACES return portal validation state."
                            ),
                            page=page,
                        )
                else:
                    raise
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        "Clicking exact TRACES Login semantics button in Conso fast mode."
                        if is_conso_fetch_target
                        else (
                            "Waiting for portal to enable Login button after autofill."
                            if not captcha_fill_failed and not password_fill_failed
                            else "Waiting for portal to enable Login after autofill fallback."
                        )
                    ),
                    page=page,
                )
            if is_conso_fetch_target:
                clicked_fast = await self._click_login_fast_semantics_node(page=page, session=session)
                if not clicked_fast:
                    await self._click_login(page, session=session, login_ready_checked=True, fast_mode=True)
            else:
                await self._wait_for_login_control_ready(
                    page=page,
                    session=session,
                    require_captcha=not captcha_fill_failed,
                    timeout_ms=min(3200, TRACES_LOGIN_ENABLE_TIMEOUT_MS + ((attempt - 1) * 420)),
                )
                await self._click_login(page, session=session, login_ready_checked=True)

            # Give portal time to process click and begin auth flow.
            await page.wait_for_timeout((620 if attempt == 1 else 520) if is_conso_fetch_target else (900 if attempt == 1 else 780))
            outcome = await self._evaluate_login_outcome(page, fast_mode=is_conso_fetch_target)
            last_outcome = outcome

            outcome_state = str(outcome.get("state") or "").strip().lower()
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        f"Login attempt {attempt}/{max_attempts} outcome: "
                        f"{outcome_state or 'unknown'}."
                    ),
                    page=page,
                )

            if bool(outcome.get("success")):
                return await _finalize_success(outcome)

            if outcome_state in {"still_on_login", "unknown_login_state", "session_continue_required"}:
                resolved_prompt = await self._resolve_existing_session_continue_prompt(page=page, session=session)
                if resolved_prompt:
                    await page.wait_for_timeout(720)
                    outcome = await self._evaluate_login_outcome(page, fast_mode=is_conso_fetch_target)
                    last_outcome = outcome
                    outcome_state = str(outcome.get("state") or "").strip().lower()
                    if session:
                        self._push_session_event(
                            session,
                            state="selector_probe",
                            message=(
                                f"Post-continue outcome after attempt {attempt}/{max_attempts}: "
                                f"{outcome_state or 'unknown'}."
                            ),
                            page=page,
                        )
                    if bool(outcome.get("success")):
                        return await _finalize_success(outcome)

            # Stop retries for hard failures that require user action.
            if outcome_state in {"captcha_invalid", "invalid_credentials", "permission_denied"}:
                return outcome

            # For transient login-page states, retry until attempt budget is exhausted.
            if outcome_state not in {"still_on_login", "unknown_login_state", "session_continue_required"}:
                return outcome

        if session:
            self._push_session_event(
                session,
                state="selector_probe",
                message=(
                    f"Login was not completed after {max_attempts} attempts. "
                    "Keep browser open, verify captcha text, and retry."
                ),
                page=page,
            )
        return last_outcome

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

        fast_user = await self._fill_by_exact_selector(
            page=page,
            selector=TRACES_USER_ID_INPUT_SELECTOR,
            value=tan_value,
            field_name="TAN/User ID",
            timeout_ms=1400,
            session=session,
        )
        fast_password = await self._fill_by_exact_selector(
            page=page,
            selector=TRACES_PASSWORD_INPUT_SELECTOR,
            value=pass_value,
            field_name="Password",
            timeout_ms=1400,
            session=session,
        )
        fast_captcha = await self._fill_by_exact_selector(
            page=page,
            selector=TRACES_CAPTCHA_INPUT_SELECTOR,
            value=captcha,
            field_name="Verification Code",
            timeout_ms=1400,
            session=session,
        )
        if fast_user and fast_password and fast_captcha:
            try:
                await self._click_login(page, session=session)
                if session:
                    self._push_session_event(
                        session,
                        state="tab_sequence_login",
                        message="Submitted login using direct TRACES field selectors.",
                        page=page,
                    )
                return True
            except Exception:
                pass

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
            await self._click_login(page, session=session)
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
                    el.getAttribute?.("aria-description") || "",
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

    async def _wait_for_login_control_ready(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
        require_captcha: bool = True,
        timeout_ms: int = TRACES_LOGIN_ENABLE_TIMEOUT_MS,
    ) -> bool:
        max_wait_ms = max(700, int(timeout_ms or TRACES_LOGIN_ENABLE_TIMEOUT_MS))
        poll_ms = max(90, int(TRACES_LOGIN_ENABLE_POLL_MS))
        deadline = time.perf_counter() + (max_wait_ms / 1000.0)
        last_snapshot: dict[str, Any] = {}

        while time.perf_counter() < deadline:
            snapshot: dict[str, Any] = {}
            try:
                raw = await page.evaluate(
                    """
                    ({ userSelector, passwordSelector, captchaSelector, requireCaptcha }) => {
                      const normalize = (value) => String(value || "").replace(/\\s+/g, " ").trim();
                      const isVisible = (el) => {
                        if (!(el instanceof Element)) return false;
                        const style = window.getComputedStyle(el);
                        if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                          return false;
                        }
                        const rect = el.getBoundingClientRect();
                        return Boolean(rect && rect.width > 2 && rect.height > 2);
                      };
                      const isLoginLike = (text) => {
                        const lower = String(text || "").toLowerCase();
                        if (!lower) return false;
                        if (lower.includes("register")) return false;
                        return /(^|\\b)(login|sign\\s*in)(\\b|$)/i.test(lower);
                      };
                      const fieldValue = (selector) => {
                        const nodes = Array.from(document.querySelectorAll(String(selector || "")));
                        for (const node of nodes) {
                          if (!isVisible(node)) continue;
                          const value = normalize(
                            (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)
                              ? (node.value || "")
                              : (node.textContent || "")
                          );
                          if (value) return value;
                        }
                        return "";
                      };

                      const nodes = Array.from(document.querySelectorAll(
                        "flt-semantics[role='button'], flt-semantics[flt-tappable], [role='button'], button, input[type='submit'], a[role='button'], a"
                      ));
                      const seen = new Set();
                      let checked = 0;
                      let loginCandidates = 0;
                      let enabledCount = 0;

                      for (const node of nodes) {
                        if (!(node instanceof Element)) continue;
                        if (seen.has(node)) continue;
                        seen.add(node);
                        checked += 1;
                        if (!isVisible(node)) continue;
                        const text = normalize([
                          node.getAttribute("aria-label") || "",
                          node.getAttribute("aria-description") || "",
                          node.getAttribute("title") || "",
                          node.textContent || "",
                          (node instanceof HTMLInputElement ? (node.value || "") : ""),
                        ].join(" "));
                        if (!isLoginLike(text)) continue;
                        loginCandidates += 1;
                        const ariaDisabled = normalize(node.getAttribute("aria-disabled") || "").toLowerCase();
                        const className = normalize(node.getAttribute("class") || "").toLowerCase();
                        const style = window.getComputedStyle(node);
                        const disabled = (
                          ariaDisabled === "true"
                          || node.hasAttribute("disabled")
                          || String(node.getAttribute("tabindex") || "") === "-1"
                          || className.includes("disabled")
                          || String(style.pointerEvents || "").toLowerCase() === "none"
                        );
                        if (!disabled) enabledCount += 1;
                      }

                      const userValue = fieldValue(userSelector);
                      const passwordValue = fieldValue(passwordSelector);
                      const captchaValue = fieldValue(captchaSelector);
                      const hasUser = Boolean(userValue);
                      const hasPassword = Boolean(passwordValue);
                      const hasCaptcha = Boolean(captchaValue);
                      const ready = enabledCount > 0;
                      return {
                        ready,
                        checked,
                        loginCandidates,
                        enabledCount,
                        hasUser,
                        hasPassword,
                        hasCaptcha,
                      };
                    }
                    """,
                    {
                        "userSelector": TRACES_USER_ID_INPUT_SELECTOR,
                        "passwordSelector": TRACES_PASSWORD_INPUT_SELECTOR,
                        "captchaSelector": TRACES_CAPTCHA_INPUT_SELECTOR,
                        "requireCaptcha": bool(require_captcha),
                    },
                )
                if isinstance(raw, dict):
                    snapshot = raw
            except Exception:
                snapshot = {}

            if snapshot:
                last_snapshot = snapshot
                if bool(snapshot.get("ready")):
                    if session:
                        self._push_session_event(
                            session,
                            state="selector_probe",
                            message=(
                                "Login control is enabled and ready "
                                f"(candidates={int(snapshot.get('loginCandidates') or 0)}, "
                                f"enabled={int(snapshot.get('enabledCount') or 0)})."
                            ),
                            page=page,
                        )
                    return True

            try:
                await page.wait_for_timeout(poll_ms)
            except Exception:
                break

        if session:
            self._push_session_event(
                session,
                state="selector_probe",
                message=(
                    "Login control did not report ready state before click timeout "
                    f"({max_wait_ms}ms). Proceeding with guarded click retries. "
                    f"candidates={int(last_snapshot.get('loginCandidates') or 0)}, "
                    f"enabled={int(last_snapshot.get('enabledCount') or 0)}, "
                    f"user={bool(last_snapshot.get('hasUser'))}, "
                    f"password={bool(last_snapshot.get('hasPassword'))}, "
                    f"captcha={bool(last_snapshot.get('hasCaptcha'))}."
                ),
                page=page,
            )
        return False

    async def _click_login_fast_semantics_node(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        try:
            result = await page.evaluate(
                """
                () => {
                  const isVisible = (el) => {
                    if (!(el instanceof Element)) return false;
                    const style = window.getComputedStyle(el);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
                    const rect = el.getBoundingClientRect();
                    return Boolean(rect && rect.width > 2 && rect.height > 2);
                  };
                  const nodes = Array.from(document.querySelectorAll(
                    "flt-semantics[role='button'][flt-tappable][tabindex], flt-semantics[role='button'][flt-tappable], flt-semantics[role='button']"
                  ));
                  const candidates = [];
                  for (const node of nodes) {
                    if (!isVisible(node)) continue;
                    const text = [
                      node.textContent || "",
                      node.getAttribute("aria-label") || "",
                      node.getAttribute("aria-description") || "",
                      node.getAttribute("title") || "",
                    ].join(" ").replace(/\\s+/g, " ").trim();
                    if (!/^login$/i.test(text) && !/\\blogin\\b/i.test(text)) continue;
                    const ariaDisabled = String(node.getAttribute("aria-disabled") || "").trim().toLowerCase();
                    if (ariaDisabled === "true" || node.hasAttribute("disabled") || node.getAttribute("tabindex") === "-1") continue;
                    const rect = node.getBoundingClientRect();
                    const width = Number(rect.width || 0);
                    const height = Number(rect.height || 0);
                    let score = 0;
                    if (/^login$/i.test(text)) score += 100;
                    if (node.hasAttribute("flt-tappable")) score += 40;
                    if (node.hasAttribute("tabindex")) score += 25;
                    if (Math.abs(width - 191.5) <= 70) score += 20;
                    if (Math.abs(height - 36) <= 20) score += 20;
                    candidates.push({
                      node,
                      id: String(node.getAttribute("id") || ""),
                      text: text.slice(0, 80),
                      score,
                      x: Number(rect.x || 0),
                      y: Number(rect.y || 0),
                      w: width,
                      h: height,
                    });
                  }
                  if (!candidates.length) return { clicked: false, checked: nodes.length };
                  candidates.sort((a, b) => b.score - a.score);
                  const target = candidates[0];
                  const el = target.node;
                  const opts = { bubbles: true, cancelable: true, composed: true, view: window };
                  try { el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }); } catch (_) {}
                  try { el.focus?.(); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerenter", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("click", opts)); } catch (_) {}
                  try { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); } catch (_) {}
                  try { el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true })); } catch (_) {}
                  try { el.click?.(); } catch (_) {}
                  return {
                    clicked: true,
                    checked: nodes.length,
                    id: target.id,
                    text: target.text,
                    score: Number(target.score || 0),
                    x: Number(target.x || 0) + Number(target.w || 0) / 2,
                    y: Number(target.y || 0) + Number(target.h || 0) / 2,
                  };
                }
                """
            )
        except Exception:
            return False

        if not isinstance(result, dict) or not bool(result.get("clicked")):
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Fast Login node click failed (checked={int(result.get('checked') or 0) if isinstance(result, dict) else 0}).",
                    page=page,
                )
            return False

        try:
            x = float(result.get("x") or 0.0)
            y = float(result.get("y") or 0.0)
            if x > 0 and y > 0:
                await self._show_action_marker(page=page, label="login-fast", kind="click", point=(x, y))
                await page.mouse.move(x, y)
                await page.mouse.click(x, y, delay=8)
        except Exception:
            pass

        if session:
            self._push_session_event(
                session,
                state="selector_probe",
                message=(
                    "Fast clicked exact Flutter Login button "
                    f"(id={str(result.get('id') or 'unknown')}, text='{str(result.get('text') or '')}', "
                    f"score={int(result.get('score') or 0)}, checked={int(result.get('checked') or 0)})."
                ),
                page=page,
            )
        try:
            await page.wait_for_timeout(90)
        except Exception:
            pass
        return True

    async def _click_login(
        self,
        page: Any,
        *,
        session: TracesBrowserSession | None = None,
        login_ready_checked: bool = False,
        fast_mode: bool = False,
    ) -> None:
        if not login_ready_checked:
            await self._wait_for_login_control_ready(
                page=page,
                session=session,
                require_captcha=False,
                timeout_ms=450 if fast_mode else max(900, int(TRACES_LOGIN_ENABLE_TIMEOUT_MS // 2)),
            )

        # Login can stay aria-disabled for a brief moment until fields/captcha are accepted.
        for _ in range(1 if fast_mode else 6):
            exact_node_clicked = await self._click_login_via_exact_flt_semantics_node(
                page,
                session=session,
                allow_aria_disabled=False,
            )
            if exact_node_clicked:
                await page.wait_for_timeout(90 if fast_mode else 220)
                return
            strict_clicked = await self._click_by_exact_selector(
                page=page,
                selector=TRACES_LOGIN_BUTTON_STRICT_SELECTOR,
                timeout_ms=260 if fast_mode else 900,
                session=session,
                action_name="Portal login button",
                allow_aria_disabled=False,
            )
            if strict_clicked:
                await page.wait_for_timeout(90 if fast_mode else 220)
                return
            direct_clicked = await self._click_by_exact_selector(
                page=page,
                selector=TRACES_LOGIN_BUTTON_SELECTOR,
                timeout_ms=260 if fast_mode else 900,
                session=session,
                action_name="Login button",
                allow_aria_disabled=False,
            )
            if direct_clicked:
                await page.wait_for_timeout(90 if fast_mode else 220)
                return
            dom_clicked = await self._click_login_via_semantics_dom(page)
            if dom_clicked:
                await page.wait_for_timeout(90 if fast_mode else 220)
                return
            await page.wait_for_timeout(80 if fast_mode else 260)

        if await self._click_login_via_semantics_dom(page):
            await page.wait_for_timeout(220)
            return

        clicked = await self._click_first(
            page,
            [
                page.locator(TRACES_LOGIN_BUTTON_SELECTOR),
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
            await page.wait_for_timeout(220)

    async def _navigate_to_bulk_pan_verification(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        max_attempts = max(1, int(TRACES_POST_LOGIN_NAVIGATION_MAX_ATTEMPTS))
        if session:
            self._push_session_event(
                session,
                state="navigating_services",
                message="Login succeeded. Navigating to Services > PAN Verification.",
                page=page,
            )

        await self._ensure_flutter_semantics_enabled(page=page, session=session)
        for attempt in range(1, max_attempts + 1):
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Navigation attempt {attempt}/{max_attempts}: opening Services menu.",
                    page=page,
                )

            services_clicked = await self._click_services_menu(page=page, session=session)
            if not services_clicked:
                await page.wait_for_timeout(220)
                continue

            await page.wait_for_timeout(260)
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Navigation attempt {attempt}/{max_attempts}: selecting PAN Verification.",
                    page=page,
                )

            pan_clicked = await self._click_pan_verification_menu(page=page, session=session)
            if not pan_clicked:
                await page.wait_for_timeout(320)
                continue

            await page.wait_for_timeout(900)
            if await self._is_bulk_pan_verification_page(page):
                if session:
                    self._push_session_event(
                        session,
                        state="pan_verification_ready",
                        message="Bulk PAN Verification page opened successfully.",
                        page=page,
                    )
                return True
            await page.wait_for_timeout(820)
            if await self._is_bulk_pan_verification_page(page):
                if session:
                    self._push_session_event(
                        session,
                        state="pan_verification_ready",
                        message="Bulk PAN Verification page opened successfully.",
                        page=page,
                    )
                return True
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        f"Navigation attempt {attempt}/{max_attempts} did not reach Bulk PAN page yet. "
                        "Retrying menu navigation."
                    ),
                    page=page,
                )

        if session:
            self._push_session_event(
                session,
                state="post_login_navigation_failed",
                message="Could not open Services > PAN Verification automatically after login.",
                page=page,
            )
        return False

    async def _navigate_to_income_tax_compliance_1961(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        max_attempts = max(1, int(TRACES_POST_LOGIN_NAVIGATION_MAX_ATTEMPTS))
        if session:
            self._push_session_event(
                session,
                state="navigating_compliance",
                message="Login succeeded. Opening Compliance under Income-tax Act, 1961.",
                page=page,
            )

        try:
            await page.locator("flt-semantics[role='button'], flt-semantics[flt-tappable], [role='button']").first.wait_for(
                state="attached",
                timeout=1200,
            )
        except Exception:
            pass
        for attempt in range(1, max_attempts + 1):
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        f"Compliance navigation attempt {attempt}/{max_attempts}: "
                        "clicking Compliance under Income-tax Act, 1961."
                    ),
                    page=page,
                )

            menu_clicked = await self._click_income_tax_compliance_1961_menu(page=page, session=session)
            if not menu_clicked:
                await page.wait_for_timeout(300)
                continue

            for proceed_attempt in range(1, 4):
                await page.wait_for_timeout(320 if proceed_attempt == 1 else 520)
                if session:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message=(
                            f"Compliance navigation attempt {attempt}/{max_attempts}: "
                            f"clicking Proceed confirmation ({proceed_attempt}/3)."
                        ),
                        page=page,
                    )
                proceed_clicked = await self._click_income_tax_compliance_proceed_button(page=page, session=session)
                if proceed_clicked:
                    try:
                        await page.wait_for_load_state("domcontentloaded", timeout=5000)
                    except Exception:
                        pass
                    await page.wait_for_timeout(900)
                    if session:
                        self._push_session_event(
                            session,
                            state="income_tax_compliance_ready",
                            message="Compliance under Income-tax Act, 1961 opened and Proceed clicked.",
                            page=page,
                        )
                    return True

            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        f"Compliance navigation attempt {attempt}/{max_attempts} did not find Proceed. "
                        "Retrying menu click."
                    ),
                    page=page,
                )
            await page.wait_for_timeout(450)

        if session:
            self._push_session_event(
                session,
                state="post_login_navigation_failed",
                message="Could not open Compliance under Income-tax Act, 1961 automatically after login.",
                page=page,
            )
        return False

    async def _click_income_tax_compliance_1961_menu(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        selector_clicked = await self._click_by_exact_selector(
            page=page,
            selector=TRACES_COMPLIANCE_INCOME_TAX_1961_MENU_SELECTOR,
            timeout_ms=1000,
            session=session,
            action_name="Compliance under Income-tax Act, 1961 menu item",
            allow_aria_disabled=False,
        )
        if selector_clicked:
            await page.wait_for_timeout(160)
            return True

        semantics_result = await self._click_semantics_control_by_tokens(
            page=page,
            include_tokens=("compliance", "income", "tax", "1961"),
            exclude_tokens=("2025",),
        )
        if semantics_result:
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        "Selector matched [Compliance under Income-tax Act, 1961 menu item]: "
                        f"semantics DOM dispatch (text='{semantics_result['text']}', checked={semantics_result['checked']})."
                    ),
                    page=page,
                )
            return True

        clicked = await self._click_first(
            page,
            [
                page.locator(TRACES_COMPLIANCE_INCOME_TAX_1961_MENU_SELECTOR),
                page.get_by_role("button", name=re.compile(r"compliance\s+under\s+income[-\s]*tax\s+act,\s*1961", re.IGNORECASE)),
                page.get_by_role("link", name=re.compile(r"compliance\s+under\s+income[-\s]*tax\s+act,\s*1961", re.IGNORECASE)),
                page.get_by_text(re.compile(r"compliance\s+under\s+income[-\s]*tax\s+act,\s*1961", re.IGNORECASE)),
            ],
            action_name="Compliance under Income-tax Act, 1961 menu item",
            required=False,
        )
        return bool(clicked)

    async def _click_income_tax_compliance_proceed_button(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        selector_clicked = await self._click_by_exact_selector(
            page=page,
            selector=TRACES_COMPLIANCE_PROCEED_BUTTON_SELECTOR,
            timeout_ms=900,
            session=session,
            action_name="Compliance confirmation Proceed button",
            allow_aria_disabled=False,
        )
        if selector_clicked:
            await page.wait_for_timeout(160)
            return True

        semantics_result = await self._click_semantics_control_by_tokens(
            page=page,
            include_tokens=("proceed",),
        )
        if semantics_result:
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        "Selector matched [Compliance confirmation Proceed button]: semantics DOM dispatch "
                        f"(text='{semantics_result['text']}', checked={semantics_result['checked']})."
                    ),
                    page=page,
                )
            return True

        clicked = await self._click_first(
            page,
            [
                page.locator(TRACES_COMPLIANCE_PROCEED_BUTTON_SELECTOR),
                page.get_by_role("button", name=re.compile(r"^\s*proceed\s*$", re.IGNORECASE)),
                page.get_by_text(re.compile(r"^\s*proceed\s*$", re.IGNORECASE)),
            ],
            action_name="Compliance confirmation Proceed button",
            required=False,
        )
        return bool(clicked)

    async def _click_services_menu(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        strict_clicked = await self._click_by_exact_selector(
            page=page,
            selector=TRACES_SERVICES_MENU_STRICT_SELECTOR,
            timeout_ms=900,
            session=session,
            action_name="Services menu button",
            allow_aria_disabled=False,
        )
        if strict_clicked:
            await page.wait_for_timeout(120)
            return True

        selector_clicked = await self._click_by_exact_selector(
            page=page,
            selector=TRACES_SERVICES_MENU_SELECTOR,
            timeout_ms=900,
            session=session,
            action_name="Services menu button",
            allow_aria_disabled=False,
        )
        if selector_clicked:
            await page.wait_for_timeout(120)
            return True

        semantics_result = await self._click_semantics_control_by_tokens(
            page=page,
            include_tokens=("services",),
            exclude_tokens=("register",),
            require_aria_owns=True,
        )
        if semantics_result:
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        "Selector matched [Services menu button]: semantics DOM dispatch "
                        f"(text='{semantics_result['text']}', checked={semantics_result['checked']})."
                    ),
                    page=page,
                )
            return True

        clicked = await self._click_first(
            page,
            [
                page.locator(TRACES_SERVICES_MENU_SELECTOR),
                page.get_by_role("button", name=re.compile(r"\bservices\b", re.IGNORECASE)),
                page.get_by_role("menuitem", name=re.compile(r"\bservices\b", re.IGNORECASE)),
                page.locator("a:has-text('Services')"),
                page.locator("button:has-text('Services')"),
            ],
            action_name="Services menu button",
            required=False,
        )
        return bool(clicked)

    async def _click_pan_verification_menu(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        selector_clicked = await self._click_by_exact_selector(
            page=page,
            selector=TRACES_PAN_VERIFICATION_MENU_SELECTOR,
            timeout_ms=1000,
            session=session,
            action_name="PAN Verification menu item",
            allow_aria_disabled=False,
        )
        if selector_clicked:
            await page.wait_for_timeout(130)
            return True

        semantics_result = await self._click_semantics_control_by_tokens(
            page=page,
            include_tokens=("pan", "verification"),
            exclude_tokens=("register",),
        )
        if semantics_result:
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        "Selector matched [PAN Verification menu item]: semantics DOM dispatch "
                        f"(text='{semantics_result['text']}', checked={semantics_result['checked']})."
                    ),
                    page=page,
                )
            return True

        clicked = await self._click_first(
            page,
            [
                page.locator(TRACES_PAN_VERIFICATION_MENU_SELECTOR),
                page.get_by_role("menuitem", name=re.compile(r"pan\s*verification|bulk\s*pan\s*verification", re.IGNORECASE)),
                page.get_by_role("button", name=re.compile(r"pan\s*verification|bulk\s*pan\s*verification", re.IGNORECASE)),
                page.get_by_text(re.compile(r"bulk\s*pan\s*verification|pan\s*verification", re.IGNORECASE)),
                page.locator("a:has-text('PAN Verification')"),
                page.locator("a:has-text('Bulk PAN Verification')"),
            ],
            action_name="PAN Verification menu item",
            required=False,
        )
        return bool(clicked)

    async def _click_semantics_control_by_tokens(
        self,
        *,
        page: Any,
        include_tokens: tuple[str, ...],
        exclude_tokens: tuple[str, ...] = (),
        require_aria_owns: bool = False,
    ) -> dict[str, Any] | None:
        include = [str(token or "").strip().lower() for token in include_tokens if str(token or "").strip()]
        exclude = [str(token or "").strip().lower() for token in exclude_tokens if str(token or "").strip()]
        if not include:
            return None

        try:
            result = await page.evaluate(
                """
                ({ includeTokens, excludeTokens, requireAriaOwns }) => {
                  const isVisible = (el) => {
                    if (!(el instanceof Element)) return false;
                    const style = window.getComputedStyle(el);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                      return false;
                    }
                    const rect = el.getBoundingClientRect();
                    return Boolean(rect && rect.width > 2 && rect.height > 2);
                  };

                  const nodes = Array.from(document.querySelectorAll(
                    "flt-semantics[role='button'], flt-semantics[role='menuitem'], flt-semantics[flt-tappable], [role='menuitem'], [role='button'], button, a"
                  ));
                  const candidates = [];
                  let checked = 0;

                  for (const node of nodes) {
                    checked += 1;
                    if (!isVisible(node)) continue;
                    if (requireAriaOwns && !node.getAttribute("aria-owns")) continue;
                    const text = [
                      node.getAttribute("aria-label") || "",
                      node.getAttribute("aria-description") || "",
                      node.getAttribute("title") || "",
                      node.textContent || "",
                    ].join(" ").replace(/\\s+/g, " ").trim().toLowerCase();
                    if (!text) continue;

                    if (excludeTokens.some((token) => token && text.includes(token))) continue;
                    if (includeTokens.some((token) => !text.includes(token))) continue;

                    const rect = node.getBoundingClientRect();
                    const width = Number(rect.width || 0);
                    const height = Number(rect.height || 0);
                    const role = String(node.getAttribute("role") || "").toLowerCase();
                    let score = 0;
                    if (role === "button") score += 28;
                    if (role === "menuitem") score += 22;
                    if (node.hasAttribute("flt-tappable")) score += 24;
                    if (node.hasAttribute("tabindex")) score += 10;
                    if (requireAriaOwns && node.hasAttribute("aria-owns")) score += 20;
                    if (/^\\s*services\\b/i.test(text)) score += 14;
                    if (/\\bpan\\s*verification\\b/i.test(text)) score += 18;
                    if (/\\bbulk\\s*pan\\s*verification\\b/i.test(text)) score += 22;
                    if (width >= 70 && width <= 260) score += 8;
                    if (height >= 24 && height <= 56) score += 8;
                    candidates.push({
                      node,
                      score,
                      text: text.slice(0, 90),
                      x: Number(rect.x || 0),
                      y: Number(rect.y || 0),
                      w: width,
                      h: height,
                    });
                  }

                  if (!candidates.length) return { clicked: false, checked };
                  candidates.sort((a, b) => b.score - a.score);
                  const target = candidates[0];
                  const el = target.node;
                  const opts = { bubbles: true, cancelable: true, composed: true, view: window };
                  try { el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }); } catch (_) {}
                  try { el.focus?.(); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerenter", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("click", opts)); } catch (_) {}
                  try { el.click?.(); } catch (_) {}
                  return {
                    clicked: true,
                    text: String(target.text || ""),
                    score: Number(target.score || 0),
                    checked,
                    x: Number(target.x || 0) + (Number(target.w || 0) / 2),
                    y: Number(target.y || 0) + (Number(target.h || 0) / 2),
                    w: Number(target.w || 0),
                    h: Number(target.h || 0),
                  };
                }
                """,
                {
                    "includeTokens": include,
                    "excludeTokens": exclude,
                    "requireAriaOwns": bool(require_aria_owns),
                },
            )
        except Exception:
            return None

        if not isinstance(result, dict) or not bool(result.get("clicked")):
            return None
        try:
            x = float(result.get("x") or 0.0)
            y = float(result.get("y") or 0.0)
            if x > 0 and y > 0:
                await self._show_action_marker(
                    page=page,
                    label="menu-dom",
                    kind="click",
                    point=(x, y),
                )
                await page.mouse.move(x, y)
                await page.mouse.click(x, y, delay=16)
        except Exception:
            pass
        return {
            "text": str(result.get("text") or "").strip(),
            "score": int(result.get("score") or 0),
            "checked": int(result.get("checked") or 0),
        }

    async def _is_bulk_pan_verification_page(self, page: Any) -> bool:
        try:
            outcome = await page.evaluate(
                """
                () => {
                  const body = String(document.body?.innerText || "").toLowerCase();
                  const title = String(document.title || "").toLowerCase();
                  const hasBulkHeader = body.includes("bulk pan verification") || title.includes("bulk pan verification");
                  const hasTokenDetails = body.includes("view token details");
                  const hasUploadHint = body.includes("download template") && (
                    body.includes("browse file")
                    || body.includes("drag & drop")
                    || body.includes("upload the filled template")
                  );
                  return Boolean(hasBulkHeader || (hasTokenDetails && hasUploadHint));
                }
                """
            )
            return bool(outcome)
        except Exception:
            return False

    def _normalize_pan_verification_rows(self, rows: list[dict[str, Any]]) -> list[dict[str, str]]:
        normalized: list[dict[str, str]] = []
        seen_pans: set[str] = set()
        for raw in rows or []:
            if not isinstance(raw, dict):
                continue
            pan = str(raw.get("pan") or raw.get("PAN") or "").strip().upper()
            if not re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", pan):
                continue
            if pan in seen_pans:
                continue
            seen_pans.add(pan)
            name = str(
                raw.get("name")
                or raw.get("deductee_name")
                or raw.get("pan_name")
                or raw.get("full_name")
                or ""
            ).strip()
            person_status = str(raw.get("person_status") or raw.get("type_of_person") or "").strip().lower()
            normalized.append(
                {
                    "pan": pan,
                    "name": name,
                    "person_status": person_status,
                }
            )
        return normalized

    def _build_pan_verification_csv_file(
        self,
        *,
        session: TracesBrowserSession,
        rows: list[dict[str, str]],
    ) -> Path:
        target = session.user_data_dir / f"bulk-pan-upload-{int(time.time() * 1000)}.csv"
        with target.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.writer(handle)
            writer.writerow(["PAN"])
            for item in rows:
                writer.writerow([str(item.get("pan") or "").strip().upper()])
        return target

    async def _upload_pan_csv_to_portal(
        self,
        *,
        page: Any,
        csv_path: Path,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        max_attempts = max(1, int(TRACES_PAN_UPLOAD_MAX_ATTEMPTS))
        if session:
            self._push_session_event(
                session,
                state="uploading_pan_csv",
                message=f"Uploading PAN CSV file ({csv_path.name}) to Bulk PAN portal.",
                page=page,
            )

        for attempt in range(1, max_attempts + 1):
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"PAN CSV upload attempt {attempt}/{max_attempts}: probing drop zone controls.",
                    page=page,
                )

            uploaded = await self._upload_pan_csv_via_file_chooser(
                page=page,
                csv_path=csv_path,
                session=session,
            )
            if not uploaded:
                uploaded = await self._upload_pan_csv_via_direct_input(
                    page=page,
                    csv_path=csv_path,
                    session=session,
                )
            if uploaded:
                await page.wait_for_timeout(750)
                if await self._is_pan_submit_enabled(page=page):
                    if session:
                        self._push_session_event(
                            session,
                            state="pan_csv_uploaded",
                            message="PAN CSV uploaded successfully. Submit button is enabled.",
                            page=page,
                        )
                    return True
                if session:
                    self._push_session_event(
                        session,
                        state="uploading_pan_csv",
                        message="File chooser accepted CSV. Waiting for portal to enable Submit.",
                        page=page,
                    )
                await page.wait_for_timeout(1000)
                if await self._is_pan_submit_enabled(page=page):
                    if session:
                        self._push_session_event(
                            session,
                            state="pan_csv_uploaded",
                            message="PAN CSV upload detected and Submit is now enabled.",
                            page=page,
                        )
                    return True
            await page.wait_for_timeout(320)
        return False

    async def _upload_pan_csv_via_file_chooser(
        self,
        *,
        page: Any,
        csv_path: Path,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        target = page.locator(TRACES_PAN_UPLOAD_DROPZONE_SELECTOR).first
        try:
            await target.wait_for(state="visible", timeout=1100)
        except Exception:
            return False

        try:
            await self._show_action_marker(
                page=page,
                label="pan-upload-dropzone",
                kind="click",
                locator=target,
            )
        except Exception:
            pass

        try:
            async with page.expect_file_chooser(timeout=2200) as file_chooser_info:
                try:
                    await target.click(timeout=1100)
                except Exception:
                    await target.click(timeout=1100, force=True)
            chooser = await file_chooser_info.value
            await chooser.set_files(str(csv_path))
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message="PAN CSV attached through file chooser.",
                    page=page,
                )
            return True
        except Exception:
            return False

    async def _upload_pan_csv_via_direct_input(
        self,
        *,
        page: Any,
        csv_path: Path,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        candidates = [
            page.locator("input[type='file'][accept*='csv' i]").first,
            page.locator("input[type='file']").first,
        ]
        for candidate in candidates:
            try:
                await candidate.set_input_files(str(csv_path), timeout=1600)
                if session:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message="PAN CSV attached through direct file input.",
                        page=page,
                    )
                return True
            except Exception:
                continue
        return False

    async def _is_pan_submit_enabled(self, *, page: Any) -> bool:
        candidates = [
            page.locator(TRACES_PAN_SUBMIT_BUTTON_STRICT_SELECTOR),
            page.locator(TRACES_PAN_SUBMIT_BUTTON_SELECTOR),
            page.get_by_role("button", name=re.compile(r"^submit$", re.IGNORECASE)),
        ]
        for locator in candidates:
            try:
                count = int(await locator.count())
            except Exception:
                count = 0
            for idx in range(min(count, 4)):
                try:
                    target = locator.nth(idx)
                    if not await target.is_visible():
                        continue
                    aria_disabled = str(await target.get_attribute("aria-disabled") or "").strip().lower()
                    disabled_attr = str(await target.get_attribute("disabled") or "").strip().lower()
                    if aria_disabled == "true" or disabled_attr in {"true", "disabled"}:
                        continue
                    return True
                except Exception:
                    continue
        return False

    async def _click_pan_submit_button(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        max_attempts = max(1, int(TRACES_PAN_SUBMIT_MAX_ATTEMPTS))
        for attempt in range(1, max_attempts + 1):
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Submit attempt {attempt}/{max_attempts}: checking Submit button.",
                    page=page,
                )

            clicked = await self._click_by_exact_selector(
                page=page,
                selector=TRACES_PAN_SUBMIT_BUTTON_STRICT_SELECTOR,
                timeout_ms=1000,
                session=session,
                action_name="PAN submit button",
                allow_aria_disabled=False,
            )
            if not clicked:
                clicked = await self._click_by_exact_selector(
                    page=page,
                    selector=TRACES_PAN_SUBMIT_BUTTON_SELECTOR,
                    timeout_ms=1000,
                    session=session,
                    action_name="PAN submit button",
                    allow_aria_disabled=False,
                )
            if not clicked:
                clicked = await self._click_first(
                    page,
                    [
                        page.locator(TRACES_PAN_SUBMIT_BUTTON_SELECTOR),
                        page.get_by_role("button", name=re.compile(r"^submit$", re.IGNORECASE)),
                        page.locator("button:has-text('Submit')"),
                        page.locator("flt-semantics:has-text('Submit')"),
                    ],
                    action_name="PAN submit button",
                    required=False,
                )
            if clicked:
                if session:
                    self._push_session_event(
                        session,
                        state="submitting_pan_verification",
                        message="Submit button clicked for Bulk PAN verification request.",
                        page=page,
                    )
                await page.wait_for_timeout(850)
                return True
            await page.wait_for_timeout(320)
        return False

    async def _open_pan_verification_token_details_view(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        max_attempts = max(1, int(TRACES_VIEW_TOKEN_MAX_ATTEMPTS))
        await self._ensure_flutter_semantics_enabled(page=page, session=session)
        for attempt in range(1, max_attempts + 1):
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"View Token Details attempt {attempt}/{max_attempts}: checking portal button.",
                    page=page,
                )

            clicked = await self._click_by_exact_selector(
                page=page,
                selector=TRACES_VIEW_TOKEN_DETAILS_BUTTON_STRICT_SELECTOR,
                timeout_ms=1000,
                session=session,
                action_name="View Token Details button",
                allow_aria_disabled=False,
            )
            if not clicked:
                clicked = await self._click_by_exact_selector(
                    page=page,
                    selector=TRACES_VIEW_TOKEN_DETAILS_BUTTON_SELECTOR,
                    timeout_ms=1000,
                    session=session,
                    action_name="View Token Details button",
                    allow_aria_disabled=False,
                )
            if not clicked:
                semantics_result = await self._click_semantics_control_by_tokens(
                    page=page,
                    include_tokens=("view", "token", "details"),
                )
                if semantics_result:
                    clicked = True
                    if session:
                        self._push_session_event(
                            session,
                            state="selector_probe",
                            message=(
                                "Selector matched [View Token Details button]: semantics DOM dispatch "
                                f"(text='{semantics_result['text']}', checked={semantics_result['checked']})."
                            ),
                            page=page,
                        )
            if not clicked:
                clicked = await self._click_first(
                    page,
                    [
                        page.locator(TRACES_VIEW_TOKEN_DETAILS_BUTTON_SELECTOR),
                        page.get_by_role("button", name=re.compile(r"view\s*token\s*details", re.IGNORECASE)),
                        page.locator("button:has-text('View Token Details')"),
                        page.locator("flt-semantics:has-text('View Token Details')"),
                    ],
                    action_name="View Token Details button",
                    required=False,
                )
            if clicked:
                if session:
                    self._push_session_event(
                        session,
                        state="view_token_details_opened",
                        message="View Token Details opened successfully.",
                        page=page,
                    )
                await page.wait_for_timeout(650)
                return True
            await page.wait_for_timeout(260)
        return False

    async def _search_pan_verification_token_number(
        self,
        *,
        page: Any,
        token_number: str,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        query_token = str(token_number or "").strip().upper()
        if not query_token:
            return False
        if not hasattr(page, "locator"):
            return False

        await self._ensure_flutter_semantics_enabled(page=page, session=session)
        max_attempts = max(1, int(TRACES_TOKEN_SEARCH_MAX_ATTEMPTS))
        for attempt in range(1, max_attempts + 1):
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=(
                        f"Token search attempt {attempt}/{max_attempts}: "
                        f"filling Token Number with {query_token}."
                    ),
                    page=page,
                )

            try:
                filled = await self._fill_by_exact_selector(
                    page=page,
                    selector=TRACES_TOKEN_NUMBER_INPUT_SELECTOR,
                    value=query_token,
                    field_name="Token Number",
                    timeout_ms=1400,
                    session=session,
                )
            except Exception:
                filled = False
            if not filled:
                try:
                    filled = await self._fill_selector_via_dom_scan(
                        page=page,
                        selector=TRACES_TOKEN_NUMBER_INPUT_SELECTOR,
                        value=query_token,
                    )
                except Exception:
                    filled = False
                if session and filled:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message="Token Number filled through DOM scan fallback.",
                        page=page,
                    )
            if not filled:
                await page.wait_for_timeout(220)
                continue

            await page.wait_for_timeout(140)
            try:
                clicked = await self._click_by_exact_selector(
                    page=page,
                    selector=TRACES_TOKEN_SEARCH_BUTTON_STRICT_SELECTOR,
                    timeout_ms=900,
                    session=session,
                    action_name="Token Search button",
                    allow_aria_disabled=False,
                )
            except Exception:
                clicked = False
            if not clicked:
                try:
                    clicked = await self._click_by_exact_selector(
                        page=page,
                        selector=TRACES_TOKEN_SEARCH_BUTTON_SELECTOR,
                        timeout_ms=900,
                        session=session,
                        action_name="Token Search button",
                        allow_aria_disabled=False,
                    )
                except Exception:
                    clicked = False
            if not clicked:
                try:
                    semantics_result = await self._click_semantics_control_by_tokens(
                        page=page,
                        include_tokens=("search",),
                        exclude_tokens=("view token details", "download file"),
                    )
                except Exception:
                    semantics_result = None
                if semantics_result:
                    clicked = True
                    if session:
                        self._push_session_event(
                            session,
                            state="selector_probe",
                            message=(
                                "Selector matched [Token Search button]: semantics DOM dispatch "
                                f"(text='{semantics_result['text']}', checked={semantics_result['checked']})."
                            ),
                            page=page,
                        )
            if not clicked:
                try:
                    clicked = await self._click_first(
                        page,
                        [
                            page.locator(TRACES_TOKEN_SEARCH_BUTTON_SELECTOR),
                            page.get_by_role("button", name=re.compile(r"^search$", re.IGNORECASE)),
                            page.locator("button:has-text('Search')"),
                            page.locator("flt-semantics:has-text('Search')"),
                        ],
                        action_name="Token Search button",
                        required=False,
                    )
                except Exception:
                    clicked = False
            if clicked:
                await page.wait_for_timeout(700)
                if session:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message=f"Token Search clicked for token {query_token}.",
                        page=page,
                    )
                return True
            await page.wait_for_timeout(220)

        if session:
            self._push_session_event(
                session,
                state="selector_probe",
                message=f"Token Search control was not clickable for token {query_token}.",
                page=page,
            )
        return False

    async def _extract_pan_verification_token_rows(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> list[dict[str, Any]]:
        await self._ensure_flutter_semantics_enabled(page=page, session=session)
        scan_script = """
                () => {
                  const normalize = (value) => String(value || "").replace(/\\s+/g, " ").trim();
                  const statusFromText = (value) => {
                    const text = String(value || "").toLowerCase();
                    if (!text) return "";
                    if (text.includes("available")) return "available";
                    if (text.includes("pending")) return "pending";
                    if (text.includes("in process") || text.includes("processing")) return "pending";
                    if (text.includes("submitted")) return "pending";
                    if (text.includes("failed") || text.includes("rejected")) return "failed";
                    return "";
                  };
                  const isVisible = (el) => {
                    if (!(el instanceof Element)) return false;
                    const style = window.getComputedStyle(el);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                      return false;
                    }
                    const rect = el.getBoundingClientRect();
                    return Boolean(rect && rect.width > 2 && rect.height > 2);
                  };
                  const makeIsoDate = (day, month, year, hh, mm, ss, meridian) => {
                    const d = Number(day || 0);
                    const m = Number(month || 0);
                    let y = Number(year || 0);
                    if (y < 100) y += 2000;
                    if (d < 1 || d > 31 || m < 1 || m > 12 || y < 2000 || y > 2100) return "";
                    let hour = Number(hh || 0);
                    const minute = Number(mm || 0);
                    const second = Number(ss || 0);
                    const mer = String(meridian || "").toLowerCase();
                    if (mer === "pm" && hour < 12) hour += 12;
                    if (mer === "am" && hour === 12) hour = 0;
                    const iso = new Date(y, m - 1, d, hour, minute, second, 0);
                    if (Number.isNaN(iso.getTime())) return "";
                    return iso.toISOString();
                  };
                  const extractDates = (text) => {
                    const output = [];
                    const source = String(text || "");
                    const regex = /(\\d{1,2})[\\/-](\\d{1,2})[\\/-](\\d{2,4})(?:\\s+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(am|pm)?)?/ig;
                    let match = regex.exec(source);
                    while (match) {
                      const iso = makeIsoDate(match[1], match[2], match[3], match[4], match[5], match[6], match[7]);
                      if (iso) output.push(iso);
                      match = regex.exec(source);
                    }
                    return output;
                  };
                  const tokenRegex = /\\b[A-Z0-9-]{8,}\\b/g;
                  const tokenIgnore = new Set([
                    "PENDING",
                    "AVAILABLE",
                    "DOWNLOAD",
                    "DETAILS",
                    "STATUS",
                    "BUTTON",
                    "TOKEN",
                    "VIEW",
                    "FILE",
                    "SUBMIT",
                    "SERVICES",
                    "VERIFICATION",
                  ]);
                  const extractTokens = (text) => {
                    const matches = String(text || "").toUpperCase().match(tokenRegex) || [];
                    return matches.filter((token) => {
                      if (tokenIgnore.has(token)) return false;
                      if (!/[0-9]/.test(token)) return false;
                      return token.length >= 8;
                    });
                  };
                  const rows = [];
                  const seen = new Set();
                  const MAX_SCAN_NODES = 14000;
                  const ROW_Y_PROXIMITY = 88;
                  const pushRow = (row) => {
                    const token = normalize(row?.tokenNumber || "").toUpperCase();
                    if (!token) return;
                    const status = normalize(row?.status || "").toLowerCase() || "pending";
                    const submittedAt = normalize(row?.submittedAt || "");
                    const availableAt = normalize(row?.availableAt || "");
                    const context = normalize(row?.context || "");
                    const key = `${token}|${status}|${submittedAt}|${availableAt}`;
                    if (seen.has(key)) return;
                    seen.add(key);
                    rows.push({
                      tokenNumber: token,
                      status,
                      submittedAt,
                      availableAt,
                      canDownload: Boolean(row?.canDownload || status === "available"),
                      context: context.slice(0, 260),
                    });
                  };

                  const nodeCandidates = Array.from(document.querySelectorAll(
                    "flt-semantics[role='group'], flt-semantics[role='row'], [role='row'], tr, flt-semantics, div, li"
                  ));
                  let scanned = 0;
                  for (const node of nodeCandidates) {
                    scanned += 1;
                    if (scanned > MAX_SCAN_NODES) break;
                    if (!isVisible(node)) continue;
                    const text = normalize([
                      node.getAttribute?.("aria-label") || "",
                      node.getAttribute?.("aria-description") || "",
                      node.getAttribute?.("title") || "",
                      node.textContent || "",
                    ].join(" "));
                    if (!text || text.length < 8) continue;
                    const tokens = extractTokens(text);
                    if (!tokens.length) continue;
                    const status = statusFromText(text);
                    const dates = extractDates(text);
                    const submittedAt = dates[0] || "";
                    const availableAt = (status === "available" ? (dates[dates.length - 1] || submittedAt) : "");
                    const canDownload = /download\\s*file/i.test(text) || status === "available";
                    for (const token of tokens.slice(0, 3)) {
                      pushRow({
                        tokenNumber: token,
                        status: status || (canDownload ? "available" : "pending"),
                        submittedAt,
                        availableAt,
                        canDownload,
                        context: text,
                      });
                    }
                  }

                  const downloadButtons = Array.from(document.querySelectorAll(
                    "flt-semantics[role='button'], button, a, [role='button']"
                  ));
                  for (const button of downloadButtons) {
                    if (!isVisible(button)) continue;
                    const buttonText = normalize([
                      button.getAttribute?.("aria-label") || "",
                      button.getAttribute?.("aria-description") || "",
                      button.getAttribute?.("title") || "",
                      button.textContent || "",
                    ].join(" "));
                    if (!/download\\s*file/i.test(buttonText)) continue;

                    let scope = button;
                    let contextText = buttonText;
                    for (let i = 0; i < 8 && scope?.parentElement; i += 1) {
                      scope = scope.parentElement;
                      const scoped = normalize([
                        scope?.getAttribute?.("aria-label") || "",
                        scope?.getAttribute?.("aria-description") || "",
                        scope?.textContent || "",
                      ].join(" "));
                      if (scoped && scoped.length > contextText.length) contextText = scoped;
                    }
                    const tokens = extractTokens(contextText);
                    const dates = extractDates(contextText);
                    const submittedAt = dates[0] || "";
                    const availableAt = dates[dates.length - 1] || submittedAt;
                    if (!tokens.length) continue;
                    for (const token of tokens.slice(0, 3)) {
                      pushRow({
                        tokenNumber: token,
                        status: "available",
                        submittedAt,
                        availableAt,
                        canDownload: true,
                        context: contextText,
                      });
                    }
                  }

                  // Flutter semantics often renders each label/button as separate siblings.
                  // Spatial fallback stitches nearby token/date/status/button labels into row-like records.
                  if (rows.length < 2) {
                    const semanticsNodes = Array.from(document.querySelectorAll("flt-semantics, [role='button'], button, a"));
                    const labels = [];
                    for (const node of semanticsNodes) {
                      if (!isVisible(node)) continue;
                      const text = normalize([
                        node.getAttribute?.("aria-label") || "",
                        node.getAttribute?.("aria-description") || "",
                        node.getAttribute?.("title") || "",
                        node.textContent || "",
                      ].join(" "));
                      if (!text) continue;
                      const rect = node.getBoundingClientRect();
                      labels.push({
                        text,
                        lower: text.toLowerCase(),
                        x: Number(rect.x || 0),
                        y: Number(rect.y || 0),
                        w: Number(rect.width || 0),
                        h: Number(rect.height || 0),
                        isDownloadButton: /download\\s*file/i.test(text),
                      });
                    }

                    const tokenEntries = [];
                    for (const label of labels) {
                      const tokens = extractTokens(label.text);
                      for (const token of tokens.slice(0, 3)) {
                        tokenEntries.push({
                          token,
                          x: label.x,
                          y: label.y,
                          text: label.text,
                        });
                      }
                    }

                    for (const entry of tokenEntries) {
                      const near = labels.filter((label) => Math.abs(label.y - entry.y) <= ROW_Y_PROXIMITY);
                      if (!near.length) continue;
                      const combined = normalize(near.map((label) => label.text).join(" "));
                      const status = statusFromText(combined);
                      const dates = extractDates(combined);
                      const submittedAt = dates[0] || "";
                      const hasDownload = near.some((label) => label.isDownloadButton);
                      const availableAt = (hasDownload || status === "available")
                        ? (dates[dates.length - 1] || submittedAt)
                        : "";
                      pushRow({
                        tokenNumber: entry.token,
                        status: status || (hasDownload ? "available" : "pending"),
                        submittedAt,
                        availableAt,
                        canDownload: hasDownload || status === "available",
                        context: combined,
                      });
                    }
                  }

                  rows.sort((left, right) => {
                    const a = String(left.availableAt || left.submittedAt || "");
                    const b = String(right.availableAt || right.submittedAt || "");
                    if (a && b && a !== b) return a > b ? -1 : 1;
                    const x = String(left.tokenNumber || "");
                    const y = String(right.tokenNumber || "");
                    return x < y ? 1 : x > y ? -1 : 0;
                  });
                  return rows.slice(0, 150);
                }
                """
        scan_targets: list[tuple[str, Any]] = [("page", page)]
        main_frame = getattr(page, "main_frame", None)
        frames = list(getattr(page, "frames", []) or [])
        frame_index = 0
        for frame in frames:
            if frame is main_frame:
                continue
            frame_index += 1
            scan_targets.append((f"frame-{frame_index}", frame))

        raw_rows: list[Any] = []
        for source_name, target in scan_targets:
            source_rows: list[Any] = []
            source_error = ""
            try:
                evaluated = await target.evaluate(scan_script)
                if isinstance(evaluated, list):
                    source_rows = evaluated
            except Exception as exc:
                source_error = str(exc)
            if source_rows:
                raw_rows.extend(source_rows)
            if session:
                if source_error:
                    self._push_session_event(
                        session,
                        state="token_details_scan",
                        message=f"Token scan source {source_name}: failed ({source_error[:140]}).",
                        page=page,
                    )
                else:
                    self._push_session_event(
                        session,
                        state="token_details_scan",
                        message=f"Token scan source {source_name}: captured {len(source_rows)} row(s).",
                        page=page,
                    )

        rows: list[dict[str, Any]] = []
        seen_keys: set[str] = set()
        for item in raw_rows or []:
            if not isinstance(item, dict):
                continue
            token = str(item.get("tokenNumber") or "").strip().upper()
            if not token:
                continue
            raw_status = str(item.get("status") or "").strip().lower()
            normalized_status = "available" if raw_status == "available" else "pending"
            submitted_at = str(item.get("submittedAt") or "").strip()
            available_at = str(item.get("availableAt") or "").strip()
            can_download = bool(item.get("canDownload")) or normalized_status == "available"
            dedupe_key = f"{token}|{normalized_status}|{submitted_at}|{available_at or submitted_at}"
            if dedupe_key in seen_keys:
                continue
            seen_keys.add(dedupe_key)
            rows.append(
                {
                    "tokenNumber": token,
                    "status": normalized_status,
                    "submittedAt": submitted_at,
                    "availableAt": available_at or submitted_at,
                    "canDownload": can_download,
                    "context": str(item.get("context") or "").strip(),
                }
            )
        if session:
            available_count = sum(1 for row in rows if str(row.get("status") or "") == "available")
            self._push_session_event(
                session,
                state="token_details_scan",
                message=f"Token details scan captured {len(rows)} row(s), available={available_count}.",
                page=page,
            )
        return rows

    async def _download_pan_verification_file_from_portal(
        self,
        *,
        page: Any,
        session: TracesBrowserSession,
        token_number: str = "",
    ) -> dict[str, Any]:
        query_token = str(token_number or "").strip().upper()
        max_attempts = max(1, int(TRACES_DOWNLOAD_FILE_MAX_ATTEMPTS))
        for attempt in range(1, max_attempts + 1):
            if session:
                token_hint = f" for token {query_token}" if query_token else ""
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Download attempt {attempt}/{max_attempts}{token_hint}: locating Download File button.",
                    page=page,
                )

            clicked = False
            try:
                async with page.expect_download(timeout=TRACES_DOWNLOAD_TIMEOUT_MS) as download_info:
                    token_scoped = await self._click_token_scoped_download_button(
                        page=page,
                        token_number=query_token,
                        session=session,
                    )
                    clicked = token_scoped
                    if not clicked:
                        clicked = await self._click_by_exact_selector(
                            page=page,
                            selector=TRACES_DOWNLOAD_FILE_BUTTON_STRICT_SELECTOR,
                            timeout_ms=1000,
                            session=session,
                            action_name="Download File button",
                            allow_aria_disabled=False,
                        )
                    if not clicked:
                        clicked = await self._click_by_exact_selector(
                            page=page,
                            selector=TRACES_DOWNLOAD_FILE_BUTTON_SELECTOR,
                            timeout_ms=1000,
                            session=session,
                            action_name="Download File button",
                            allow_aria_disabled=False,
                        )
                    if not clicked:
                        clicked = await self._click_first(
                            page,
                            [
                                page.locator(TRACES_DOWNLOAD_FILE_BUTTON_SELECTOR),
                                page.get_by_role("button", name=re.compile(r"download\s*file", re.IGNORECASE)),
                                page.locator("button:has-text('Download File')"),
                                page.locator("flt-semantics:has-text('Download File')"),
                            ],
                            action_name="Download File button",
                            required=False,
                        )
                    if not clicked:
                        raise RuntimeError("Download File button was not clickable.")

                download = await download_info.value
                suggested_name = str(download.suggested_filename or "").strip() or f"pan-verification-{int(time.time())}.csv"
                extension = Path(suggested_name).suffix or ".csv"
                target_path = session.user_data_dir / f"portal-pan-download-{int(time.time() * 1000)}{extension}"
                await download.save_as(str(target_path))
                content = target_path.read_bytes()
                size_bytes = len(content)
                if size_bytes <= 0:
                    raise HTTPException(status_code=502, detail="Portal download was empty.")
                if size_bytes > TRACES_DOWNLOAD_BASE64_MAX_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail=(
                            "Downloaded file is too large to transfer in-app. "
                            "Please download directly from the portal browser window."
                        ),
                    )
                mime_type = str(mimetypes.guess_type(suggested_name)[0] or "application/octet-stream")
                pan_status_rows = self._extract_pan_status_rows_from_download_bytes(
                    content=content,
                    suggested_name=suggested_name,
                    token_number=query_token,
                )
                payload_b64 = base64.b64encode(content).decode("ascii")
                try:
                    target_path.unlink(missing_ok=True)
                except Exception:
                    pass
                if session:
                    self._push_session_event(
                        session,
                        state="pan_file_downloaded",
                        message=f"Downloaded {suggested_name} ({size_bytes} bytes) from portal.",
                        page=page,
                    )
                return {
                    "fileName": suggested_name,
                    "mimeType": mime_type,
                    "sizeBytes": size_bytes,
                    "base64": payload_b64,
                    "tokenNumber": query_token,
                    "panStatusRows": pan_status_rows,
                }
            except HTTPException:
                raise
            except Exception as exc:
                if session:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message=f"Download attempt {attempt}/{max_attempts} failed: {exc}",
                        page=page,
                    )
                await page.wait_for_timeout(320)
                if attempt >= max_attempts:
                    raise HTTPException(
                        status_code=502,
                        detail="Download File action did not complete in portal. Retry from View Token Details.",
                    ) from exc
        raise HTTPException(status_code=502, detail="Download File action did not complete in portal.")

    async def _click_token_scoped_download_button(
        self,
        *,
        page: Any,
        token_number: str,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        token = str(token_number or "").strip().upper()
        try:
            result = await page.evaluate(
                """
                ({ tokenNumber }) => {
                  const normalize = (value) => String(value || "").replace(/\\s+/g, " ").trim();
                  const isVisible = (el) => {
                    if (!(el instanceof Element)) return false;
                    const style = window.getComputedStyle(el);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
                      return false;
                    }
                    const rect = el.getBoundingClientRect();
                    return Boolean(rect && rect.width > 2 && rect.height > 2);
                  };
                  const targetToken = String(tokenNumber || "").trim().toLowerCase();
                  const controls = Array.from(document.querySelectorAll(
                    "flt-semantics[role='button'], button, a, [role='button']"
                  ));
                  let checked = 0;
                  let best = null;

                  for (const control of controls) {
                    checked += 1;
                    if (!isVisible(control)) continue;
                    const baseText = normalize([
                      control.getAttribute?.("aria-label") || "",
                      control.getAttribute?.("aria-description") || "",
                      control.getAttribute?.("title") || "",
                      control.textContent || "",
                    ].join(" ")).toLowerCase();
                    if (!baseText.includes("download file")) continue;

                    let scope = control;
                    let contextText = baseText;
                    for (let i = 0; i < 8 && scope?.parentElement; i += 1) {
                      scope = scope.parentElement;
                      const scopedText = normalize([
                        scope?.getAttribute?.("aria-label") || "",
                        scope?.getAttribute?.("aria-description") || "",
                        scope?.textContent || "",
                      ].join(" ")).toLowerCase();
                      if (scopedText && scopedText.length > contextText.length) {
                        contextText = scopedText;
                      }
                    }

                    const tokenMatch = !targetToken || contextText.includes(targetToken);
                    let score = 0;
                    if (tokenMatch) score += 90;
                    if (control.hasAttribute("flt-tappable")) score += 20;
                    if (control.getAttribute("role") === "button") score += 18;
                    if (control.hasAttribute("tabindex")) score += 8;
                    if (contextText.includes("available")) score += 18;
                    if (baseText.includes("download file")) score += 12;
                    const rect = control.getBoundingClientRect();
                    if (rect.width >= 80 && rect.width <= 260) score += 7;
                    if (rect.height >= 24 && rect.height <= 56) score += 7;
                    if (!best || score > best.score) {
                      best = {
                        node: control,
                        score,
                        checked,
                        text: contextText.slice(0, 180),
                        x: Number(rect.x || 0) + (Number(rect.width || 0) / 2),
                        y: Number(rect.y || 0) + (Number(rect.height || 0) / 2),
                        w: Number(rect.width || 0),
                        h: Number(rect.height || 0),
                        tokenMatch,
                      };
                    }
                  }

                  if (!best) return { clicked: false, checked, reason: "no-download-file-candidate" };
                  if (targetToken && !best.tokenMatch) {
                    return { clicked: false, checked, reason: "token-mismatch", text: best.text };
                  }

                  const el = best.node;
                  const opts = { bubbles: true, cancelable: true, composed: true, view: window };
                  try { el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }); } catch (_) {}
                  try { el.focus?.(); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerover", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerenter", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("click", opts)); } catch (_) {}
                  try { el.click?.(); } catch (_) {}
                  return {
                    clicked: true,
                    checked: Number(best.checked || 0),
                    text: String(best.text || ""),
                    score: Number(best.score || 0),
                    x: Number(best.x || 0),
                    y: Number(best.y || 0),
                    w: Number(best.w || 0),
                    h: Number(best.h || 0),
                  };
                }
                """,
                {"tokenNumber": token},
            )
        except Exception:
            result = None

        if not isinstance(result, dict) or not bool(result.get("clicked")):
            if session:
                reason = str((result or {}).get("reason") or "not-matched")
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Token-scoped Download File selector skipped ({reason}).",
                    page=page,
                )
            return False

        if session:
            checked = int(result.get("checked") or 0)
            text = str(result.get("text") or "").strip()
            self._push_session_event(
                session,
                state="selector_probe",
                message=f"Selector matched [Download File button]: token-scoped semantics dispatch (checked={checked}, context='{text}').",
                page=page,
            )
        try:
            x = float(result.get("x") or 0.0)
            y = float(result.get("y") or 0.0)
            if x > 0 and y > 0:
                await self._show_action_marker(
                    page=page,
                    label="download-file-dom",
                    kind="click",
                    point=(x, y),
                )
                await page.mouse.move(x, y)
                await page.mouse.click(x, y, delay=18)
        except Exception:
            pass
        return True

    async def _evaluate_login_outcome(self, page: Any, *, fast_mode: bool = False) -> dict[str, Any]:
        domcontentloaded_timeout_ms = 2200 if fast_mode else 10000
        networkidle_timeout_ms = 500 if fast_mode else 6000
        try:
            await page.wait_for_load_state("domcontentloaded", timeout=domcontentloaded_timeout_ms)
        except Exception:
            pass
        try:
            await page.wait_for_load_state("networkidle", timeout=networkidle_timeout_ms)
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

        if any(pattern in body_text for pattern in EXISTING_SESSION_PROMPT_PATTERNS):
            return {
                "success": False,
                "state": "session_continue_required",
                "message": "TRACES requested confirmation to continue an existing login session.",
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

    async def _resolve_existing_session_continue_prompt(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        body_text = (await self._safe_body_text(page)).lower()
        if not any(pattern in body_text for pattern in EXISTING_SESSION_PROMPT_PATTERNS):
            return False

        clicked = await self._click_first(
            page,
            [
                page.locator("flt-semantics[role='button']:has-text('Continue')"),
                page.locator("flt-semantics[role='button']:has-text('Proceed')"),
                page.locator("flt-semantics[role='button']:has-text('Yes')"),
                page.locator("flt-semantics[role='button']:has-text('OK')"),
                page.get_by_role("button", name=re.compile(r"\bcontinue(?:\s+to\s+login)?\b", re.IGNORECASE)),
                page.get_by_role("button", name=re.compile(r"\b(proceed|yes|ok)\b", re.IGNORECASE)),
                page.locator("button:has-text('Continue')"),
                page.locator("button:has-text('Proceed')"),
                page.locator("button:has-text('Yes')"),
                page.locator("button:has-text('OK')"),
                page.locator("[role='button']:has-text('Continue')"),
                page.locator("[role='button']:has-text('Proceed')"),
                page.locator("a:has-text('Continue')"),
            ],
            action_name="existing session continue prompt",
            required=False,
        )
        if clicked and session:
            self._push_session_event(
                session,
                state="selector_probe",
                message="Detected existing-session prompt and clicked Continue in TRACES.",
                page=page,
            )
        return bool(clicked)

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
            return await page.locator("body").inner_text(timeout=1200)
        except Exception:
            return ""

    async def _attempt_traces_logout_before_close(
        self,
        *,
        page: Any,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        current_url = ""
        try:
            current_url = str(page.url or "").lower()
        except Exception:
            current_url = ""
        body_text = (await self._safe_body_text(page)).lower()
        if not self._is_authenticated(current_url=current_url, body_text=body_text):
            return False

        if session:
            self._push_session_event(
                session,
                state="stopping",
                message="Attempting TRACES logout before closing browser session.",
                page=page,
            )

        async def click_logout_button() -> bool:
            clicked_exact = await self._click_by_exact_selector(
                page=page,
                selector=TRACES_LOGOUT_BUTTON_SELECTOR,
                timeout_ms=1200,
                session=session,
                action_name="Portal logout button",
                allow_aria_disabled=False,
            )
            if clicked_exact:
                return True
            return await self._click_first(
                page,
                [
                    page.locator(TRACES_LOGOUT_BUTTON_SELECTOR),
                    page.get_by_role("button", name=re.compile(r"(logout|log\s*out|sign\s*out)", re.IGNORECASE)),
                    page.get_by_role("menuitem", name=re.compile(r"(logout|log\s*out|sign\s*out)", re.IGNORECASE)),
                    page.get_by_role("link", name=re.compile(r"(logout|log\s*out|sign\s*out)", re.IGNORECASE)),
                    page.locator("button:has-text('Logout')"),
                    page.locator("a:has-text('Logout')"),
                    page.locator("[role='button']:has-text('Logout')"),
                    page.locator("flt-semantics:has-text('Logout')"),
                ],
                action_name="Portal logout button",
                required=False,
            )

        clicked = await click_logout_button()
        if not clicked:
            menu_opened = await self._click_first(
                page,
                [
                    page.locator(TRACES_ACCOUNT_MENU_SELECTOR),
                    page.get_by_role("button", name=re.compile(r"(profile|account|welcome)", re.IGNORECASE)),
                    page.locator("button:has-text('Profile')"),
                    page.locator("button:has-text('Account')"),
                    page.locator("[role='button']:has-text('Profile')"),
                ],
                action_name="Portal account menu",
                required=False,
            )
            if menu_opened:
                try:
                    await page.wait_for_timeout(220)
                except Exception:
                    pass
            clicked = await click_logout_button()

        if not clicked:
            if session:
                self._push_session_event(
                    session,
                    state="stopping",
                    message="No visible Logout control detected. Closing browser session directly.",
                    page=page,
                )
            return False

        try:
            await page.wait_for_timeout(420)
        except Exception:
            pass

        _ = await self._click_first(
            page,
            [
                page.get_by_role("button", name=re.compile(r"^(yes|ok|confirm|continue)$", re.IGNORECASE)),
                page.locator("flt-semantics[role='button']:has-text('Yes')"),
                page.locator("flt-semantics[role='button']:has-text('OK')"),
                page.locator("button:has-text('Yes')"),
                page.locator("button:has-text('OK')"),
            ],
            action_name="Portal logout confirm",
            required=False,
        )
        try:
            await page.wait_for_timeout(520)
        except Exception:
            pass

        if session:
            self._push_session_event(
                session,
                state="stopping",
                message="Logout clicked successfully. Closing browser session.",
                page=page,
            )
        return True

    async def _fill_by_exact_selector(
        self,
        *,
        page: Any,
        selector: str,
        value: str,
        field_name: str,
        timeout_ms: int = 2200,
        session: TracesBrowserSession | None = None,
    ) -> bool:
        clean_selector = str(selector or "").strip()
        if not clean_selector:
            return False
        desired = str(value or "")
        if desired == "":
            return False

        if session:
            self._push_session_event(
                session,
                state="selector_probe",
                message=f"Checking selector [{field_name}]: {clean_selector}",
                page=page,
            )

        locator = page.locator(clean_selector)
        try:
            total = int(await locator.count())
        except Exception:
            total = 0
        if total < 1:
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Selector failed [{field_name}]: {clean_selector}",
                    page=page,
                )
            return False

        max_scan = min(max(0, total), 10)
        for idx in range(max_scan):
            try:
                candidate = locator.nth(idx)
                visible = False
                try:
                    visible = bool(await candidate.is_visible())
                except Exception:
                    visible = False
                if not visible:
                    continue
                try:
                    await candidate.click(timeout=900)
                except Exception:
                    try:
                        await candidate.click(timeout=900, force=True)
                    except Exception:
                        pass
                if await self._write_value(candidate, desired):
                    if session:
                        self._push_session_event(
                            session,
                            state="selector_probe",
                            message=f"Selector matched [{field_name}]: {clean_selector} (candidate {idx + 1})",
                            page=page,
                        )
                    return True
            except Exception:
                continue

        # If visible-first scan did not work, probe first attached candidates too.
        for idx in range(max_scan):
            try:
                candidate = locator.nth(idx)
                if await self._write_value(candidate, desired):
                    if session:
                        self._push_session_event(
                            session,
                            state="selector_probe",
                            message=f"Selector matched [{field_name}]: {clean_selector} (attached candidate {idx + 1})",
                            page=page,
                        )
                    return True
            except Exception:
                continue

        # Final fallback: JS query across document + open shadow roots.
        filled_from_dom = await self._fill_selector_via_dom_scan(page=page, selector=clean_selector, value=desired)
        if session:
            self._push_session_event(
                session,
                state="selector_probe",
                message=(
                    f"Selector matched [{field_name}]: {clean_selector} (DOM scan fallback)"
                    if filled_from_dom
                    else f"Selector failed [{field_name}]: {clean_selector}"
                ),
                page=page,
            )
        return filled_from_dom

    async def _fill_selector_via_dom_scan(
        self,
        *,
        page: Any,
        selector: str,
        value: str,
    ) -> bool:
        clean_selector = str(selector or "").strip()
        if not clean_selector:
            return False
        desired = str(value or "")
        if desired == "":
            return False

        try:
            result = await page.evaluate(
                """
                ({ selector, value }) => {
                  const roots = [];
                  const seen = new Set();
                  const stack = [];
                  if (document) {
                    roots.push(document);
                    if (document.documentElement) stack.push(document.documentElement);
                  }
                  while (stack.length) {
                    const node = stack.pop();
                    if (!node || seen.has(node)) continue;
                    seen.add(node);

                    const children = node.children ? Array.from(node.children) : [];
                    for (const child of children) stack.push(child);

                    const shadowRoot = node.shadowRoot || null;
                    if (shadowRoot && !seen.has(shadowRoot)) {
                      roots.push(shadowRoot);
                      const shadowChildren = shadowRoot.children ? Array.from(shadowRoot.children) : [];
                      for (const child of shadowChildren) stack.push(child);
                    }
                  }

                  const isVisible = (node) => {
                    if (!(node instanceof Element)) return false;
                    const style = window.getComputedStyle(node);
                    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
                    const rect = node.getBoundingClientRect();
                    return Boolean(rect && rect.width > 1 && rect.height > 1);
                  };

                  const matches = [];
                  for (const root of roots) {
                    let nodes = [];
                    try {
                      nodes = Array.from(root.querySelectorAll(selector));
                    } catch (_) {
                      nodes = [];
                    }
                    for (const node of nodes) matches.push(node);
                  }

                  if (!matches.length) return { filled: false };

                  const unique = [];
                  const uniqSeen = new Set();
                  for (const node of matches) {
                    if (uniqSeen.has(node)) continue;
                    uniqSeen.add(node);
                    unique.push(node);
                  }

                  const ranked = unique
                    .map((node) => {
                      const rect = node.getBoundingClientRect();
                      const visible = isVisible(node);
                      const aria = String(node.getAttribute?.("aria-label") || "").toLowerCase();
                      const type = String(node.getAttribute?.("type") || "").toLowerCase();
                      let score = visible ? 80 : 0;
                      if (aria.includes("user id")) score += 10;
                      if (aria.includes("tan")) score += 10;
                      if (aria.includes("password")) score += 10;
                      if (aria.includes("verification")) score += 10;
                      if (type === "password") score += 8;
                      return {
                        node,
                        score,
                        x: Number(rect.x || 0),
                        y: Number(rect.y || 0),
                        w: Number(rect.width || 0),
                        h: Number(rect.height || 0),
                      };
                    })
                    .sort((a, b) => b.score - a.score);

                  const write = (node, v) => {
                    if (!node) return false;
                    const direct = (
                      node instanceof HTMLInputElement ||
                      node instanceof HTMLTextAreaElement
                    ) ? node : null;
                    const nested = (!direct && node && node.querySelector)
                      ? node.querySelector("input, textarea, [contenteditable='true']")
                      : null;
                    const target = direct || nested;
                    if (!target) return false;
                    try { target.focus?.(); } catch (_) {}
                    try { target.click?.(); } catch (_) {}

                    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
                      target.value = "";
                      target.dispatchEvent(new Event("input", { bubbles: true }));
                      target.value = String(v ?? "");
                      target.dispatchEvent(new Event("input", { bubbles: true }));
                      target.dispatchEvent(new Event("change", { bubbles: true }));
                      return String(target.value ?? "").trim() === String(v ?? "").trim();
                    }
                    if (target.isContentEditable) {
                      target.textContent = String(v ?? "");
                      target.dispatchEvent(new Event("input", { bubbles: true }));
                      target.dispatchEvent(new Event("change", { bubbles: true }));
                      return String(target.textContent ?? "").trim() === String(v ?? "").trim();
                    }
                    return false;
                  };

                  for (const candidate of ranked) {
                    if (write(candidate.node, value)) {
                      return {
                        filled: true,
                        x: candidate.x + (candidate.w / 2),
                        y: candidate.y + (candidate.h / 2),
                      };
                    }
                  }
                  return { filled: false };
                }
                """,
                {"selector": clean_selector, "value": desired},
            )
        except Exception:
            return False

        if not isinstance(result, dict) or not bool(result.get("filled")):
            return False
        try:
            x = float(result.get("x") or 0.0)
            y = float(result.get("y") or 0.0)
            if x > 0 and y > 0:
                await self._show_action_marker(
                    page=page,
                    label="fill-dom",
                    kind="fill",
                    point=(x, y),
                )
        except Exception:
            pass
        return True

    async def _click_by_exact_selector(
        self,
        *,
        page: Any,
        selector: str,
        timeout_ms: int = 2200,
        session: TracesBrowserSession | None = None,
        action_name: str = "control",
        allow_aria_disabled: bool = False,
    ) -> bool:
        clean_selector = str(selector or "").strip()
        if not clean_selector:
            return False
        is_login_action = "login" in str(action_name or "").lower()
        if session:
            self._push_session_event(
                session,
                state="selector_probe",
                message=f"Checking selector [{action_name}]: {clean_selector}",
                page=page,
            )
        locator = page.locator(clean_selector)
        try:
            total = int(await locator.count())
        except Exception:
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Selector failed [{action_name}]: {clean_selector}",
                    page=page,
                )
            return False
        if total < 1:
            if session:
                self._push_session_event(
                    session,
                    state="selector_probe",
                    message=f"Selector failed [{action_name}]: {clean_selector}",
                    page=page,
                )
            return False

        max_scan = min(total, 8)
        for idx in range(max_scan):
            try:
                candidate = locator.nth(idx)
                visible = await candidate.is_visible()
                if not visible:
                    continue
                await self._show_action_marker(
                    page=page,
                    label=f"check:{action_name}"[:70],
                    kind="check",
                    locator=candidate,
                )
                aria_disabled = str(await candidate.get_attribute("aria-disabled") or "").strip().lower()
                if aria_disabled == "true" and allow_aria_disabled and is_login_action:
                    for _ in range(4):
                        await page.wait_for_timeout(130)
                        aria_disabled = str(await candidate.get_attribute("aria-disabled") or "").strip().lower()
                        if aria_disabled != "true":
                            break
                if aria_disabled == "true" and not allow_aria_disabled:
                    continue
                try:
                    await candidate.click(timeout=1200)
                    if is_login_action:
                        await self._reinforce_login_candidate_activation(page=page, candidate=candidate)
                    if session:
                        self._push_session_event(
                            session,
                            state="selector_probe",
                            message=f"Selector matched [{action_name}]: {clean_selector} (candidate {idx + 1})",
                            page=page,
                        )
                    return True
                except Exception:
                    try:
                        await candidate.click(timeout=1200, force=True)
                        if is_login_action:
                            await self._reinforce_login_candidate_activation(page=page, candidate=candidate)
                        if session:
                            self._push_session_event(
                                session,
                                state="selector_probe",
                                message=f"Selector matched [{action_name}]: {clean_selector} (force candidate {idx + 1})",
                                page=page,
                            )
                        return True
                    except Exception:
                        pass
                try:
                    clicked_via_js = await candidate.evaluate(
                        """
                        (el, allowDisabled) => {
                          if (!el) return false;
                          const disabled = String(el.getAttribute?.("aria-disabled") || "").toLowerCase() === "true";
                          if (disabled && !allowDisabled) return false;
                          el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
                          el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
                          el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
                          try { el.click?.(); } catch (_) {}
                          return true;
                        }
                        """,
                        allow_aria_disabled,
                    )
                    if bool(clicked_via_js):
                        if is_login_action:
                            await self._reinforce_login_candidate_activation(page=page, candidate=candidate)
                        if session:
                            self._push_session_event(
                                session,
                                state="selector_probe",
                                message=f"Selector matched [{action_name}]: {clean_selector} (JS dispatch {idx + 1})",
                                page=page,
                            )
                        return True
                except Exception:
                    pass
            except Exception:
                continue

        # Final fallback: click center of first visible enabled candidate by coordinates.
        for idx in range(max_scan):
            try:
                candidate = locator.nth(idx)
                if not await candidate.is_visible():
                    continue
                await self._show_action_marker(
                    page=page,
                    label=f"check:{action_name}"[:70],
                    kind="check",
                    locator=candidate,
                )
                aria_disabled = str(await candidate.get_attribute("aria-disabled") or "").strip().lower()
                if aria_disabled == "true" and not allow_aria_disabled:
                    continue
                box = await candidate.bounding_box()
                if not box:
                    continue
                x = float(box.get("x") or 0.0) + (float(box.get("width") or 0.0) / 2.0)
                y = float(box.get("y") or 0.0) + (float(box.get("height") or 0.0) / 2.0)
                if x <= 0 or y <= 0:
                    continue
                await page.mouse.click(x, y, delay=10)
                if is_login_action:
                    try:
                        await page.keyboard.press("Enter")
                    except Exception:
                        pass
                if session:
                    self._push_session_event(
                        session,
                        state="selector_probe",
                        message=f"Selector matched [{action_name}]: {clean_selector} (coordinate fallback {idx + 1})",
                        page=page,
                    )
                return True
            except Exception:
                continue
        if session:
            self._push_session_event(
                session,
                state="selector_probe",
                message=f"Selector failed [{action_name}]: {clean_selector}",
                page=page,
            )
        return False

    async def _reinforce_login_candidate_activation(self, *, page: Any, candidate: Any) -> None:
        try:
            await candidate.focus(timeout=400)
        except Exception:
            pass
        try:
            await candidate.evaluate(
                """
                (el) => {
                  if (!el) return;
                  const opts = {
                    bubbles: true,
                    cancelable: true,
                    composed: true,
                    view: window,
                    button: 0,
                    buttons: 1,
                    pointerId: 1,
                    pointerType: "mouse",
                    isPrimary: true,
                  };
                  try { el.dispatchEvent(new PointerEvent("pointerover", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerenter", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerdown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch (_) {}
                  try { el.dispatchEvent(new PointerEvent("pointerup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch (_) {}
                  try { el.dispatchEvent(new MouseEvent("click", opts)); } catch (_) {}
                  try { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); } catch (_) {}
                  try { el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true })); } catch (_) {}
                  try { el.click?.(); } catch (_) {}
                }
                """
            )
        except Exception:
            pass
        try:
            box = await candidate.bounding_box()
        except Exception:
            box = None
        if box:
            try:
                x = float(box.get("x") or 0.0) + (float(box.get("width") or 0.0) / 2.0)
                y = float(box.get("y") or 0.0) + (float(box.get("height") or 0.0) / 2.0)
                if x > 0 and y > 0:
                    await self._show_action_marker(
                        page=page,
                        label="login-reinforce",
                        kind="click",
                        point=(x, y),
                    )
                    await page.mouse.move(x, y)
                    await page.mouse.down()
                    await page.wait_for_timeout(18)
                    await page.mouse.up()
                    await page.mouse.click(x, y, delay=22)
                    await page.wait_for_timeout(28)
                    await page.mouse.click(x, y, delay=22)
            except Exception:
                pass
        try:
            await page.keyboard.press("Enter")
        except Exception:
            pass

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
                await self._show_action_marker(
                    page=page,
                    label="probe-near-label",
                    kind="check",
                    point=(x, y),
                )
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

        base_x_raw = float(focus_point[0] if focus_point else 0.0)
        base_y_raw = float(focus_point[1] if focus_point else 0.0)

        viewport_width = FIXED_FOCUS_BASE_VIEWPORT_WIDTH
        viewport_height = FIXED_FOCUS_BASE_VIEWPORT_HEIGHT
        try:
            viewport = getattr(page, "viewport_size", None)
        except Exception:
            viewport = None
        if isinstance(viewport, dict):
            try:
                viewport_width = float(viewport.get("width") or viewport_width)
            except Exception:
                pass
            try:
                viewport_height = float(viewport.get("height") or viewport_height)
            except Exception:
                pass
        if viewport_width <= 0 or viewport_height <= 0:
            try:
                dims = await page.evaluate(
                    """
                    () => ({
                      width: Number(window.innerWidth || document.documentElement?.clientWidth || 0),
                      height: Number(window.innerHeight || document.documentElement?.clientHeight || 0),
                    })
                    """
                )
            except Exception:
                dims = None
            if isinstance(dims, dict):
                try:
                    width_value = float(dims.get("width") or 0.0)
                    if width_value > 0:
                        viewport_width = width_value
                except Exception:
                    pass
                try:
                    height_value = float(dims.get("height") or 0.0)
                    if height_value > 0:
                        viewport_height = height_value
                except Exception:
                    pass

        scale_x = max(0.45, min(1.85, viewport_width / FIXED_FOCUS_BASE_VIEWPORT_WIDTH))
        scale_y = max(0.45, min(1.85, viewport_height / FIXED_FOCUS_BASE_VIEWPORT_HEIGHT))
        scaled_base_x = base_x_raw * scale_x
        scaled_base_y = base_y_raw * scale_y

        if session:
            self._push_session_event(
                session,
                state="coordinate_click",
                message=(
                    f"Coordinate scaling for {label}: viewport={int(viewport_width)}x{int(viewport_height)}, "
                    f"scale=({scale_x:.2f},{scale_y:.2f}), base=({int(scaled_base_x)},{int(scaled_base_y)})."
                ),
                page=page,
            )

        candidate_points: list[tuple[float, float]] = []
        seen_points: set[tuple[int, int]] = set()

        def add_point(px: float, py: float) -> None:
            x = max(2.0, float(px))
            y = max(2.0, float(py))
            key = (int(round(x)), int(round(y)))
            if key in seen_points:
                return
            seen_points.add(key)
            candidate_points.append((x, y))

        for dx, dy in FAST_CLICK_OFFSETS:
            add_point(scaled_base_x + (float(dx) * scale_x), scaled_base_y + (float(dy) * scale_y))
        for dx, dy in FAST_CLICK_OFFSETS:
            add_point(base_x_raw + float(dx), base_y_raw + float(dy))

        step_x = max(8.0, FIXED_FOCUS_PROBE_STEP_X * scale_x)
        step_y = max(6.0, FIXED_FOCUS_PROBE_STEP_Y * scale_y)
        radius_x = max(step_x, FIXED_FOCUS_PROBE_RADIUS_X * scale_x)
        radius_y = max(step_y, FIXED_FOCUS_PROBE_RADIUS_Y * scale_y)
        probe_offsets = (
            (0.0, 0.0),
            (step_x, 0.0),
            (-step_x, 0.0),
            (0.0, step_y),
            (0.0, -step_y),
            (step_x, step_y),
            (step_x, -step_y),
            (-step_x, step_y),
            (-step_x, -step_y),
            (radius_x, 0.0),
            (-radius_x, 0.0),
            (0.0, radius_y),
            (0.0, -radius_y),
        )
        for dx, dy in probe_offsets:
            add_point(scaled_base_x + dx, scaled_base_y + dy)

        for x, y in candidate_points:
            if session:
                self._push_session_event(
                    session,
                    state="coordinate_click",
                    message=f"Coordinate click for {label} at ({int(x)},{int(y)})",
                    page=page,
                )
            try:
                await self._show_action_marker(
                    page=page,
                    label=f"coord-{label}",
                    kind="focus",
                    point=(x, y),
                )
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
        page_for_marker = None
        try:
            page_for_marker = getattr(locator, "page", None)
        except Exception:
            page_for_marker = None
        if page_for_marker is not None:
            await self._show_action_marker(
                page=page_for_marker,
                label="fill-field",
                kind="fill",
                locator=locator,
            )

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
            await self._show_action_marker(
                page=page,
                label=f"click:{action_name}",
                kind="click",
                locator=locator,
            )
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
            await self._show_action_marker(
                page=page,
                label="check-option",
                kind="check",
                locator=locator,
            )
            await locator.check(timeout=1500)
            return True
        except Exception:
            try:
                await self._show_action_marker(
                    page=page,
                    label="click-option",
                    kind="click",
                    locator=locator,
                )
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
                            page_for_marker = None
                            try:
                                page_for_marker = getattr(probe, "page", None)
                            except Exception:
                                page_for_marker = None
                            if page_for_marker is not None:
                                await self._show_action_marker(
                                    page=page_for_marker,
                                    label="visible-match",
                                    kind="check",
                                    locator=probe,
                                )
                            return probe
                    except Exception:
                        continue

            short_wait_ms = min(max(80, int(timeout_ms)), 700)
            for target in attached_targets:
                try:
                    await target.wait_for(state="visible", timeout=short_wait_ms)
                    page_for_marker = None
                    try:
                        page_for_marker = getattr(target, "page", None)
                    except Exception:
                        page_for_marker = None
                    if page_for_marker is not None:
                        await self._show_action_marker(
                            page=page_for_marker,
                            label="wait-visible",
                            kind="check",
                            locator=target,
                        )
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
            if session.playwright and session.playwright is not self._shared_playwright:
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

    def _is_captcha_autofill_failure_detail(self, detail: str) -> bool:
        text = str(detail or "").strip().lower()
        if not text:
            return False
        return (
            "unable to focus and type verification code" in text
            or "unable to locate verification code" in text
            or "verification code field" in text
        )

    def _is_password_autofill_failure_detail(self, detail: str) -> bool:
        text = str(detail or "").strip().lower()
        if not text:
            return False
        return (
            "unable to fill password in traces portal during manual submit flow" in text
            or "unable to focus and type password" in text
            or "password field" in text
        )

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
