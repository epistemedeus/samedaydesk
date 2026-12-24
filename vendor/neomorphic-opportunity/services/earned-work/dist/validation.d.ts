import { z } from "zod";
export declare const createTaskBodySchema: z.ZodObject<{
    title: z.ZodString;
    summary: z.ZodString;
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    reward: z.ZodObject<{
        amount: z.ZodString;
        asset: z.ZodString;
        network: z.ZodString;
    }, z.core.$strict>;
    budget: z.ZodObject<{
        amount: z.ZodString;
        asset: z.ZodString;
        network: z.ZodString;
    }, z.core.$strict>;
    correctionPolicy: z.ZodOptional<z.ZodObject<{
        maxRevisions: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
    terms: z.ZodOptional<z.ZodObject<{
        summary: z.ZodOptional<z.ZodString>;
        claimTtlSeconds: z.ZodOptional<z.ZodNumber>;
        maxArtifactBytes: z.ZodOptional<z.ZodNumber>;
        allowedMediaTypes: z.ZodOptional<z.ZodArray<z.ZodString>>;
        slotLimit: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const addTermsBodySchema: z.ZodObject<{
    summary: z.ZodString;
    reward: z.ZodObject<{
        amount: z.ZodString;
        asset: z.ZodString;
        network: z.ZodString;
    }, z.core.$strict>;
    claimTtlSeconds: z.ZodOptional<z.ZodNumber>;
    maxArtifactBytes: z.ZodOptional<z.ZodNumber>;
    allowedMediaTypes: z.ZodOptional<z.ZodArray<z.ZodString>>;
    slotLimit: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export declare const reserveFundingBodySchema: z.ZodObject<{}, z.core.$strict>;
export declare const contributorTokenBodySchema: z.ZodObject<{
    contributorPublicId: z.ZodString;
    payoutDestination: z.ZodOptional<z.ZodString>;
    taskId: z.ZodOptional<z.ZodString>;
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    expiresAt: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const claimBodySchema: z.ZodObject<{
    termsVersion: z.ZodUnknown;
}, z.core.$strict>;
export declare const artifactSchema: z.ZodObject<{
    ref: z.ZodString;
    digestSha256: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
    mediaType: z.ZodString;
    bytes: z.ZodNumber;
}, z.core.$strict>;
export declare const submitBodySchema: z.ZodObject<{
    reservationId: z.ZodString;
    artifact: z.ZodObject<{
        ref: z.ZodString;
        digestSha256: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
        mediaType: z.ZodString;
        bytes: z.ZodNumber;
    }, z.core.$strict>;
    evidenceBase64: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const verdictBodySchema: z.ZodObject<{
    reservationId: z.ZodString;
    outcome: z.ZodOptional<z.ZodEnum<{
        pass: "pass";
        fail: "fail";
        needs_review: "needs_review";
    }>>;
    artifactDigestSha256: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>;
}, z.core.$strict>;
export declare const acceptBodySchema: z.ZodObject<{
    reservationId: z.ZodString;
    artifactDigestSha256: z.ZodOptional<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>;
    verdictId: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const rejectBodySchema: z.ZodObject<{
    reservationId: z.ZodString;
    reason: z.ZodString;
}, z.core.$strict>;
export declare function parseBody<T>(schema: z.ZodType<T>, body: unknown): T;
export declare function requireIdempotencyKey(value: string | string[] | undefined): string;
export declare const DEFAULT_CLAIM_TTL_SECONDS = 3600;
export declare const DEFAULT_MAX_ARTIFACT_BYTES = 65536;
export declare const DEFAULT_MEDIA_TYPES: readonly ["text/plain", "application/json"];
export declare const DEFAULT_SLOT_LIMIT = 1;
export declare const DEFAULT_CORRECTION_MAX_REVISIONS = 1;
