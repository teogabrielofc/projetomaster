import unittest
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
CALLBACK_PATH = (
    PROJECT_ROOT
    / "app"
    / "smali"
    / "com"
    / "groundhog"
    / "multiplayermaster"
    / "ui"
    / "user"
    / "LoginActivity$3.smali"
)
LOGIN_ACTIVITY_PATH = CALLBACK_PATH.with_name("LoginActivity.smali")


def method_body(source, signature):
    lines = source.splitlines()
    start = next(
        (
            index
            for index, line in enumerate(lines)
            if line.startswith(".method") and signature in line
        ),
        None,
    )
    if start is None:
        raise AssertionError(f"Smali method {signature} was not found")
    end = next(
        index for index in range(start, len(lines)) if lines[index] == ".end method"
    )
    return "\n".join(lines[start : end + 1])


class LocalLoginCompletionTests(unittest.TestCase):
    def test_success_returns_to_caller_only_after_user_and_session_are_saved(self):
        callback = method_body(
            CALLBACK_PATH.read_text(encoding="utf-8"),
            "a(Lcom/groundhog/multiplayermaster/core/retrofit/model/BoxUserInfoResp;)V",
        )
        save_user = callback.index(
            "->a(Lcom/groundhog/multiplayermaster/core/model/UserSimple;)V"
        )
        token_check = callback.index("->a(Ljava/lang/CharSequence;)Z")
        success_start = callback.index("if-nez v0, :cond_7")
        success_end = callback.index("\n    :goto_1\n", success_start)
        success = callback[success_start:success_end]

        self.assertLess(save_user, token_check)
        save_session = success.index("->e(Ljava/lang/String;)V")
        self.assertIn("->setResult(I)V", success)
        return_result = success.index("->setResult(I)V")
        finish_activity = success.index("->finish()V")

        self.assertLess(save_session, return_result)
        self.assertLess(return_result, finish_activity)
        result_value = success.index("const/4 v4, -0x1")
        self.assertLess(result_value, return_result)

    def test_missing_session_token_does_not_return_success(self):
        callback = method_body(
            CALLBACK_PATH.read_text(encoding="utf-8"),
            "a(Lcom/groundhog/multiplayermaster/core/retrofit/model/BoxUserInfoResp;)V",
        )
        token_check = callback.index("->a(Ljava/lang/CharSequence;)Z")
        missing_token_branch = callback.index("if-nez v0, :cond_7", token_check)
        error_path = callback.index("\n    :cond_7\n", missing_token_branch)
        branch_back = callback.index("goto :goto_1", error_path)

        self.assertNotIn("->setResult(I)V", callback[error_path:branch_back])
        self.assertNotIn("->finish()V", callback[error_path:branch_back])

    def test_only_local_login_opts_into_activity_completion(self):
        callback = method_body(
            CALLBACK_PATH.read_text(encoding="utf-8"),
            "a(Lcom/groundhog/multiplayermaster/core/retrofit/model/BoxUserInfoResp;)V",
        )
        success_start = callback.index("if-nez v0, :cond_7")
        success_end = callback.index("\n    :goto_1\n", success_start)
        success = callback[success_start:success_end]

        self.assertIn("->b:Z", success)
        opt_in = success.index("->b:Z")
        guard = success.index("if-eqz v3, :cond_local_finish_done", opt_in)
        return_result = success.index("->setResult(I)V", guard)
        finish_activity = success.index("->finish()V", return_result)
        self.assertLess(opt_in, guard)
        self.assertLess(guard, return_result)
        self.assertLess(return_result, finish_activity)

        local_login = method_body(
            LOGIN_ACTIVITY_PATH.read_text(encoding="utf-8"), "m()V"
        )
        dedicated_callback = local_login.index(
            "new-instance v1, Lcom/groundhog/multiplayermaster/ui/user/LoginActivity$3;"
        )
        enable_completion = local_login.index(
            "iput-boolean v2, v1, Lcom/groundhog/multiplayermaster/ui/user/LoginActivity$3;->b:Z",
            dedicated_callback,
        )
        subscribe = local_login.index("Lc/c;->a(Lc/d;)Lc/j;", enable_completion)
        self.assertLess(dedicated_callback, enable_completion)
        self.assertLess(enable_completion, subscribe)

    def test_local_login_sets_the_configured_gate_before_reconnect(self):
        callback = method_body(
            CALLBACK_PATH.read_text(encoding="utf-8"),
            "a(Lcom/groundhog/multiplayermaster/core/retrofit/model/BoxUserInfoResp;)V",
        )
        success_start = callback.index("if-nez v0, :cond_7")
        success_end = callback.index("\n    :goto_1\n", success_start)
        success = callback[success_start:success_end]

        save_token = success.index("->e(Ljava/lang/String;)V")
        local_flag = success.index(
            "iget-boolean v3, p0, Lcom/groundhog/multiplayermaster/ui/user/LoginActivity$3;->b:Z"
        )
        self.assertIn("if-eqz v3, :cond_local_gate_done", success[local_flag:])
        skip_gate = success.index(
            "if-eqz v3, :cond_local_gate_done", local_flag
        )
        set_gate = success.index("->a(Ljava/lang/String;I)V", skip_gate)
        gate_label = success.index(":cond_local_gate_done", set_gate)
        reconnect = success.index("->j()V", gate_label)

        self.assertLess(save_token, local_flag)
        self.assertLess(local_flag, skip_gate)
        self.assertLess(skip_gate, set_gate)
        self.assertLess(set_gate, gate_label)
        self.assertLess(gate_label, reconnect)
        self.assertIn(
            'const-string v4, "__PROJETO_MASTER_SERVER_HOST__"',
            success[skip_gate:set_gate],
        )
        self.assertIn("const/16 v5, 0xbc2", success[skip_gate:set_gate])


if __name__ == "__main__":
    unittest.main()
