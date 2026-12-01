import { readFileSync } from "node:fs";

export const START_GUIDE_PATH = "/start.md";
export const START_GUIDE_LINK = '<https://samedaydesk.com/start.md>; rel="alternate"; type="text/markdown"';

const indexHeading = "## Start here\n\n";
const indexEntry = "- [SameDayDesk start guide](https://samedaydesk.com/start.md): run the free route check and bring back the first repair.\n";

export function indexWithStartGuide(source) {
  if (/\[[^\]]+\]\(https:\/\/samedaydesk\.com\/start\.md\)/.test(source)) return source;
  if (source.includes(indexHeading)) return source.replace(indexHeading, indexHeading + indexEntry);
  return source.replace(/^(#[^\n]*\n)/, "$1\n" + indexHeading + indexEntry);
}

export function startGuideMarkdown() {
  return readFileSync(new URL("../../client/public/start.md", import.meta.url), "utf8");
}

const MEDIA_RANGES = new Set(["text/markdown", "text/html", "text/*", "*/*"]);
const QUALITY = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

function parseRange(part) {
  const [type, ...parameters] = part.match(/(?:[^";]+|"(?:[^"\\]|\\.)*")+/g) ?? [];
  const mediaType = type?.trim().toLowerCase();
  if (!MEDIA_RANGES.has(mediaType)) return null;

  let charset = false;
  let q = 1;
  for (const parameter of parameters) {
    const match = /^\s*(q|charset)\s*=\s*(.*?)\s*$/i.exec(parameter);
    if (!match) return null;
    const [, name, value] = match;
    if (name.toLowerCase() === "q") {
      q = QUALITY.test(value) ? Number(value) : 0;
      break;
    }
    // Both homepage representations are UTF-8 and have no other media parameters.
    if (!/^(?:utf-8|"utf-8")$/i.test(value)) return null;
    charset = true;
  }
  return { mediaType, charset, q };
}

function matchQuality(ranges, mediaType) {
  let bestQ = 0;
  let bestSpecificity = -1;
  for (const range of ranges) {
    const typeSpecificity = range.mediaType === mediaType ? 4
      : range.mediaType === "text/*" ? 2
        : range.mediaType === "*/*" ? 0
          : -1;
    if (typeSpecificity < 0) continue;
    const specificity = typeSpecificity + Number(range.charset);
    // An explicit q=0 exclusion still takes precedence over a wildcard.
    if (specificity > bestSpecificity || (specificity === bestSpecificity && range.q > bestQ)) {
      bestSpecificity = specificity;
      bestQ = range.q;
    }
  }
  return { q: bestQ, explicit: bestSpecificity >= 4 };
}

export function prefersMarkdown(accept) {
  const parts = accept?.match(/(?:[^",]+|"(?:[^"\\]|\\.)*")+/g) ?? [];
  const ranges = parts.map(parseRange).filter(Boolean);
  const markdown = matchQuality(ranges, "text/markdown");
  if (!markdown.explicit || markdown.q === 0) return false;
  return markdown.q >= matchQuality(ranges, "text/html").q;
}
