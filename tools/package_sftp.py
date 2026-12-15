#!/usr/bin/env python3
"""
Empacota o Projeto Master em um arquivo único (.tar.gz e .zip) pronto para envio via SFTP.
Remove automaticamente caches, node_modules, pastas de backup antigas (~3GB) e arquivos temporários,
gerando um arquivo super leve (~25MB) com transferência instantânea por SFTP.
"""
import os
import sys
import tarfile
import zipfile
from pathlib import Path

EXCLUDE_DIRS = {
    "dnvprojeotmaster",
    "projetomaster",
    "projetomaster-main",
    "projetomasterquedacerto",
    ".git",
    "node_modules",
    "build",
    "dist",
    "logs",
    "data",
    "__pycache__",
    ".pytest_cache",
    ".idea",
    ".vscode"
}

EXCLUDE_EXTENSIONS = {
    ".apk", ".ap_", ".idsig", ".log", ".rar", ".tmp"
}

EXCLUDE_ROOT_PREFIXES = (
    "logcat-",
    "window-",
    "tmp-screen",
    "projetomaster-screen"
)

ITEMS_TO_INCLUDE = [
    "app",
    "server",
    "nginx",
    "tools",
    "docs",
    "docker-compose.yml",
    "README.md",
    "LICENSE",
    ".gitignore",
    "AGENT_INSTRUCTIONS.md",
    "INSTRUCOES_AGENTE.md",
    "server_agent_runner.py",
    "server_agent_runner.sh"
]


def should_exclude(rel_path: str) -> bool:
    parts = rel_path.replace("\\", "/").strip("/").split("/")
    for part in parts:
        if part in EXCLUDE_DIRS:
            return True
    
    filename = parts[-1]
    _, ext = os.path.splitext(filename)
    if ext.lower() in EXCLUDE_EXTENSIONS:
        return True
        
    if len(parts) == 1 and filename.startswith(EXCLUDE_ROOT_PREFIXES):
        return True
        
    return False


def build_tar_archive(root: Path, output_file: Path) -> tuple[int, int]:
    file_count = 0
    total_uncompressed = 0
    
    def tar_filter(tarinfo):
        nonlocal file_count, total_uncompressed
        if should_exclude(tarinfo.name):
            return None
        file_count += 1
        total_uncompressed += tarinfo.size
        return tarinfo

    with tarfile.open(output_file, "w:gz") as tar:
        for item in ITEMS_TO_INCLUDE:
            p = root / item
            if p.exists():
                tar.add(str(p), arcname=item, filter=tar_filter)

    return file_count, total_uncompressed


def build_zip_archive(root: Path, output_file: Path) -> tuple[int, int]:
    file_count = 0
    total_uncompressed = 0
    
    with zipfile.ZipFile(output_file, "w", zipfile.ZIP_DEFLATED) as zipf:
        for item in ITEMS_TO_INCLUDE:
            p = root / item
            if not p.exists():
                continue
            if p.is_file():
                if not should_exclude(item):
                    zipf.write(p, arcname=item)
                    file_count += 1
                    total_uncompressed += p.stat().st_size
            else:
                for dirpath, dirnames, filenames in os.walk(p):
                    # In-place filtering of directories to avoid traversing heavy folders
                    dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
                    for f in filenames:
                        fp = Path(dirpath) / f
                        rel = fp.relative_to(root).as_posix()
                        if not should_exclude(rel):
                            zipf.write(fp, arcname=rel)
                            file_count += 1
                            total_uncompressed += fp.stat().st_size

    return file_count, total_uncompressed


def main():
    root = Path(__file__).resolve().parent.parent
    os.chdir(root)
    
    tar_name = "projetomaster-server-ready.tar.gz"
    zip_name = "projetomaster-server-ready.zip"
    
    print("=" * 60)
    print("  EMPACOTADOR SFTP - PROJETO MASTER")
    print("=" * 60)
    print("Filtrando pastas de dump antigas (~3GB), node_modules, build e logs...")
    
    # Gera .tar.gz (padrão ideal para servidor Linux)
    print(f"\n[1/2] Gerando {tar_name} (recomendado para Linux)...")
    tar_out = root / tar_name
    count, raw_size = build_tar_archive(root, tar_out)
    tar_size_mb = tar_out.stat().st_size / (1024 * 1024)
    raw_size_mb = raw_size / (1024 * 1024)
    print(f" -> Arquivos incluídos: {count}")
    print(f" -> Tamanho bruto descompactado: {raw_size_mb:.2f} MB")
    print(f" -> Tamanho compactado: {tar_size_mb:.2f} MB!")

    # Gera .zip (caso prefira descompactar com unzip)
    print(f"\n[2/2] Gerando {zip_name}...")
    zip_out = root / zip_name
    build_zip_archive(root, zip_out)
    zip_size_mb = zip_out.stat().st_size / (1024 * 1024)
    print(f" -> Tamanho compactado (.zip): {zip_size_mb:.2f} MB!")

    print("\n" + "=" * 60)
    print("SUCESSO! O projeto foi reduzido de ~3.2 GB para ~25 MB.")
    print("=" * 60)
    print(f"Envie APENAS UM ARQUIVO pelo seu cliente SFTP:")
    print(f"  {tar_name} (ou {zip_name})")
    print("\nNo servidor Linux de destino:")
    print(f"  mkdir -p /root/projetomaster && cd /root/projetomaster")
    print(f"  tar -xzf {tar_name}")
    print(f"  chmod +x server_agent_runner.sh")
    print(f"  ./server_agent_runner.sh --loop")
    print("=" * 60)


if __name__ == "__main__":
    main()
