import assert from "node:assert/strict";
import test from "node:test";
import { parseMethodDetails } from "../src/server/paymentMethodDetails.js";

test("crypto deposit sender address is retained in the normalized details", () => {
  const details = parseMethodDetails("DEPOSIT", "CRYPTO", {
    asset: "USDT",
    network: "TRON (TRC20)",
    transactionHash: "0x123456789012",
    senderAddress: "T1234567890sender",
  });

  assert.equal(details.senderAddress, "T1234567890sender");
});

test("crypto withdrawal memo is accepted and normalized for legacy storage", () => {
  const common = {
    asset: "USDT",
    network: "TRON (TRC20)",
    walletAddress: "T1234567890destination",
  };

  assert.deepEqual(parseMethodDetails("WITHDRAWAL", "CRYPTO", { ...common, memo: "account-42" }), {
    ...common,
    destinationTag: "account-42",
  });
  assert.deepEqual(parseMethodDetails("WITHDRAWAL", "CRYPTO", { ...common, destinationTag: "account-42" }), {
    ...common,
    destinationTag: "account-42",
  });
});
