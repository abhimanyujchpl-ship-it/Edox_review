from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import shutil
import socket
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.error import URLError
from urllib.request import urlopen
from uuid import uuid4

from app.connectors.traces.session_store import session_store

TRACES_URL = "https://traces.tdscpc.gov.in/"
TRACES_FALLBACK_URLS = [
    TRACES_URL,
    "https://www.tdscpc.gov.in/app/login.xhtml",
    "https://www.tdscpc.gov.in/app/tapn/tdstcscredit.xhtml",
]
logger = logging.getLogger(__name__)


@dataclass
class TracesScrapeResult:
    status: str
    message: str
    payload: dict[str, Any] | None = None
    step: str | None = None
    details: str | None = None
    hint: str | None = None
    debug_screenshot: str | None = None
    debug: dict[str, Any] | None = None


class TracesStepError(Exception):
    def __init__(self, step: str, message: str) -> None:
        super().__init__(message)
        self.step = step


class TracesScraper:
    def _build_hint(self, step: str, error: Exception | str) -> str:
        error_text = str(error)
        if "WinError 5" in error_text or "Access is denied" in error_text:
            return "Backend could not spawn the Playwright driver. Start uvicorn from a normal PowerShell terminal in the same Python environment and rerun `python -m playwright install chromium`."
        if "spawn EPERM" in error_text or "Executable doesn't exist" in error_text:
            return "Playwright started, but Windows blocked the browser executable. Set `TRACES_BROWSER_EXECUTABLE` to Edge or Chrome if needed, then rerun the backend from a normal desktop PowerShell session."
        if step in {"launch_system_browser", "connect_browser_cdp"} or "Target page, context or browser has been closed" in error_text:
            return "The TRACES fallback browser started, but the runtime blocked its profile or IPC channel. Run uvicorn from a normal desktop PowerShell session, keep Edge or Chrome installed, and set `TRACES_BROWSER_EXECUTABLE` if needed."
        if step == "capture_captcha":
            return "TRACES loaded but CAPTCHA was not detected. Check the TRACES page, selectors, and backend debug artifacts."
        return "Check Playwright install, TRACES availability, and backend logs."

    def _build_headless(self) -> bool:
        traces_headless = (os.getenv("TRACES_HEADLESS") or "").strip().lower()
        if traces_headless in {"true", "1", "yes"}:
            return True
        if traces_headless in {"false", "0", "no"}:
            return False
        environment = (os.getenv("ENVIRONMENT") or "development").strip().lower()
        return environment != "development"

    def _build_debug_payload(self, step: str, error: Exception | str, debug_screenshot: str | None = None) -> dict[str, Any]:
        return {
            "step": step,
            "error": str(error),
            "hint": self._build_hint(step, error),
            "debugScreenshot": debug_screenshot,
        }

    def _debug_dir(self) -> Path:
        return Path(__file__).resolve().parents[3] / "debug"

    def _save_failure_artifacts(self, page: Any | None) -> str | None:
        if page is None:
            return None
        try:
            debug_dir = self._debug_dir()
            debug_dir.mkdir(parents=True, exist_ok=True)
            screenshot_path = debug_dir / "traces-session-failed.png"
            html_path = debug_dir / "traces-session-failed.html"
            try:
                page.screenshot(path=str(screenshot_path), full_page=True)
            except Exception:
                logger.exception("Could not save TRACES failure screenshot")
            try:
                html_path.write_text(page.content() or "", encoding="utf-8")
            except Exception:
                logger.exception("Could not save TRACES failure HTML")
            return "/debug/traces-session-failed.png"
        except Exception:
            logger.exception("Could not prepare TRACES debug directory")
            return None

    def _should_use_transport_fallback(self, error: Exception | str) -> bool:
        error_text = str(error)
        return os.name == "nt" and (
            "WinError 5" in error_text
            or "Access is denied" in error_text
            or "windows_utils.py" in error_text
            or "create_subprocess_exec" in error_text
        )

    def _should_use_browser_launch_fallback(self, error: Exception | str) -> bool:
        error_text = str(error)
        return os.name == "nt" and (
            "spawn EPERM" in error_text
            or "Access is denied" in error_text
            or "Executable doesn't exist" in error_text
        )

    def _patch_playwright_pipe_transport(self) -> None:
        from playwright._impl import _transport

        if getattr(_transport.PipeTransport, "_traces_windows_patch", False):
            return

        def _read_exactly_blocking(stream: Any, size: int) -> bytes:
            chunks: list[bytes] = []
            remaining = size
            while remaining > 0:
                chunk = stream.read(remaining)
                if not chunk:
                    raise EOFError(f"Expected {size} bytes from Playwright driver, but the stream closed early.")
                chunks.append(chunk)
                remaining -= len(chunk)
            return b"".join(chunks)

        async def _patched_connect(instance: Any) -> None:
            instance._stopped_future = asyncio.Future()

            try:
                env = _transport.get_driver_env()
                if getattr(sys, "frozen", False) or globals().get("__compiled__"):
                    env.setdefault("PLAYWRIGHT_BROWSERS_PATH", "0")

                startupinfo = None
                if sys.platform == "win32":
                    startupinfo = subprocess.STARTUPINFO()
                    startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                    startupinfo.wShowWindow = subprocess.SW_HIDE

                executable_path, entrypoint_path = _transport.compute_driver_executable()
                stderr_target = _transport._get_stderr_fileno()
                instance._proc = subprocess.Popen(
                    [executable_path, entrypoint_path, "run-driver"],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=stderr_target if stderr_target is not None else subprocess.DEVNULL,
                    env=env,
                    startupinfo=startupinfo,
                )
            except Exception as exc:
                instance.on_error_future.set_exception(exc)
                raise exc

            instance._output = instance._proc.stdin

        async def _patched_run(instance: Any) -> None:
            assert instance._proc.stdout
            assert instance._proc.stdin

            while not instance._stopped:
                try:
                    header = await asyncio.to_thread(_read_exactly_blocking, instance._proc.stdout, 4)
                    if instance._stopped:
                        break
                    length = int.from_bytes(header, byteorder="little", signed=False)
                    payload = await asyncio.to_thread(_read_exactly_blocking, instance._proc.stdout, length)
                    if instance._stopped:
                        break
                    instance.on_message(instance.deserialize_message(payload))
                except EOFError:
                    if not instance._stopped:
                        instance.on_error_future.set_exception(Exception("Connection closed while reading from the Playwright driver"))
                    break
                await asyncio.sleep(0)

            await asyncio.to_thread(instance._proc.communicate)
            instance._stopped_future.set_result(None)

        def _patched_send(instance: Any, message: dict[str, Any]) -> None:
            assert instance._output
            data = instance.serialize_message(message)
            instance._output.write(len(data).to_bytes(4, byteorder="little", signed=False) + data)
            instance._output.flush()

        _transport.PipeTransport.connect = _patched_connect
        _transport.PipeTransport.run = _patched_run
        _transport.PipeTransport.send = _patched_send
        _transport.PipeTransport._traces_windows_patch = True

    def _start_playwright(self) -> tuple[Any, str]:
        from playwright.sync_api import sync_playwright

        if os.name == "nt":
            self._patch_playwright_pipe_transport()
            logger.info("Using TRACES Windows Playwright subprocess transport fallback")
            return sync_playwright().start(), "subprocess_transport_fallback"

        try:
            logger.info("Starting Playwright transport")
            return sync_playwright().start(), "default_transport"
        except Exception as error:
            if not self._should_use_transport_fallback(error):
                raise
            logger.warning("Playwright driver start failed with Windows transport error; retrying with subprocess transport fallback: %s", error)
            self._patch_playwright_pipe_transport()
            return sync_playwright().start(), "subprocess_transport_fallback"

    def _resolve_browser_executable(self) -> str:
        configured = (os.getenv("TRACES_BROWSER_EXECUTABLE") or "").strip()
        candidates = [
            configured,
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        ]
        for candidate in candidates:
            if candidate and Path(candidate).exists():
                return candidate
        raise TracesStepError(
            "launch_system_browser",
            "No supported system browser executable was found for the TRACES fallback launcher. Set TRACES_BROWSER_EXECUTABLE to Edge or Chrome.",
        )

    def _find_free_port(self) -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(("127.0.0.1", 0))
            return int(sock.getsockname()[1])

    def _wait_for_cdp_ready(self, port: int, timeout_seconds: float = 20.0) -> str:
        endpoint = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + timeout_seconds
        last_error: Exception | None = None

        while time.monotonic() < deadline:
            try:
                with urlopen(f"{endpoint}/json/version", timeout=2) as response:
                    payload = json.loads(response.read().decode("utf-8"))
                if payload.get("webSocketDebuggerUrl"):
                    return endpoint
            except (OSError, URLError, ValueError, json.JSONDecodeError) as error:
                last_error = error
                time.sleep(0.5)

        raise TracesStepError(
            "connect_browser_cdp",
            f"System browser did not expose a Playwright CDP endpoint in time: {last_error or 'timed out waiting for remote debugging.'}",
        )

    def _close_browser_resources(
        self,
        *,
        context: Any | None = None,
        browser: Any | None = None,
        playwright_instance: Any | None = None,
        browser_process: Any | None = None,
        browser_user_data_dir: str | None = None,
    ) -> None:
        try:
            if context:
                context.close()
        except Exception:
            logger.exception("Failed to close TRACES browser context")
        try:
            if browser:
                browser.close()
        except Exception:
            logger.exception("Failed to close TRACES browser")
        try:
            if playwright_instance:
                playwright_instance.stop()
        except Exception:
            logger.exception("Failed to stop Playwright instance")
        try:
            if browser_process and browser_process.poll() is None:
                browser_process.terminate()
                browser_process.wait(timeout=5)
        except Exception:
            try:
                if browser_process and browser_process.poll() is None:
                    browser_process.kill()
            except Exception:
                logger.exception("Failed to terminate TRACES system browser process")
        if browser_user_data_dir:
            try:
                shutil.rmtree(Path(browser_user_data_dir), ignore_errors=True)
            except Exception:
                logger.exception("Failed to remove TRACES browser profile directory")

    def _browser_profiles_dir(self) -> Path:
        profiles_dir = self._debug_dir() / "browser-profiles"
        profiles_dir.mkdir(parents=True, exist_ok=True)
        return profiles_dir

    def _launch_system_browser(self, *, headless: bool) -> tuple[Any, str, str]:
        browser_path = self._resolve_browser_executable()
        port = self._find_free_port()
        browser_user_data_dir_path = self._browser_profiles_dir() / f"traces-browser-{uuid4().hex}"
        browser_user_data_dir_path.mkdir(parents=True, exist_ok=True)
        browser_user_data_dir = str(browser_user_data_dir_path)
        browser_args = [
            browser_path,
            f"--remote-debugging-port={port}",
            "--remote-debugging-address=127.0.0.1",
            f"--user-data-dir={browser_user_data_dir}",
            "--disable-blink-features=AutomationControlled",
            "--disable-dev-shm-usage",
            "--disable-gpu",
            "--disable-crash-reporter",
            "--start-maximized",
            "--window-size=1366,768",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-popup-blocking",
            "about:blank",
        ]
        if headless:
            browser_args.insert(1, "--headless=new")

        startupinfo = None
        if sys.platform == "win32" and headless:
            startupinfo = subprocess.STARTUPINFO()
            startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            startupinfo.wShowWindow = subprocess.SW_HIDE

        logger.info("Launching TRACES system browser: %s", browser_path)
        try:
            browser_process = subprocess.Popen(
                browser_args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                startupinfo=startupinfo,
            )
        except Exception as error:
            shutil.rmtree(browser_user_data_dir_path, ignore_errors=True)
            raise TracesStepError("launch_system_browser", str(error)) from error

        try:
            cdp_endpoint = self._wait_for_cdp_ready(port)
            return browser_process, browser_user_data_dir, cdp_endpoint
        except Exception:
            self._close_browser_resources(browser_process=browser_process, browser_user_data_dir=browser_user_data_dir)
            raise

    def _launch_browser(self, playwright_instance: Any) -> tuple[Any, Any, Any, Any | None, str | None, str]:
        headless = self._build_headless()
        launch_args = [
            "--disable-blink-features=AutomationControlled",
            "--disable-dev-shm-usage",
            "--no-sandbox",
            "--disable-gpu",
            "--start-maximized",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-sync",
        ]

        try:
            browser = playwright_instance.chromium.launch(
                headless=headless,
                args=launch_args,
            )
            context = browser.new_context(
                viewport={"width": 1366, "height": 768},
                user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                ignore_https_errors=True,
            )
            page = context.new_page()
            page.set_default_timeout(45000)
            return browser, context, page, None, None, "playwright_launch"
        except Exception as error:
            if not self._should_use_browser_launch_fallback(error):
                raise TracesStepError("launch_browser", str(error)) from error
            logger.warning("Playwright browser launch failed; retrying with system browser CDP fallback: %s", error)

        browser_process = None
        browser_user_data_dir = None
        try:
            browser_process, browser_user_data_dir, cdp_endpoint = self._launch_system_browser(headless=headless)
            browser = playwright_instance.chromium.connect_over_cdp(cdp_endpoint)
            if not browser.contexts:
                raise TracesStepError("connect_browser_cdp", "System browser started, but Playwright did not find a default browser context.")
            context = browser.contexts[0]
            page = context.pages[0] if context.pages else context.new_page()
            page.set_default_timeout(45000)
            return browser, context, page, browser_process, browser_user_data_dir, "system_browser_cdp"
        except TracesStepError:
            self._close_browser_resources(browser_process=browser_process, browser_user_data_dir=browser_user_data_dir)
            raise
        except Exception as error:
            self._close_browser_resources(browser_process=browser_process, browser_user_data_dir=browser_user_data_dir)
            raise TracesStepError("connect_browser_cdp", str(error)) from error

    def _click_first(self, page: Any, selectors: list[str]) -> bool:
        for selector in selectors:
            try:
                node = page.locator(selector).first
                if node.count() > 0 and node.is_visible():
                    node.click(timeout=2500)
                    return True
            except Exception:
                continue
        return False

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

    def _select_login_tab(self, page: Any, login_type: str) -> None:
        target = "Taxpayer" if login_type.upper() == "PAN" else "Deductor"
        self._click_first(
            page,
            [
                f"role=tab[name='{target}']",
                f"text='{target}'",
                f"button:has-text('{target}')",
                f"a:has-text('{target}')",
                f"li:has-text('{target}')",
            ],
        )

    def _open_traces_page(self, page: Any) -> tuple[bool, str, str]:
        last_error: Exception | None = None
        for url in TRACES_FALLBACK_URLS:
            for _attempt in range(3):
                try:
                    logger.info("Opening TRACES URL: %s", url)
                    page.goto(url, wait_until="domcontentloaded", timeout=60000)
                    page.wait_for_timeout(5000)
                    title = page.title() or ""
                    content = page.content() or ""
                    logger.info("TRACES page title: %s", title)
                    title_upper = title.upper()
                    content_upper = content.upper()
                    if any(token in title_upper or token in content_upper for token in ("TRACES", "LOGIN", "TAXPAYER", "DEDUCTOR")):
                        return True, title, content
                except Exception as error:
                    last_error = error
                    page.wait_for_timeout(2000)
        if last_error:
            raise Exception(f"Unable to open TRACES after retries: {last_error}")
        return False, "", ""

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
                    clip={"x": x, "y": y, "width": width, "height": height},
                    type="png",
                )
                encoded = base64.b64encode(image_bytes).decode("utf-8")
                return f"data:image/png;base64,{encoded}"
            except Exception:
                continue
        return None

    def _capture_captcha(self, page: Any) -> str | None:
        logger.info("Capturing CAPTCHA")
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
        ]
        for selector in selectors:
            try:
                node = page.locator(selector).first
                image = self._capture_locator_image(node)
                if image:
                    return image
            except Exception:
                continue

        clip = self._capture_captcha_clip_near_input(page)
        if clip:
            return clip

        return None

    def _is_authenticated(self, page: Any) -> bool:
        checks = [
            "text=Logout",
            "text=Log Out",
            "a[href*='logout']",
            "text=Dashboard",
            "text=Welcome",
            "text=Statement / Payment",
            "text=Requested Downloads",
        ]
        for selector in checks:
            try:
                if page.locator(selector).first.count() > 0:
                    return True
            except Exception:
                continue
        try:
            url = (page.url or "").lower()
            if "dashboard" in url or "logout" in page.content().lower():
                return True
        except Exception:
            pass
        return False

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
                    page.wait_for_timeout(1500)
                    return
            except Exception:
                continue

    def browser_health_check(self) -> TracesScrapeResult:
        step = "start_playwright"
        logger.info("Launching Playwright")
        p = None
        browser = None
        context = None
        browser_process = None
        browser_user_data_dir = None
        try:
            step = "start_playwright"
            p, transport_mode = self._start_playwright()
            logger.info("Playwright transport mode: %s", transport_mode)
            step = "launch_browser"
            logger.info("Launching Chromium")
            browser, context, page, browser_process, browser_user_data_dir, browser_mode = self._launch_browser(p)
            logger.info("TRACES browser mode: %s", browser_mode)
            step = "create_page"
            page.set_default_timeout(45000)
            step = "open_blank_page"
            page.goto("about:blank", wait_until="domcontentloaded", timeout=30000)
            return TracesScrapeResult(status="OK", message="Playwright Chromium is working.")
        except Exception as error:
            if isinstance(error, TracesStepError):
                step = error.step
            logger.exception("TRACES browser health check failed")
            return TracesScrapeResult(
                status="FAILED",
                message=f"TRACES session failed at step: {step}",
                step=step,
                details=str(error),
                hint=self._build_hint(step, error),
                debug=self._build_debug_payload(step, error),
            )
        finally:
            self._close_browser_resources(
                context=context,
                browser=browser,
                playwright_instance=p,
                browser_process=browser_process,
                browser_user_data_dir=browser_user_data_dir,
            )

    def start_session(self, *, client_id: int, login_type: str, identifier: str) -> TracesScrapeResult:
        logger.info("Starting TRACES session")
        step = "start_playwright"
        p = None
        browser = None
        context = None
        page = None
        browser_process = None
        browser_user_data_dir = None
        try:
            step = "start_playwright"
            logger.info("Launching Playwright")
            p, transport_mode = self._start_playwright()
            logger.info("Playwright transport mode: %s", transport_mode)
            step = "launch_browser"
            logger.info("Launching Chromium")
            browser, context, page, browser_process, browser_user_data_dir, browser_mode = self._launch_browser(p)
            logger.info("TRACES browser mode: %s", browser_mode)
            step = "create_page"
            page.set_default_timeout(45000)

            step = "open_traces_url"
            self._open_traces_page(page)
            step = "wait_for_login_page"
            page.wait_for_timeout(5000)
            login_page_snapshot = (page.title() or "") + "\n" + (page.content() or "")
            if not any(token in login_page_snapshot.upper() for token in ("TRACES", "LOGIN", "TAXPAYER", "DEDUCTOR")):
                raise Exception("TRACES login markers were not found after navigation.")

            step = "select_login_tab"
            self._select_login_tab(page, login_type)
            page.wait_for_timeout(500)

            step = "prefill_identifier"
            self._fill_first(
                page,
                [
                    "input[name*='user']",
                    "input[id*='user']",
                    "input[placeholder*='PAN']",
                    "input[placeholder*='User']",
                    "input[name='pan']",
                    "input[name='tan']",
                    "input[id*='pan']",
                    "input[id*='tan']",
                ],
                identifier,
            )

            step = "capture_captcha"
            captcha_image = self._capture_captcha(page)
            if not captcha_image:
                debug_screenshot = self._save_failure_artifacts(page)
                self._close_browser_resources(
                    context=context,
                    browser=browser,
                    playwright_instance=p,
                    browser_process=browser_process,
                    browser_user_data_dir=browser_user_data_dir,
                )
                return TracesScrapeResult(
                    status="FAILED",
                    message=f"TRACES session failed at step: {step}",
                    step=step,
                    details="CAPTCHA could not be captured from the TRACES login page.",
                    hint=self._build_hint(step, "CAPTCHA could not be captured from the TRACES login page."),
                    debug_screenshot=debug_screenshot,
                    debug=self._build_debug_payload(step, "CAPTCHA could not be captured from the TRACES login page.", debug_screenshot),
                )

            step = "create_session"
            session = session_store.create(
                browser=browser,
                playwright=p,
                context=context,
                page=page,
                browser_process=browser_process,
                browser_user_data_dir=browser_user_data_dir,
                client_id=client_id,
                login_type=login_type,
                identifier=identifier,
            )
            session_store.update_session(
                session.session_id,
                status="CAPTCHA_READY",
                captcha_image=captcha_image,
                last_step="capture_captcha",
            )
            logger.info("Session created: %s", session.session_id)
            return TracesScrapeResult(
                status="CAPTCHA_READY",
                message="TRACES session started. Enter CAPTCHA to continue.",
                payload={"sessionId": session.session_id, "captchaImage": captcha_image},
                step=step,
            )
        except Exception as error:
            if isinstance(error, TracesStepError):
                step = error.step
            logger.exception("TRACES session failed at step=%s", step)
            debug_screenshot = self._save_failure_artifacts(page)
            if page is not None or context is not None or browser is not None or p is not None or browser_process is not None:
                self._close_browser_resources(
                    context=context,
                    browser=browser,
                    playwright_instance=p,
                    browser_process=browser_process,
                    browser_user_data_dir=browser_user_data_dir,
                )
            return TracesScrapeResult(
                status="FAILED",
                message=f"TRACES session failed at step: {step}",
                step=step,
                details=str(error),
                hint=self._build_hint(step, error),
                debug_screenshot=debug_screenshot,
                debug=self._build_debug_payload(step, error, debug_screenshot),
            )

    def start_browser_login(self, *, client_id: int, login_type: str, identifier: str) -> TracesScrapeResult:
        return self.start_session(client_id=client_id, login_type=login_type, identifier=identifier)

    def submit_captcha(self, *, session_id: str, captcha: str) -> TracesScrapeResult:
        session = session_store.get(session_id)
        if not session:
            return TracesScrapeResult(status="SESSION_EXPIRED", message="Session expired. Please start again.")

        page = session.page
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
            session_store.update_session(session_id, status="CONNECTED", last_step="captcha_submit")
            return TracesScrapeResult(status="CONNECTED", message="TRACES login detected successfully.")

        captcha_image = self._capture_captcha(page)
        session_store.update_session(session_id, status="CAPTCHA_READY", captcha_image=captcha_image)
        return TracesScrapeResult(
            status="CAPTCHA_REQUIRED",
            message="Invalid CAPTCHA. Please try again.",
            payload={"captchaImage": captcha_image} if captcha_image else {},
        )

    def refresh_captcha(self, *, session_id: str) -> TracesScrapeResult:
        session = session_store.get(session_id)
        if not session:
            return TracesScrapeResult(status="SESSION_EXPIRED", message="Session expired. Please start again.")

        page = session.page
        for selector in [
            "button[aria-label*='refresh' i]",
            "button[title*='refresh' i]",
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

        captcha_image = self._capture_captcha(page)
        session_store.update_session(session_id, status="CAPTCHA_READY", captcha_image=captcha_image)
        return TracesScrapeResult(
            status="CAPTCHA_READY",
            message="CAPTCHA refreshed.",
            payload={"captchaImage": captcha_image} if captcha_image else {},
        )

    def check_connection(self, *, session_id: str) -> TracesScrapeResult:
        session = session_store.get(session_id)
        if not session:
            return TracesScrapeResult(status="SESSION_EXPIRED", message="Session expired. Please start again.")

        try:
            page = session.page
            page.wait_for_timeout(300)
            if self._is_authenticated(page):
                session_store.update_session(session_id, status="CONNECTED", last_step="check_connection")
                return TracesScrapeResult(status="CONNECTED", message="TRACES login detected successfully.")
            return TracesScrapeResult(
                status="WAITING_FOR_MANUAL_LOGIN",
                message="Login is not completed yet. Please complete password and CAPTCHA.",
            )
        except Exception as error:
            logger.exception("TRACES check connection failed")
            return TracesScrapeResult(
                status="FAILED",
                message="Could not validate TRACES session.",
                debug=self._build_debug_payload("check_connection", error),
            )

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
            return TracesScrapeResult(status="SESSION_EXPIRED", message="Session expired. Please start again.")

        page = session.page
        if not self._is_authenticated(page):
            return TracesScrapeResult(
                status="WAITING_FOR_MANUAL_LOGIN",
                message="Login is not completed yet. Please complete password and CAPTCHA.",
            )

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
                    fallbackRows.slice(0, 300).forEach((tr) => {
                        const cells = Array.from(tr.querySelectorAll('td,th')).map((c) => (c.textContent || '').trim());
                        if (!cells.length) return;
                        if (!headers.length) headers = cells.map((_, idx) => `col_${idx + 1}`);
                        const rowObj = {};
                        headers.forEach((h, idx) => { rowObj[h || `col_${idx + 1}`] = cells[idx] || ''; });
                        rows.push(rowObj);
                        out.records.push({ tableIndex: tIndex + 1, ...rowObj });
                    });
                    if (headers.length || rows.length) out.tables.push({ tableIndex: tIndex + 1, headers, rows });
                });
                return out;
            }"""
        )

        records = extracted.get("records", []) if isinstance(extracted, dict) else []
        if not records:
            return TracesScrapeResult(
                status="DATA_FETCHED",
                message="Fetcher for this data type is not configured yet.",
                payload={
                    "records": [],
                    "meta": {
                        "source": "TRACES",
                        "currentUrl": page.url,
                        "title": page.title(),
                        "dataType": data_type,
                        "financialYear": financial_year,
                        "quarter": quarter,
                        "capturedAt": datetime.now(timezone.utc).isoformat(),
                    },
                },
            )

        return TracesScrapeResult(
            status="DATA_FETCHED",
            message="TRACES data fetched from active browser session.",
            payload={
                "records": records,
                "tables": extracted.get("tables", []),
                "meta": {
                    "source": "TRACES",
                    "currentUrl": page.url,
                    "title": page.title(),
                    "dataType": data_type,
                    "financialYear": financial_year,
                    "quarter": quarter,
                    "capturedAt": datetime.now(timezone.utc).isoformat(),
                },
            },
        )
