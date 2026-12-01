import assert from "node:assert/strict";
import test from "node:test";
import { AdminChangeError, createAdminChangeRequest } from "../src/server/adminChanges.js";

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
