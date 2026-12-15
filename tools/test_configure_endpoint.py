import json
import tempfile
import unittest
from pathlib import Path

import configure_endpoint


SERVER_CONFIG = [
    {"ServerArea": "North America", "ServerIP": "http://52.71.40.7", "CountryCode": "US"},
    {"ServerArea": "South America", "ServerIP": "__PROJETO_MASTER_SERVER_URL__", "CountryCode": "BR"},
]


class ConfigureEndpointTests(unittest.TestCase):
    def make_project(self):
        tmp = tempfile.TemporaryDirectory()
        root = Path(tmp.name)
        assets = root / "app" / "assets"
        smali = root / "app" / "smali" / "com" / "example"
        assets.mkdir(parents=True)
        smali.mkdir(parents=True)
        (assets / "ServerAreaConfig.json").write_text(json.dumps(SERVER_CONFIG), encoding="utf-8")
        (smali / "Api.smali").write_text(
            "\n".join(
                [
                    '    const-string v0, "__PROJETO_MASTER_SERVER_URL__"',
                    '    const-string v1, "__PROJETO_MASTER_SERVER_HOST__"',
                    '    const-string v2, "http://mcapi.mcpemaster.com"',
                ]
            ),
            encoding="utf-8",
        )
        return tmp, root

    def test_rewrites_json_and_smali_placeholders_only(self):
        tmp, root = self.make_project()
        with tmp:
            result = configure_endpoint.configure(root, "http://192.168.0.150:3000", dry_run=False)

            config = json.loads((root / "app" / "assets" / "ServerAreaConfig.json").read_text(encoding="utf-8"))
            smali_text = (root / "app" / "smali" / "com" / "example" / "Api.smali").read_text(encoding="utf-8")

            self.assertEqual(config[1]["ServerIP"], "http://192.168.0.150:3000")
            self.assertIn('"http://192.168.0.150:3000"', smali_text)
            self.assertIn('"192.168.0.150"', smali_text)
            self.assertIn('"http://mcapi.mcpemaster.com"', smali_text)
            self.assertEqual(result.files_changed, 2)
            self.assertEqual(result.replacements, 3)

    def test_dry_run_reports_without_writing(self):
        tmp, root = self.make_project()
        with tmp:
            result = configure_endpoint.configure(root, "https://example.com/projeto", dry_run=True)

            config_text = (root / "app" / "assets" / "ServerAreaConfig.json").read_text(encoding="utf-8")
            smali_text = (root / "app" / "smali" / "com" / "example" / "Api.smali").read_text(encoding="utf-8")

            self.assertIn("__PROJETO_MASTER_SERVER_URL__", config_text)
            self.assertIn("__PROJETO_MASTER_SERVER_URL__", smali_text)
            self.assertEqual(result.files_changed, 2)
            self.assertEqual(result.replacements, 3)

    def test_rejects_values_that_are_not_http_urls(self):
        for value in ["192.168.0.150:3000", "ftp://example.com", "http://"]:
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    configure_endpoint.normalize_server_url(value)

    def test_missing_placeholders_are_reported(self):
        tmp, root = self.make_project()
        with tmp:
            (root / "app" / "smali" / "com" / "example" / "Api.smali").write_text(
                'const-string v0, "http://already-configured"',
                encoding="utf-8",
            )
            (root / "app" / "assets" / "ServerAreaConfig.json").write_text(
                json.dumps([{"ServerArea": "South America", "ServerIP": "http://already-configured"}]),
                encoding="utf-8",
            )

            with self.assertRaises(configure_endpoint.PlaceholderNotFoundError):
                configure_endpoint.configure(root, "http://192.168.0.150:3000", dry_run=False)


if __name__ == "__main__":
    unittest.main()
