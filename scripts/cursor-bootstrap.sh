#!/usr/bin/env bash
# Deterministic, non-secret Cursor Cloud VM startup hook.
set -euo pipefail

export GIT_TERMINAL_PROMPT=0
git config --global core.autocrlf false >/dev/null 2>&1 || true

# Configure non-expiring GitHub CLI auth when Cursor Dashboard Secret PILOT_GH_TOKEN is present.
if [ -n "${PILOT_GH_TOKEN:-}" ] && command -v gh >/dev/null 2>&1; then
  printf '%s' "$PILOT_GH_TOKEN" | gh auth login --with-token >/dev/null 2>&1 || true
  gh auth setup-git >/dev/null 2>&1 || true
fi

# Preserve Claude compaction preference across fresh VM boots without overwriting existing config.
claude_dir="${HOME}/.claude"
claude_settings="${claude_dir}/settings.json"
mkdir -p "$claude_dir"
if command -v python3 >/dev/null 2>&1; then
  python3 - "$claude_settings" <<'PY'
import json
import pathlib
import sys

path = pathlib.Path(sys.argv[1])
data = {}
if path.exists():
    try:
        loaded = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            data = loaded
    except Exception:
        data = {}

model_settings = data.setdefault("modelSettings", {})
if isinstance(model_settings, dict):
    opus_cfg = model_settings.setdefault("claude-opus-5-5", {})
    if isinstance(opus_cfg, dict):
        opus_cfg.setdefault("autoCompactWindow", 500000)

path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
PY
fi

gh_status="unset"
if [ -n "${PILOT_GH_TOKEN:-}" ]; then
  gh_status="configured-via-env"
elif command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  gh_status="logged-in"
fi

echo "cursor-bootstrap ready: node=$(node -v 2>/dev/null || echo none) gh=${gh_status} java=$(java -version 2>&1 | head -n 1 || echo none)"
