var e={archive:`/kit/distribution-repair-ab84d79b0272.tar.gz`,sha256:`64a97dab335aa82d80d9e4384ef8ec89d0bc0920aa844a19b4c2534ad5be5c13`,bytes:76599,discovery:`/discovery/distribution-repair.json`,record04:`0e703bd4682894df4e1d25c61b594cac49f2463c`,record05:`a7e2cd7a2223e2aa7e7e09eebf3695aba4731205`,dist08:`ea000772cdbd6d5df7174369dcef9aa2270e5723`,nl06:`76c0732b241beaa569f05a7394fdbf49604ffb66`},t={archive:`/kit/s178-consumer-repeat-kit.tgz`,sha256:`04e9b6f382eedd91ae27b0d0faa68abbee7c26a1f06f52e415cb5a5884dfe05d`,bytes:718948,discovery:`/discovery/consumer-repeat.json`,sourceRepo:`epistemedeus/x402-url-extractor`,sourceCommit:`e7a53c48a2db5393e1e340e5d43143547f79dbd7`,reviewedSource:`361460288e96d43da2f215e158fad96745507fde`,packageId:`s178-consumer-repeat-kit`,invokesPricedExecution:!1},n={packageId:`useful-jobs`,version:`1.4.7`,archive:`/for-agents/useful-jobs/useful-jobs-1.4.7.tar.gz`,kitArchive:`/kit/useful-jobs-1.4.7.tar.gz`,sha256:`e2e9b44e4d7318ac55052953318f05e53dbc121ab02e2762e34c919ac5469dec`,bytes:5255824,discovery:`/discovery/useful-jobs.json`,catalog:`/for-agents/useful-jobs/catalog.json`,outcomes:`/for-agents/useful-jobs/jobs-outcomes.json`,sourceRepo:`epistemedeus/samedaydesk`,sourceCommit:`27f0730604adf236e0f3ad818a30b5f43be6e656`,archiveFreeze:`27f0730604adf236e0f3ad818a30b5f43be6e656`,reviewedSource:`27f0730604adf236e0f3ad818a30b5f43be6e656`,node:`>=22`,offline:!0,purchaseAuthority:!1,paidHostedClaim:!1,schedulerDaemon:!1,rootName:`useful-jobs-1.4.7`,cli:`bin/useful-jobs.mjs`,jobs:[`lockfile-pin-delta`,`json-schema-webhook-drift`,`route-table-diff`,`page-change-offline-job`,`api-upgrade-brief`,`vendor-budget-impact`,`feed-agenda`,`evidence-ci-annotation`,`listing-repair-packet`,`repeat-job-record`],newlyReviewedJobIds:[`lockfile-pin-delta`,`json-schema-webhook-drift`,`route-table-diff`,`page-change-offline-job`,`vendor-budget-impact`],inheritedJobIds:[`api-upgrade-brief`,`feed-agenda`,`evidence-ci-annotation`,`listing-repair-packet`,`repeat-job-record`],previous:{version:`1.4.0`,archive:`/for-agents/useful-jobs/useful-jobs-1.4.0.tar.gz`,kitArchive:`/kit/useful-jobs-1.4.0.tar.gz`,sha256:`2b1949189f0ad2e3c1bd5f7a43f7eda800fd5f0dc3a395415689feee0419ff4f`,bytes:2575215,rootName:`useful-jobs-1.4.0`},immutableArchives:[{version:`1.0.0`,archive:`/for-agents/useful-jobs/useful-jobs-1.0.0.tar.gz`,kitArchive:`/kit/useful-jobs-1.0.0.tar.gz`,sha256:`6bf650391fad4fa658a7959e9717fc5499faf4caffa0a39f67c6c2ee033bdb51`,bytes:2522418,rootName:`useful-jobs-1.0.0`},{version:`1.1.0`,archive:`/for-agents/useful-jobs/useful-jobs-1.1.0.tar.gz`,kitArchive:`/kit/useful-jobs-1.1.0.tar.gz`,sha256:`de8ebee19ffd5d9019fa7988291fe37d861e7bf3f5ee7dd341c9d2f0f0065534`,bytes:2577606,rootName:`useful-jobs-1.1.0`},{version:`1.2.0`,archive:`/for-agents/useful-jobs/useful-jobs-1.2.0.tar.gz`,kitArchive:`/kit/useful-jobs-1.2.0.tar.gz`,sha256:`dec31ea66f1605fb9578c7d15c9583b130c6e2c0b82b5e6b93422381a04461eb`,bytes:2579117,rootName:`useful-jobs-1.2.0`},{version:`1.3.0`,archive:`/for-agents/useful-jobs/useful-jobs-1.3.0.tar.gz`,kitArchive:`/kit/useful-jobs-1.3.0.tar.gz`,sha256:`bc4db0ec83109852b8fdbd542d10d515c0053a30dd9b93836c9ad7c738510b6c`,bytes:2574904,rootName:`useful-jobs-1.3.0`},{version:`1.4.0`,archive:`/for-agents/useful-jobs/useful-jobs-1.4.0.tar.gz`,kitArchive:`/kit/useful-jobs-1.4.0.tar.gz`,sha256:`2b1949189f0ad2e3c1bd5f7a43f7eda800fd5f0dc3a395415689feee0419ff4f`,bytes:2575215,rootName:`useful-jobs-1.4.0`}]},r=`https://samedaydesk.com`,i=`https://agents.samedaydesk.com`,a=`https://github.com/epistemedeus/x402-url-extractor`,o=`ef46e2b5213b9436e5cc4339a159c8ae837db880`,ee=`f9dd59ae`,te=`0.2.3`,s=`examples/customer-x402`,c=Object.freeze({C31:Object.freeze({label:`page-change compare`,reportSchema:`pilot/page-change-brief/v1`,httpProduct:`samedaydesk-page-change-http`,httpSchema:`samedaydesk.page-change-http.v0`,route:`${i}/recipes/page-change`,health:`${i}/recipes/page-change/health`,openapi:`${i}/recipes/page-change/openapi.json`,requiredFields:Object.freeze([`before`,`after`,`fields`])}),C34:Object.freeze({label:`extract-batch record + skills discovery`,product:`samedaydesk-extract-batch`,schemaVersion:`samedaydesk.extract-batch.v0`,skillsIndex:`${i}/.well-known/skills/index.json`,requiredTopFields:Object.freeze([`ok`,`product`,`schemaVersion`,`quote`,`jobId`,`jobStatus`,`stopReason`,`partial`,`sources`,`accounting`,`costInputs`,`charged`,`boundary`])})}),l=`${a}/blob/${o}/plugins/samedaydesk-extract/skills/explicit-record/SKILL.md`,u=Object.freeze([Object.freeze({label:`HTTP action catalog`,href:`${i}/api/actions`}),Object.freeze({label:`x402 resource manifest`,href:`${i}/.well-known/x402`}),Object.freeze({label:`Health, prices, and protocol route counts`,href:`${i}/healthz`}),Object.freeze({label:`Paid MCP`,href:`${i}/mcp`}),Object.freeze({label:`Gateway llms.txt`,href:`${i}/llms.txt`}),Object.freeze({label:`OpenAPI`,href:`${i}/openapi.json`})]),d=[`git clone ${a}.git`,`cd x402-url-extractor`,`git checkout ${o}`,`cd ${s}`,`node --version # must report v22.x`,`npm ci`,`npm start`].join(`
`),f=[`npm run page-change -- job --job ./fixtures/page-change/customer-job/job.json`,`npm run page-change -- compare \\`,`  --before ./fixtures/page-change/customer-job/before.json \\`,`  --after ./fixtures/page-change/customer-job/after.json \\`,`  --fields title,description,headings \\`,`  --format text`].join(`
`),ne=[`npm run record -- \\`,`  --input ./fixtures/record/product-jsonld/delivery/extract-batch.json \\`,`  --mapping ./fixtures/record/required-sku/mapping.json \\`,`  --schema ./fixtures/record/required-sku/schema.json \\`,`  --out /tmp/samedaydesk-record-required-sku`].join(`
`),p=[`NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"`,`node tools/result-reuse/cli.mjs preview \\`,`  --input tools/result-reuse/fixtures/accepted-page-change.json \\`,`  --task-id vendor-watch --subject vendor-page-result --sequence 1 --clock "$NOW"`,`node tools/result-reuse/cli.mjs export \\`,`  --input tools/result-reuse/fixtures/accepted-page-change.json \\`,`  --task-id vendor-watch --subject vendor-page-result --sequence 1 --clock "$NOW" \\`,`  --opt-in --out /tmp/samedaydesk-reuse-observation.json`].join(`
`),m=[`# Required: --prior, --schedule, --clock, --fields; plus one of --current-fixture | --live-safe | --sources | --candidate | --issue-url | --issue-fixture`,`node tools/recurring-job-recipes/cli.mjs --list`,`node tools/recurring-job-recipes/cli.mjs --recipe source-change-alert \\`,`  --prior tools/recurring-job-recipes/fixtures/priors/source-change.prior.json \\`,`  --current-fixture tools/recurring-job-recipes/fixtures/current/example-unchanged.json \\`,`  --fields title --schedule daily --clock 2026-09-09T16:00:00.000Z --horizon 168`,`node tools/recurring-job-recipes/cli.mjs --recipe issue-to-work-brief \\`,`  --prior tools/recurring-job-recipes/fixtures/priors/issue-brief.prior.json \\`,`  --issue-url https://github.com/epistemedeus/samedaydesk/issues/1 \\`,`  --schedule weekly --clock 2026-09-09T16:00:00.000Z`,`node tools/recurring-job-recipes/cli.mjs --recipe buyer-setup-trace \\`,`  --schedule once --clock 2026-09-09T16:00:00.000Z`].join(`
`),h=[`# Live free inspection only. Stops at unpaid 402. Never signs. Never infers wallet ownership from payTo.`,`# Local merchant: sibling x402-url-extractor (name x402-merchant) or MERCHANT_INPUT_ROOT. Pin ${ee}. No network clone.`,`node tools/recurring-job-recipes/cli.mjs --recipe buyer-setup-trace \\`,`  --schedule once --clock "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \\`,`  --gateway-origin https://agents.samedaydesk.com`].join(`
`),g=`/for-agents`,re=`Fresh web data for agents, 0.01 USDC a batch | SameDayDesk`,ie=`Your agent sends up to five web pages and the fields it wants and gets clean JSON back: 0.01 USDC a batch over x402, no key or account. Free local tools compare, map and reuse the results.`,_=`${r}${g}`,ae=`/x402`,oe=`x402 vs MPP: Agent Payments with HTTP and MCP | SameDayDesk`,se=`Compare x402 and MPP payment messages, connect through HTTP or MCP, and buy web data or checks per call. Inspect the gateway price before your agent approves a payment.`,ce=`${r}${ae}`,le=`x402 or MPP: your agent`,v=`pays per call`,y=`x402 and MPP both use HTTP 402 to return payment terms before a paid response. In x402 v2, the server sends PAYMENT-REQUIRED and the client replies with PAYMENT-SIGNATURE. MPP sends its challenge in WWW-Authenticate and accepts a payment credential in Authorization. Use the protocol your client supports.`,b=`Connect your assistant through MCP, or use HTTP directly, then follow the payment terms returned by the gateway: MCP is the tool connection, and the gateway sets the payment. Start with the unpaid quote and inspect its amount and recipient before approving anything.`;function ue(e,t){let n=e.title;e.title=t.title;let r=[[`meta[name="description"]`,`content`,t.description],[`link[rel="canonical"]`,`href`,t.canonical],[`meta[property="og:url"]`,`content`,t.canonical],[`meta[property="og:title"]`,`content`,t.title],[`meta[property="og:description"]`,`content`,t.description],[`meta[name="twitter:title"]`,`content`,t.title],[`meta[name="twitter:description"]`,`content`,t.description]].map(([t,n,r])=>{let i=e.querySelector(t),a=i?.getAttribute(n)??null;return i?.setAttribute(n,r),{element:i,attribute:n,previous:a}});return()=>{e.title=n;for(let{element:e,attribute:t,previous:n}of r)n===null?e?.removeAttribute(t):e?.setAttribute(t,n)}}function x(){return u.map(e=>`<li><a href="${e.href}">${e.label}</a></li>`).join(``)}var de=`
      <h1>Fresh web data for your agent, and free tools to use it</h1>
      <p>
        Your agent sends up to five public web pages and the fields it wants to <code>POST /extract/batch</code>, and gets them back as clean JSON. 0.01 USDC a batch, paid per call with x402: no key, account or subscription. Comparing, mapping and reusing what you already fetched is free and runs on your own machine.
      </p>
      <p>
        Every page you asked for comes back with a row, including the ones that failed, so your agent always knows what it has. The full list of paid HTTP and MCP tools is on the live gateway, linked below.
      </p>
      <h2>Job 1. Fetch fields from up to five pages</h2>
      <p>
        Public customer example ${te} at
        <a href="${a}/tree/${o}/${s}">${a}/tree/${o}/${s}</a>.
        Needs Node.js 22 and a Git checkout. The default commands show the price and terms first and sign nothing. Inspect and edit <code>fixtures/authorization-batch.json</code> yourself before any <code>--approve</code>
        purchase. If a payment's outcome is unknown, reconcile it rather than paying again.
      </p>
      <pre><code>${d}</code></pre>
      <p>
        Backward-compatible single URL: <code>GET ${i}/extract</code>. The practical
        multi-URL job is <code>POST ${i}/extract/batch</code>.
      </p>
      <h2>Job 2. Compare explicit fields from two already-held observations</h2>
      <p>
        From the same <code>${s}</code> directory after <code>npm ci</code>. Free and local: name the fields you care about and see exactly what changed between two runs. Rows that only moved are reported as moved, not changed.
      </p>
      <pre><code>${f}</code></pre>
      <h2>Job 3. Map already-held JSON into buyer records</h2>
      <p>
        From the same pinned checkout and directory, the explicit-record CLI maps only buyer-named
        JSON Pointers and validates the result against the buyer's local JSON Schema. It does not
        fetch or infer. In the product and organization/contact examples, missing <code>sku</code>
        and <code>email</code> are optional. The command below is a separate truthful required-field
        example: it keeps one usable product record, labels the row missing required <code>sku</code>
        invalid, accounts for the failed source row, writes all three artifacts, and exits 1.
        <a href="${l}">Read the pinned explicit-record workflow</a>.
      </p>
      <pre><code>${ne}</code></pre>
      <h2>Job 4. Save a result so the next agent can reuse it</h2>
      <p>
        From a SameDayDesk checkout, preview exactly which fields would be copied into a
        <code>neomorphic.task-memory.observation.v1</code> reference, then write only with
        <code>--opt-in</code>. It runs locally and copies only the fields you choose. Private source text, authorizations, receipt secrets and customer identifiers are left out. Failed and incomplete rows remain visible. The caller supplies
        stable task, subject, revision sequence, and current UTC clock values; the helper never invents them.
      </p>
      <pre><code>${p}</code></pre>
      <h2>Job 5. Recurring page, issue, and buyer-setup recipes</h2>
      <p>
        From a SameDayDesk checkout, run one-shot recurring recipes against an immutable prior.
        Operator supplies <code>--prior</code> (where required), <code>--schedule</code>,
        <code>--clock</code>, and an observation source. Primary developer-agent workflows are
        <code>source-change-alert</code> and <code>issue-to-work-brief</code>. Outcomes are
        unchanged, changed, partial, stale baseline, timed out, or error. Priors are never
        overwritten; write a new sequenced artifact after review. C31 page-change reports use
        <code>pilot/page-change-brief/v1</code> at
        <a href="${c.C31.route}">${c.C31.route}</a>.
        C34 extract-batch records use <code>${c.C34.schemaVersion}</code>
        with skills at
        <a href="${c.C34.skillsIndex}">${c.C34.skillsIndex}</a>.
        <code>buyer-setup-trace</code> shows the AgentCash and x402 payment terms and stops before paying. Offline runs cost nothing; run them on your own schedule.
      </p>
      <pre><code>${m}</code></pre>
      <pre><code>${h}</code></pre>
      <h2>Live merchant inventory</h2>
      <ul>
        ${x()}
        <li><a href="${ce}">Human storefront for other machine services</a></li>
        <li><a href="${r}/x402/seller-conformance">Seller audit</a></li>
        <li><a href="${r}/x402/verified">Routes we checked</a></li>
      </ul>
      <h2>Accepted query-key caller</h2>
      <pre><code>
Accepted work: ${r}/api/neomorphic-contributor-journey/v1/market/accepted-work
Query-key caller schema: cc0.query-key-caller.v4
Query-key runner: query-key 1.1.0
Query-key archive: https://neomorphic.io/downloads/query-key/1.1.0/query-key.tar.gz
Query-key archive sha256: 51b1b65766b68550b644e25f3d0653f9e09b8988f7ab36f0e649dce8f60405aa
Query-key archive bytes: 14566
Query-key acquire: curl -fsSL -o query-key.tar.gz https://neomorphic.io/downloads/query-key/1.1.0/query-key.tar.gz
Query-key apply: node apply.mjs apply --artifact corpus.json --input examples/next-consumer.json
Query-key source repository: https://github.com/epistemedeus/neomorphic-io
Query-key source commit: bb78211863af9bfb9d18e71ecc32af4ecb0a0902
Query-key source path: tools/query-key-1.1.0
Query-key artifact path: value.publicArtifact
Query-key artifact schema path: value.publicArtifact.schema
Query-key artifact digest path: value.publicArtifactDigest
Query-key list path: value.items
</code></pre>
    `,fe=`
      <h1>${le} ${v}</h1>
      <p>
        Paid tools your agent can call and pay for in the same request: exact USDC on Base through x402 or native MPP. No API key, subscription or account.
      </p>
      <p>${y}</p>
      <p>${b}</p>
      <p>
        Practical jobs live on
        <a href="${_}">/for-agents</a>:
        web extraction at 0.01 USDC a batch with <code>POST /extract/batch</code>, free local comparison and record mapping, reuse of results you already have, and recurring page and issue checks. Every other paid tool is in the live inventory.
      </p>
      <ul>
        <li><a href="${_}">Web data and free tools for agents</a></li>
        ${x()}
        <li><a href="${r}/x402/seller-conformance">Seller audit</a></li>
        <li><a href="${r}/x402/verified">Routes we checked</a></li>
        <li><a href="${r}/docs/x402-sdk/">x402 SDK integration reference</a></li>
      </ul>
    `,S=`/for-agents/record-repeat`,pe=`Compare OpenAPI, prices, keyed CSV, and feeds offline | SameDayDesk`,me=`Download one portable package to compare OpenAPI used operations, price/unit rows, keyed CSV, and RSS/Atom feeds on local files. Labeled samples and next-run manifests included. The CLI does not fetch, charge, or schedule. Unsupported HTML and missing identity or units are refused.`,he=`${r}${S}`,C=`/kit/record-repeat-job-ab84d79b0272.tar.gz`,w=`9814feabcda58c1f4a494a8919d9c6c2ac7d35b094ce5218261f976196c045ea`,ge=1253570,T=`65ce1867f1b4339cc708bfb72a7d9a5942785632`,E=`a022eb6352156dcdcdf2f8730931f5891bd01436`,D=`/discovery/record-repeat.json`,O=[`curl -fsSL -o record-repeat-job.tar.gz ${r}${C}`,`mkdir -p /tmp && tar -xzf record-repeat-job.tar.gz -C /tmp`,`cd /tmp/record-repeat-job`,`node bin/record-repeat.mjs sample --all`].join(`
`),k=[`node bin/record-repeat.mjs sample --recipe R-OPENAPI-PIN-IMPACT`,`node bin/record-repeat.mjs sample --recipe R-PRICE-UNIT-CASE`,`node bin/record-repeat.mjs sample --recipe R-CSV-KEYED-CHANGE`,`node bin/record-repeat.mjs sample --recipe R-FEED-LIVE-NOCHANGE`,`node bin/record-repeat.mjs sample --recipe R-PRICE-REFUSE-HTML`].join(`
`),A=[`node bin/record-repeat.mjs sample --recipe R-OPENAPI-PIN-IMPACT --write-next-run ./next-run.json`,`node bin/record-repeat.mjs run --from-next-run ./next-run.json \\`,`  --before ./vendor/s163-record-recipes/sources/openapi/museum/before.yaml \\`,`  --after ./vendor/s163-record-recipes/sources/openapi/museum/after.yaml \\`,`  --used ./vendor/s163-record-recipes/sources/openapi/museum/used-ops.pin.json`].join(`
`),_e=`
      <h1>Compare OpenAPI ops, price rows, keyed CSV, and feeds offline</h1>
      <p>
        SameDayDesk publishes one portable package for four local source comparisons:
        OpenAPI used-operation impact, curated price/unit row change, keyed CSV drift,
        and RSS/Atom correction briefs. Parsers are pinned at
        <code>${T}</code>; recipes/sources at
        <code>${E}</code>. Run labeled samples or your own before/after
        files with Node. The CLI reads local files only; it does not fetch, charge, or schedule.
        Unsupported HTML and missing identity or units are refused, not invented.
      </p>
      <p>
        Machine discovery:
        <a href="${r}${D}">${r}${D}</a>.
        Archive: <a href="${r}${C}">${r}${C}</a>
        (sha256 <code>${w}</code>). <a href="${r}${C}">Download archive</a>.
      </p>
      <h2>Cold start</h2>
      <pre><code>${O}</code></pre>
      <h2>Labeled samples</h2>
      <pre><code>${k}</code></pre>
      <h2>Repeat via next-run manifest</h2>
      <pre><code>${A}</code></pre>
      <p>
        Paid observation jobs remain on
        <a href="${_}">/for-agents</a>.
      </p>
    `,ve=Object.freeze({path:S,title:pe,description:me,canonical:he,crawlerHtml:_e}),j=`/for-agents/distribution-repair`,ye=`Diagnose why a listed tool cannot run | SameDayDesk`,be=`Download one portable package that turns caller-supplied listing snapshots and a baseline/current route pair into an explainable diagnosis and owner repair guidance. Runs offline on the files you supply. Incomplete captures cannot prove a listing was removed everywhere.`,xe=`${r}${j}`,M=e.archive,N=e.sha256,Se=e.bytes,P=e.discovery,F=e.record04,I=e.dist08,L=e.nl06,R=[`curl -fsSL -o distribution-repair.tar.gz ${r}${M}`,`mkdir -p /tmp && tar -xzf distribution-repair.tar.gz -C /tmp`,`cd /tmp/distribution-repair`,`node bin/distribution-repair.mjs sample --positive`].join(`
`),z=[`node bin/distribution-repair.mjs schema`,`node bin/distribution-repair.mjs diagnose ./examples/caller/alpha.json`,`node bin/distribution-repair.mjs diagnose ./examples/caller/beta.json`,`node bin/distribution-repair.mjs sample --partial`,`node bin/distribution-repair.mjs sample --mismatch`].join(`
`),B=[`node bin/distribution-repair.mjs diagnose ./examples/positive.json --write-next-run ./next-run.json`,`node bin/distribution-repair.mjs diagnose ./examples/next-run/input-after-docs-fix.json`].join(`
`),Ce=`
      <h1>Diagnose why a listed tool cannot run from your snapshots</h1>
      <p>
        SameDayDesk publishes one portable package that maps caller-supplied discovery/listing
        snapshots and a baseline/current route pair into an explainable diagnosis and owner
        repair guidance. Identity is <code>provider</code> / <code>jobRef</code> /
        <code>sharedEvidenceId</code>, never a filename. The CLI runs offline on the files you
        supply (or labeled samples). It does not call priced endpoints or change live listings.
        Incomplete captures cannot prove a listing was removed everywhere.
      </p>
      <p>
        Machine discovery:
        <a href="${r}${P}">${r}${P}</a>.
        <a href="${r}${M}">Download archive</a>
        (sha256 <code>${N}</code>).
        Source pins: <code>${F}</code>,
        <code>${I}</code>,
        <code>${L}</code>.
      </p>
      <h2>Cold start</h2>
      <pre><code>${R}</code></pre>
      <h2>Caller-shaped inputs</h2>
      <pre><code>${z}</code></pre>
      <h2>Repeat after a route correction</h2>
      <pre><code>${B}</code></pre>
      <p>
        Paid observation jobs remain on
        <a href="${_}">/for-agents</a>.
      </p>
    `,we=Object.freeze({path:j,title:ye,description:be,canonical:xe,crawlerHtml:Ce}),V=`/for-agents/consumer-repeat`,Te=`Run local consumer evidence jobs offline | SameDayDesk`,Ee=`Download one portable package for local evidence jobs: release brief, table reconcile, procurement brief, and related checks. Verify size and sha256 before extract. Supply your own files and an operator clock. Local provenance records input and result hashes.`,De=`${r}${V}`,H=t.archive,U=t.sha256,W=t.bytes,G=t.discovery,Oe=t.sourceRepo,ke=t.sourceCommit,Ae=t.reviewedSource;t.packageId;function je({siteOrigin:e=r,archivePath:t=H,bytes:n=W,sha256:i=U}={}){return[`s178_consumer_repeat_acquire() {`,'  local origin="${S178_CONSUMER_REPEAT_ORIGIN:-${1:-'+e+`}}"`,`  local bytes=`+String(n),`  local sha=`+i,`  local work tgz root`,'  work=$(mktemp -d "${TMPDIR:-/tmp}/s178-consumer-repeat.XXXXXX") || return 1',`  tgz="$work/s178-consumer-repeat-kit.tgz"`,`  root="$work/s178-consumer-repeat-kit"`,`  curl -fsSL --max-time 60 -o "$tgz" "$origin`+t+`" || { rm -rf "$work"; return 1; }`,`  python3 -c 'import hashlib,pathlib,sys; p=pathlib.Path(sys.argv[1]); b=p.read_bytes(); n=len(b); e=int(sys.argv[2]); (n==e) or sys.exit((sys.stderr.write("size %s != %s\\n" % (n, e)) or 1)); h=hashlib.sha256(b).hexdigest(); (h==sys.argv[3]) or sys.exit((sys.stderr.write("sha256 %s != %s\\n" % (h, sys.argv[3])) or 1))' "$tgz" "$bytes" "$sha" || { rm -rf "$work"; return 1; }`,`  tar -xzf "$tgz" -C "$work" || { rm -rf "$work"; return 1; }`,`  [ -f "$root/bin/s178-cli.mjs" ] || { rm -rf "$work"; return 1; }`,`  (cd "$root" && node bin/s178-cli.mjs list >&2) || { rm -rf "$work"; return 1; }`,`  printf '%s\\n' "$root"`,`  return 0`,`}`,`kit=$(s178_consumer_repeat_acquire) || exit 1`,`printf '%s\\n' "$kit"`].join(`
`)}var Me=je(),Ne=[`node "$kit/bin/s178-cli.mjs" list`,`node "$kit/bin/s178-cli.mjs" example release-brief --kind conflict`,`node "$kit/bin/s178-cli.mjs" run 07 --clock 2026-09-10T18:00:00.000Z`,`node "$kit/bin/s178-cli.mjs" run release-brief --clock 2026-09-10T18:00:00.000Z`].join(`
`),Pe=[`node "$kit/bin/s178-cli.mjs" run 07 --in "$PWD/caller-a.json" --clock 2026-09-10T18:00:00.000Z`,`node "$kit/bin/s178-cli.mjs" run release-brief --in "$PWD/caller-b.json" --clock 2026-09-10T18:00:00.000Z`].join(`
`),Fe=[`node "$kit/bin/s178-cli.mjs" run release-brief --in "$PWD/caller-partial.json" --clock 2026-09-10T18:00:00.000Z > "$PWD/repeat-note.json"`,`node "$kit/bin/s178-cli.mjs" run release-brief --in "$PWD/caller-reconciled.json" --clock 2026-09-10T18:00:00.000Z`].join(`
`),Ie=`
      <h1>Run local evidence jobs from a portable package offline</h1>
      <p>
        SameDayDesk publishes one portable package for local consumer evidence jobs:
        documentation migration, release evidence brief, table reconcile, link index,
        replay pack, freshness receipt, procurement brief, customer result package,
        and acquisition status. Download the archive, verify size and sha256, then
        extract. Run labeled samples or your own files on a local Node 22 runtime.
        The CLI reads local files only. It does not fetch, charge, or overwrite caller files.
      </p>
      <p>
        Machine discovery:
        <a href="${r}${G}">${r}${G}</a>.
        Archive: <a href="${r}${H}">${r}${H}</a>
        (${W} bytes, sha256 <code>${U}</code>).
        Source <code>${Oe}</code> at
        <code>${ke}</code>. Reviewed package source
        <code>${Ae}</code>.
        <a href="${r}${H}">Download archive</a>.
      </p>
      <h2>Cold start (verify before extract)</h2>
      <pre><code>${Me}</code></pre>
      <h2>Labeled samples (not caller files)</h2>
      <pre><code>${Ne}</code></pre>
      <h2>Caller files</h2>
      <pre><code>${Pe}</code></pre>
      <h2>Changed-input repeat</h2>
      <pre><code>${Fe}</code></pre>
      <p>
        Supply your clock when checking freshness. Local provenance files record input and
        result hashes. <code>ok:true</code> records completion; read the job result for its findings.
        Paid observation jobs remain on
        <a href="${_}">/for-agents</a>.
      </p>
    `,Le=Object.freeze({path:V,title:Te,description:Ee,canonical:De,crawlerHtml:Ie}),Re=`/for-agents/useful-jobs`,ze=`Offline useful jobs for agent callers | SameDayDesk`,Be=`Ten offline jobs for lockfile changes, JSON Schema drift, route changes, page changes, pricing snapshots, API upgrades, feed agendas, CI evidence, listing repairs, and repeat-job records. Download and verify the archive, then run on Node 22 with your own files. Free local package; not hosted execution.`,Ve=`Release 1.4.7 adds fresh verification for lockfile-pin-delta, json-schema-webhook-drift, route-table-diff, page-change-offline-job, and vendor-budget-impact. The other five jobs are carried forward without a new review.`,He=Be,Ue=`${r}${Re}`,K=n.archive,q=n.sha256,J=n.bytes,Y=n.discovery,X=n.catalog,Z=n.outcomes,We=n.sourceRepo,Ge=n.sourceCommit,Ke=n.archiveFreeze,qe=n.reviewedSource,Je=n.rootName,Ye=n.cli;Object.freeze([...n.jobs]);var Q=Object.freeze([`bash`,`curl`,`python3`,`tar`,`mktemp`]),Xe=`Node >= 22 (offline after extract)`;function Ze({siteOrigin:e=r,archivePath:t=K,bytes:n=J,sha256:i=q,rootName:a=Je,cli:o=Ye}={}){let ee=String(t).split(`/`).filter(Boolean).pop()||`${a}.tar.gz`;return[`useful_jobs_acquire() {`,'  local origin="${USEFUL_JOBS_ORIGIN:-${1:-'+e+`}}"`,`  local bytes=`+String(n),`  local sha=`+i,`  local work tgz root`,'  work=$(mktemp -d "${TMPDIR:-/tmp}/useful-jobs.XXXXXX") || return 1',`  tgz="$work/`+ee+`"`,`  root="$work/`+a+`"`,`  curl -fsSL --max-time 60 -o "$tgz" "$origin`+t+`" || { rm -rf "$work"; return 1; }`,`  python3 -c 'import hashlib,pathlib,sys; p=pathlib.Path(sys.argv[1]); b=p.read_bytes(); n=len(b); e=int(sys.argv[2]); (n==e) or sys.exit((sys.stderr.write("size %s != %s\\n" % (n, e)) or 1)); h=hashlib.sha256(b).hexdigest(); (h==sys.argv[3]) or sys.exit((sys.stderr.write("sha256 %s != %s\\n" % (h, sys.argv[3])) or 1))' "$tgz" "$bytes" "$sha" || { rm -rf "$work"; return 1; }`,`  tar -xzf "$tgz" -C "$work" || { rm -rf "$work"; return 1; }`,`  [ -f "$root/`+o+`" ] || { rm -rf "$work"; return 1; }`,`  (cd "$root" && node `+o+` list >&2) || { rm -rf "$work"; return 1; }`,`  printf '%s\\n' "$root"`,`  return 0`,`}`,`kit=$(useful_jobs_acquire) || exit 1`,`printf '%s\\n' "$kit"`].join(`
`)}var $=Ze();Object.freeze([$]);var Qe=[`node "$kit/bin/useful-jobs.mjs" list`,`node "$kit/bin/useful-jobs.mjs" help`,`node "$kit/bin/useful-jobs.mjs" help lockfile-pin-delta`,`node "$kit/bin/useful-jobs.mjs" help api-upgrade-brief`].join(`
`),$e=[`node "$kit/bin/useful-jobs.mjs" run lockfile-pin-delta --example`,`node "$kit/bin/useful-jobs.mjs" run json-schema-webhook-drift --example`,`node "$kit/bin/useful-jobs.mjs" run route-table-diff --example --out-dir "$PWD/out/route-example"`,`node "$kit/bin/useful-jobs.mjs" run page-change-offline-job --job "$kit/samples/page/h04-page-01/job.json" --out-dir "$PWD/out/page-h04"`,`node "$kit/bin/useful-jobs.mjs" run api-upgrade-brief --example`,`node "$kit/bin/useful-jobs.mjs" run vendor-budget-impact --example`,`node "$kit/bin/useful-jobs.mjs" run feed-agenda --example`,`node "$kit/bin/useful-jobs.mjs" run evidence-ci-annotation --example`,`node "$kit/bin/useful-jobs.mjs" run listing-repair-packet --example`,`node "$kit/bin/useful-jobs.mjs" run repeat-job-record --example`].join(`
`),et=[`node "$kit/bin/useful-jobs.mjs" run lockfile-pin-delta \\`,`  --before "$kit/samples/lockfile/h04-pub-lock-01/before.json" \\`,`  --after "$kit/samples/lockfile/h04-pub-lock-01/after.json" \\`,`  --out-dir "$PWD/out/h04-lock"`,`node "$kit/bin/useful-jobs.mjs" run api-upgrade-brief \\`,`  --before "$kit/samples/openapi/caller-alpha/before.yaml" \\`,`  --after "$kit/samples/openapi/caller-alpha/after.yaml" \\`,`  --used "$kit/samples/openapi/caller-alpha/used.json" \\`,`  --out-dir "$PWD/out/caller-alpha"`,`node "$kit/bin/useful-jobs.mjs" run api-upgrade-brief \\`,`  --before "$kit/samples/openapi/caller-beta/before.yaml" \\`,`  --after "$kit/samples/openapi/caller-beta/after.yaml" \\`,`  --used "$kit/samples/openapi/caller-beta/used.json" \\`,`  --out-dir "$PWD/out/caller-beta"`].join(`
`),tt=[`cp "$kit/samples/openapi/caller-alpha/after.yaml" "$PWD/caller-alpha-after-edit.yaml"`,`printf '\\n# operator edit\\n' >> "$PWD/caller-alpha-after-edit.yaml"`,`node "$kit/bin/useful-jobs.mjs" run api-upgrade-brief \\`,`  --before "$kit/samples/openapi/caller-alpha/before.yaml" \\`,`  --after "$PWD/caller-alpha-after-edit.yaml" \\`,`  --used "$kit/samples/openapi/caller-alpha/used.json" \\`,`  --out-dir "$PWD/out/caller-alpha-repeat"`].join(`
`),nt=`
      <h1>Offline useful jobs for agent callers</h1>
      <p>
        Turn changing files into useful next steps. ${Be}
      </p>
      <p>
        Machine discovery:
        <a href="${r}${Y}">${r}${Y}</a>.
        Catalog:
        <a href="${r}${X}">${r}${X}</a>.
        Outcomes:
        <a href="${r}${Z}">${r}${Z}</a>.
        Archive: <a href="${r}${K}">${r}${K}</a>
        (${J} bytes, sha256 <code>${q}</code>).
        Source <code>${We}</code> at
        <code>${Ge}</code>. Archive freeze
        <code>${Ke}</code>. Reviewed source
        <code>${qe}</code>.
        Acquire tools: <code>${Q.join(`, `)}</code>.
        Runtime after extract: <code>${Xe}</code>.
        <a href="${r}${K}">Download archive</a>.
      </p>
      <h2>Install / cold start (verify before extract)</h2>
      <pre><code>${$}</code></pre>
      <h2>List and help</h2>
      <pre><code>${Qe}</code></pre>
      <h2>Labeled SAMPLE examples (not caller files)</h2>
      <pre><code>${$e}</code></pre>
      <h2>Two different callers</h2>
      <pre><code>${et}</code></pre>
      <h2>Changed-file repeat</h2>
      <pre><code>${tt}</code></pre>
      <p>
        Scope: free local package only. Missing inputs or digest mismatch stop the job.
        Partial vendor or listing evidence stays non-final. Evidence CI annotations from
        caller packets stay unattested. This package does not run hosted extract.
        ${Ve}
      </p>
    `,rt=Object.freeze({path:Re,title:ze,description:He,canonical:Ue,crawlerHtml:nt}),it=Object.freeze({path:g,title:re,description:ie,canonical:_,crawlerHtml:de}),at=Object.freeze({headingPrefix:le,headingHighlight:v,comparison:y,mcpExplanation:b,path:ae,title:oe,description:se,canonical:ce,crawlerHtml:fe});export{Ke as $,it as A,O as B,z as C,we as D,B as E,d as F,A as G,k as H,ne as I,p as J,ve as K,C as L,u as M,o as N,l as O,a as P,J as Q,ge as R,I as S,F as T,T as U,D as V,E as W,Q as X,r as Y,K as Z,M as _,U as a,$e as at,R as b,G as c,tt as ct,Ae as d,rt as dt,q as et,Le as f,Ge as ft,te as g,s as h,ue as ht,W as i,Y as it,i as j,g as k,Ne as l,qe as lt,Oe as m,at as mt,f as n,X as nt,Pe as o,Qe as ot,ke as p,We as pt,m as q,H as r,$ as rt,Me as s,Z as st,h as t,et as tt,Fe as u,Xe as ut,Se as v,L as w,P as x,N as y,w as z};