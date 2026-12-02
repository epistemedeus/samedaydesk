# Protocol conformance in Runtime startup

The public pull request workflow checks documents and content negotiation over
the mounted production app. The build needs neither private GitHub credentials
nor live payment or checkout calls. The three files in `shared/` are unmodified
sources with exact Pilot commit, path and digest in `shared/SOURCE.json`. Update
a pin by replacing the corresponding file and digest together and rerunning
Runtime startup. NF-1 checks both Accept orders. NF-2 separately checks the
protocol shape and facing-brand policy on the mounted JSON documents.
