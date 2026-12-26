# SameDayDesk installed consumer receiving

Run this receiver from the enrolled VM after the controller has received the installed
source and operation. Node 22 and the VM's existing FFmpeg provide the image checks.
The application build and deployment run independently of the receiver.

1. Preserve the managed build's `QUALIFICATION.json` and `NEEDS-CONTROLLER.json`.
   The qualification contains the exact source, tree, guide and sealed OG file hash.
2. Use the same qualified checkout to make the image contract. Copy its sealed source
   PNG into the VM packet as `SEALED-REPORT.png`.

   ```sh
   node tools/installed-receiving/qualify-report-image.mjs "$packet/QUALIFICATION.json" \
     "$qualified_source/client/public/og/first-use-report.png" \
     "$qualified_source/client/dist/og/first-use-report.png" > "$packet/REPORT-IMAGE.json"
   ```

3. Materialize `INSTALLED-SOURCE.json` from the controller's scoped readbacks. Include
   `source`, `tree`, `operation`, `state`, `activeOperationBefore` and
   `activeOperationAfter`. Include `files.public` and `files.dist` objects with
   `bytes` and `sha256`, plus the received image `delivery` settings when
   optimization is configured. When an assigned-origin read is received, include
   its `status`, `tlsVerified`, `bytes` and `sha256`. An independently received
   `publicEntry` may bind the exact served entry path and SHA-256. The receipt may
   carry a digest of the private controller evidence as `controllerEvidenceSha256`.
4. Run the normal readback.

   ```sh
   node tools/installed-receiving/installed-readback.mjs "$packet" > "$packet/INSTALLED-RECEIVED.json"
   ```

The sealed source, emitted file and installed files require exact byte identity.
Only the public unsigned report OG allows a different image encoding. It still
requires the dimensions, decoded RGBA hash, color semantics, orientation and
pixel aspect of the seal. The receipt records both encodings and the received
configuration. Guide and other byte-bound resources use their existing contracts.
The optional loopback argument produces a separate fixture result. An included
directory mount must return HTTP 200 for JSON and Markdown in both Accept orders.
Supply the dated directory evidence hash and listing and badge resource hashes
in the control to bind those responses to the exact publication.

Run `node --test tools/installed-receiving/report-image.test.mjs` from the repo
to exercise the image contract.

## Public representations

The release inventory records the exact existing canonical pages, the expected
Markdown hashes, and the machine card and registry descriptor hashes. Use the
controller's completed active deployment read before each phase. Record its
`source`, `tree`, `operation` and `state` in `S3-PREIMAGE-SOURCE.json` and
`S3-INSTALLED-SOURCE.json`, respectively. The original qualification archive
contains only the preimage identity. Stage the installed identity alongside the
inventory before running `after`. A missing or mismatched identity stops the
receiver before it makes HTTP requests and leaves the existing deployment intact.

```sh
node tools/installed-receiving/s3-representations.mjs "$packet" before > "$packet/S3-PREIMAGE-HTTP.json"
node tools/installed-receiving/s3-representations.mjs "$packet" after > "$packet/S3-INSTALLED-HTTP.json"
```

The before phase records the ordinary HTML and existing Markdown selector. The
installed phase checks Markdown, HTML, HTML, Markdown in that order at each
canonical URL. It binds ordinary HTML to the hosted preimage and Markdown to the
qualified projection. It also checks the three machine document types, the
available $49 card offer and the existing private checkout headers. HEAD confirms the
Markdown canonical and an empty body for both the ordinary and identity encodings.
When HEAD reports Content-Length for identity, the value must match the sealed
Markdown bytes. The inventory can include the same strict directory contract.

When a private dashboard change regenerates the browser bundle, mark the
inventory's `privateBundleRefresh` and receive a fresh preimage. The five
first-render shells must match with only their module script and modulepreload
fingerprints removed. The 15 guide responses still require exact byte identity.

A changed Markdown representation may contribute a canonical URL to the
postdeploy IndexNow event even when the HTML hash matches. Send only the verified
`changedCanonicalUrls` through the existing IndexNow workflow after receiving the
installed operation. An empty changed list is a representation-level no-op.
