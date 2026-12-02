// Adapted from EIN PR #349, merged 49d94e36e462c591bcfbee3a2f4f9ba0088aa3f7.
import { parse } from "parse5";

const OMIT = new Set([
  "button", "canvas", "form", "iframe", "input", "noscript", "script",
  "select", "style", "svg", "template", "textarea", "footer",
]);

function attribute(node, name) {
  return node.attrs.find((attr) => attr.name === name)?.value;
}

function elements(node) {
  return node.childNodes.filter((child) => "tagName" in child);
}

function omitted(node) {
  if (OMIT.has(node.tagName) || attribute(node, "hidden") !== undefined ||
    attribute(node, "aria-hidden") === "true") return true;
  const classes = attribute(node, "class")?.split(/\s+/) ?? [];
  return classes.includes("hidden") &&
    !classes.some((name) => /:(?:block|inline(?:-block|-flex|-grid)?|flex|grid|table|contents)$/.test(name));
}

function publicDashes(value) {
  return value.replace(/[–—]/g, "-");
}

function escapeText(value) {
  return publicDashes(value)
    .replace(/[\t\r\n\f ]+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]#|]/g, "\\$&");
}

function urlFor(value, canonical) {
  if (!value) return null;
  try {
    const url = new URL(value, canonical);
    if (!["http:", "https:", "mailto:"].includes(url.protocol) || url.username || url.password) return null;
    return url.href.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\|/g, "%7C");
  } catch {
    return null;
  }
}

function textContents(node) {
  return node.childNodes.map((child) => {
    if ("value" in child) return child.value;
    return "tagName" in child ? textContents(child) : "";
  }).join("");
}

function backtickFence(text, minimum) {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), ([run]) => run.length));
  return "`".repeat(Math.max(minimum, longest + 1));
}

function block(text) {
  return text.trim() ? `\n\n${text.trim()}\n\n` : "";
}

function paragraph(text) {
  return block(text.trim().replace(/^([0-9]{0,9})([.)+-])(?=\s)/, "$1\\$2"));
}

/** Translate the emitted main content, with source links, localized CTAs and the active build's prices. */
export function publicPageMarkdown(html, expectedCanonical, { linkAvailable = () => true, omitUnavailableOfferBlocks = false } = {}) {
  const document = parse(html);
  const root = elements(document).find((element) => element.tagName === "html");
  if (!root) return null;
  const head = elements(root).find((element) => element.tagName === "head");
  const body = elements(root).find((element) => element.tagName === "body");
  if (!head || !body) return null;
  const declared = elements(head).find((element) =>
    element.tagName === "link" && attribute(element, "rel") === "canonical");
  const canonicalHref = declared && urlFor(attribute(declared, "href"), expectedCanonical);
  if (!canonicalHref) return null;
  const canonical = new URL(canonicalHref);
  if (canonical.origin !== expectedCanonical.origin ||
    canonical.pathname.replace(/\/$/, "") !== expectedCanonical.pathname.replace(/\/$/, "") ||
    canonical.search || canonical.hash) return null;
  const bodyElements = elements(body);
  const rootSlot = bodyElements.find((element) => attribute(element, "id") === "root");
  const main = bodyElements.find((element) => element.tagName === "main") ??
    (rootSlot && elements(rootSlot).find((element) => element.tagName === "main")) ??
    bodyElements.find((element) => element.tagName === "div" &&
      attribute(element, "class")?.split(/\s+/).includes("wrap") &&
      elements(element).some((child) => child.tagName === "h1"));
  if (!main || omitted(main)) return null;

  const codeLines = [];
  function renderChildren(node) {
    return node.childNodes.map(render).join("");
  }

  function containsUnavailableLink(node) {
    if (omitted(node)) return false;
    const href = node.tagName === "a" && urlFor(attribute(node, "href"), canonical);
    return Boolean(href && !linkAvailable(href)) || elements(node).some(containsUnavailableLink);
  }

  function renderTable(table) {
    const rows = elements(table).filter((section) => !omitted(section)).flatMap((section) =>
      section.tagName === "tr" ? [section] : elements(section).filter((row) => row.tagName === "tr" && !omitted(row)));
    const cells = rows.map((row) => elements(row)
      .filter((cell) => cell.tagName === "th" || cell.tagName === "td")
      .map((cell) => omitted(cell) ? "" : renderChildren(cell).replace(/\s+/g, " ").trim()));
    const width = Math.max(0, ...cells.map((row) => row.length));
    if (!width) return "";
    const heading = elements(rows[0]).every((cell) => cell.tagName === "th")
      ? cells.shift()
      : Array(width).fill("");
    const rowLine = (row) =>
      `| ${Array.from({ length: width }, (_, index) => row[index] ?? "").join(" | ")} |`;
    return block([
      ...elements(table).filter((node) => node.tagName === "caption" && !omitted(node))
        .map((caption) => renderChildren(caption).trim() + "\n"),
      rowLine(heading),
      rowLine(Array(width).fill("---")),
      ...cells.map(rowLine),
    ].join("\n"));
  }

  function render(node) {
    if ("value" in node) return escapeText(node.value);
    if (!("tagName" in node)) return "";
    const tag = node.tagName;
    if (omitted(node)) return "";
    if (omitUnavailableOfferBlocks) {
      if ((tag === "p" || tag === "li") && containsUnavailableLink(node)) return "";
      if (tag === "div" && attribute(node, "class")?.split(/\s+/).includes("cta") &&
          containsUnavailableLink(node)) {
        return block(elements(node).filter(child => child.tagName === "a").map(render).filter(Boolean).join("\n"));
      }
    }

    if (tag === "table") return renderTable(node);
    if (tag === "pre") {
      const text = publicDashes(textContents(node)).replace(/\n$/, "");
      const fence = backtickFence(text, 3);
      const language = elements(node).find((child) => child.tagName === "code");
      const lang = language && /(?:^|\s)language-([a-zA-Z0-9_+-]+)(?:\s|$)/.exec(attribute(language, "class") ?? "")?.[1];
      // Keep source whitespace through the surrounding Markdown's whitespace cleanup.
      const lines = [fence + (lang ?? ""), ...text.split("\n"), fence];
      return block(lines.map((line) => `\u0000${codeLines.push(line) - 1}\u0000`).join("\n"));
    }
    if (tag === "code") {
      const text = publicDashes(textContents(node)).replace(/\r?\n/g, " ");
      if (!text) return "";
      const fence = backtickFence(text, 1);
      const padding = /^`|`$|^ | $/.test(text) && text.trim() ? " " : "";
      return `${fence}${padding}${text}${padding}${fence}`;
    }
    if (tag === "ul" || tag === "ol") {
      const parsedStart = Number(attribute(node, "start") ?? 1);
      const start = Number.isSafeInteger(parsedStart) && parsedStart >= 0 ? parsedStart : 1;
      const items = elements(node).filter((child) => child.tagName === "li" && !omitted(child) &&
        (!omitUnavailableOfferBlocks || !containsUnavailableLink(child))).map((item, index) => {
        const marker = tag === "ul" ? "- " : `${start + index}. `;
        const [first, ...rest] = renderChildren(item).trim().split("\n");
        return marker + first + rest.map((line) => "\n" + (line.trim() ? " ".repeat(marker.length) + line : "")).join("");
      });
      return block(items.join("\n"));
    }

    const content = renderChildren(node);
    const trimmed = content.trim();
    if (/^h[1-6]$/.test(tag)) return block(`${"#".repeat(Number(tag[1]))} ${trimmed}`);
    if (tag === "strong" || tag === "b") return content.replace(/^(\s*)(\S[\s\S]*?)(\s*)$/, "$1**$2**$3");
    if (tag === "em" || tag === "i") return content.replace(/^(\s*)(\S[\s\S]*?)(\s*)$/, "$1*$2*$3");
    if (tag === "del" || tag === "s") return content.replace(/^(\s*)(\S[\s\S]*?)(\s*)$/, "$1~~$2~~$3");
    if (tag === "a") {
      const href = urlFor(attribute(node, "href"), canonical);
      if (!trimmed || !href) return content;
      if (!linkAvailable(href)) return "";
      return content.replace(/^(\s*)(\S[\s\S]*?)(\s*)$/, (_all, before, label, after) =>
        `${before}[${label.replace(/\s+/g, " ")}](${href})${after}`);
    }
    if (tag === "img") {
      const alt = attribute(node, "alt");
      const src = urlFor(attribute(node, "src"), canonical);
      return alt && src ? `![${escapeText(alt)}](${src})` : "";
    }
    if (tag === "blockquote") return block(trimmed.split("\n").map((line) => `> ${line}`).join("\n"));
    if (tag === "dt" || tag === "summary") return trimmed ? block(`**${trimmed}**`) : "";
    if (tag === "br") return " ";
    if (tag === "hr") return block("---");
    if (tag === "p") return paragraph(content);
    if (["article", "aside", "dd", "div", "figure", "figcaption", "footer", "header", "nav", "section"].includes(tag)) {
      return block(content);
    }
    return content;
  }

  const markdown = renderChildren(main).split("\n")
    .map((line) => line.trimEnd()).join("\n")
    .replace(/\n{3,}/g, "\n\n").trim()
    .replace(/\u0000(\d+)\u0000/g, (_all, index) => codeLines[Number(index)]);
  return markdown ? `${markdown}\n` : null;
}
