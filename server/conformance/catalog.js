import { AGENT_FIRST_USE_REPORT, CURRENCY, firstUseCheckoutEnabled, getOffer } from "../pricing.js";
import { CARE_OFFERS } from "../lib/care-contract.js";

export function availableCatalogOffers(env = process.env) {
  const offers = [];
  if (firstUseCheckoutEnabled(env)) {
    const report = getOffer(AGENT_FIRST_USE_REPORT);
    offers.push({
      offer: AGENT_FIRST_USE_REPORT, cents: report.amount, currency: CURRENCY, title: report.label,
      href: `/checkout?offer=${AGENT_FIRST_USE_REPORT}`,
    });
  }
  for (const offer of ["keep_it_working", "machine_payment_route"]) {
    const service = CARE_OFFERS[offer];
    if (!service) continue;
    offers.push({
      offer, cents: service.cents, currency: CURRENCY, title: service.title,
      ...(service.mode === "subscription" ? { interval: "month" } : {}),
      href: `/care/buy?offer=${offer}`,
    });
  }
  return offers;
}
