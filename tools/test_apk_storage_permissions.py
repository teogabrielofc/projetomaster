import unittest
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
ACTIVITY_PATH = (
    PROJECT_ROOT
    / "app"
    / "smali"
    / "com"
    / "groundhog"
    / "multiplayermaster"
    / "ui"
    / "CreateGameActivity.smali"
)
ACTIVITY = ACTIVITY_PATH.read_text(encoding="utf-8")


def method_body(name):
    lines = ACTIVITY.splitlines()
    start = next(
        (
            index
            for index, line in enumerate(lines)
            if line.startswith(".method") and f" {name}(" in line
        ),
        None,
    )
    if start is None:
        raise AssertionError(f"Smali method {name} was not found")
    end = next(
        index for index in range(start, len(lines)) if lines[index] == ".end method"
    )
    return "\n".join(lines[start : end + 1])


class ApkStoragePermissionTests(unittest.TestCase):
    def test_world_scan_is_gated_by_storage_permission(self):
        on_create = method_body("onCreate")
        permission_check = on_create.index(
            "->requestStoragePermission()Z"
        )
        permission_branch = on_create.index(
            "if-eqz v1, :cond_storage_permission_missing", permission_check
        )
        world_scan = on_create.index(
            "Lcom/groundhog/multiplayermaster/h/c;->a(Landroid/content/Context;)Ljava/util/List;"
        )
        missing_permission_path = on_create.index(
            "\n    :cond_storage_permission_missing\n"
        )

        self.assertLess(permission_check, permission_branch)
        self.assertLess(permission_branch, world_scan)
        self.assertLess(world_scan, missing_permission_path)
        self.assertIn("Ljava/util/ArrayList;-><init>()V", on_create)

    def test_permission_request_is_runtime_api_guarded_and_requests_read(self):
        permission_method = method_body("requestStoragePermission")

        sdk_check = permission_method.index("Landroid/os/Build$VERSION;->SDK_INT:I")
        api_guard = permission_method.index(
            "if-ge v0, v1, :cond_storage_permission_api23"
        )
        permission_check = permission_method.index(
            "Landroid/content/Context;->checkSelfPermission(Ljava/lang/String;)I"
        )
        request = permission_method.index(
            "Landroid/support/v4/app/c;->a(Landroid/app/Activity;[Ljava/lang/String;I)V"
        )
        self.assertLess(sdk_check, api_guard)
        self.assertLess(api_guard, permission_check)
        self.assertLess(permission_check, request)
        self.assertIn('"android.permission.READ_EXTERNAL_STORAGE"', permission_method)
        self.assertIn("const/16", permission_method)

    def test_resume_does_not_scan_before_permission_is_granted(self):
        on_resume = method_body("onResume")
        permission_check = on_resume.index("->hasStoragePermission()Z")
        permission_branch = on_resume.index("if-eqz v1, :goto_1", permission_check)
        world_scan = on_resume.index(
            "Lcom/groundhog/multiplayermaster/h/c;->a(Landroid/content/Context;)Ljava/util/List;"
        )

        self.assertLess(permission_check, permission_branch)
        self.assertLess(permission_branch, world_scan)

    def test_granted_permission_reloads_world_list(self):
        callback = method_body("onRequestPermissionsResult")

        request_code_check = callback.index("if-ne p1,")
        grant_check = callback.index("aget v", request_code_check)
        recreate = callback.index("->recreate()V", grant_check)
        self.assertLess(request_code_check, grant_check)
        self.assertIn("if-nez v", callback[grant_check:recreate])


if __name__ == "__main__":
    unittest.main()
