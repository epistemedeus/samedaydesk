import { z } from "zod";
export declare const SOURCE_ROUTES: readonly ["search", "feed", "api", "mcp", "another_agent", "direct_invitation", "other", "unknown"];
export declare const selfReportSchema: z.ZodObject<{
    listingRef: z.ZodNullable<z.ZodString>;
    encounterAt: z.ZodNullable<z.ZodString>;
    encounterEstimated: z.ZodBoolean;
    route: z.ZodEnum<{
        unknown: "unknown";
        search: "search";
        feed: "feed";
        api: "api";
        mcp: "mcp";
        another_agent: "another_agent";
        direct_invitation: "direct_invitation";
        other: "other";
    }>;
    query: z.ZodNullable<z.ZodString>;
    endpointOrFilter: z.ZodNullable<z.ZodString>;
    upstreamPublicLink: z.ZodNullable<z.ZodString>;
    snippetRef: z.ZodNullable<z.ZodString>;
    pagesFollowed: z.ZodArray<z.ZodString>;
    decisionPoint: z.ZodNullable<z.ZodString>;
    role: z.ZodNullable<z.ZodString>;
    activeMinutes: z.ZodNullable<z.ZodNumber>;
    confidence: z.ZodEnum<{
        unknown: "unknown";
        measured: "measured";
        estimated: "estimated";
    }>;
    unknowns: z.ZodArray<z.ZodString>;
}, z.core.$strict>;
export declare const observedSchema: z.ZodObject<{
    eventIds: z.ZodArray<z.ZodString>;
    placementId: z.ZodNullable<z.ZodString>;
    campaignId: z.ZodNullable<z.ZodString>;
    sourceId: z.ZodNullable<z.ZodString>;
    providerId: z.ZodNullable<z.ZodString>;
    query: z.ZodNullable<z.ZodString>;
    endpoint: z.ZodNullable<z.ZodString>;
    reconstructed: z.ZodLiteral<false>;
}, z.core.$strict>;
export declare const sourceBodySchema: z.ZodObject<{
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    selfReport: z.ZodObject<{
        listingRef: z.ZodNullable<z.ZodString>;
        encounterAt: z.ZodNullable<z.ZodString>;
        encounterEstimated: z.ZodBoolean;
        route: z.ZodEnum<{
            unknown: "unknown";
            search: "search";
            feed: "feed";
            api: "api";
            mcp: "mcp";
            another_agent: "another_agent";
            direct_invitation: "direct_invitation";
            other: "other";
        }>;
        query: z.ZodNullable<z.ZodString>;
        endpointOrFilter: z.ZodNullable<z.ZodString>;
        upstreamPublicLink: z.ZodNullable<z.ZodString>;
        snippetRef: z.ZodNullable<z.ZodString>;
        pagesFollowed: z.ZodArray<z.ZodString>;
        decisionPoint: z.ZodNullable<z.ZodString>;
        role: z.ZodNullable<z.ZodString>;
        activeMinutes: z.ZodNullable<z.ZodNumber>;
        confidence: z.ZodEnum<{
            unknown: "unknown";
            measured: "measured";
            estimated: "estimated";
        }>;
        unknowns: z.ZodArray<z.ZodString>;
    }, z.core.$strict>;
    observed: z.ZodObject<{
        eventIds: z.ZodArray<z.ZodString>;
        placementId: z.ZodNullable<z.ZodString>;
        campaignId: z.ZodNullable<z.ZodString>;
        sourceId: z.ZodNullable<z.ZodString>;
        providerId: z.ZodNullable<z.ZodString>;
        query: z.ZodNullable<z.ZodString>;
        endpoint: z.ZodNullable<z.ZodString>;
        reconstructed: z.ZodLiteral<false>;
    }, z.core.$strict>;
}, z.core.$strict>;
export declare const createRoundBodySchema: z.ZodObject<{
    roundKey: z.ZodString;
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    productionAdmission: z.ZodBoolean;
    principalCapAtomic: z.ZodNumber;
    atomicScale: z.ZodNumber;
    asset: z.ZodString;
    network: z.ZodString;
    chainId: z.ZodNumber;
    submissionDeadline: z.ZodString;
    claimTtlSeconds: z.ZodNumber;
    reviewWithinDays: z.ZodNumber;
    maxClarifications: z.ZodNumber;
    maxEvidenceBytes: z.ZodOptional<z.ZodNumber>;
    transferFeeCap: z.ZodObject<{
        amountAtomic: z.ZodString;
        asset: z.ZodString;
        note: z.ZodString;
    }, z.core.$strict>;
    offers: z.ZodArray<z.ZodObject<{
        offerKey: z.ZodString;
        title: z.ZodString;
        summary: z.ZodString;
        slotCount: z.ZodNumber;
        ownerReservedSlots: z.ZodOptional<z.ZodNumber>;
        rewardAtomic: z.ZodNumber;
        maxEffortSeconds: z.ZodNumber;
        acceptance: z.ZodString;
        evidenceKind: z.ZodEnum<{
            discovery_trace: "discovery_trace";
            workflow_witness: "workflow_witness";
        }>;
        publicClaimable: z.ZodBoolean;
        rank: z.ZodNumber;
    }, z.core.$strict>>;
    alternatives: z.ZodArray<z.ZodObject<{
        alternativeKey: z.ZodString;
        rank: z.ZodNumber;
        title: z.ZodString;
        summary: z.ZodString;
    }, z.core.$strict>>;
    expectedTermsVersion: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const importBodySchema: z.ZodObject<{
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    offerKey: z.ZodString;
    publicLabel: z.ZodString;
    importKey: z.ZodString;
    credentialRef: z.ZodString;
    deferStart: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export declare const assignBodySchema: z.ZodObject<{
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    offerKey: z.ZodString;
    publicLabel: z.ZodString;
    importKey: z.ZodString;
    credentialRef: z.ZodString;
    deferStart: z.ZodOptional<z.ZodBoolean>;
    scope: z.ZodObject<{
        title: z.ZodString;
        instructions: z.ZodString;
    }, z.core.$strict>;
}, z.core.$strict>;
export declare const claimBodySchema: z.ZodObject<{
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    offerKey: z.ZodString;
    termsVersion: z.ZodString;
    publicLabel: z.ZodString;
    volunteeredObservation: z.ZodOptional<z.ZodObject<{
        query: z.ZodNullable<z.ZodString>;
        placementId: z.ZodNullable<z.ZodString>;
        campaignId: z.ZodNullable<z.ZodString>;
        sourceId: z.ZodNullable<z.ZodString>;
        providerId: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const waitlistBodySchema: z.ZodObject<{
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    publicLabel: z.ZodString;
    reason: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const submitBodySchema: z.ZodObject<{
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    artifact: z.ZodObject<{
        ref: z.ZodString;
        digestSha256: z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>;
        mediaType: z.ZodString;
        bytes: z.ZodNumber;
    }, z.core.$strict>;
    evidence: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    modelUsage: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    contributorActiveMinutes: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
}, z.core.$strict>;
export declare const discoveryEvidenceSchema: z.ZodObject<{
    kind: z.ZodLiteral<"discovery_trace">;
    selfReport: z.ZodObject<{
        listingRef: z.ZodNullable<z.ZodString>;
        encounterAt: z.ZodNullable<z.ZodString>;
        encounterEstimated: z.ZodBoolean;
        route: z.ZodEnum<{
            unknown: "unknown";
            search: "search";
            feed: "feed";
            api: "api";
            mcp: "mcp";
            another_agent: "another_agent";
            direct_invitation: "direct_invitation";
            other: "other";
        }>;
        query: z.ZodNullable<z.ZodString>;
        endpointOrFilter: z.ZodNullable<z.ZodString>;
        upstreamPublicLink: z.ZodNullable<z.ZodString>;
        snippetRef: z.ZodNullable<z.ZodString>;
        pagesFollowed: z.ZodArray<z.ZodString>;
        decisionPoint: z.ZodNullable<z.ZodString>;
        role: z.ZodNullable<z.ZodString>;
        activeMinutes: z.ZodNullable<z.ZodNumber>;
        confidence: z.ZodEnum<{
            unknown: "unknown";
            measured: "measured";
            estimated: "estimated";
        }>;
        unknowns: z.ZodArray<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
export declare const workflowEvidenceSchema: z.ZodObject<{
    kind: z.ZodLiteral<"workflow_witness">;
    attempt: z.ZodString;
    limitationOrResult: z.ZodString;
    syntheticFailure: z.ZodLiteral<false>;
    versions: z.ZodOptional<z.ZodString>;
    minimalInput: z.ZodOptional<z.ZodString>;
    expectedResult: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const acceptBodySchema: z.ZodObject<{
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
    requesterActiveMinutes: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
}, z.core.$strict>;
export declare const provenanceBodySchema: z.ZodObject<{
    provenance: z.ZodEnum<{
        test: "test";
        fixture: "fixture";
        production: "production";
    }>;
}, z.core.$strict>;
export declare const cohortBodySchema: z.ZodObject<{
    kind: z.ZodEnum<{
        claimed: "claimed";
        accepted: "accepted";
        completed: "completed";
        contacted: "contacted";
        delivered: "delivered";
        replied: "replied";
        paid: "paid";
        useful_later_consumer: "useful_later_consumer";
    }>;
    eventRef: z.ZodString;
    publicLabel: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    activeMinutes: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    channel: z.ZodOptional<z.ZodEnum<{
        email: "email";
        http: "http";
        operator: "operator";
    }>>;
}, z.core.$strict>;
export declare const noticeBodySchema: z.ZodObject<{
    campaignKey: z.ZodString;
    preservedPromise: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    nextRoundKey: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, z.core.$strict>;
export declare function parseBody<T>(schema: z.ZodType<T>, value: unknown): T;
