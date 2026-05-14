from __future__ import annotations

import base64
import logging
import os
from datetime import datetime
from dataclasses import dataclass
from typing import Any

from app.connectors.traces.session_store import session_store
from app.connectors.traces.traces_types import TracesFetchInput, TracesLoginInput

TRACES_URL = "https://traces.tdscpc.gov.in/"
logger = logging.getLogger(__name__)


@dataclass
class TracesScrapeResult:
    status: str
    message: str
    payload: dict[str, Any] | None = None
    manual_action_required: bool = False


class TracesScraper:
    """
    Safety-first scraper wrapper.
    We explicitly do not bypass CAPTCHA/OTP/2FA and return manual action status.
    """

    def _fill_first(self, page: Any, selectors: list[str], value: str) -> bool:
        for selector in selectors:
            try:
                node = page.locator(selector).first
                if node.count() > 0 and node.is_visible():
                    node.fill(value)
                    return True
            except Exception:
                continue
        return False

    def _click_first(self, page: Any, selectors: list[str]) -> bool:
        for selector in selectors:
            try:
                node = page.locator(selector).first
                if node.count() > 0 and node.is_visible():
                    node.click(timeout=3000)
                    return True
            except Exception:
                continue
        return False

    def _select_login_tab(self, page: Any, login_type: str) -> None:
        # PAN maps to Taxpayer-style login; TAN maps to Deductor.
        target = "Taxpayer" if login_type.upper() == "PAN" else "Deductor"
        logger.info("Login tab selected: %s", login_type.upper())
        selectors = [
            f"role=tab[name='{target}']",
            f"text='{target}'",
            f"button:has-text('{target}')",
            f"a:has-text('{target}')",
            f"li:has-text('{target}')",
        ]
        self._click_first(page, selectors)
        page.wait_for_timeout(500)

    def _attach_page_guards(self, context: Any, page: Any) -> None:
        def _close_unexpected_popup(popup: Any) -> None:
            try:
                url = (popup.url or "").lower()
                if "traces.tdscpc.gov.in" not in url:
                    logger.warning("Closing unexpected popup page: %s", popup.url)
                    popup.close()
            except Exception:
                pass

        def _dismiss_dialog(dialog: Any) -> None:
            try:
                logger.info("Dismissing browser dialog: %s", dialog.message)
                dialog.dismiss()
            except Exception:
                pass

        try:
            context.on("page", _close_unexpected_popup)
        except Exception:
            pass
        try:
            page.on("dialog", _dismiss_dialog)
        except Exception:
            pass

    def _capture_locator_image(self, locator: Any) -> str | None:
        try:
            if locator.count() == 0 or not locator.is_visible():
                return None
            box = locator.bounding_box()
            if not box:
                return None
            width = box.get("width", 0)
            height = box.get("height", 0)
            if width < 40 or height < 20:
                return None
            image_bytes = locator.screenshot(type="png")
            encoded = base64.b64encode(image_bytes).decode("utf-8")
            return f"data:image/png;base64,{encoded}"
        except Exception:
            return None

    def _capture_captcha_clip_near_input(self, page: Any) -> str | None:
        input_selectors = [
            "input[placeholder*='Verification Code']",
            "input[placeholder*='CAPTCHA']",
            "input[name*='captcha']",
            "input[id*='captcha']",
        ]
        for selector in input_selectors:
            try:
                node = page.locator(selector).first
                if node.count() == 0 or not node.is_visible():
                    continue
                box = node.bounding_box()
                if not box:
                    continue
                # Capture a region above/around the verification input where captcha image usually exists.
                viewport = page.viewport_size or {"width": 1366, "height": 768}
                x = max(0.0, float(box.get("x", 0.0) - 30.0))
                y = max(0.0, float(box.get("y", 0.0) - 110.0))
                width = float(max(240.0, min(520.0, float(box.get("width", 260.0) + 180.0))))
                height = 110.0
                if x + width > float(viewport.get("width", 1366)):
                    width = max(120.0, float(viewport.get("width", 1366)) - x - 2.0)
                if y + height > float(viewport.get("height", 768)):
                    height = max(80.0, float(viewport.get("height", 768)) - y - 2.0)
                image_bytes = page.screenshot(
                    clip={
                        "x": x,
                        "y": y,
                        "width": width,
                        "height": height,
                    },
                    type="png",
                )
                encoded = base64.b64encode(image_bytes).decode("utf-8")
                image = f"data:image/png;base64,{encoded}"
                logger.info("CAPTCHA captured via clip near verification input, length=%s", len(image))
                return image
            except Exception:
                continue
        return None

    def _screenshot_captcha(self, page: Any) -> str | None:
        logger.info("CAPTCHA capture started")
        # Strategy 1: nearest image around verification code area.
        proximity_selectors = [
            "xpath=//*[contains(translate(text(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'verification code')]/following::img[1]",
            "xpath=//*[contains(translate(text(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'verification code')]/following::canvas[1]",
            "xpath=//*[contains(translate(text(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'captcha')]/following::img[1]",
            "xpath=//*[contains(translate(text(),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'captcha')]/following::canvas[1]",
        ]
        for selector in proximity_selectors:
            try:
                node = page.locator(selector).first
                image = self._capture_locator_image(node)
                if image:
                    logger.info("CAPTCHA captured via proximity selector: %s", selector)
                    logger.info("CAPTCHA image length: %s", len(image))
                    return image
            except Exception:
                continue

        selectors = [
            "img[src*='captcha']",
            "img[id*='captcha']",
            "img[name*='captcha']",
            "img[alt*='captcha' i]",
            "img#captchaImg",
            "img#captcha",
            ".captcha img",
            ".verification img",
            "canvas[id*='captcha']",
            "canvas[name*='captcha']",
            "canvas",
        ]
        for selector in selectors:
            try:
                node = page.locator(selector).first
                image = self._capture_locator_image(node)
                if image:
                    logger.info("CAPTCHA selector found: %s", selector)
                    logger.info("CAPTCHA image length: %s", len(image))
                    return image
            except Exception:
                continue

        clip_image = self._capture_captcha_clip_near_input(page)
        if clip_image:
            return clip_image

        form_selectors = ["form", "#loginForm", ".login", ".login-box", ".card"]
        for selector in form_selectors:
            try:
                node = page.locator(selector).first
                if node.count() > 0:
                    logger.info("CAPTCHA fallback via form selector: %s", selector)
                    image_bytes = node.screenshot(type="png")
                    encoded = base64.b64encode(image_bytes).decode("utf-8")
                    image = f"data:image/png;base64,{encoded}"
                    logger.info("CAPTCHA fallback image length: %s", len(image))
                    return image
            except Exception:
                continue

        # Final non-fullpage fallback: clip likely login-card area so image remains readable.
        try:
            viewport = page.viewport_size or {"width": 1366, "height": 768}
            vw = float(viewport.get("width", 1366))
            vh = float(viewport.get("height", 768))
            if vw <= 900:
                clip = {
                    "x": 20.0,
                    "y": max(60.0, vh * 0.20),
                    "width": max(260.0, vw - 40.0),
                    "height": max(260.0, min(vh * 0.65, vh - 80.0)),
                }
            else:
                clip = {
                    "x": max(40.0, vw * 0.10),
                    "y": max(60.0, vh * 0.18),
                    "width": max(320.0, min(vw * 0.42, 720.0)),
                    "height": max(280.0, min(vh * 0.62, 620.0)),
                }
            if clip["x"] + clip["width"] > vw:
                clip["width"] = max(120.0, vw - clip["x"] - 2.0)
            if clip["y"] + clip["height"] > vh:
                clip["height"] = max(120.0, vh - clip["y"] - 2.0)
            image_bytes = page.screenshot(clip=clip, type="png")
            encoded = base64.b64encode(image_bytes).decode("utf-8")
            image = f"data:image/png;base64,{encoded}"
            logger.info("CAPTCHA fallback via viewport clip, length=%s", len(image))
            return image
        except Exception:
            logger.exception("Viewport clip fallback failed")

        logger.error("Unable to capture TRACES CAPTCHA image")
        return None

    def start_login(self, *, client_id: int, login_input: TracesLoginInput) -> TracesScrapeResult:
        try:
            from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
            from playwright.sync_api import sync_playwright
        except Exception:
            return TracesScrapeResult(
                status="FAILED",
                message="Playwright is not installed on this backend. Install dependencies and run playwright install.",
            )

        if not login_input.password:
            return TracesScrapeResult(status="FAILED", message="Password is required.")
        if login_input.login_type == "PAN" and not login_input.pan:
            return TracesScrapeResult(status="FAILED", message="PAN and password are required.")
        if login_input.login_type == "TAN" and not login_input.tan:
            return TracesScrapeResult(status="FAILED", message="TAN and password are required.")

        try:
            traces_headless = (os.getenv("TRACES_HEADLESS") or "true").strip().lower()
            headless = traces_headless not in {"0", "false", "no"}
            p = sync_playwright().start()
            browser = p.chromium.launch(
                headless=headless,
                args=[
                    "--disable-popup-blocking",
                    "--disable-notifications",
                    "--no-first-run",
                    "--no-default-browser-check",
                    "--disable-features=Translate",
                ],
            )
            context = browser.new_context(
                user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"
            )
            page = context.new_page()
            self._attach_page_guards(context, page)
            logger.info("TRACES start-login called")
            logger.info("TRACES page loading for clientId=%s loginType=%s headless=%s", client_id, login_input.login_type, headless)
            page.goto(TRACES_URL, wait_until="domcontentloaded", timeout=60000)
            try:
                page.wait_for_load_state("networkidle", timeout=15000)
            except Exception:
                logger.info("TRACES networkidle timeout reached, continuing with current DOM")
            page.wait_for_timeout(3000)
            try:
                page.wait_for_selector("img", timeout=10000)
            except Exception:
                logger.info("TRACES image selector wait timed out, continuing with fallback capture")
            logger.info("TRACES page loaded")
            self._select_login_tab(page, login_input.login_type)

            identifier = (login_input.username or login_input.pan or login_input.tan or "").strip()
            user_filled = self._fill_first(
                page,
                [
                    "input[placeholder*='Enter PAN']",
                    "input[placeholder*='Enter TAN']",
                    "input[placeholder*='User ID']",
                    "input[name*='userId']",
                    "input[id*='userId']",
                    "input[name='pan']",
                    "input[id*='pan']",
                    "input[name='tan']",
                    "input[id*='tan']",
                ],
                identifier,
            )
            password_filled = self._fill_first(
                page,
                [
                    "input[placeholder*='Enter Password']",
                    "input[type='password']",
                    "input[name='password']",
                    "input[id*='password']",
                ],
                login_input.password,
            )
            logger.info("TRACES login form found user=%s password=%s", user_filled, password_filled)

            session = session_store.create(
                browser=browser,
                playwright=p,
                context=context,
                page=page,
                client_id=client_id,
                login_type=login_input.login_type,
                identifier=identifier,
                username=login_input.username,
                password=login_input.password,
            )
            logger.info("Session created: %s", session.session_id)

            captcha_image = self._screenshot_captcha(page)
            if captcha_image:
                return TracesScrapeResult(
                    status="CAPTCHA_REQUIRED",
                    message="Enter the TRACES CAPTCHA to continue.",
                    manual_action_required=True,
                    payload={"sessionId": session.session_id, "captchaImage": captcha_image},
                )
            return TracesScrapeResult(
                status="CAPTCHA_REQUIRED",
                message="TRACES requires CAPTCHA verification. CAPTCHA image could not be captured, please refresh CAPTCHA.",
                manual_action_required=True,
                payload={"sessionId": session.session_id},
            )
        except PlaywrightTimeoutError:
            logger.exception("TRACES start_login timeout")
            return TracesScrapeResult(status="FAILED", message="TRACES is currently unavailable. Please try later.")
        except Exception:
            logger.exception("TRACES start_login failed unexpectedly")
            return TracesScrapeResult(status="FAILED", message="TRACES is currently unavailable. Please try later.")

    def _try_login_submit(self, page: Any) -> None:
        for selector in [
            "button:has-text('Login')",
            "button[type='submit']",
            "input[type='submit']",
            "button:has-text('Sign In')",
        ]:
            try:
                node = page.locator(selector).first
                if node.count() > 0 and node.is_visible():
                    node.click(timeout=3000)
                    page.wait_for_timeout(1800)
                    return
            except Exception:
                continue

    def _is_authenticated(self, page: Any) -> bool:
        checks = [
            "text=Logout",
            "text=Log Out",
            "a[href*='logout']",
            "text=Dashboard",
            "text=Welcome",
        ]
        for selector in checks:
            try:
                if page.locator(selector).first.count() > 0:
                    return True
            except Exception:
                continue
        # If verification code/login widgets disappeared, assume post-login page.
        try:
            has_captcha_input = page.locator("input[placeholder*='Verification Code']").first.count() > 0
            has_login_button = page.locator("button:has-text('Login')").first.count() > 0
            if not has_captcha_input and not has_login_button:
                return True
        except Exception:
            pass
        return False

    def submit_captcha(self, *, session_id: str, captcha: str) -> TracesScrapeResult:
        session = session_store.get(session_id)
        if not session:
            return TracesScrapeResult(status="SESSION_EXPIRED", message="Session expired. Please authenticate again.")

        page = session.page
        # Re-fill identifier/password to avoid portal-side field reset before submit.
        identifier = (session.username or session.identifier or "").strip()
        if identifier:
            self._fill_first(
                page,
                [
                    "input[placeholder*='Enter PAN']",
                    "input[placeholder*='Enter TAN']",
                    "input[placeholder*='User ID']",
                    "input[name*='userId']",
                    "input[id*='userId']",
                    "input[name='pan']",
                    "input[id*='pan']",
                    "input[name='tan']",
                    "input[id*='tan']",
                ],
                identifier,
            )
        if session.password:
            self._fill_first(
                page,
                [
                    "input[placeholder*='Enter Password']",
                    "input[type='password']",
                    "input[name='password']",
                    "input[id*='password']",
                ],
                session.password,
            )
        self._fill_first(
            page,
            [
                "input[placeholder*='Verification Code']",
                "input[placeholder*='CAPTCHA']",
                "input[name='captcha']",
                "input[id*='captcha']",
                "input[name*='verification']",
                "input[id*='verification']",
            ],
            captcha,
        )
        self._try_login_submit(page)
        try:
            page.wait_for_load_state("networkidle", timeout=8000)
        except Exception:
            pass
        page.wait_for_timeout(1200)

        if self._is_authenticated(page):
            logger.info("TRACES captcha submit authenticated for sessionId=%s", session_id)
            return TracesScrapeResult(status="AUTHENTICATED", message="TRACES authenticated successfully.")

        captcha_image = self._screenshot_captcha(page)
        return TracesScrapeResult(
            status="CAPTCHA_REQUIRED",
            message="Invalid CAPTCHA. Please try again.",
            manual_action_required=True,
            payload={"captchaImage": captcha_image} if captcha_image else {},
        )

    def refresh_captcha(self, *, session_id: str) -> TracesScrapeResult:
        session = session_store.get(session_id)
        if not session:
            return TracesScrapeResult(status="SESSION_EXPIRED", message="Session expired. Please restart authentication.")

        page = session.page
        # Try common refresh affordances on TRACES-like login pages.
        for selector in [
            "button[aria-label*='refresh' i]",
            "button[title*='refresh' i]",
            "button:has(svg)",
            "img[alt*='refresh' i]",
            "button:has-text('Refresh')",
            "a:has-text('Refresh')",
            "[id*='refresh']",
            "[onclick*='captcha']",
        ]:
            try:
                node = page.locator(selector).first
                if node.count() > 0:
                    node.click(timeout=2500)
                    page.wait_for_timeout(1000)
                    break
            except Exception:
                continue

        captcha_image = self._screenshot_captcha(page)
        if not captcha_image:
            try:
                page.reload(wait_until="domcontentloaded", timeout=45000)
                page.wait_for_timeout(1000)
                # Re-fill cached fields after reload.
                identifier = (session.username or session.identifier or "").strip()
                if identifier:
                    self._fill_first(
                        page,
                        [
                            "input[placeholder*='Enter PAN']",
                            "input[placeholder*='Enter TAN']",
                            "input[placeholder*='User ID']",
                            "input[name*='userId']",
                            "input[id*='userId']",
                        ],
                        identifier,
                    )
                if session.password:
                    self._fill_first(page, ["input[type='password']", "input[placeholder*='Password']"], session.password)
            except Exception:
                logger.info("TRACES refresh reload fallback failed; returning current capture state")
            captcha_image = self._screenshot_captcha(page)
        return TracesScrapeResult(
            status="CAPTCHA_REQUIRED",
            message="Enter the CAPTCHA shown to continue.",
            manual_action_required=True,
            payload={"captchaImage": captcha_image} if captcha_image else {},
        )

    def fetch_data(self, fetch_input: TracesFetchInput) -> TracesScrapeResult:
        if fetch_input.login_type == "PAN" and not fetch_input.pan:
            return TracesScrapeResult(status="FAILED", message="PAN-authenticated TRACES session is required.")
        if fetch_input.login_type == "TAN" and not fetch_input.tan:
            return TracesScrapeResult(status="FAILED", message="TAN-authenticated TRACES session is required.")
        if not fetch_input.password:
            return TracesScrapeResult(status="FAILED", message="Stored TRACES credentials are incomplete.")

        # Placeholder fetch output for independent module wiring.
        payload = {
            "records": [],
            "meta": {
                "loginType": fetch_input.login_type,
                "dataType": fetch_input.data_type,
                "financialYear": fetch_input.financial_year,
                "quarter": fetch_input.quarter,
                "source": "TRACES",
                "note": "No data returned yet. Complete manual verification and fetch supported data when connector session is active.",
            },
        }
        return TracesScrapeResult(status="DATA_FETCHED", message="Fetch completed.", payload=payload)

    def fetch_data_from_session(
        self,
        *,
        session_id: str,
        data_type: str,
        financial_year: str | None,
        quarter: str | None,
    ) -> TracesScrapeResult:
        session = session_store.get(session_id)
        if not session:
            return TracesScrapeResult(status="SESSION_EXPIRED", message="Session expired. Please authenticate again.")

        page = session.page
        try:
            page.wait_for_load_state("domcontentloaded", timeout=10000)
        except Exception:
            pass

        if not self._is_authenticated(page):
            return TracesScrapeResult(
                status="FAILED",
                message="TRACES session is not authenticated. Please complete login first.",
            )

        # Generic table extractor to keep data flowing inside Edox even when TRACES page structures vary.
        extracted = page.evaluate(
            """() => {
                const out = { tables: [], records: [] };
                const tables = Array.from(document.querySelectorAll('table')).slice(0, 8);
                tables.forEach((table, tIndex) => {
                    const headerCells = Array.from(table.querySelectorAll('thead th'));
                    let headers = headerCells.map((th) => (th.textContent || '').trim()).filter(Boolean);
                    const bodyRows = Array.from(table.querySelectorAll('tbody tr'));
                    const fallbackRows = bodyRows.length ? bodyRows : Array.from(table.querySelectorAll('tr')).slice(1);
                    const rows = [];
                    fallbackRows.slice(0, 200).forEach((tr) => {
                        const cells = Array.from(tr.querySelectorAll('td,th')).map((c) => (c.textContent || '').trim());
                        if (!cells.length) return;
                        if (!headers.length) {
                            headers = cells.map((_, idx) => `col_${idx + 1}`);
                        }
                        const rowObj = {};
                        headers.forEach((h, idx) => { rowObj[h || `col_${idx + 1}`] = cells[idx] || ''; });
                        rows.push(rowObj);
                        out.records.push({ tableIndex: tIndex + 1, ...rowObj });
                    });
                    if (headers.length || rows.length) {
                        out.tables.push({ tableIndex: tIndex + 1, headers, rows });
                    }
                });
                return out;
            }"""
        )

        payload = {
            "records": extracted.get("records", []),
            "tables": extracted.get("tables", []),
            "meta": {
                "source": "TRACES",
                "currentUrl": page.url,
                "title": page.title(),
                "dataType": data_type,
                "financialYear": financial_year,
                "quarter": quarter,
                "capturedAt": datetime.utcnow().isoformat() + "Z",
            },
        }
        return TracesScrapeResult(status="DATA_FETCHED", message="TRACES data fetched from active session.", payload=payload)
