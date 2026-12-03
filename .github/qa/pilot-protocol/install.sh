#!/usr/bin/env bash
# Stage unmodified Pilot sources in their upstream layout for the composite action.
set -euo pipefail
target=$(realpath -m "${1:?Supply the action staging directory}")
cd "$(dirname "$0")/../../.."
sha256sum --check --strict .github/qa/pilot-protocol/SHA256SUMS
install -Dm644 .github/qa/pilot-protocol/action.yml "$target/.github/actions/mcp-a2a-conformance/action.yml"
install -Dm644 .github/qa/pilot-protocol/validate.mjs "$target/tools/mcp-a2a-validator/validate.mjs"
for file in validators.mjs jcs-jws.mjs; do
  install -Dm644 "tools/protocol-conformance/shared/$file" "$target/tools/mcp-a2a-validator/$file"
done
install -Dm644 tools/protocol-conformance/shared/pilot-live-health-check.mjs "$target/tools/ops/pilot-live-health-check.mjs"
