import unittest

from fastapi import HTTPException

from app.core.security import LocalAuthUser
from app.core.team_permissions import TeamPermissionContext, assert_team_action, can_perform_team_action


TEAM_FEATURES = [
    "dashboard",
    "clients",
    "projects",
    "tasks",
    "task_calendar",
    "approvals",
    "client_checklist",
    "recurring_tasks",
    "chat",
    "attachments",
    "notifications",
    "activity_log",
    "admin_analytics",
    "share_links",
    "team_settings",
    "saved_views",
    "global_search",
]


def user(role: str = "viewer", permissions: list[str] | None = None) -> LocalAuthUser:
    return LocalAuthUser(
        id=1,
        username=f"{role}_user",
        email=f"{role}@example.com",
        full_name=f"{role.title()} User",
        role="USER",
        is_active=True,
        permissions=permissions or [],
        license_id=101,
        license_is_active=True,
        workspace_role=role,
        effective_access={"modules": ["team"], "entities": {"team": TEAM_FEATURES}},
    )


class TeamPermissionTests(unittest.TestCase):
    def test_workspace_owner_can_administer_team(self):
        owner = user("owner")
        self.assertTrue(can_perform_team_action(owner, "projects.members.manage"))
        self.assertTrue(can_perform_team_action(owner, "admin_analytics.export"))
        self.assertTrue(can_perform_team_action(owner, "share_links.restricted_columns.use"))

    def test_workspace_admin_can_administer_team(self):
        admin = user("admin")
        self.assertTrue(can_perform_team_action(admin, "clients.create"))
        self.assertTrue(can_perform_team_action(admin, "checklist.late_confirm"))
        self.assertTrue(can_perform_team_action(admin, "chat.members.manage"))

    def test_project_owner_and_admin_can_manage_project_settings(self):
        normal = user("editor")
        self.assertTrue(can_perform_team_action(normal, "projects.settings.update", TeamPermissionContext(is_project_owner=True)))
        self.assertTrue(can_perform_team_action(normal, "projects.settings.update", TeamPermissionContext(project_role="admin")))

    def test_project_member_can_create_task_when_role_allows_but_cannot_manage_members(self):
        member = user("editor")
        self.assertTrue(can_perform_team_action(member, "tasks.create", TeamPermissionContext(project_role="member")))
        self.assertFalse(can_perform_team_action(member, "projects.members.manage", TeamPermissionContext(project_role="member")))

    def test_project_viewer_can_view_but_not_write(self):
        viewer = user("viewer")
        self.assertTrue(can_perform_team_action(viewer, "tasks.view", TeamPermissionContext(project_role="viewer")))
        self.assertFalse(can_perform_team_action(viewer, "tasks.edit", TeamPermissionContext(project_role="viewer")))

    def test_checklist_admin_and_assignee_rules(self):
        editor = user("editor")
        self.assertTrue(can_perform_team_action(editor, "checklist.edit", TeamPermissionContext(checklist_admin=True)))
        self.assertTrue(can_perform_team_action(editor, "checklist.confirm", TeamPermissionContext(checklist_assigned=True)))
        self.assertFalse(can_perform_team_action(editor, "checklist.late_confirm", TeamPermissionContext(checklist_assigned=True)))

    def test_chat_admin_and_member_rules(self):
        editor = user("editor")
        self.assertTrue(can_perform_team_action(editor, "chat.message.send", TeamPermissionContext(chat_thread_role="member")))
        self.assertFalse(can_perform_team_action(editor, "chat.members.manage", TeamPermissionContext(chat_thread_role="member")))
        self.assertTrue(can_perform_team_action(editor, "chat.members.manage", TeamPermissionContext(chat_thread_role="admin")))

    def test_normal_user_requires_feature_assignment(self):
        normal = user("viewer")
        normal.effective_access = {"modules": ["team"], "entities": {"team": ["dashboard"]}}
        self.assertTrue(can_perform_team_action(normal, "dashboard.view"))
        self.assertFalse(can_perform_team_action(normal, "tasks.view"))

    def test_share_link_own_vs_all_rules(self):
        editor = user("editor")
        self.assertTrue(can_perform_team_action(editor, "share_links.revoke_own", TeamPermissionContext(is_own_record=True)))
        self.assertFalse(can_perform_team_action(editor, "share_links.revoke_all"))
        self.assertFalse(can_perform_team_action(editor, "share_links.restricted_columns.use"))

    def test_public_share_viewer_is_limited_to_public_snapshot(self):
        public_context = TeamPermissionContext(is_public_share_viewer=True)
        self.assertFalse(can_perform_team_action(user("viewer"), "tasks.view", public_context))

    def test_assert_team_action_raises_clear_403(self):
        with self.assertRaises(HTTPException) as context:
            assert_team_action(user("viewer"), "admin_analytics.view")
        self.assertEqual(context.exception.status_code, 403)
        self.assertIn("Access denied: TEAM permission", str(context.exception.detail))


if __name__ == "__main__":
    unittest.main()
