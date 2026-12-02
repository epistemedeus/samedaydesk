# Site protocol CI

The CI jobs consume the maintained Pilot NF-1 health checks and NF-2 composite
action on the mounted site or preserved site output. The staged action and CLI
come from Pilot commit `448c973e36cc74006c52aae99be2e9e5b30d9d71` at
`.github/actions/mcp-a2a-conformance/action.yml` and
`tools/mcp-a2a-validator/validate.mjs`. The shared source directory records the
upstream pins for the other three files. The installer checks the five source
digests before staging the original layout.

Other site repositories can check out this directory and
`tools/protocol-conformance/shared` at an immutable SameDayDesk commit. The
normal jobs need no private repository credentials or live service credentials.
