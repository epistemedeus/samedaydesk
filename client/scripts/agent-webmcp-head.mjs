export function withAgentWebMcp(html, path) {
  if (path !== "/for-agents") return html;
  return html.replace("</head>", '<script type="module" src="/webmcp/samedaydesk.mjs"></script>\n</head>');
}
