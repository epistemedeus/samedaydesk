import { tool } from "ai";
import { readTools } from "./read-tools.mjs";
import { createSameDayDesk } from "./samedaydesk.mjs";

export function sameDayDeskTools(client = createSameDayDesk()) {
  return Object.fromEntries(
    Object.entries(readTools(client)).map(([name, definition]) => [name, tool(definition)]),
  );
}
