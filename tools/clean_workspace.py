#!/usr/bin/env python3
"""
Limpeza do Espaço de Trabalho Local - Projeto Master
Remove caches de build temporários, move dumps de debug do root para docs/debug-dumps/,
e permite opcionalmente apagar as 4 pastas legadas duplicadas (~3GB).
"""
import os
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

LEGACY_DUMP_DIRS = [
    "dnvprojeotmaster",
    "projetomaster",
    "projetomaster-main",
    "projetomasterquedacerto"
]

BUILD_DIRS = [
    ROOT / "app" / "build",
    ROOT / "app" / "dist",
    ROOT / "server" / "dist"
]

DEBUG_PREFIXES = ("logcat-", "window-", "tmp-screen", "projetomaster-screen")


def clean_build_artifacts():
    print("\n--- Limpando pastas de build temporárias ---")
    for b in BUILD_DIRS:
        if b.exists():
            print(f"Removendo {b.relative_to(ROOT)}...")
            shutil.rmtree(b, ignore_errors=True)
    print("Build temporário limpo.")


def organize_root_dumps():
    print("\n--- Organizando dumps de logcat/telas da raiz ---")
    target_dir = ROOT / "docs" / "debug-dumps"
    target_dir.mkdir(parents=True, exist_ok=True)
    
    count = 0
    for item in ROOT.iterdir():
        if item.is_file() and item.name.startswith(DEBUG_PREFIXES):
            dest = target_dir / item.name
            shutil.move(str(item), str(dest))
            count += 1
            
    print(f"{count} arquivo(s) de dump organizados em docs/debug-dumps/.")


def remove_legacy_dumps():
    print("\n--- Removendo pastas de backup legadas duplicadas (~2.85 GB) ---")
    for d_name in LEGACY_DUMP_DIRS:
        p = ROOT / d_name
        if p.exists():
            print(f"Excluindo {d_name}...")
            shutil.rmtree(p, ignore_errors=True)
    print("Pastas duplicadas excluídas com sucesso. ~3GB liberados no seu disco!")


def main():
    import argparse
    parser = argparse.ArgumentParser(description="Limpeza do workspace Projeto Master")
    parser.add_argument("--purge-legacy", action="store_true", help="Apaga as 4 pastas duplicadas (~3GB)")
    parser.add_argument("--all", action="store_true", help="Executa limpeza completa (builds + dumps + legacy)")
    args = parser.parse_args()

    clean_build_artifacts()
    organize_root_dumps()

    if args.purge_legacy or args.all:
        remove_legacy_dumps()
    else:
        print("\n[AVISO] As 4 pastas duplicadas antigas (dnvprojeotmaster, etc.) ainda não foram apagadas do seu disco.")
        print("Para excluí-las e liberar ~3GB no disco, rode:")
        print("  python tools/clean_workspace.py --purge-legacy")


if __name__ == "__main__":
    main()
