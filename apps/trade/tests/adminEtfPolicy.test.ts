import assert from "node:assert/strict";
import test from "node:test";
import { permissionsForRoles } from "../src/server/adminPolicy";

test("ETF product management and customer enrollment are reserved for super admins", () => {
  const superAdminPermissions = permissionsForRoles(["SUPER_ADMIN"]);
  assert.ok(superAdminPermissions.includes("ETF_MANAGE"));
  assert.ok(superAdminPermissions.includes("ETF_ENROLL"));

  for (const role of ["COMPLIANCE", "FINANCE", "DEALER", "RISK", "SUPPORT", "AUDITOR"] as const) {
    const permissions = permissionsForRoles([role]);
    assert.ok(!permissions.includes("ETF_MANAGE"), `${role} must not manage ETF products`);
    assert.ok(!permissions.includes("ETF_ENROLL"), `${role} must not enroll ETF customers`);
  }
});
