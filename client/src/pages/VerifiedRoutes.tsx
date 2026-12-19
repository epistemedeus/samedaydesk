import { useEffect, useState } from "react";
import Nav from "../components/Nav";
import Footer from "../components/Footer";
import styles from "./VerifiedRoutes.module.css";

const PAGE_TITLE = "Historical x402 route prices | SameDayDesk";
const PAGE_DESCRIPTION =
  "See what each route cost when it was checked. View dated results and contract hashes, or get current prices and a quote.";
const PAGE_URL = "https://samedaydesk.com/x402/verified";
const FEED_URL = "/x402/verified.json";
const SCHEMA_URL = "/x402/verified.schema.json";

type VerifiedBadge = "verified" | "drift" | "unverified";

type VerifiedRoute = {
  seller: string;
  route: string;
  origin: string;
  method: "GET" | "POST";
  price: {
    amount: string | null;
    display: string;
    asset: string | null;
    network: string | null;
    source: string;
  };
  network: string | null;
  lastVerified: string | null;
  contractHash: string | null;
  bazaarObservedAt: string | null;
  agreement: {
    openapi: boolean;
    unpaid402OutputSchema: boolean;
    cdpBazaarRow: boolean;
    cdpBazaarFresh: boolean;
  };
  badge: VerifiedBadge;
  registryStatus: "green" | "finding" | "alternate";
};

type VerifiedFeed = {
  generatedAt: string;
  limitations: string[];
  routes: VerifiedRoute[];
};

function restoreAttribute(el: Element | null, attribute: string, previous: string | null) {
  if (previous !== null) el?.setAttribute(attribute, previous);
}

function agreeLabel(value: boolean): string {
  return value ? "agree" : "no";
}

export default function VerifiedRoutes() {
  const [feed, setFeed] = useState<VerifiedFeed | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = PAGE_TITLE;
    const description = document.querySelector('meta[name="description"]');
    const canonical = document.querySelector('link[rel="canonical"]');
    const ogUrl = document.querySelector('meta[property="og:url"]');
    const ogTitle = document.querySelector('meta[property="og:title"]');
    const ogDescription = document.querySelector('meta[property="og:description"]');
    const twitterTitle = document.querySelector('meta[name="twitter:title"]');
    const twitterDescription = document.querySelector('meta[name="twitter:description"]');
    const previousDescription = description?.getAttribute("content") ?? null;
    const previousCanonical = canonical?.getAttribute("href") ?? null;
    const previousOgUrl = ogUrl?.getAttribute("content") ?? null;
    const previousOgTitle = ogTitle?.getAttribute("content") ?? null;
    const previousOgDescription = ogDescription?.getAttribute("content") ?? null;
    const previousTwitterTitle = twitterTitle?.getAttribute("content") ?? null;
    const previousTwitterDescription = twitterDescription?.getAttribute("content") ?? null;
    description?.setAttribute("content", PAGE_DESCRIPTION);
    canonical?.setAttribute("href", PAGE_URL);
    ogUrl?.setAttribute("content", PAGE_URL);
    ogTitle?.setAttribute("content", PAGE_TITLE);
    ogDescription?.setAttribute("content", PAGE_DESCRIPTION);
    twitterTitle?.setAttribute("content", PAGE_TITLE);
    twitterDescription?.setAttribute("content", PAGE_DESCRIPTION);
    return () => {
      document.title = previousTitle;
      restoreAttribute(description, "content", previousDescription);
      restoreAttribute(canonical, "href", previousCanonical);
      restoreAttribute(ogUrl, "content", previousOgUrl);
      restoreAttribute(ogTitle, "content", previousOgTitle);
      restoreAttribute(ogDescription, "content", previousOgDescription);
      restoreAttribute(twitterTitle, "content", previousTwitterTitle);
      restoreAttribute(twitterDescription, "content", previousTwitterDescription);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(FEED_URL)
      .then((response) => {
        if (!response.ok) throw new Error(`Feed returned HTTP ${response.status}`);
        return response.json() as Promise<VerifiedFeed>;
      })
      .then((data) => {
        if (!cancelled) setFeed(data);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <Nav />
      <main id="main" className={styles.wrap}>
        <header className={styles.hero}>
          <p className="eyebrow">
            Route snapshot
            {feed?.generatedAt && (
              <time dateTime={feed.generatedAt}>
                {" · "}
                {new Date(feed.generatedAt).toLocaleDateString("en-US", {
                  dateStyle: "long",
                  timeZone: "UTC",
                })}
              </time>
            )}
          </p>
          <h1 className={styles.h1}>
            What each route cost <span className="lime">when checked</span>
          </h1>
          <p className={styles.lead}>
            See each route’s price, check date and result in the table or open the full record
            in JSON for contract hashes and listing details.
          </p>
          <div className={styles.actions}>
            <a className={styles.secondary} href="/x402">
              Current prices and quote
            </a>
            <a className={styles.primary} href={FEED_URL}>
              Read verified.json
            </a>
            <a className={styles.secondary} href={SCHEMA_URL}>
              Read the schema
            </a>
            <a className={styles.secondary} href="/x402/seller-conformance">
              Audit your routes
            </a>
          </div>
        </header>

        {error ? (
          <p className={styles.error} role="alert">
            The route feed could not be loaded. {error}
          </p>
        ) : null}

        {feed ? (
          <section className={styles.section} aria-labelledby="rows-title">
            <div className={styles.sectionHead}>
              <p className="eyebrow">
                Generated {feed.generatedAt} · {feed.routes.length} rows
              </p>
              <h2 id="rows-title">Dated route checks</h2>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className={styles.caption}>
                  Prices and badges come from {FEED_URL}. A “fresh” CDP Bazaar listing was at most
                  seven days old on the check date.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Recorded badge</th>
                    <th scope="col">Seller</th>
                    <th scope="col">Route</th>
                    <th scope="col">Price when checked</th>
                    <th scope="col">Network</th>
                    <th scope="col">Checked at</th>
                    <th scope="col">Contract hash</th>
                    <th scope="col">OpenAPI</th>
                    <th scope="col">402 schema</th>
                    <th scope="col">Bazaar match when checked</th>
                    <th scope="col">Bazaar observed</th>
                  </tr>
                </thead>
                <tbody>
                  {feed.routes.map((row) => (
                    <tr key={`${row.method}:${row.origin}${row.route}`}>
                      <td>
                        <span className={`${styles.badge} ${styles[row.badge]}`}>{row.badge}</span>
                      </td>
                      <td>{row.seller}</td>
                      <td>
                        <code>
                          {row.method} {row.route}
                        </code>
                      </td>
                      <td>{row.price.display}</td>
                      <td>
                        <code>{row.network || "not in crawl"}</code>
                      </td>
                      <td>{row.lastVerified || "not checked"}</td>
                      <td>
                        <code className={styles.hash}>{row.contractHash || "none"}</code>
                      </td>
                      <td>{agreeLabel(row.agreement.openapi)}</td>
                      <td>{agreeLabel(row.agreement.unpaid402OutputSchema)}</td>
                      <td>
                        {row.agreement.cdpBazaarRow
                          ? row.agreement.cdpBazaarFresh
                            ? "agree · fresh"
                            : "agree · stale"
                          : "no"}
                      </td>
                      <td>{row.bazaarObservedAt || "not observed"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : error ? null : (
          <p className={styles.prose}>Loading the routes.</p>
        )}
      </main>
      <Footer />
    </>
  );
}
