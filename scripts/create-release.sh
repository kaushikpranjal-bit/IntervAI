#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/release"
ARCH_DEFAULT="IntervAI-V4.1-final.zip"
ARCHIVE_NAME="${1:-${ARCH_DEFAULT}}"
OUT_ZIP="${OUT_DIR}/${ARCHIVE_NAME}"

mkdir -p "${OUT_DIR}"
rm -f "${OUT_DIR}/IntervAI-clean-release.tar.gz" "${OUT_DIR}"/IntervAI-*.zip "${OUT_ZIP}"

python3 - "${ROOT_DIR}" "${OUT_ZIP}" << 'PY'
import os
import sys
import zipfile

root_dir = os.path.abspath(sys.argv[1])
out_zip = os.path.abspath(sys.argv[2])

EXCLUDE_DIRS = {
    "node_modules",
    "dist",
    "build",
    "coverage",
    ".git",
    "__MACOSX",
    "test-results",
    "playwright-report",
    ".playwright-mcp",
    ".cache",
    "release",
}

EXCLUDE_FILES = {".DS_Store", "Thumbs.db"}

def is_env_secret_file(filename: str) -> bool:
    if filename == ".env.example":
        return False
    return filename == ".env" or filename.startswith(".env.")

def is_archive(filename: str) -> bool:
    lower = filename.lower()
    return lower.endswith((".zip", ".tar", ".tar.gz", ".tgz", ".rar", ".7z"))

count = 0
with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for dirpath, dirnames, filenames in os.walk(root_dir):
        dirnames[:] = sorted(d for d in dirnames if d not in EXCLUDE_DIRS)
        rel_dir = os.path.relpath(dirpath, root_dir)
        for fname in sorted(filenames):
            if fname in EXCLUDE_FILES or is_env_secret_file(fname) or is_archive(fname):
                continue
            # Never bundle user upload binaries in uploads/
            if rel_dir.startswith("server/uploads") and fname != ".gitkeep":
                continue
            full_path = os.path.join(dirpath, fname)
            arc_name = os.path.join("IntervAI", "" if rel_dir == "." else rel_dir, fname)
            zf.write(full_path, arc_name)
            count += 1

print(f"Created clean release archive: {out_zip} ({count} files)")
PY

chmod +x "${ROOT_DIR}/scripts/create-release.sh"
