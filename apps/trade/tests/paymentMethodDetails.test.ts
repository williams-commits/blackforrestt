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

test("bank deposit sender account name is retained in normalized details", () => {
  const details = parseMethodDetails("DEPOSIT", "BANK_TRANSFER", {
    accountName: "A. Sender",
    institution: "Example Bank",
    country: "US",
    transferReference: "TRANSFER-123",
  });

  assert.equal(details.accountName, "A. Sender");
});

test("crypto withdrawal destination tag remains accepted", () => {
  const common = {
    asset: "USDT",
    network: "TRON (TRC20)",
    walletAddress: "T1234567890destination",
  };

  assert.deepEqual(parseMethodDetails("WITHDRAWAL", "CRYPTO", { ...common, destinationTag: "account-42" }), {
    ...common,
    destinationTag: "account-42",
  });
});
