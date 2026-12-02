import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import {
  AdminChangeError,
  createAdminChangeRequest,
  executeAdminChangeApproval,
  usesSingleAdminApproval,
  validateFinnhubAllowlistSymbols,
} from "../src/server/adminChanges.js";
import { FEED_SYMBOL_MAP } from "../src/server/engine/symbolMap.js";

test("class leverage policies cannot be submitted through the checker approval flow", async () => {
  await assert.rejects(
    createAdminChangeRequest({
      actorId: "admin-user-id",
      commandKey: "leverage-policy-approval-test",
      change: {
        action: "UPDATE_RISK_RULE",
        domain: "RISK",
        entityType: "RiskRule",
        entityId: "LEVERAGE_POLICY",
        payload: {
          code: "LEVERAGE_POLICY",
          name: "Leverage policy",
          description: "Class leverage defaults and maximums",
          severity: "WARNING",
          enabled: true,
          configuration: {
            defaults: { FOREX: "1", CRYPTO: "1", COMMODITY: "1", INDEX: "1", STOCK: "1" },
            maximums: { FOREX: "100", CRYPTO: "100", COMMODITY: "25", INDEX: "25", STOCK: "100" },
          },
        },
      },
    }),
    (error: unknown) =>
      error instanceof AdminChangeError &&
      error.message.includes("saved directly from Admin Settings"),
  );
});

test("Finnhub allowlist validation rejects oversized, duplicate, and unmapped selections", () => {
  const mappedSymbols = Object.keys(FEED_SYMBOL_MAP);
  assert.equal(validateFinnhubAllowlistSymbols(mappedSymbols.slice(0, 50)), null);
  assert.match(validateFinnhubAllowlistSymbols(mappedSymbols.slice(0, 51)) ?? "", /at most 50/);
  assert.match(validateFinnhubAllowlistSymbols(["EURUSD", "EURUSD"]) ?? "", /duplicate/);
  assert.match(validateFinnhubAllowlistSymbols(["NOT_A_FEED"]) ?? "", /not mapped/);
});

test("only Finnhub allowlist changes use single-admin approval", () => {
  assert.equal(usesSingleAdminApproval("UPDATE_FINNHUB_ALLOWLIST"), true);
  assert.equal(usesSingleAdminApproval("UPDATE_INSTRUMENT"), false);
  assert.equal(usesSingleAdminApproval("UPDATE_RISK_RULE"), false);
});

test("Finnhub allowlist request is executed and audited by its submitting admin", async () => {
  const symbols = Object.keys(FEED_SYMBOL_MAP).slice(0, 2);
  const auditEvents: Array<Record<string, unknown>> = [];
  const request = {
    id: "request-id",
    domain: "INSTRUMENT" as const,
    action: "UPDATE_FINNHUB_ALLOWLIST",
    entityType: "FinnhubAllowlist",
    entityId: "FINNHUB_ALLOWLIST",
    requestedById: "admin-user-id",
    payload: { symbols },
  };
  const tx = {
    $executeRaw: async () => 1,
    adminChangeRequest: {
      update: async ({ data }: { data: Record<string, unknown> }) => {
        return { ...request, ...data };
      },
    },
    instrument: {
      findMany: async () => symbols.map((symbol) => ({ symbol })),
      updateMany: async () => ({ count: symbols.length }),
    },
    auditEvent: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        auditEvents.push(data);
        return data;
      },
    },
  };

  const result = await executeAdminChangeApproval(
    tx as unknown as Prisma.TransactionClient,
    request,
    "admin-user-id",
    "Approved by admin.",
    "single_admin",
  );

  assert.equal(result.status, "EXECUTED");
  assert.equal(result.requestedById, "admin-user-id");
  assert.equal(result.reviewedById, "admin-user-id");
  assert.deepEqual(auditEvents.map((event) => event.action), ["ADMIN_CHANGE_EXECUTED"]);
  assert.equal(
    (auditEvents[0]?.metadata as { approvalMode?: string }).approvalMode,
    "single_admin",
  );
});

test("oversized Finnhub allowlists are rejected before reaching the database", async () => {
  await assert.rejects(
    createAdminChangeRequest({
      actorId: "admin-user-id",
      commandKey: "finnhub-allowlist-over-limit",
      change: {
        action: "UPDATE_FINNHUB_ALLOWLIST",
        domain: "INSTRUMENT",
        entityType: "FinnhubAllowlist",
        entityId: "FINNHUB_ALLOWLIST",
        payload: { symbols: Object.keys(FEED_SYMBOL_MAP).slice(0, 51) },
      },
    }),
    (error: unknown) =>
      error instanceof AdminChangeError &&
      error.status === 400 &&
      error.message.includes("Invalid administrative change"),
  );
});
