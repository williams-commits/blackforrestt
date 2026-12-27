import assert from "node:assert/strict";
import test from "node:test";
import { POST as uploadPaymentProof } from "../src/app/api/wallet/payments/[id]/proofs/upload/route.js";
import { POST as finalizePaymentProof } from "../src/app/api/wallet/payment-proofs/[proofId]/finalize/route.js";

test("customer payment proof upload and finalize endpoints are permanently disabled", async () => {
  const responses = await Promise.all([uploadPaymentProof(), finalizePaymentProof()]);

  for (const response of responses) {
    assert.equal(response.status, 410);
    assert.deepEqual(await response.json(), {
      error: "Payment document uploads are no longer supported.",
    });
  }
});
