import { callerErrorWriter, isPilotQa, observeCallerError, operatorProbe } from "./caller-error-producer.mjs";

const write = callerErrorWriter("samedaydesk.com", process.env, fetch, surface => {
  console.warn("Commons caller-error count unavailable", surface);
});

export function recordCallerError(req, surface, code, template) {
  const qa = isPilotQa(req.headers["x-pilot-qa"]) ||
    operatorProbe(req.headers["commons-qa"], process.env.COMMONS_CALLER_ERRORS_QA_KEY);
  return observeCallerError(write, surface, code, template, { qa });
}
