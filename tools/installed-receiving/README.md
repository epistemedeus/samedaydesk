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
The optional loopback argument produces a separate fixture result. The directory
control can explicitly record the expected Markdown status for the installed cut.

Run `node --test tools/installed-receiving/report-image.test.mjs` from the repo
to exercise the image contract.
