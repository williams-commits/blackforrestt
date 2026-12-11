import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import {
  AdminChangeError,
  createAdminChangeRequest,
  executeAdminChangeApproval,
  usesSingleAdminApproval,
  validateFinnhubAllowlistSymbols,
  validateSpotApprovalAssets,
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

test("Finnhub allowlist and spot approvals use single-admin approval", () => {
  assert.equal(usesSingleAdminApproval("UPDATE_FINNHUB_ALLOWLIST"), true);
  assert.equal(usesSingleAdminApproval("UPDATE_SPOT_APPROVALS"), true);
  assert.equal(usesSingleAdminApproval("UPDATE_INSTRUMENT"), false);
  assert.equal(usesSingleAdminApproval("UPDATE_RISK_RULE"), false);
});

test("spot approval validation rejects duplicate symbols and fees outside the allowed range", () => {
  assert.equal(validateSpotApprovalAssets([{ symbol: "AAPL", spotFeeBps: "12.5" }]), null);
  assert.match(
    validateSpotApprovalAssets([
      { symbol: "AAPL", spotFeeBps: "10" },
      { symbol: "aapl", spotFeeBps: "20" },
    ]) ?? "",
    /duplicate/,
  );
  assert.match(
    validateSpotApprovalAssets([{ symbol: "AAPL", spotFeeBps: "1000.0001" }]) ?? "",
    /between 0 and 1,000/,
  );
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

test("spot approval batch applies and audits updates with one admin", async () => {
  const auditEvents: Array<Record<string, unknown>> = [];
  const instrumentUpdates: Array<Record<string, unknown>> = [];
  const request = {
    id: "spot-request-id",
    domain: "INSTRUMENT" as const,
    action: "UPDATE_SPOT_APPROVALS",
    entityType: "SpotApproval",
    entityId: "SPOT_APPROVALS",
    requestedById: "admin-user-id",
    payload: {
      assets: [{ symbol: "AAPL", spotEnabled: true, spotFeeBps: "12.5000" }],
    },
  };
  const tx = {
    $executeRaw: async () => 1,
    instrument: {
      findMany: async () => [{
        symbol: "AAPL",
        category: "STOCK",
        active: true,
        spotEnabled: false,
      }],
      update: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        instrumentUpdates.push({ where, data });
        return { ...where, ...data };
      },
    },
    spotHolding: { count: async () => 0 },
    adminChangeRequest: {
      update: async ({ data }: { data: Record<string, unknown> }) => ({ ...request, ...data }),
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
    "Applied by admin.",
    "single_admin",
  );

  assert.equal(result.status, "EXECUTED");
  assert.deepEqual(instrumentUpdates, [{
    where: { symbol: "AAPL" },
    data: { spotEnabled: true, spotFeeBps: "12.5000" },
  }]);
  assert.equal(
    (auditEvents[0]?.metadata as { approvalMode?: string }).approvalMode,
    "single_admin",
  );
});

test("spot approval batch guards inactive assets and customer holdings", async () => {
  const cases = [
    {
      asset: { symbol: "AAPL", spotEnabled: true, spotFeeBps: "10" },
      instrument: { symbol: "AAPL", category: "STOCK", active: false, spotEnabled: false },
      heldCount: 0,
      expected: /must be active/,
    },
    {
      asset: { symbol: "AAPL", spotEnabled: false, spotFeeBps: "10" },
      instrument: { symbol: "AAPL", category: "STOCK", active: true, spotEnabled: true },
      heldCount: 1,
      expected: /still has customer spot holdings/,
    },
  ];

  for (const [index, scenario] of cases.entries()) {
    const request = {
      id: `spot-guard-request-${index}`,
      domain: "INSTRUMENT" as const,
      action: "UPDATE_SPOT_APPROVALS",
      entityType: "SpotApproval",
      entityId: "SPOT_APPROVALS",
      requestedById: "admin-user-id",
      payload: { assets: [scenario.asset] },
    };
    const tx = {
      instrument: {
        findMany: async () => [scenario.instrument],
        update: async () => assert.fail("Guarded spot updates must not be applied."),
      },
      spotHolding: { count: async () => scenario.heldCount },
      adminChangeRequest: { update: async () => assert.fail("Guarded requests must not be executed.") },
      auditEvent: {
        findFirst: async () => null,
        create: async () => assert.fail("Guarded requests must not be audited as executed."),
      },
    };

    await assert.rejects(
      executeAdminChangeApproval(
        tx as unknown as Prisma.TransactionClient,
        request,
        "admin-user-id",
        "Applied by admin.",
        "single_admin",
      ),
      (error: unknown) =>
        error instanceof AdminChangeError &&
        error.status === 409 &&
        scenario.expected.test(error.message),
    );
  }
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
