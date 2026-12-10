# SameDayDesk full CI receipt

Role: VM 19, samedaydesk full CI.
Repo: https://github.com/epistemedeus/samedaydesk
Output branch: ci/dec10-samedaydesk-full-ci
Base: main 7b8f218f9a629e6ecc4a140a6851ec0832c13939
Base commit time from git log: 2026-12-04 07:12:36 -0800
Base subject: Merge pull request #490 from epistemedeus/codex/wave18-robots-20261204t1340
Evidence for the base commit: FILE_ON_MAIN, from git fetch origin main and git log -1.
Pull request: not opened. DEMAND.

Evidence classes used: LIVE, FILE_ON_MAIN, DEMAND, insufficient-evidence.
PR-FILE, ADMIT-ONLY, and source_claim were not needed.
Command rows in sds-ci.json are measurements on this VM. They are not given a source evidence class, except where the log does not show a cause. Those rows are insufficient-evidence.

VM: ubuntu 24.04, node v22.23.5, npm 10.9.9. PostgreSQL 16.16 was installed during the run. pg_config --bindir is /usr/lib/postgresql/16/bin. Chrome is /opt/google/chrome/google-chrome. Docker is not installed.

## Offer cards

The 249 USD buy card is the agent_front_door offer, plain name "One line for your customers' AI". FILE_ON_MAIN: client/src/lib/services.ts sets price 249 and does not set per. client/src/components/Services.tsx renders a Buy control when per is absent. The care entry is /care/buy?offer=agent_front_door. server/lib/care-contract.js stores cents 24900 and mode payment. release/offers.json stores cents 24900, mode payment, and that same entry. client/index.html JSON-LD lists price 249, and the noscript list says "One line for your customers' AI: 249 USD".

server/pricing.js OFFERS includes agent_workflow 14900, agent_mcp_server 34900, machine_payment_route 49900, and agent_storefront 99900. It does not include agent_front_door or keep_it_working. FILE_ON_MAIN.

The same catalog and the same homepage card grid carry the other prices:

| slug | plain name | USD | cadence | buy control | evidence |
| --- | --- | --- | --- | --- | --- |
| agent_workflow | Hand one job to AI | 149 | once | Buy | FILE_ON_MAIN |
| agent_mcp_server | Put your app inside ChatGPT and Claude | 349 | once | Buy, flagship | FILE_ON_MAIN |
| machine_payment_route | Get paid by AI agents | 499 | once | Buy | FILE_ON_MAIN |
| agent_storefront | A shop AI agents can buy from | 999 | once | Buy, best value | FILE_ON_MAIN |
| agent_front_door | One line for your customers' AI | 249 | once | Buy | FILE_ON_MAIN |
| keep_it_working | Keep it working | 100 | month, source per value /mo | Start | FILE_ON_MAIN |

149 and 349 use /checkout?offer=... . 499, 999, 249, and 100 use /care/buy?offer=... . FILE_ON_MAIN, client/src/lib/services.ts PAYMENT_LINKS. 100 is mode subscription in care-contract.js (cents 10000) and release/offers.json (interval month). The noscript line is "Keep it working: 100 USD a month".

LIVE: GET https://samedaydesk.com/ returned HTTP/2 200 at Thu, 10 Dec 2026 11:35:53 GMT. last-modified Fri, 04 Dec 2026 15:17:32 GMT. content-type text/html; charset=utf-8. The User-Agent contact was contact@neomorphic.io. A Set-Cookie header was present and its value was not copied.

LIVE body counts: "149 USD" 5, "249 USD" 3, "349 USD" 3, "499 USD" 3, "999 USD" 3, "100 USD" 3, "100 USD a month" 2. JSON-LD prices 149, 249, 349, 499, 999, and 100 each appear once.

LIVE buy card for 249: aria-label "Buy One line for your customers' AI for 249 USD". Visible text is Buy, a middle dot (U+00B7), then 249 USD. The same grid has Buy aria-labels for 149, 349, 499, and 999, and aria-label "Buy Keep it working for 100 USD a month" with visible text Start, a middle dot, then 100 USD/mo.

Hero copy "Fixed prices from 149 USD." is in client/src/components/Hero.tsx and in the live homepage. FILE_ON_MAIN and LIVE.

## Lint, typecheck, build

| step | command | exit | start | end |
| --- | --- | --- | --- | --- |
| npm-ci-root | npm ci --ignore-scripts --no-audit --no-fund | 0 | 2026-12-10T11:36:29Z | 2026-12-10T11:36:33Z |
| npm-ci-client | npm --prefix client ci --include=dev --ignore-scripts --no-audit --no-fund | 0 | 2026-12-10T11:36:33Z | 2026-12-10T11:36:36Z |
| lint | npm run lint | 1 | 2026-12-10T11:36:36Z | 2026-12-10T11:36:40Z |
| typecheck | npm --prefix client exec -- tsc -b --pretty false, cwd repo root | 1 | 2026-12-10T11:36:40Z | 2026-12-10T11:36:40Z |
| typecheck-client | client tsc -b --pretty false --force | 0 | 2026-12-10T11:38:19Z | 2026-12-10T11:38:23Z |
| typecheck-app | client tsc -p tsconfig.app.json --noEmit --pretty false | 0 | 2026-12-10T11:38:23Z | 2026-12-10T11:38:26Z |
| typecheck-node | client tsc -p tsconfig.node.json --noEmit --pretty false | 0 | 2026-12-10T11:38:23Z | 2026-12-10T11:38:26Z |
| build | npm run build | 0 | 2026-12-10T11:36:40Z | 2026-12-10T11:37:00Z |

Lint exit 1. eslint reported 2 problems (1 error, 1 warning). Error at client/src/lib/firstUseReport.ts:9:38, no-control-regex, unexpected control characters \x00 and \x1f. Warning at client/src/pages/FirstUseReport.tsx:25:5, unused eslint-disable. Human-facing copy was not edited. DEMAND.

The first typecheck exited 1 with TS5083 because the working directory was the repo root and there is no root tsconfig.json. That is a bad invocation, not a client type error. From client/, tsc -b --pretty false --force exited 0, and tsc -p tsconfig.app.json --noEmit and tsc -p tsconfig.node.json --noEmit both exited 0. typecheck-app and typecheck-node share one recorded start and end because they were timed as a pair.

Build exit 0. npm run build runs client ci, the client build (project gateway check, verified feed, og images, tsc -b, vite build, route shells, prerender, public html), then node scripts/check-public-copy.mjs. The copy log ends with: 315 files, 8 with findings. {"process-jargon":20,"negative-self-definition":2} Then: 7 files, 0 with findings. The process exit was 0.

Vendor tsconfig files were not typechecked. Their typecheck status is insufficient-evidence. The file list is in sds-ci.json.

## Tests

Scope: the 67 root package.json scripts whose names start with test:. FILE_ON_MAIN that those scripts exist. 48 exited 0. 19 exited non-zero. Nested package.json test scripts were not started on their own. Their results are insufficient-evidence.

Playwright was not run. FILE_ON_MAIN: no playwright.config, and the browser-smoke tests assert the lockfiles do not contain playwright. research/08-tooling-mcp-analytics.md recommends Playwright. That text was not executed. The browser scripts used system Chrome.

Gradle was not run. FILE_ON_MAIN: no gradlew, build.gradle, or build.gradle.kts.

### Non-zero on the first pass

| script | exit | TAP | note |
| --- | --- | --- | --- |
| test:hosted-useful-visitor | 1 | tests 38, pass 37, fail 1 | patched server failed to start |
| test:relevant-activation | 1 | tests 11, pass 4, fail 7 | Log also reports SOL384_EIN_SOURCE must name the isolated exact EIN175 source before backend.test.mjs loads. Several later failures print readiness_contract_mismatch with 2 !== 0. |
| test:seller-repair-briefs | 1 | tests 9, pass 8, fail 1 | Input did not match /not a repair sale/. |
| test:pulse | 1 | tests 73, pass 70, fail 3 | Default binary path is /usr/lib/postgresql/17/bin. This VM has PostgreSQL 16.16 at /usr/lib/postgresql/16/bin. PULSE_PG_BIN was unset on the first run. |
| test:neomorphic-opportunity | 1 | tests 15, pass 2, fail 12, skipped 1 | Nothing was listening on 127.0.0.1:55432. The compose file vendor/neomorphic-opportunity/services/earned-work/docker-compose.yml maps that port. Docker is not installed on this VM. |
| test:publish-preserved-client | 1 | tests 6, pass 2, fail 4 | This run followed npm run build, which had rewritten tracked client/dist. The failure text is baseline_mismatch: .vite/manifest.json. |
| test:managed-platform | 1 | tests 15, pass 14, fail 1 | materialize stage returned fixture_failure. |
| test:browser-desktop | 1 | tests 2, pass 1, fail 1 | Chrome ran. Failures include body missing operator clock, an x402 h1 missing AI agents pay, and an AI readiness h1 missing visible to AI search, plus body missing JSON-LD. |
| test:browser-mobile | 1 | tests 2, pass 1, fail 1 | Same class of visible-copy mismatches as the desktop smoke, including body missing operator clock. |
| test:geo5-guides | 1 | tests 8, pass 7, fail 1 | Failure names client/public/llms.txt for the check that marketing customer surfaces do not name Neomorphic. |
| test:recurring-job-recipes | 1 | tests 90, pass 83, fail 4, skipped 3 | Failures name a missing sibling checkout epistemedeus/x402-url-extractor with package name x402-merchant, or MERCHANT_INPUT_ROOT. |
| test:portfolio-search-readiness:live | 1 | no TAP summary | CLI JSON ok false. Printed totals ok 31, missing 6, invalid 1, not_applicable 4. probeCount 50. |
| test:buyer-runtimes | 1 | tests 12, pass 10, fail 2 | One failure is '$0.005' !== 0.005. The other is Bazaar search returned no extract resource. |
| test:foundry-generation | 1 | tests 15, pass 0, fail 15 | FOUNDRY_TEST_NODE_2218 must name official Node22.18.0. |
| test:foundry-private-pass | 1 | no TAP summary | npm output is only the script banner. A direct withoutHostUtilities call returned code 1, reason null, and empty stdout. runBounded keeps stdout and drops stderr. /tmp/cpython-standalone.tar.gz was absent. Cause of the exit is insufficient-evidence. |
| test:foundry-runtime-progress | 1 | tests 9, pass 1, fail 8 | fixture_startup_failure. |
| test:foundry-runtime-layout | 1 | tests 8, pass 0, fail 8 | First failure body includes {"code":1,"reason":null,"exited":true,"stdoutSha256":"6c4a54f7fd608a7a31015a4711ecf30ff48a5f611c90d243d2c7a066b73a3435"} and 1 !== 0. |
| test:foundry-contribution-transport | 1 | no TAP summary | Same harness and same empty-stdout exit 1 as test:foundry-private-pass. Cause is insufficient-evidence. |
| test:machine-services | 1 | tests 69, pass 68, fail 1 | getaddrinfo ENOTFOUND localhost.localdomain. |

### Follow-up runs

These do not replace the first-pass exits. They record a later command with a stated environment change.

| script | exit | TAP | note |
| --- | --- | --- | --- |
| rerun-pulse | 0 | tests 82, pass 82, fail 0 | PULSE_PG_BIN=/usr/lib/postgresql/16/bin, which is pg_config --bindir. Exit 0, 82 pass, 0 fail. |
| rerun-machine-services | 0 | tests 69, pass 69, fail 0 | After adding 127.0.0.1 localhost.localdomain to /etc/hosts, exit 0, 69 pass, 0 fail. |
| rerun-publish-preserved-client | 1 | tests 6, pass 2, fail 4 | client/dist was restored to the base commit before this rerun. The failure text changed to extra_member_refused. Exit remained 1. |
| rerun-foundry-private-pass | 1 | no TAP summary | Repeated with PULSE_PG_BIN set. Still exit 1 with only the npm banner. Cause remains insufficient-evidence. |
| rerun-foundry-contribution-transport | 1 | no TAP summary | Repeated with PULSE_PG_BIN set. Still exit 1 with only the npm banner. Cause remains insufficient-evidence. |
| rerun-neomorphic-opportunity | 1 | tests 15, pass 2, fail 12, skipped 1 | initdb cluster failed to start: could not create lock file /var/run/postgresql/.s.PGSQL.55432.lock: Permission denied. The test still saw ECONNREFUSED. This rerun did not exercise the host tests. |
| rerun2-neomorphic-opportunity | 0 | tests 15, pass 14, fail 0, skipped 1 | A disposable PostgreSQL 16 cluster listened on 127.0.0.1:55432 with a writable socket directory and trust auth. Exit 0, 14 pass, 0 fail, 1 skipped. |

test:foundry-generation was not rerun. Every case failed with FOUNDRY_TEST_NODE_2218 must name official Node22.18.0. This VM is node v22.23.5. The test bodies were not reached. insufficient-evidence for those bodies.

test:portfolio-discovery:live exited 0. Its JSON printed ok true and totals ok 19, missing 0, invalid 0, not_applicable 2.

test:machine-services:url-extract-vendor exited 0 and printed "verified 10 vendored files".

npm run test:l08-agent-repair exited 0 and left tools/l08-agent-repair/MAINT-HANDOFF.json and TASK-READINESS-RECEIPT.json modified. npm run build left tracked client/dist files modified. Those paths were restored to the base tree and are not part of this commit. DEMAND: commit only the two receipt files.

Full command times, TAP objects, and offer place lists are in ci-receipts/sds-ci.json.
