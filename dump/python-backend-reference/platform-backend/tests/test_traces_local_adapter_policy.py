from __future__ import annotations

import importlib.util
import os
import unittest
from pathlib import Path
from unittest.mock import patch


def load_traces_service():
    service_path = (
        Path(__file__).resolve().parents[1]
        / "app"
        / "modules"
        / "external-connectors"
        / "services"
        / "traces_service.py"
    )
    spec = importlib.util.spec_from_file_location("external_connectors_traces_service_policy_test", service_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load traces service from {service_path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TracesLocalAdapterPolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.service = load_traces_service()

    def test_disabled_local_automation_does_not_probe_or_start_adapter(self):
        with patch.dict(os.environ, {"TRACES_LOCAL_AUTOMATION_ENABLED": "false"}, clear=False):
            with patch.object(self.service, "_is_node_server_alive") as alive:
                with patch.object(self.service.subprocess, "Popen") as popen:
                    with self.assertRaises(RuntimeError) as raised:
                        self.service.ensure_traces_node_server()

        self.assertIn("workstation/browser automation boundary", str(raised.exception))
        alive.assert_not_called()
        popen.assert_not_called()

    def test_disabled_autostart_reports_explicit_adapter_boundary(self):
        with patch.dict(
            os.environ,
            {
                "TRACES_LOCAL_AUTOMATION_ENABLED": "true",
                "TRACES_LOCAL_AUTOMATION_AUTO_START": "false",
            },
            clear=False,
        ):
            with patch.object(self.service, "_is_node_server_alive", return_value=False):
                with patch.object(self.service.subprocess, "Popen") as popen:
                    with self.assertRaises(RuntimeError) as raised:
                        self.service.ensure_traces_node_server()

        self.assertIn("auto-start is disabled", str(raised.exception))
        self.assertIn(self.service.TRACES_NODE_URL, str(raised.exception))
        popen.assert_not_called()

    def test_temporary_adapter_autostart_is_marked_in_child_environment(self):
        with patch.dict(
            os.environ,
            {
                "TRACES_LOCAL_AUTOMATION_ENABLED": "true",
                "TRACES_LOCAL_AUTOMATION_AUTO_START": "true",
            },
            clear=False,
        ):
            with patch.object(self.service, "_is_node_server_alive", side_effect=[False, True]):
                with patch.object(self.service.subprocess, "Popen") as popen:
                    self.service.ensure_traces_node_server()

        popen.assert_called_once()
        child_env = popen.call_args.kwargs["env"]
        self.assertEqual(child_env["PORT"], self.service.TRACES_NODE_PORT)
        self.assertEqual(child_env["TRACES_AUTOMATION_BOUNDARY"], "temporary-local-adapter")


if __name__ == "__main__":
    unittest.main()
