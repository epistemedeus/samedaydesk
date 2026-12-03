const COMMONS = "https://neomorphic.io/commons";

const guides = {
  registry: ["ku_ee3a20d4b6b37086ce81e0e89910b598", "Check which registry revision is being read"],
  initialize: ["ku_7fa1b7087eb311694969f9b3092574c9", "Check the Accept headers for MCP initialize"],
  catalog: ["ku_1652f56d769fc9e55910c40ca28bc472", "Check how the payment route appears in discovery"],
  route: ["ku_7e103ef5216bb8ab43e5c91a3a62c8a9", "Check the resource URL in the payment challenge"],
  postSchema: ["ku_8556228b64073fd71a3b676c2ae46d67", "Check the advertised POST input and output schemas"],
};

function guideFor(kind, observation) {
  if (kind === "mcp") return observation.id === "mcp-registry-listing" ? guides.registry : guides.initialize;
  if (observation.id === "presence-x402-catalog") return guides.catalog;
  if (observation.method === "POST" && observation.unpaid402OutputSchemaPresent === false) return guides.postSchema;
  return guides.route;
}

export function failureFollowUp(kind, observations) {
  const related = new Set(observations.map((observation) => guideFor(kind, observation)));
  if (!related.size) related.add(kind === "mcp" ? guides.initialize : guides.route);
  return {
    inventoryUrl: `${COMMONS}/units.json`,
    references: [...related].map(([unitId, label]) => ({ unitId, label, href: `${COMMONS}/k/${unitId}/` })),
    ...(kind === "x402" ? {
      nextAction: { href: "https://samedaydesk.com/start.md", label: "Get help fixing your payment route" },
    } : {}),
  };
}
