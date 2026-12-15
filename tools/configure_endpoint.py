#!/usr/bin/env python3
import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse, urlunparse


URL_PLACEHOLDER = "__PROJETO_MASTER_SERVER_URL__"
HOST_PLACEHOLDER = "__PROJETO_MASTER_SERVER_HOST__"
SERVER_CONFIG = Path("assets/ServerAreaConfig.json")


class PlaceholderNotFoundError(RuntimeError):
    pass


@dataclass
class ConfigureResult:
    files_changed: int = 0
    replacements: int = 0


def normalize_server_url(value: str) -> str:
    parsed = urlparse(value.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("server URL must include http:// or https:// and a host")
    if parsed.params or parsed.query or parsed.fragment:
        raise ValueError("server URL must not include params, query, or fragment")

    path = parsed.path.rstrip("/")
    return urlunparse((parsed.scheme, parsed.netloc, path, "", "", ""))


def server_host(server_url: str) -> str:
    return urlparse(server_url).hostname or ""


def rewrite_server_config(path: Path, server_url: str, dry_run: bool) -> tuple[bool, int]:
    data = json.loads(path.read_text(encoding="utf-8"))
    replacements = 0

    for entry in data:
        if isinstance(entry, dict) and entry.get("ServerIP") == URL_PLACEHOLDER:
            entry["ServerIP"] = server_url
            replacements += 1

    if replacements and not dry_run:
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    return replacements > 0, replacements


def rewrite_text_file(path: Path, server_url: str, host: str, dry_run: bool) -> tuple[bool, int]:
    text = path.read_text(encoding="utf-8")
    replacements = text.count(URL_PLACEHOLDER) + text.count(HOST_PLACEHOLDER)
    if replacements == 0:
        return False, 0

    new_text = text.replace(URL_PLACEHOLDER, server_url).replace(HOST_PLACEHOLDER, host)
    if not dry_run:
        path.write_text(new_text, encoding="utf-8")
    return True, replacements


def iter_placeholder_files(root: Path):
    app_root = root / "app" if (root / "app").exists() else root
    for base in (app_root / "smali", app_root / "smali_classes2"):
        if base.exists():
            yield from base.rglob("*.smali")


def configure(project_root: Path, server_url_value: str, dry_run: bool = False) -> ConfigureResult:
    root = project_root.resolve()
    server_url = normalize_server_url(server_url_value)
    host = server_host(server_url)
    result = ConfigureResult()

    app_root = root / "app" if (root / "app").exists() else root
    config_path = app_root / SERVER_CONFIG
    if config_path.exists():
        changed, replacements = rewrite_server_config(config_path, server_url, dry_run)
        result.files_changed += int(changed)
        result.replacements += replacements

    for path in iter_placeholder_files(root):
        changed, replacements = rewrite_text_file(path, server_url, host, dry_run)
        result.files_changed += int(changed)
        result.replacements += replacements

    if result.replacements == 0:
        raise PlaceholderNotFoundError(
            f"no {URL_PLACEHOLDER} or {HOST_PLACEHOLDER} placeholders found under {root}"
        )

    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Configure Projeto Master app server endpoint.")
    parser.add_argument("server_url", help="Server URL, for example http://192.168.0.150:3000")
    parser.add_argument("--project-root", default=".", help="Repository root. Defaults to current directory.")
    parser.add_argument("--dry-run", action="store_true", help="Report changes without writing files.")
    args = parser.parse_args()

    result = configure(Path(args.project_root), args.server_url, args.dry_run)
    mode = "Would update" if args.dry_run else "Updated"
    print(f"{mode} {result.files_changed} file(s), {result.replacements} replacement(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
