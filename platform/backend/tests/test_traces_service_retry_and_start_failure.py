from __future__ import annotations

import asyncio
import csv

from fastapi import HTTPException

try:
    from modules.compliance_tds.backend.models.session_store import TracesSessionStore
    from modules.compliance_tds.backend.services.traces_service import (
        TRACES_PASSWORD_FOCUS_X,
        TRACES_PASSWORD_FOCUS_Y,
        TRACES_USER_FOCUS_X,
        TRACES_USER_FOCUS_Y,
        TracesAutomationService,
    )
except ModuleNotFoundError:
    from modules.Compliance_TDS.backend.models.session_store import TracesSessionStore
    from modules.Compliance_TDS.backend.services.traces_service import (
        TRACES_PASSWORD_FOCUS_X,
        TRACES_PASSWORD_FOCUS_Y,
        TRACES_USER_FOCUS_X,
        TRACES_USER_FOCUS_Y,
        TracesAutomationService,
    )


class _DummyPage:
    def __init__(self) -> None:
        self.waits: list[int] = []
        self.url = "https://traces.tdscpc.gov.in/auth/login/loginScreen"

    async def wait_for_timeout(self, ms: int) -> None:
        self.waits.append(int(ms))


class _ClosedPage:
    def __init__(self) -> None:
        self.url = "https://traces.tdscpc.gov.in/auth/login/loginScreen"

    def is_closed(self) -> bool:
        return True

    async def wait_for_timeout(self, ms: int) -> None:
        raise RuntimeError("Page.wait_for_timeout: Target page, context or browser has been closed")


class _FreshPage(_DummyPage):
    def is_closed(self) -> bool:
        return False

    def set_default_timeout(self, ms: int) -> None:
        _ = ms

    def set_default_navigation_timeout(self, ms: int) -> None:
        _ = ms

    async def set_viewport_size(self, viewport: dict[str, int]) -> None:
        _ = viewport

    async def evaluate(self, script: str) -> None:
        _ = script


class _FreshContext:
    def __init__(self) -> None:
        self.pages = [_FreshPage()]

    async def new_page(self) -> _FreshPage:
        page = _FreshPage()
        self.pages.append(page)
        return page


class _FreshPlaywright:
    async def stop(self) -> None:
        return None


def test_ensure_browser_session_resets_closed_page_before_reuse() -> None:
    async def run() -> None:
        store = TracesSessionStore()
        service = TracesAutomationService(store)
        session = await store.get_or_create(
            actor="pytest-user-closed-page",
            tan="ABCDE1234F",
            user_data_root=service._user_data_root,  # type: ignore[attr-defined]
        )
        session.page = _ClosedPage()
        session.context = object()
        session.playwright = object()

        close_calls = {"count": 0}

        async def fake_close_resources(*, session, reason, remove_from_store) -> None:  # type: ignore[no-untyped-def]
            _ = reason
            _ = remove_from_store
            close_calls["count"] += 1
            session.page = None
            session.context = None
            session.playwright = None

        async def fake_launch_with_recovery(*, playwright, launch_options, session=None):  # type: ignore[no-untyped-def]
            _ = playwright
            _ = launch_options
            _ = session
            return _FreshContext()

        class _FakeAsyncPlaywrightStarter:
            async def start(self) -> _FreshPlaywright:
                return _FreshPlaywright()

        def fake_get_async_playwright():  # type: ignore[no-untyped-def]
            return lambda: _FakeAsyncPlaywrightStarter()

        service._close_session_resources = fake_close_resources  # type: ignore[attr-defined]
        service._launch_chromium_context_with_recovery = fake_launch_with_recovery  # type: ignore[attr-defined]
        service._get_async_playwright = fake_get_async_playwright  # type: ignore[attr-defined]

        await service._ensure_browser_session(session)  # type: ignore[attr-defined]

        assert close_calls["count"] == 1
        assert session.page is not None
        assert session.context is not None
        assert session.playwright is not None

    asyncio.run(run())


def test_start_session_unexpected_exception_returns_start_failed_payload() -> None:
    async def run() -> None:
        store = TracesSessionStore()
        service = TracesAutomationService(store)

        async def boom(session) -> None:  # type: ignore[no-untyped-def]
            raise RuntimeError("simulated-startup-crash")

        service._ensure_browser_session = boom  # type: ignore[attr-defined]

        result = await service.start_session(
            tan="ABCDE1234F",
            password="secret",
            actor="pytest-user",
            show_browser=False,
        )

        assert result["success"] is False
        assert result["state"] == "start_failed"
        assert "simulated-startup-crash" in str(result["message"])
        assert isinstance(result.get("events"), list)

    asyncio.run(run())


def test_submit_login_resolves_existing_session_prompt_and_recovers() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        service._login_submit_max_attempts = 3  # type: ignore[attr-defined]
        counts = {
            "fill_creds": 0,
            "fill_captcha": 0,
            "click_login": 0,
            "eval": 0,
            "continue_prompt": 0,
        }

        async def fill_creds(**kwargs) -> None:  # type: ignore[no-untyped-def]
            _ = kwargs
            counts["fill_creds"] += 1

        async def fill_captcha(page, captcha_value, *, session=None) -> None:  # type: ignore[no-untyped-def]
            _ = page
            _ = captcha_value
            _ = session
            counts["fill_captcha"] += 1

        async def click_login(page, *, session=None, login_ready_checked=False) -> None:  # type: ignore[no-untyped-def]
            _ = page
            _ = session
            counts["click_login"] += 1

        async def eval_outcome(page) -> dict[str, object]:  # type: ignore[no-untyped-def]
            _ = page
            counts["eval"] += 1
            if counts["eval"] == 1:
                return {
                    "success": False,
                    "state": "still_on_login",
                    "message": "prompt pending",
                }
            return {
                "success": True,
                "state": "authenticated_session_ready",
                "message": "ok",
            }

        async def resolve_prompt(*, page, session=None) -> bool:  # type: ignore[no-untyped-def]
            _ = page
            _ = session
            counts["continue_prompt"] += 1
            # First check (before fill) should do nothing.
            # Second check (after still_on_login outcome) resolves prompt.
            return counts["continue_prompt"] == 2

        service._fill_login_credentials_for_manual_submit = fill_creds  # type: ignore[attr-defined]
        service._fill_captcha = fill_captcha  # type: ignore[attr-defined]
        service._click_login = click_login  # type: ignore[attr-defined]
        service._evaluate_login_outcome = eval_outcome  # type: ignore[attr-defined]
        service._resolve_existing_session_continue_prompt = resolve_prompt  # type: ignore[attr-defined]

        outcome = await service._submit_login_with_refill_retries(  # type: ignore[attr-defined]
            page=_DummyPage(),
            tan="ABCDE1234F",
            password="secret",
            captcha_value="1234",
            session=None,
        )

        assert outcome["success"] is True
        assert outcome["state"] == "authenticated_session_ready"
        assert counts == {
            "fill_creds": 1,
            "fill_captcha": 1,
            "click_login": 1,
            "eval": 2,
            "continue_prompt": 2,
        }

    asyncio.run(run())


def test_submit_login_retries_refill_and_click_until_authenticated() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        service._login_submit_max_attempts = 3  # type: ignore[attr-defined]
        counts = {"fill_creds": 0, "fill_captcha": 0, "click_login": 0, "eval": 0}

        async def fill_creds(**kwargs) -> None:  # type: ignore[no-untyped-def]
            counts["fill_creds"] += 1

        async def fill_captcha(page, captcha_value, *, session=None) -> None:  # type: ignore[no-untyped-def]
            counts["fill_captcha"] += 1

        async def click_login(page, *, session=None, login_ready_checked=False) -> None:  # type: ignore[no-untyped-def]
            counts["click_login"] += 1

        async def eval_outcome(page) -> dict[str, object]:  # type: ignore[no-untyped-def]
            counts["eval"] += 1
            if counts["eval"] < 3:
                return {
                    "success": False,
                    "state": "still_on_login",
                    "message": "retry",
                }
            return {
                "success": True,
                "state": "authenticated_session_ready",
                "message": "ok",
            }

        service._fill_login_credentials_for_manual_submit = fill_creds  # type: ignore[attr-defined]
        service._fill_captcha = fill_captcha  # type: ignore[attr-defined]
        service._click_login = click_login  # type: ignore[attr-defined]
        service._evaluate_login_outcome = eval_outcome  # type: ignore[attr-defined]

        outcome = await service._submit_login_with_refill_retries(  # type: ignore[attr-defined]
            page=_DummyPage(),
            tan="ABCDE1234F",
            password="secret",
            captcha_value="1234",
            session=None,
        )

        assert outcome["success"] is True
        assert outcome["state"] == "authenticated_session_ready"
        assert counts == {
            "fill_creds": 3,
            "fill_captcha": 3,
            "click_login": 3,
            "eval": 3,
        }

    asyncio.run(run())


def test_submit_login_stops_on_invalid_credentials_without_extra_retries() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        service._login_submit_max_attempts = 6  # type: ignore[attr-defined]
        counts = {"fill_creds": 0, "fill_captcha": 0, "click_login": 0, "eval": 0}

        async def fill_creds(**kwargs) -> None:  # type: ignore[no-untyped-def]
            counts["fill_creds"] += 1

        async def fill_captcha(page, captcha_value, *, session=None) -> None:  # type: ignore[no-untyped-def]
            counts["fill_captcha"] += 1

        async def click_login(page, *, session=None, login_ready_checked=False) -> None:  # type: ignore[no-untyped-def]
            counts["click_login"] += 1

        async def eval_outcome(page) -> dict[str, object]:  # type: ignore[no-untyped-def]
            counts["eval"] += 1
            return {
                "success": False,
                "state": "invalid_credentials",
                "message": "bad creds",
            }

        service._fill_login_credentials_for_manual_submit = fill_creds  # type: ignore[attr-defined]
        service._fill_captcha = fill_captcha  # type: ignore[attr-defined]
        service._click_login = click_login  # type: ignore[attr-defined]
        service._evaluate_login_outcome = eval_outcome  # type: ignore[attr-defined]

        outcome = await service._submit_login_with_refill_retries(  # type: ignore[attr-defined]
            page=_DummyPage(),
            tan="ABCDE1234F",
            password="secret",
            captcha_value="1234",
            session=None,
        )

        assert outcome["success"] is False
        assert outcome["state"] == "invalid_credentials"
        assert counts == {
            "fill_creds": 1,
            "fill_captcha": 1,
            "click_login": 1,
            "eval": 1,
        }

    asyncio.run(run())


def test_submit_login_continues_when_captcha_autofill_focus_fails_and_returns_captcha_invalid() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        service._login_submit_max_attempts = 4  # type: ignore[attr-defined]
        counts = {"fill_creds": 0, "fill_captcha": 0, "click_login": 0, "eval": 0}

        async def fill_creds(**kwargs) -> None:  # type: ignore[no-untyped-def]
            _ = kwargs
            counts["fill_creds"] += 1

        async def fill_captcha(page, captcha_value, *, session=None) -> None:  # type: ignore[no-untyped-def]
            _ = page
            _ = captcha_value
            _ = session
            counts["fill_captcha"] += 1
            raise HTTPException(
                status_code=502,
                detail="Unable to focus and type Verification Code on TRACES page using selectors and coordinate fallback",
            )

        async def click_login(page, *, session=None, login_ready_checked=False) -> None:  # type: ignore[no-untyped-def]
            _ = page
            _ = session
            counts["click_login"] += 1

        async def eval_outcome(page) -> dict[str, object]:  # type: ignore[no-untyped-def]
            _ = page
            counts["eval"] += 1
            return {
                "success": False,
                "state": "captcha_invalid",
                "message": "Invalid captcha. Please retry with the refreshed captcha.",
            }

        service._fill_login_credentials_for_manual_submit = fill_creds  # type: ignore[attr-defined]
        service._fill_captcha = fill_captcha  # type: ignore[attr-defined]
        service._click_login = click_login  # type: ignore[attr-defined]
        service._evaluate_login_outcome = eval_outcome  # type: ignore[attr-defined]

        outcome = await service._submit_login_with_refill_retries(  # type: ignore[attr-defined]
            page=_DummyPage(),
            tan="ABCDE1234F",
            password="secret",
            captcha_value="1234",
            session=None,
        )

        assert outcome["success"] is False
        assert outcome["state"] == "captcha_invalid"
        assert counts == {
            "fill_creds": 1,
            "fill_captcha": 1,
            "click_login": 1,
            "eval": 1,
        }

    asyncio.run(run())


def test_submit_login_clicks_when_password_autofill_focus_fails() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        service._login_submit_max_attempts = 4  # type: ignore[attr-defined]
        counts = {"fill_creds": 0, "fill_captcha": 0, "wait_ready": 0, "click_login": 0, "eval": 0}

        async def fill_creds(**kwargs) -> None:  # type: ignore[no-untyped-def]
            _ = kwargs
            counts["fill_creds"] += 1
            raise HTTPException(
                status_code=502,
                detail=(
                    "Unable to fill Password in TRACES portal during manual submit flow "
                    "(url=https://traces.tdscpc.gov.in/auth/login/loginScreen, title=TRACES)"
                ),
            )

        async def fill_captcha(page, captcha_value, *, session=None) -> None:  # type: ignore[no-untyped-def]
            _ = page
            _ = captcha_value
            _ = session
            counts["fill_captcha"] += 1

        async def wait_ready(**kwargs) -> bool:  # type: ignore[no-untyped-def]
            _ = kwargs
            counts["wait_ready"] += 1
            return True

        async def click_login(page, *, session=None, login_ready_checked=False) -> None:  # type: ignore[no-untyped-def]
            _ = page
            _ = session
            _ = login_ready_checked
            counts["click_login"] += 1

        async def eval_outcome(page) -> dict[str, object]:  # type: ignore[no-untyped-def]
            _ = page
            counts["eval"] += 1
            return {
                "success": True,
                "state": "authenticated_session_ready",
                "message": "Logged in successfully.",
            }

        service._fill_login_credentials_for_manual_submit = fill_creds  # type: ignore[attr-defined]
        service._fill_captcha = fill_captcha  # type: ignore[attr-defined]
        service._wait_for_login_control_ready = wait_ready  # type: ignore[attr-defined]
        service._click_login = click_login  # type: ignore[attr-defined]
        service._evaluate_login_outcome = eval_outcome  # type: ignore[attr-defined]

        outcome = await service._submit_login_with_refill_retries(  # type: ignore[attr-defined]
            page=_DummyPage(),
            tan="ABCDE1234F",
            password="secret",
            captcha_value="1234",
            session=None,
        )

        assert outcome["success"] is True
        assert outcome["state"] == "authenticated_session_ready"
        assert counts == {
            "fill_creds": 1,
            "fill_captcha": 1,
            "wait_ready": 1,
            "click_login": 1,
            "eval": 1,
        }

    asyncio.run(run())


def test_evaluate_login_outcome_detects_traces_verification_code_mismatch_message() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        page = _DummyPage()

        async def safe_body_text(_page) -> str:  # type: ignore[no-untyped-def]
            return "Error :Verification code entered does not match with image data"

        service._safe_body_text = safe_body_text  # type: ignore[attr-defined]

        outcome = await service._evaluate_login_outcome(page)  # type: ignore[attr-defined]
        assert outcome["success"] is False
        assert outcome["state"] == "captcha_invalid"

    asyncio.run(run())


def test_submit_login_triggers_pan_navigation_when_target_is_pan_verification() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        service._login_submit_max_attempts = 2  # type: ignore[attr-defined]
        calls = {"navigate": 0}

        async def fill_creds(**kwargs) -> None:  # type: ignore[no-untyped-def]
            return None

        async def fill_captcha(page, captcha_value, *, session=None) -> None:  # type: ignore[no-untyped-def]
            return None

        async def click_login(page, *, session=None, login_ready_checked=False) -> None:  # type: ignore[no-untyped-def]
            return None

        async def eval_outcome(page) -> dict[str, object]:  # type: ignore[no-untyped-def]
            return {
                "success": True,
                "state": "authenticated_session_ready",
                "message": "ok",
            }

        async def navigate(page, *, session=None) -> bool:  # type: ignore[no-untyped-def]
            calls["navigate"] += 1
            return True

        service._fill_login_credentials_for_manual_submit = fill_creds  # type: ignore[attr-defined]
        service._fill_captcha = fill_captcha  # type: ignore[attr-defined]
        service._click_login = click_login  # type: ignore[attr-defined]
        service._evaluate_login_outcome = eval_outcome  # type: ignore[attr-defined]
        service._navigate_to_bulk_pan_verification = navigate  # type: ignore[attr-defined]

        outcome = await service._submit_login_with_refill_retries(  # type: ignore[attr-defined]
            page=_DummyPage(),
            tan="ABCDE1234F",
            password="secret",
            captcha_value="1234",
            session=None,
            post_login_target="pan_verification",
        )

        assert outcome["success"] is True
        assert outcome["state"] == "authenticated_session_ready"
        assert outcome.get("navigationReady") is True
        assert calls["navigate"] == 1

    asyncio.run(run())


def test_submit_login_returns_navigation_failed_when_pan_navigation_fails() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        service._login_submit_max_attempts = 2  # type: ignore[attr-defined]
        calls = {"navigate": 0}

        async def fill_creds(**kwargs) -> None:  # type: ignore[no-untyped-def]
            return None

        async def fill_captcha(page, captcha_value, *, session=None) -> None:  # type: ignore[no-untyped-def]
            return None

        async def click_login(page, *, session=None, login_ready_checked=False) -> None:  # type: ignore[no-untyped-def]
            return None

        async def eval_outcome(page) -> dict[str, object]:  # type: ignore[no-untyped-def]
            return {
                "success": True,
                "state": "authenticated_session_ready",
                "message": "ok",
            }

        async def navigate(page, *, session=None) -> bool:  # type: ignore[no-untyped-def]
            calls["navigate"] += 1
            return False

        service._fill_login_credentials_for_manual_submit = fill_creds  # type: ignore[attr-defined]
        service._fill_captcha = fill_captcha  # type: ignore[attr-defined]
        service._click_login = click_login  # type: ignore[attr-defined]
        service._evaluate_login_outcome = eval_outcome  # type: ignore[attr-defined]
        service._navigate_to_bulk_pan_verification = navigate  # type: ignore[attr-defined]

        outcome = await service._submit_login_with_refill_retries(  # type: ignore[attr-defined]
            page=_DummyPage(),
            tan="ABCDE1234F",
            password="secret",
            captcha_value="1234",
            session=None,
            post_login_target="pan_verification",
        )

        assert outcome["success"] is True
        assert outcome["state"] == "post_login_navigation_failed"
        assert outcome.get("navigationReady") is False
        assert calls["navigate"] == 1

    asyncio.run(run())


def test_submit_login_keeps_default_flow_when_no_navigation_target() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        service._login_submit_max_attempts = 2  # type: ignore[attr-defined]

        async def fill_creds(**kwargs) -> None:  # type: ignore[no-untyped-def]
            return None

        async def fill_captcha(page, captcha_value, *, session=None) -> None:  # type: ignore[no-untyped-def]
            return None

        async def click_login(page, *, session=None, login_ready_checked=False) -> None:  # type: ignore[no-untyped-def]
            return None

        async def eval_outcome(page) -> dict[str, object]:  # type: ignore[no-untyped-def]
            return {
                "success": True,
                "state": "authenticated_session_ready",
                "message": "ok",
            }

        async def navigate(page, *, session=None) -> bool:  # type: ignore[no-untyped-def]
            raise AssertionError("Navigation helper should not run when target is empty")

        service._fill_login_credentials_for_manual_submit = fill_creds  # type: ignore[attr-defined]
        service._fill_captcha = fill_captcha  # type: ignore[attr-defined]
        service._click_login = click_login  # type: ignore[attr-defined]
        service._evaluate_login_outcome = eval_outcome  # type: ignore[attr-defined]
        service._navigate_to_bulk_pan_verification = navigate  # type: ignore[attr-defined]

        outcome = await service._submit_login_with_refill_retries(  # type: ignore[attr-defined]
            page=_DummyPage(),
            tan="ABCDE1234F",
            password="secret",
            captcha_value="1234",
            session=None,
            post_login_target="",
        )

        assert outcome["success"] is True
        assert outcome["state"] == "authenticated_session_ready"
        assert "navigationReady" not in outcome

    asyncio.run(run())


def test_upload_and_submit_pan_verification_csv_success() -> None:
    async def run() -> None:
        store = TracesSessionStore()
        service = TracesAutomationService(store)
        actor = "pytest-user-pan-upload"
        session = await store.get_or_create(actor=actor, tan="ABCDE1234F", user_data_root=service._user_data_root)  # type: ignore[attr-defined]
        session.page = _DummyPage()
        session.authenticated = True
        await store.update(session)

        calls = {"upload": 0, "submit": 0}
        captured_csv_rows: list[list[str]] = []

        async def is_bulk(page) -> bool:  # type: ignore[no-untyped-def]
            return True

        async def upload(page, *, csv_path, session=None) -> bool:  # type: ignore[no-untyped-def]
            calls["upload"] += 1
            with csv_path.open("r", newline="", encoding="utf-8") as handle:
                captured_csv_rows.extend(list(csv.reader(handle)))
            return csv_path.exists()

        async def submit(page, *, session=None) -> bool:  # type: ignore[no-untyped-def]
            calls["submit"] += 1
            return True

        async def open_token_view(page, *, session=None) -> bool:  # type: ignore[no-untyped-def]
            return False

        def list_cached_rows(*, entity_id: int) -> list[dict[str, object]]:  # type: ignore[no-untyped-def]
            _ = entity_id
            return []

        service._is_bulk_pan_verification_page = is_bulk  # type: ignore[attr-defined]
        service._upload_pan_csv_to_portal = upload  # type: ignore[attr-defined]
        service._click_pan_submit_button = submit  # type: ignore[attr-defined]
        service._open_pan_verification_token_details_view = open_token_view  # type: ignore[attr-defined]
        service._list_pan_token_rows_for_entity = list_cached_rows  # type: ignore[attr-defined]

        result = await service.upload_and_submit_pan_verification_csv(
            session_id=session.session_id,
            entity_id=1,
            rows=[
                {"pan": "ABCDE1234F", "name": "Test User", "person_status": "Individual"},
                {"pan": "ABCDE1234F", "name": "Duplicate", "person_status": "Individual"},
                {"pan": "PQRST6789Z", "name": "Second User", "person_status": "Individual"},
            ],
            actor=actor,
        )

        assert result["success"] is True
        assert result["state"] == "pan_verification_submitted"
        assert calls == {"upload": 1, "submit": 1}
        assert captured_csv_rows == [
            ["PAN"],
            ["ABCDE1234F"],
            ["PQRST6789Z"],
        ]

    asyncio.run(run())


def test_upload_and_submit_pan_verification_csv_rejects_invalid_rows() -> None:
    async def run() -> None:
        store = TracesSessionStore()
        service = TracesAutomationService(store)
        actor = "pytest-user-pan-upload-invalid"
        session = await store.get_or_create(actor=actor, tan="ABCDE1234F", user_data_root=service._user_data_root)  # type: ignore[attr-defined]
        session.page = _DummyPage()
        await store.update(session)

        try:
            await service.upload_and_submit_pan_verification_csv(
                session_id=session.session_id,
                entity_id=1,
                rows=[{"pan": "INVALID", "name": "Bad"}],
                actor=actor,
            )
            raise AssertionError("Expected HTTPException for invalid PAN rows")
        except HTTPException as exc:
            assert exc.status_code == 400
            assert "No valid PAN rows" in str(exc.detail)

    asyncio.run(run())


def test_fetch_pan_verification_token_details_applies_filters() -> None:
    async def run() -> None:
        store = TracesSessionStore()
        service = TracesAutomationService(store)
        actor = "pytest-user-token-fetch"
        session = await store.get_or_create(actor=actor, tan="ABCDE1234F", user_data_root=service._user_data_root)  # type: ignore[attr-defined]
        session.page = _DummyPage()
        session.authenticated = True
        await store.update(session)

        async def is_bulk(page) -> bool:  # type: ignore[no-untyped-def]
            return True

        async def open_token_view(page, *, session=None) -> bool:  # type: ignore[no-untyped-def]
            return True

        async def extract_rows(page, *, session=None) -> list[dict[str, object]]:  # type: ignore[no-untyped-def]
            return [
                {
                    "tokenNumber": "TKN000111",
                    "status": "pending",
                    "submittedAt": "2026-05-23T10:00:00.000Z",
                    "availableAt": "",
                    "canDownload": False,
                },
                {
                    "tokenNumber": "TKN000222",
                    "status": "available",
                    "submittedAt": "2026-05-23T08:00:00.000Z",
                    "availableAt": "2026-05-23T09:00:00.000Z",
                    "canDownload": True,
                },
            ]

        def sync_rows(**kwargs) -> list[dict[str, object]]:  # type: ignore[no-untyped-def]
            portal_rows = kwargs.get("portal_rows") or []
            result: list[dict[str, object]] = []
            for item in portal_rows:
                if isinstance(item, dict):
                    result.append(item)
            return result

        service._is_bulk_pan_verification_page = is_bulk  # type: ignore[attr-defined]
        service._open_pan_verification_token_details_view = open_token_view  # type: ignore[attr-defined]
        service._extract_pan_verification_token_rows = extract_rows  # type: ignore[attr-defined]
        service._sync_pan_token_rows_for_entity = sync_rows  # type: ignore[attr-defined]

        result = await service.fetch_pan_verification_token_details(
            session_id=session.session_id,
            entity_id=1,
            actor=actor,
            token_number="222",
            status="available",
        )

        assert result["success"] is True
        assert result["summary"]["total"] == 1
        assert result["summary"]["available"] == 1
        assert result["summary"]["pending"] == 0
        assert len(result["tokenRows"]) == 1
        assert result["tokenRows"][0]["tokenNumber"] == "TKN000222"
        assert result["tokenRows"][0]["status"] == "available"

    asyncio.run(run())


def test_download_pan_verification_file_returns_download_payload() -> None:
    async def run() -> None:
        store = TracesSessionStore()
        service = TracesAutomationService(store)
        actor = "pytest-user-token-download"
        session = await store.get_or_create(actor=actor, tan="ABCDE1234F", user_data_root=service._user_data_root)  # type: ignore[attr-defined]
        session.page = _DummyPage()
        session.authenticated = True
        await store.update(session)

        async def is_bulk(page) -> bool:  # type: ignore[no-untyped-def]
            return True

        async def open_token_view(page, *, session=None) -> bool:  # type: ignore[no-untyped-def]
            return True

        async def portal_download(page, *, session, token_number="") -> dict[str, object]:  # type: ignore[no-untyped-def]
            return {
                "fileName": "pan_status.csv",
                "mimeType": "text/csv",
                "sizeBytes": 18,
                "base64": "UEFOLFNUQVRVUw0KQUFBQSxPSw0K",
                "tokenNumber": token_number,
            }

        async def extract_rows(page, *, session=None) -> list[dict[str, object]]:  # type: ignore[no-untyped-def]
            return [
                {
                    "tokenNumber": "TKN000222",
                    "status": "available",
                    "submittedAt": "2026-05-23T08:00:00.000Z",
                    "availableAt": "2026-05-23T09:00:00.000Z",
                    "canDownload": True,
                },
            ]

        def sync_rows(**kwargs) -> list[dict[str, object]]:  # type: ignore[no-untyped-def]
            portal_rows = kwargs.get("portal_rows") or []
            result: list[dict[str, object]] = []
            for item in portal_rows:
                if isinstance(item, dict):
                    result.append(item)
            return result

        def persist_download(**kwargs) -> dict[str, object]:  # type: ignore[no-untyped-def]
            download = kwargs.get("download") or {}
            token = str(download.get("tokenNumber") or "TKN000222")
            return {
                "tokenNumber": token,
                "fileName": str(download.get("fileName") or "pan_status.csv"),
                "mimeType": str(download.get("mimeType") or "text/csv"),
                "sizeBytes": int(download.get("sizeBytes") or 0),
                "base64": str(download.get("base64") or ""),
                "fetchedAt": "2026-05-27T10:00:00.000Z",
                "panStatusRows": [],
            }

        service._is_bulk_pan_verification_page = is_bulk  # type: ignore[attr-defined]
        service._open_pan_verification_token_details_view = open_token_view  # type: ignore[attr-defined]
        service._download_pan_verification_file_from_portal = portal_download  # type: ignore[attr-defined]
        service._extract_pan_verification_token_rows = extract_rows  # type: ignore[attr-defined]
        service._sync_pan_token_rows_for_entity = sync_rows  # type: ignore[attr-defined]
        service._upsert_pan_download_file_for_entity = persist_download  # type: ignore[attr-defined]

        result = await service.download_pan_verification_file(
            session_id=session.session_id,
            entity_id=1,
            actor=actor,
            token_number="TKN000222",
        )

        assert result["success"] is True
        assert result["state"] == "pan_download_ready"
        assert result["download"]["fileName"] == "pan_status.csv"
        assert result["download"]["mimeType"] == "text/csv"
        assert result["download"]["tokenNumber"] == "TKN000222"
        assert len(result["tokenRows"]) == 1

    asyncio.run(run())


def test_manual_submit_uses_coordinate_fallback_points_for_user_and_password() -> None:
    async def run() -> None:
        service = TracesAutomationService(TracesSessionStore())
        page = _DummyPage()
        captured_points: dict[str, tuple[float, float] | None] = {}

        async def ensure_semantics(**kwargs) -> None:  # type: ignore[no-untyped-def]
            return None

        async def fill_exact(**kwargs) -> bool:  # type: ignore[no-untyped-def]
            return False

        async def flutter_fill(**kwargs) -> bool:  # type: ignore[no-untyped-def]
            field_name = str(kwargs.get("field_name") or "")
            captured_points[field_name] = kwargs.get("fixed_focus_point")
            return True

        service._ensure_flutter_semantics_enabled = ensure_semantics  # type: ignore[attr-defined]
        service._fill_by_exact_selector = fill_exact  # type: ignore[attr-defined]
        service._try_flutter_field_fill = flutter_fill  # type: ignore[attr-defined]

        await service._fill_login_credentials_for_manual_submit(  # type: ignore[attr-defined]
            page=page,
            tan="ABCDE1234F",
            password="secret",
            session=None,
        )

        assert captured_points.get("TAN/User ID") == (TRACES_USER_FOCUS_X, TRACES_USER_FOCUS_Y)
        assert captured_points.get("Password") == (TRACES_PASSWORD_FOCUS_X, TRACES_PASSWORD_FOCUS_Y)

    asyncio.run(run())
