import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from fastapi import HTTPException

from app.api.admin import (
    _derive_assignable_access_for_admin,
    _license_state_details,
    _restrict_assignment_scope_to_license,
    _validate_assignment_scope_against_license,
)


class AdminAssignmentScopeTests(unittest.TestCase):
    def test_allows_subset_inside_license(self):
        modules, entities = _validate_assignment_scope_against_license(
            module_keys=["external_connectors"],
            module_entities={"external_connectors": ["gst"]},
            license_modules=["external_connectors"],
            license_entities={"external_connectors": ["gst", "traces"]},
        )
        self.assertEqual(modules, ["external_connectors"])
        self.assertEqual(entities, {"external_connectors": ["gst"]})

    def test_rejects_module_outside_license(self):
        with self.assertRaises(HTTPException) as ctx:
            _validate_assignment_scope_against_license(
                module_keys=["compliance"],
                module_entities={"compliance": ["tds"]},
                license_modules=["external_connectors"],
                license_entities={"external_connectors": ["gst", "traces"]},
            )
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(ctx.exception.detail, "Module compliance is not allowed by your license.")

    def test_rejects_entity_outside_license(self):
        with self.assertRaises(HTTPException) as ctx:
            _validate_assignment_scope_against_license(
                module_keys=["external_connectors"],
                module_entities={"external_connectors": ["income_tax"]},
                license_modules=["external_connectors"],
                license_entities={"external_connectors": ["gst", "traces"]},
            )
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(
            ctx.exception.detail,
            "Entity income_tax under external_connectors is not allowed by your license.",
        )

    def test_requires_at_least_one_module_or_entity(self):
        with self.assertRaises(HTTPException) as ctx:
            _validate_assignment_scope_against_license(
                module_keys=[],
                module_entities={},
                license_modules=["external_connectors"],
                license_entities={"external_connectors": ["gst", "traces"]},
            )
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(ctx.exception.detail, "Select at least one licensed module or entity for this user.")

    def test_normalizes_gstn_alias_to_gst(self):
        modules, entities = _validate_assignment_scope_against_license(
            module_keys=["external_connectors"],
            module_entities={"external_connectors": ["gstn"]},
            license_modules=["external_connectors"],
            license_entities={"external_connectors": ["gst", "traces"]},
        )
        self.assertEqual(modules, ["external_connectors"])
        self.assertEqual(entities, {"external_connectors": ["gst"]})

    def test_assignable_access_is_scoped_to_admin_effective_access(self):
        modules, entities = _derive_assignable_access_for_admin(
            is_master_admin=False,
            effective_features=["external_connectors"],
            effective_access={
                "modules": ["external_connectors"],
                "entities": {"external_connectors": ["gst"]},
            },
            license_modules=["external_connectors", "compliance"],
            license_entities={
                "external_connectors": ["gst", "traces"],
                "compliance": ["tds"],
            },
        )
        self.assertEqual(modules, ["external_connectors"])
        self.assertEqual(entities, {"external_connectors": ["gst"]})

    def test_assignable_access_uses_license_entities_for_module_level_admin_access(self):
        modules, entities = _derive_assignable_access_for_admin(
            is_master_admin=False,
            effective_features=["admin", "connectors", "tracker"],
            effective_access={
                "modules": ["admin", "connectors", "tracker"],
                "entities": {},
            },
            license_modules=["admin", "external_connectors", "connectors", "tracker"],
            license_entities={
                "admin": ["users", "roles"],
                "external_connectors": ["gst"],
                "connectors": ["tally", "excel_import"],
                "tracker": ["task_tracker", "compliance_tracker"],
            },
        )
        self.assertEqual(modules, ["admin", "connectors", "tracker"])
        self.assertEqual(
            entities,
            {
                "admin": ["users", "roles"],
                "connectors": ["tally", "excel_import"],
                "tracker": ["task_tracker", "compliance_tracker"],
            },
        )

    def test_master_admin_scope_equals_full_license_scope(self):
        modules, entities = _derive_assignable_access_for_admin(
            is_master_admin=True,
            effective_features=[],
            effective_access={},
            license_modules=["external_connectors", "compliance"],
            license_entities={"external_connectors": ["gst", "traces"], "compliance": ["tds"]},
        )
        self.assertEqual(modules, ["external_connectors", "compliance"])
        self.assertEqual(
            entities,
            {"external_connectors": ["gst", "traces"], "compliance": ["tds"]},
        )

    def test_restrict_scope_to_license_removes_unlicensed_module_and_entity(self):
        modules, entities = _restrict_assignment_scope_to_license(
            module_keys=["external_connectors", "compliance"],
            module_entities={
                "external_connectors": ["gst", "traces"],
                "compliance": ["tds"],
            },
            license_modules=["external_connectors"],
            license_entities={"external_connectors": ["gst"]},
        )
        self.assertEqual(modules, ["external_connectors"])
        self.assertEqual(entities, {"external_connectors": ["gst"]})

    def test_restrict_scope_to_license_keeps_module_level_selection(self):
        modules, entities = _restrict_assignment_scope_to_license(
            module_keys=["external_connectors"],
            module_entities={},
            license_modules=["external_connectors"],
            license_entities={"external_connectors": ["gst"]},
        )
        self.assertEqual(modules, ["external_connectors"])
        self.assertEqual(entities, {"external_connectors": ["gst"]})

    def test_validate_module_level_selection_expands_to_license_entities(self):
        modules, entities = _validate_assignment_scope_against_license(
            module_keys=["compliance"],
            module_entities={},
            license_modules=["compliance"],
            license_entities={"compliance": ["tds", "gst"]},
        )
        self.assertEqual(modules, ["compliance"])
        self.assertEqual(entities, {"compliance": ["tds", "gst"]})

    def test_license_state_details_active(self):
        row = SimpleNamespace(
            status="active",
            is_active=True,
            expires_at=datetime.now(timezone.utc) + timedelta(days=5),
        )
        state = _license_state_details(row)
        self.assertEqual(state["license_status"], "active")
        self.assertTrue(state["is_assignable"])
        self.assertIsNone(state["error_code"])

    def test_license_state_details_expired(self):
        row = SimpleNamespace(
            status="active",
            is_active=True,
            expires_at=datetime.now(timezone.utc) - timedelta(days=1),
        )
        state = _license_state_details(row)
        self.assertEqual(state["license_status"], "expired")
        self.assertFalse(state["is_assignable"])
        self.assertEqual(state["error_code"], "LICENSE_EXPIRED")

    def test_license_state_details_revoked(self):
        row = SimpleNamespace(
            status="revoked",
            is_active=False,
            expires_at=datetime.now(timezone.utc) + timedelta(days=5),
        )
        state = _license_state_details(row)
        self.assertEqual(state["license_status"], "revoked")
        self.assertFalse(state["is_assignable"])
        self.assertEqual(state["error_code"], "LICENSE_REVOKED")

    def test_license_state_details_disabled(self):
        row = SimpleNamespace(
            status="disabled",
            is_active=False,
            expires_at=datetime.now(timezone.utc) + timedelta(days=5),
        )
        state = _license_state_details(row)
        self.assertEqual(state["license_status"], "disabled")
        self.assertFalse(state["is_assignable"])
        self.assertEqual(state["error_code"], "LICENSE_DISABLED")

    def test_license_state_details_no_active_license(self):
        state = _license_state_details(None)
        self.assertIsNone(state["license_status"])
        self.assertFalse(state["is_assignable"])
        self.assertEqual(state["error_code"], "NO_ACTIVE_LICENSE")


if __name__ == "__main__":
    unittest.main()
