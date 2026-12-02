// RFC 8785 JSON Canonicalization Scheme (JCS) + A2A v1.0 AgentCard JWS signing & verification.
// Zero external dependencies; uses Node.js built-in node:crypto.

import crypto from "node:crypto";

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export const ALLOWED_JWS_ALGS = Object.freeze({
  ES256: { digest: "sha256", dsaEncoding: "ieee-p1363", keyType: "ec", namedCurve: "P-256" },
  ES384: { digest: "sha384", dsaEncoding: "ieee-p1363", keyType: "ec", namedCurve: "P-384" },
  ES512: { digest: "sha512", dsaEncoding: "ieee-p1363", keyType: "ec", namedCurve: "P-521" },
  RS256: { digest: "sha256", keyType: "rsa" },
  PS256: { digest: "sha256", padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32, keyType: "rsa" },
  EdDSA: { digest: null, keyType: "ed25519" },
});

export function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf.toString("base64url");
}

export function base64UrlDecode(str) {
  if (typeof str !== "string" || !str.length || !BASE64URL_RE.test(str)) {
    throw new Error("Invalid base64url string");
  }
  return Buffer.from(str, "base64url");
}

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS).
 * Sorts object property names by UTF-16 code unit order and uses ES2015+ number/string serialization.
 */
export function canonicalizeJcs(value) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "boolean") return value ? "true" : "false";
  if (type === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("JCS cannot serialize non-finite numbers (NaN or Infinity)");
    }
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (type === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    const items = value.map((item) => (item === undefined ? "null" : canonicalizeJcs(item)));
    return `[${items.join(",")}]`;
  }
  if (type === "object") {
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJcs(value[k])}`);
    return `{${entries.join(",")}}`;
  }
  throw new Error(`Unsupported JCS value type: ${type}`);
}

export function stripSignaturesForSigning(card) {
  if (!card || typeof card !== "object" || Array.isArray(card)) {
    throw new Error("Agent card must be a JSON object");
  }
  const clone = { ...card };
  delete clone.signatures;
  return clone;
}

export function computeAgentCardSigningInput(card, protectedB64) {
  const canonicalPayload = canonicalizeJcs(stripSignaturesForSigning(card));
  const payloadB64 = base64UrlEncode(canonicalPayload);
  return {
    canonicalPayload,
    payloadB64,
    signingInput: `${protectedB64}.${payloadB64}`,
  };
}

export function signAgentCardJws(card, privateKey, { alg = "ES256", kid, typ = "a2a-agent-card+jws", extraHeader } = {}) {
  const spec = ALLOWED_JWS_ALGS[alg];
  if (!spec) {
    throw new Error(`Unsupported JWS alg "${alg}". Allowed: ${Object.keys(ALLOWED_JWS_ALGS).join(", ")}`);
  }
  const protectedHeader = { alg, ...(typ ? { typ } : {}), ...(kid ? { kid } : {}) };
  const protectedB64 = base64UrlEncode(canonicalizeJcs(protectedHeader));
  const { signingInput } = computeAgentCardSigningInput(card, protectedB64);
  const keyObj = typeof privateKey === "string" || Buffer.isBuffer(privateKey)
    ? crypto.createPrivateKey(privateKey)
    : privateKey;

  const signOpts = { key: keyObj };
  if (spec.dsaEncoding) signOpts.dsaEncoding = spec.dsaEncoding;
  if (spec.padding) {
    signOpts.padding = spec.padding;
    signOpts.saltLength = spec.saltLength;
  }

  const rawSig = crypto.sign(spec.digest, Buffer.from(signingInput, "ascii"), signOpts);
  const entry = {
    protected: protectedB64,
    signature: base64UrlEncode(rawSig),
  };
  if (extraHeader && typeof extraHeader === "object" && Object.keys(extraHeader).length) {
    entry.header = extraHeader;
  }
  return entry;
}

function keyObjectFromJwk(jwk) {
  if (!jwk || typeof jwk !== "object" || Array.isArray(jwk)) {
    throw new Error("JWK must be an object");
  }
  return crypto.createPublicKey({ key: jwk, format: "jwk" });
}

function resolveCandidateKeys({ jwks, publicKeyPem, protectedHeader, allowEmbeddedJwk }) {
  const candidates = [];
  const kid = typeof protectedHeader?.kid === "string" ? protectedHeader.kid : null;

  if (publicKeyPem) {
    candidates.push({ source: "public-key-pem", kid: null, key: crypto.createPublicKey(publicKeyPem) });
  }
  if (jwks) {
    const keys = Array.isArray(jwks.keys) ? jwks.keys : Array.isArray(jwks) ? jwks : [];
    const matching = kid ? keys.filter((k) => k?.kid === kid) : keys;
    const pool = matching.length ? matching : keys;
    for (const jwk of pool) {
      candidates.push({ source: "jwks", kid: jwk?.kid ?? null, key: keyObjectFromJwk(jwk) });
    }
  }
  if (allowEmbeddedJwk && protectedHeader?.jwk && typeof protectedHeader.jwk === "object") {
    candidates.push({ source: "embedded-jwk", kid: protectedHeader.jwk.kid ?? null, key: keyObjectFromJwk(protectedHeader.jwk) });
  }
  return candidates;
}

function verifyWithKey(signingInput, signatureBuf, keyObj, spec) {
  if (spec.keyType === "ec" && keyObj.asymmetricKeyType !== "ec") return false;
  if (spec.keyType === "rsa" && keyObj.asymmetricKeyType !== "rsa" && keyObj.asymmetricKeyType !== "rsa-pss") return false;
  if (spec.keyType === "ed25519" && keyObj.asymmetricKeyType !== "ed25519") return false;

  const verifyOpts = { key: keyObj };
  if (spec.dsaEncoding) verifyOpts.dsaEncoding = spec.dsaEncoding;
  if (spec.padding) {
    verifyOpts.padding = spec.padding;
    verifyOpts.saltLength = spec.saltLength;
  }
  return crypto.verify(spec.digest, Buffer.from(signingInput, "ascii"), verifyOpts, signatureBuf);
}

/**
 * Validates structural conformance and optionally cryptographic verification of A2A v1.0 AgentCard.signatures.
 */
export function verifyAgentCardSignatures(
  card,
  {
    jwks = null,
    publicKeyPem = null,
    allowEmbeddedJwk = false,
    requireSignature = false,
  } = {}
) {
  const errors = [];
  const warnings = [];
  const details = [];
  const hasKeyMaterial = Boolean(jwks || publicKeyPem || allowEmbeddedJwk);

  if (card.signatures === undefined) {
    if (requireSignature) {
      errors.push("agent-card.json is missing required A2A v1.0 signatures array");
    }
    return {
      ok: errors.length === 0,
      signatureCount: 0,
      verifiedCount: 0,
      details,
      warnings,
      errors,
    };
  }

  if (!Array.isArray(card.signatures)) {
    errors.push("agent-card.json signatures must be an array");
    return { ok: false, signatureCount: 0, verifiedCount: 0, details, warnings, errors };
  }

  if (card.signatures.length === 0) {
    if (requireSignature) {
      errors.push("agent-card.json signatures array must not be empty when requireSignature is enabled");
    } else {
      warnings.push("agent-card.json contains an empty signatures array");
    }
    return { ok: errors.length === 0, signatureCount: 0, verifiedCount: 0, details, warnings, errors };
  }

  let verifiedCount = 0;

  for (let i = 0; i < card.signatures.length; i += 1) {
    const entry = card.signatures[i];
    const entryErrors = [];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`signatures[${i}] must be an object`);
      details.push({ index: i, validStructure: false, verified: false, errors: ["must be an object"] });
      continue;
    }

    if (typeof entry.protected !== "string" || !BASE64URL_RE.test(entry.protected)) {
      entryErrors.push(`signatures[${i}].protected must be a non-empty base64url string`);
    }
    if (typeof entry.signature !== "string" || !BASE64URL_RE.test(entry.signature)) {
      entryErrors.push(`signatures[${i}].signature must be a non-empty base64url string`);
    }
    if (entry.header !== undefined && (!entry.header || typeof entry.header !== "object" || Array.isArray(entry.header))) {
      entryErrors.push(`signatures[${i}].header must be a JSON object when present`);
    }

    let protectedHeader = null;
    if (entryErrors.length === 0) {
      try {
        protectedHeader = JSON.parse(base64UrlDecode(entry.protected).toString("utf8"));
      } catch (error) {
        entryErrors.push(`signatures[${i}].protected is not valid base64url JSON: ${error.message}`);
      }
    }

    let alg = null;
    if (protectedHeader && typeof protectedHeader === "object" && !Array.isArray(protectedHeader)) {
      alg = protectedHeader.alg;
      if (typeof alg !== "string" || !alg.trim()) {
        entryErrors.push(`signatures[${i}].protected header missing alg`);
      } else if (alg.toLowerCase() === "none" || alg.startsWith("HS")) {
        entryErrors.push(`signatures[${i}] uses forbidden JWS alg "${alg}" (asymmetric signature required)`);
      } else if (!ALLOWED_JWS_ALGS[alg]) {
        entryErrors.push(`signatures[${i}] uses unsupported JWS alg "${alg}"`);
      }
      if (protectedHeader.kid !== undefined && (typeof protectedHeader.kid !== "string" || !protectedHeader.kid.trim())) {
        entryErrors.push(`signatures[${i}].protected.kid must be a non-empty string when present`);
      }
    } else if (entryErrors.length === 0) {
      entryErrors.push(`signatures[${i}].protected header must decode to a JSON object`);
    }

    if (entryErrors.length > 0) {
      errors.push(...entryErrors);
      details.push({ index: i, alg, kid: protectedHeader?.kid ?? null, validStructure: false, verified: false, errors: entryErrors });
      continue;
    }

    if (!hasKeyMaterial) {
      if (requireSignature) {
        const msg = `signatures[${i}] cannot be cryptographically verified: provide --jwks or --public-key`;
        errors.push(msg);
        details.push({ index: i, alg, kid: protectedHeader.kid ?? null, validStructure: true, verified: false, errors: [msg] });
      } else {
        warnings.push(`signatures[${i}] structurally valid (${alg}), but no JWKS/public key supplied for cryptographic verification`);
        details.push({ index: i, alg, kid: protectedHeader.kid ?? null, validStructure: true, verified: null, errors: [] });
      }
      continue;
    }

    let verified = false;
    let matchedSource = null;
    try {
      const candidates = resolveCandidateKeys({ jwks, publicKeyPem, protectedHeader, allowEmbeddedJwk });
      if (candidates.length === 0) {
        entryErrors.push(`signatures[${i}] has no matching verification key (kid=${protectedHeader.kid ?? "none"})`);
      } else {
        const { signingInput } = computeAgentCardSigningInput(card, entry.protected);
        const signatureBuf = base64UrlDecode(entry.signature);
        const spec = ALLOWED_JWS_ALGS[alg];
        for (const candidate of candidates) {
          if (verifyWithKey(signingInput, signatureBuf, candidate.key, spec)) {
            verified = true;
            matchedSource = candidate.source;
            break;
          }
        }
        if (!verified) {
          entryErrors.push(`signatures[${i}] cryptographic JWS verification failed (${alg}, kid=${protectedHeader.kid ?? "none"})`);
        }
      }
    } catch (error) {
      entryErrors.push(`signatures[${i}] verification error: ${error.message}`);
    }

    if (verified) verifiedCount += 1;
    errors.push(...entryErrors);
    details.push({
      index: i,
      alg,
      kid: protectedHeader.kid ?? null,
      validStructure: true,
      verified,
      matchedSource,
      errors: entryErrors,
    });
  }

  if (requireSignature && verifiedCount === 0 && errors.length === 0) {
    errors.push("No valid verified A2A v1.0 JWS signature found on agent-card.json");
  }

  return {
    ok: errors.length === 0,
    signatureCount: card.signatures.length,
    verifiedCount,
    details,
    warnings,
    errors,
  };
}
