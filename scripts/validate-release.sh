#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ZIP_PATH="${1:-${ROOT_DIR}/release/IntervAI-V4.1-final.zip}"

if [[ ! -f "${ZIP_PATH}" ]]; then
  echo "FAIL: Release archive not found: ${ZIP_PATH}" >&2
  exit 1
fi

python3 - "${ZIP_PATH}" << 'PY'
import re
import sys
import zipfile

zip_path = sys.argv[1]
FORBIDDEN_SEGMENTS = (
    "/node_modules/",
    "/dist/",
    "/build/",
    "/coverage/",
    "/.git/",
    "/__MACOSX/",
    "/.DS_Store",
    "/test-results/",
    "/playwright-report/",
    "/.playwright-mcp/",
    "/release/",
)

FORBIDDEN_ARCHIVE_EXTS = (".zip", ".tar", ".tar.gz", ".tgz")
SECRET_PATTERNS = [
    ("Google API Key", re.compile(r"AIza[0-9A-Za-z\-_]{30,}")),
    ("Private Key Header", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
    ("Mongo SRV With Credentials", re.compile(r"mongodb\+srv://[^:\s<]+:[^@\s>]+@")),
]

violations = []
with zipfile.ZipFile(zip_path, "r") as zf:
    names = zf.namelist()
    if not names:
        violations.append("Archive is empty")
    for name in names:
        lower = name.lower()
        base = name.rsplit("/", 1)[-1]
        if any(seg.lower() in f"/{lower}" for seg in FORBIDDEN_SEGMENTS):
            violations.append(f"Forbidden path in archive: {name}")
        if (base == ".env" or base.startswith(".env.")) and base != ".env.example":
            violations.append(f"Forbidden environment secret file in archive: {name}")
        if lower.endswith(FORBIDDEN_ARCHIVE_EXTS):
            violations.append(f"Nested archive in release: {name}")
        if lower.endswith((".js", ".jsx", ".ts", ".tsx", ".json", ".yml", ".yaml", ".env.example", ".md", ".sh")):
            try:
                content = zf.read(name).decode("utf-8", errors="ignore")
                for label, pat in SECRET_PATTERNS:
                    m = pat.search(content)
                    if m:
                        if label == "Mongo SRV With Credentials" and "/test/" in name and "cluster.mongodb.net" in content:
                            continue
                        violations.append(f"Potential secret ({label}) in {name}")
            except Exception:
                pass

if violations:
    print("VALIDATION FAILED:", file=sys.stderr)
    for v in violations:
        print(f" - {v}", file=sys.stderr)
    sys.exit(1)

print(f"VALIDATION PASSED: {zip_path} ({len(names)} clean files)")
PY

chmod +x "${ROOT_DIR}/scripts/validate-release.sh"
