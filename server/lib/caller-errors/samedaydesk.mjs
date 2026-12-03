import { callerErrorWriter, isPilotQa, observeCallerError, operatorProbe } from "./caller-error-producer.mjs";

const write = callerErrorWriter("samedaydesk.com", process.env, fetch, surface => {
  console.warn("Commons caller-error count unavailable", surface);
});

// An explicit producer takes precedence over the generic response observer.
const directlyObserved = new WeakSet();

export function recordCallerError(req, surface, code, template) {
  directlyObserved.add(req);
  const qa = isPilotQa(req.headers["x-pilot-qa"]) ||
    operatorProbe(req.headers["commons-qa"], process.env.COMMONS_CALLER_ERRORS_QA_KEY);
  return observeCallerError(write, surface, code, template, { qa });
}

export function observeCallerErrorResponse(req, res, next) {
  if (write) {
    const surface = /^\/mcp\/?$/i.test(req.path) ? "mcp" : "http";
    res.once("finish", () => {
      const status = res.statusCode;
      // An unpaid challenge is a normal first step, even though it uses 402.
      if (directlyObserved.has(req) || status < 400 || status === 402 || status > 599) return;
      void recordCallerError(req, surface);
    });
  }
  next();
}

export function recordMalformedHttpBody(error, req, _res, next) {
  if (error.type === "entity.parse.failed") {
    void recordCallerError(req, "http", "bad_json", "commons_json_object");
  }
  next(error);
}
