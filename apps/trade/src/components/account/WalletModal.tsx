"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { SimpleDialog as Dialog } from "@/components/ui/Dialog";
import { QrCode } from "@/components/ui/QrCode";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { toast } from "@/lib/toast";
import type { WalletAddressEntry } from "@/server/userSettings";
import { WITHDRAWAL_CRYPTO_NETWORKS } from "@/lib/paymentNetworks";
import { PAYMENT_PROOF_MAX_BYTES, compressProofImage, isHeicFile } from "@/lib/paymentProofs";
import { WALLET_ICONS, TabIcon } from "@/components/ui/tabIcons";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/label";
import { ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpFromLine, Bitcoin, Check, CheckCircle2, Copy, CreditCard, DollarSign, Globe, Hash, Landmark, Link2, Lock, QrCode as QrCodeIcon, Receipt, ShieldCheck, Tag, UserRound, Wallet, X } from "lucide-react";
import { ChipGroup } from "@/components/ui/ChipGroup";
import { Alert } from "@/components/ui/Alert";
import { cn } from "@/lib/utils";

/** Widened view of the server-enforced presets for string-indexed lookups. */
const WITHDRAWAL_NETWORKS: Record<string, readonly string[]> = WITHDRAWAL_CRYPTO_NETWORKS;

type WalletMode = "deposit" | "withdraw";
type PaymentMethod = "CARD" | "BANK_TRANSFER" | "CRYPTO";

interface Props { 
  open: boolean;
  onClose: () => void;
  onDone: () => void | Promise<void>;
  mode?: WalletMode;
  /** When false, the Deposit tab is hidden and the mode is forced to withdraw. */
  depositEnabled?: boolean;
  /** Methods to hide from the selector (and which the API also rejects). */
  disabledMethods?: PaymentMethod[];
  /** Platform deposit addresses resolved for this user (user → group → env). */
  walletAddresses?: WalletAddressEntry[];
}

interface ApiResponse {
  error?: string;
  code?: string;
  paymentRequest?: string;
  proofId?: string;
  status?: string;
}

interface CreatedPayment {
  id: string;
  mode: WalletMode;
  proofFile: File | null;
  proofUploaded: boolean;
}

const EMPTY_CARD = { cardholderName: "", cardBrand: "VISA", last4: "", providerReference: "" };
const EMPTY_BANK = { accountName: "", accountNumber: "", institution: "", country: "", routingCode: "", transferReference: "" };
const EMPTY_CRYPTO = { asset: "USDT", network: "TRON (TRC20)", transactionHash: "", senderAddress: "", walletAddress: "", destinationTag: "" };

const ALL_METHODS: PaymentMethod[] = ["BANK_TRANSFER", "CARD", "CRYPTO"];
const AMOUNT_PRESETS = [100, 500, 1000, 5000];
function defaultMethod(disabled: PaymentMethod[] = []): PaymentMethod {
  return ALL_METHODS.find((m) => !disabled.includes(m)) ?? "BANK_TRANSFER";
}
function requestKey(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `pay_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}
async function readResponse(response: Response): Promise<ApiResponse> {
  if (!(response.headers.get("content-type") ?? "").includes("application/json")) return {};
  try { return await response.json() as ApiResponse; } catch { return {}; }
}
function methodLabel(method: PaymentMethod): string {
  if (method === "BANK_TRANSFER") return "Bank transfer";
  if (method === "CRYPTO") return "Crypto";
  return "Card";
}

/** Resolve the selected platform wallet, if any (crypto deposits only). */
function isDepositWalletContext(
  mode: WalletMode,
  method: PaymentMethod,
  walletIndex: number | null,
  wallets: WalletAddressEntry[],
): WalletAddressEntry | null {
  if (mode !== "deposit" || method !== "CRYPTO" || walletIndex === null) return null;
  return wallets[walletIndex] ?? null;
}

/**
 * Wallet apps parse standard payment URIs best (they open a pre-filled send
 * screen). BIP-21 "bitcoin:" for BTC, "tron:" for TRON; EVM chains have no
 * universally-supported URI, so BEP20/ERC20 use the bare address.
 * The copy button always copies the bare address.
 */
function depositQrPayload(wallet: WalletAddressEntry): string {
  const key = `${wallet.asset} ${wallet.network}`.toUpperCase();
  if (wallet.asset === "BTC" || key.includes("BITCOIN")) return `bitcoin:${wallet.address}`;
  if (key.includes("TRC20") || key.includes("TRON")) return `tron:${wallet.address}`;
  return wallet.address;
}

export function WalletModal({ open, onClose, onDone, mode: initialMode = "deposit", depositEnabled = true, disabledMethods = [], walletAddresses = [] }: Props) {
  const effectiveInitialMode: WalletMode = depositEnabled ? initialMode : "withdraw";
  const enabledMethods = ALL_METHODS.filter((m) => !disabledMethods.includes(m));
  const [mode, setMode] = useState<WalletMode>(initialMode);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>(defaultMethod(disabledMethods));
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [card, setCard] = useState(EMPTY_CARD);
  const [bank, setBank] = useState(EMPTY_BANK);
  const [cryptoDetails, setCryptoDetails] = useState(EMPTY_CRYPTO);
  const [walletIndex, setWalletIndex] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [needsStepUp, setNeedsStepUp] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [createdPayment, setCreatedPayment] = useState<CreatedPayment | null>(null);
  const idempotencyKey = useRef<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const proofInputRef = useRef<HTMLInputElement>(null);
  const amountId = useId();
  const proofId = useId();

  useEffect(() => {
    if (!open) return;
    setMode(effectiveInitialMode);
    setAmount("");
    setMethod(defaultMethod(disabledMethods));
    setStep(1);
    setCard(EMPTY_CARD);
    setBank(EMPTY_BANK);
    setCryptoDetails(EMPTY_CRYPTO);
    // Default-select the first platform wallet so the address is visible immediately.
    setWalletIndex(walletAddresses.length > 0 ? 0 : null);
    if (walletAddresses.length > 0) {
      setCryptoDetails((v) => ({ ...v, asset: walletAddresses[0].asset, network: walletAddresses[0].network }));
    }
    setCopied(false);
    setProofFile(null);
    setLoading(false);
    setError(null);
    setProgress(null);
    setNeedsStepUp(false);
    setCurrentPassword("");
    setMfaCode("");
    setCreatedPayment(null);
    idempotencyKey.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, effectiveInitialMode]);

  useEffect(() => {
    if (open) scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [open, step, createdPayment]);

  const selectedWallet = isDepositWalletContext(mode, method, walletIndex, walletAddresses);

  function selectWallet(index: number): void {
    const wallet = walletAddresses[index];
    if (!wallet) return;
    setWalletIndex(index);
    setCopied(false);
    setCryptoDetails((v) => ({
      ...v,
      asset: wallet.asset,
      network: wallet.network,
      transactionHash: "",
      senderAddress: "",
    }));
    invalidateRequestKey();
  }

  async function copyDepositAddress(): Promise<void> {
    if (!selectedWallet) return;
    try {
      await navigator.clipboard.writeText(selectedWallet.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard blocked — the address remains selectable/readable */ }
  }

  function invalidateRequestKey(): void { idempotencyKey.current = null; }
  function switchMode(next: WalletMode): void {
    const firstWallet = next === "deposit" ? walletAddresses[0] : undefined;
    setMode(next);
    setStep(1);
    setMethod(defaultMethod(disabledMethods));
    setCard(EMPTY_CARD);
    setBank(EMPTY_BANK);
    setCryptoDetails(firstWallet
      ? { ...EMPTY_CRYPTO, asset: firstWallet.asset, network: firstWallet.network }
      : EMPTY_CRYPTO);
    setWalletIndex(firstWallet ? 0 : null);
    setProofFile(null);
    setCopied(false);
    setError(null);
    setProgress(null);
    setNeedsStepUp(false);
    setCurrentPassword("");
    setMfaCode("");
    invalidateRequestKey();
  }
  function changeMethod(next: PaymentMethod): void {
    setMethod(next);
    setProofFile(null);
    setError(null);
    invalidateRequestKey();
  }

  function methodDetails(): Record<string, string> {
    if (method === "CARD") {
      const base = { cardholderName: card.cardholderName.trim(), cardBrand: card.cardBrand, last4: card.last4.trim() };
      return mode === "deposit" ? { ...base, providerReference: card.providerReference.trim() } : base;
    }
    if (method === "BANK_TRANSFER") {
      return mode === "deposit"
        ? { accountName: bank.accountName.trim(), institution: bank.institution.trim(), country: bank.country.trim().toUpperCase(), transferReference: bank.transferReference.trim() }
        : { accountName: bank.accountName.trim(), accountNumber: bank.accountNumber.trim(), institution: bank.institution.trim(), country: bank.country.trim().toUpperCase(), ...(bank.routingCode.trim() ? { routingCode: bank.routingCode.trim() } : {}) };
    }
    return mode === "deposit"
      ? { asset: cryptoDetails.asset, network: cryptoDetails.network.trim(), transactionHash: cryptoDetails.transactionHash.trim(), ...(selectedWallet ? { depositAddress: selectedWallet.address, ...(selectedWallet.label ? { depositWalletLabel: selectedWallet.label } : {}) } : {}), ...(cryptoDetails.senderAddress.trim() ? { senderAddress: cryptoDetails.senderAddress.trim() } : {}) }
      : { asset: cryptoDetails.asset, network: cryptoDetails.network.trim(), walletAddress: cryptoDetails.walletAddress.trim(), ...(cryptoDetails.destinationTag.trim() ? { destinationTag: cryptoDetails.destinationTag.trim() } : {}) };
  }

  function validateAmount(): string | null {
    const canonicalAmount = amount.trim();
    if (!/^(?:(?:0|[1-9]\d{0,5})(?:\.\d{1,8})?|1000000(?:\.0{1,8})?)$/.test(canonicalAmount)) return "Enter an amount up to USD 1,000,000 with at most 8 decimal places.";
    if (Number(canonicalAmount) <= 0) return "Enter an amount greater than zero.";
    return null;
  }

  function validateDetails(): string | null {
    if (method === "CARD") {
      if (!card.cardholderName.trim() || !/^\d{4}$/.test(card.last4.trim())) return "Enter the cardholder name and final four card digits.";
      if (mode === "deposit" && card.providerReference.trim().length < 3) return "Enter the card provider transaction reference.";
    }
    if (method === "BANK_TRANSFER") {
      if (!bank.accountName.trim() || !bank.institution.trim() || !/^[A-Za-z]{2}$/.test(bank.country.trim())) return "Enter the account name, institution, and two-letter country code.";
      if (mode === "deposit" && bank.transferReference.trim().length < 3) return "Enter the bank transfer reference.";
      if (mode === "withdraw" && bank.accountNumber.trim().length < 4) return "Enter the destination account number or IBAN.";
    }
    if (method === "CRYPTO") {
      if (!cryptoDetails.network.trim()) return "Select or enter the blockchain network.";
      if (mode === "deposit" && cryptoDetails.transactionHash.trim().length < 12) return "Enter the blockchain transaction hash.";
      if (mode === "withdraw" && cryptoDetails.walletAddress.trim().length < 8) return "Enter the destination wallet address.";
    }
    // Card deposits settle against the card processor reference — a receipt is
    // optional supporting material. Bank and crypto deposits require one.
    if (mode === "deposit" && method !== "CARD" && !proofFile) return "Upload the payment receipt or transaction proof before submitting a deposit.";
    if (proofFile && proofFile.size > PAYMENT_PROOF_MAX_BYTES) return "The supporting document must be 1 MB or smaller.";
    if (mode === "withdraw" && needsStepUp && (!currentPassword.trim() || !mfaCode.trim())) return "Enter your password and authenticator or recovery code to verify this withdrawal.";
    return null;
  }

  function clientValidate(): string | null {
    return validateAmount() ?? validateDetails();
  }

  /** Validate and shrink the picked file BEFORE submit so the size/type rules
   *  hold at the moment of upload instead of failing after the request was
   *  already created. Rejects iPhone HEIC photos with actionable copy and
   *  auto-resizes oversized JPEG/PNG images. */
  async function prepareProofFile(file: File | null, input: HTMLInputElement): Promise<void> {
    if (!file) { setProofFile(null); return; }
    if (await isHeicFile(file)) {
      input.value = "";
      setProofFile(null);
      setError("iPhone HEIC photos aren’t supported. Convert the photo to JPEG or PNG (or take a screenshot of it) and select that instead.");
      return;
    }
    setError(null);
    try {
      setProofFile(await compressProofImage(file, PAYMENT_PROOF_MAX_BYTES));
    } catch (cause) {
      setProofFile(null);
      setError(cause instanceof Error ? `Unable to prepare this document: ${cause.message}` : "Unable to prepare this document.");
    }
  }

  async function uploadProof(paymentRequestId: string, file: File): Promise<void> {
    setProgress("Uploading supporting document…");
    const body = new FormData();
    body.set("file", file);
    const uploaded = await fetch(`/api/wallet/payments/${paymentRequestId}/proofs/upload`, { method: "POST", body });
    const uploadData = await readResponse(uploaded);
    if (!uploaded.ok || !uploadData.proofId) throw new Error(uploadData.error ?? "Supporting document upload failed.");
    setProgress("Scanning and sealing supporting document…");
    const finalized = await fetch(`/api/wallet/payment-proofs/${uploadData.proofId}/finalize`, { method: "POST" });
    const finalizeData = await readResponse(finalized);
    if (!finalized.ok) throw new Error(finalizeData.error ?? "Supporting document verification failed.");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (loading) return;
    setError(null);
    setProgress(null);
    if (createdPayment) return;
    if (step === 1) {
      const validation = validateAmount();
      if (validation) { setError(validation); return; }
      setStep(2);
      return;
    }
    if (step === 2) {
      const validation = validateDetails();
      if (validation) { setError(validation); return; }
      setStep(3);
      return;
    }
    const validation = clientValidate();
    if (validation) { setError(validation); return; }

    setLoading(true);
    idempotencyKey.current ??= requestKey();
    try {
      if (mode === "withdraw" && needsStepUp) {
        setProgress("Confirming withdrawal security…");
        const stepUp = await fetch("/api/security/step-up", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword, code: mfaCode }) });
        const stepUpData = await readResponse(stepUp);
        if (!stepUp.ok) {
          setStep(2);
          setError(stepUpData.error ?? "Step-up authentication failed. Check your password and authenticator code.");
          return;
        }
      }

      setProgress(`Creating ${mode} request…`);
      const response = await fetch(mode === "deposit" ? "/api/wallet/deposit" : "/api/wallet/withdraw", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey.current },
        body: JSON.stringify({ amount: amount.trim(), method, details: methodDetails() }),
      });
      const data = await readResponse(response);
      if (!response.ok) {
        if (data.code === "STEP_UP_REQUIRED") {
          setNeedsStepUp(true);
          setStep(2);
          setError("Verify this withdrawal with your password and authenticator or recovery code, then review it again.");
          return;
        }
        throw new Error(data.error ?? `Request failed with status ${response.status}.`);
      }
      if (!data.paymentRequest) throw new Error("The server did not return a payment request identifier.");

      const created: CreatedPayment = {
        id: data.paymentRequest,
        mode,
        proofFile,
        proofUploaded: !proofFile,
      };
      setCreatedPayment(created);
      if (proofFile) {
        try {
          await uploadProof(data.paymentRequest, proofFile);
        } catch (uploadError) {
          setError(`Your ${mode} request was created, but the document upload failed: ${uploadError instanceof Error ? uploadError.message : "Upload failed."} Retry the upload here or continue from Payment history.`);
          setProgress(null);
          try {
            await Promise.resolve(onDone());
          } catch {
            // The payment request is already created; keep its recovery UI active.
          }
          return;
        }
        setCreatedPayment({ ...created, proofUploaded: true });
      }

      setProgress(null);
      try {
        await Promise.resolve(onDone());
        toast.success(`${mode === "deposit" ? "Deposit" : "Withdrawal"} request submitted`, "Your request has been queued for finance review.");
        idempotencyKey.current = null;
        onClose();
      } catch {
        setError(`Your ${mode} request was created${proofFile ? " and its proof was uploaded" : ""}, but the account view could not refresh. Check Payment history before submitting another request.`);
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The request could not be confirmed. Retry safely using the same operation.";
      setError(message);
      toast.error("Request failed", message);
    } finally {
      setLoading(false);
    }
  }

  async function retryProofUpload(): Promise<void> {
    if (!createdPayment?.proofFile || createdPayment.proofUploaded || loading) return;
    setLoading(true);
    setError(null);
    try {
      await uploadProof(createdPayment.id, createdPayment.proofFile);
      setCreatedPayment({ ...createdPayment, proofUploaded: true });
      setProgress(null);
      await Promise.resolve(onDone());
      toast.success("Payment proof uploaded", "Your request is ready for finance review.");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error
        ? `The request exists, but proof upload or refresh did not complete: ${cause.message}`
        : "The request exists, but proof upload or refresh did not complete.");
    } finally {
      setProgress(null);
      setLoading(false);
    }
  }

  const isDeposit = mode === "deposit";

  // Live amount preview — confirms what the user is about to request and sets
  // expectations for the review flow (different for deposits vs withdrawals).
  const amountValue = Number(amount);
  const amountPreviewText = amount && !Number.isNaN(amountValue) && amountValue > 0
    ? `${isDeposit ? "Depositing" : "Withdrawing"} ${amountValue.toLocaleString("en-US", { style: "currency", currency: "USD" })} — ${
        isDeposit
          ? method === "CARD"
            ? "verified by finance against your card processor reference."
            : "payment proof is required, then finance review before settlement."
          : "available funds are reserved immediately and released after review."
      }${method === "CRYPTO" ? " The requested amount is in USD; the selected asset and network identify the transfer rail." : ""}`
    : "Choose a preset or enter any amount up to $1,000,000.";
  const reviewDetails = method === "CARD"
    ? [
        ["Card", `${card.cardBrand} ···· ${card.last4}`],
        ...(isDeposit ? [["Processor reference", card.providerReference.trim()] as [string, string]] : []),
      ]
    : method === "BANK_TRANSFER"
      ? [
          ["Account holder", bank.accountName.trim()],
          ["Bank", [bank.institution.trim(), bank.country.trim().toUpperCase()].filter(Boolean).join(" · ")],
          ...(isDeposit
            ? [["Transfer reference", bank.transferReference.trim()] as [string, string]]
            : [["Destination account", `····${bank.accountNumber.trim().slice(-4)}`] as [string, string]]),
        ]
      : isDeposit
        ? [
            ["Asset and network", selectedWallet ? `${selectedWallet.asset} · ${selectedWallet.network}` : `${cryptoDetails.asset} · ${cryptoDetails.network}`],
            ["Transaction hash", cryptoDetails.transactionHash.trim()],
          ]
        : [
            ["Asset and network", `${cryptoDetails.asset} · ${cryptoDetails.network}`],
            ["Destination wallet", cryptoDetails.walletAddress.trim()],
            ...(cryptoDetails.destinationTag.trim() ? [["Destination tag", cryptoDetails.destinationTag.trim()] as [string, string]] : []),
          ];
  const MethodIcon = method === "CARD" ? CreditCard : method === "BANK_TRANSFER" ? Landmark : Bitcoin;
  const methodStepDescription = method === "CARD"
    ? isDeposit
      ? "Enter the card details and processor reference for finance to verify."
      : "Provide the card used for an approved deposit. Withdrawals to cards are handled as refunds."
    : method === "BANK_TRANSFER"
      ? isDeposit
        ? "Enter the sender and transfer details exactly as they appear on your bank receipt."
        : "Enter the bank account that should receive the withdrawal."
      : isDeposit
        ? "Confirm the asset and network, then provide the transaction hash."
        : "Confirm the asset and network, then enter the destination wallet.";

  return (
    <Dialog
      open={open}
      onClose={loading ? () => undefined : onClose}
      title={createdPayment ? "Request created" : isDeposit ? "Deposit funds" : "Withdraw funds"}
      description={createdPayment
        ? "Your request is recorded. You can track it in Payment history."
        : isDeposit
        ? "Create a deposit request. Your funds are credited after finance review."
        : "Request a withdrawal from your available balance. Security verification may be required."}
      icon={isDeposit
        ? <ArrowDownToLine size={15} strokeWidth={2} aria-hidden />
        : <ArrowUpFromLine size={15} strokeWidth={2} aria-hidden />}
      className="w-[calc(100%-2rem)] max-w-3xl overflow-hidden sm:max-w-3xl"
    >
      <div ref={scrollContainerRef} className="max-h-[min(84dvh,calc(100dvh-4rem),900px)] overflow-y-auto overscroll-contain">
        {createdPayment ? (
          <div className="flex flex-col gap-4 p-4 sm:p-5">
            <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/20 p-4">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <CheckCircle2 size={18} strokeWidth={2} aria-hidden />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">Request created</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Your {createdPayment.mode} request for {Number(amount).toLocaleString("en-US", { style: "currency", currency: "USD" })} is recorded. You can track its status in Payment history.
                </p>
              </div>
            </div>
            {createdPayment.proofFile && (
              <div className="rounded-lg border border-border/70 p-3">
                <p className="text-xs font-medium">{createdPayment.mode === "deposit" ? "Payment proof" : "Supporting document"}</p>
                <p className="mt-1 break-all text-xs text-muted-foreground">{createdPayment.proofFile.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {createdPayment.proofUploaded ? "Uploaded and ready for review." : "Upload did not complete. Retry it to attach the proof to this request."}
                </p>
              </div>
            )}
            {progress && <Alert tone="info" className="px-3 py-2 text-xs">{progress}</Alert>}
            {error && <Alert tone="err" className="px-3 py-2 text-xs">{error}</Alert>}
            <div className="flex flex-col gap-2 sm:flex-row">
              {createdPayment.proofFile && !createdPayment.proofUploaded && (
                <Button type="button" variant="brand" loading={loading} loadingLabel={progress ?? "Retrying upload"} onClick={() => void retryProofUpload()} className="h-10 flex-1">
                  <Receipt data-icon="inline-start" aria-hidden /> Retry proof upload
                </Button>
              )}
              <Link
                href="/account?tab=payments"
                onClick={onClose}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-border px-3 text-sm font-medium transition-colors hover:bg-muted"
              >
                Payment history <ArrowRight size={14} strokeWidth={2} aria-hidden />
              </Link>
              <Button type="button" variant="outline" disabled={loading} onClick={onClose} className="h-10 flex-1">
                Done
              </Button>
            </div>
          </div>
        ) : (
        <form onSubmit={submit} className="flex flex-col gap-4 p-4 sm:p-5">
          <ol className="grid grid-cols-3 gap-2" aria-label="Payment request steps">
            {(["Amount", "Details", "Review"] as const).map((label, index) => {
              const stepNumber = (index + 1) as 1 | 2 | 3;
              const active = step === stepNumber;
              const complete = step > stepNumber;
              return (
                <li
                  key={label}
                  aria-current={active ? "step" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-2 py-2 text-xs font-medium",
                    active ? "bg-primary/10 text-primary" : complete ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  <span className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px]",
                    active ? "border-primary bg-primary text-primary-foreground" : complete ? "border-primary/40 bg-primary/10 text-primary" : "border-border",
                  )}>
                    {complete ? <Check size={12} strokeWidth={2.5} aria-hidden /> : stepNumber}
                  </span>
                  {label}
                </li>
              );
            })}
          </ol>
          {step === 1 && (
            <div className="flex flex-col gap-4">
          {depositEnabled && (
            <ChipGroup
              ariaLabel="Wallet operation"
              value={mode}
              onChange={switchMode}
              className="w-full rounded-xl bg-muted p-1"
              chipClassName="h-10 min-w-0 flex-1 gap-2 rounded-lg"
              options={[
                { value: "deposit", label: <span className="flex items-center justify-center gap-2"><TabIcon icon={WALLET_ICONS.deposit} size={16} /> Deposit</span> },
                { value: "withdraw", label: <span className="flex items-center justify-center gap-2"><TabIcon icon={WALLET_ICONS.withdraw} size={16} /> Withdraw</span> },
              ]}
            />
          )}

          {/* ── Amount — hero input with selected-state presets (trade-handle parity:
              exact-match highlights; manual entry clears the selection) ── */}
          <section className="rounded-xl border border-border/70 bg-muted/20 p-3 sm:p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <label htmlFor={amountId} className="text-sm font-semibold text-foreground">{isDeposit ? "Deposit amount" : "Withdrawal amount"}</label>
              </div>
              <span className="rounded-md bg-background px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">USD</span>
            </div>
            <div className="mt-3">
              <Input
                id={amountId}
                type="number"
                inputMode="decimal"
                min="0.00000001"
                max="1000000"
                step="any"
                required
                value={amount}
                onChange={(event) => { setAmount(event.target.value); invalidateRequestKey(); }}
                placeholder="0.00"
                startIcon={<DollarSign size={14} strokeWidth={2} aria-hidden />}
                className="h-12 pr-3 text-lg font-semibold tnum transition-colors"
              />
            </div>
            <ChipGroup
              ariaLabel="Preset amounts"
              value={AMOUNT_PRESETS.find((preset) => amount === String(preset)) ?? 0}
              onChange={(value) => { setAmount(String(value)); invalidateRequestKey(); }}
              className="mt-2 w-full gap-1.5"
              chipClassName="h-9 min-w-0 flex-1 px-1.5 text-xs tabular-nums"
              options={AMOUNT_PRESETS.map((value) => ({ value, label: value.toLocaleString("en-US") }))}
            />
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground" aria-live="polite">
              {amountPreviewText}
            </p>
          </section>

          <fieldset>
            <legend className="mb-1 text-xs font-semibold text-foreground">Payment method</legend>
            {enabledMethods.length ? (
              <ChipGroup<PaymentMethod>
                ariaLabel="Payment method"
                value={method}
                onChange={changeMethod}
                className="grid w-full grid-cols-1 gap-2"
                chipClassName="flex h-auto w-full min-w-0 items-center justify-start gap-3 whitespace-normal rounded-lg border border-border bg-card px-3 py-2.5 text-left text-foreground aria-pressed:border-primary/50 aria-pressed:bg-primary/10 aria-pressed:text-foreground"
                options={enabledMethods.map((paymentMethod) => {
                  const Icon = paymentMethod === "CARD" ? CreditCard : paymentMethod === "BANK_TRANSFER" ? Landmark : Bitcoin;
                  const description = paymentMethod === "CARD"
                    ? isDeposit ? "Use your processor reference" : "Refund to an approved card"
                    : paymentMethod === "BANK_TRANSFER"
                      ? isDeposit ? "Report your transfer details" : "Request a bank payout"
                      : isDeposit ? "Send crypto and provide its transaction hash" : "Choose the asset and destination network";
                  return {
                    value: paymentMethod,
                    label: (
                      <>
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-text-muted">
                          <Icon size={16} strokeWidth={1.8} aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1 text-left">
                          <span className="block text-sm font-medium">{methodLabel(paymentMethod)}</span>
                          <span className="block text-xs text-muted-foreground">{description}</span>
                        </span>
                        <span className="size-4 shrink-0 rounded-full border-2 border-current opacity-60" aria-hidden />
                      </>
                    ),
                  };
                })}
              />
            ) : (
              <Alert tone="info" className="text-xs">No payment methods are currently available. Contact support for assistance.</Alert>
            )}
          </fieldset>
            </div>
          )}

          {step === 2 && (
            <>
          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start">
          <div className="flex min-w-0 flex-col gap-4">
          <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/30 p-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <MethodIcon size={18} strokeWidth={1.8} aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">{methodLabel(method)} details</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{methodStepDescription}</p>
            </div>
          </div>

          <fieldset className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card p-4 sm:p-5">
            <legend className="px-1 text-sm font-semibold text-foreground">{isDeposit ? "Payment source" : "Withdrawal destination"}</legend>
            {method === "CARD" && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <p className="text-xs text-muted-foreground sm:col-span-2">For PCI safety, never enter a full card number or CVV. Only the brand and final four digits are collected.</p>
              {!isDeposit && <p className="text-xs text-muted-foreground sm:col-span-2">Card withdrawals are refunds: use the original verified card deposit reference — the brand and last four digits must match an approved card deposit on your account.</p>}
              <Input required maxLength={120} value={card.cardholderName} onChange={(e) => setCard((v) => ({...v, cardholderName:e.target.value}))} placeholder="Cardholder name" aria-label="Cardholder name" className="h-10 sm:col-span-2" startIcon={<UserRound size={13} strokeWidth={2} aria-hidden />} />
              <Select value={card.cardBrand} onValueChange={(value) => setCard((v)=>({...v,cardBrand:value}))}>
                  <SelectTrigger aria-label="Card brand" className="h-10" startIcon={<CreditCard size={13} strokeWidth={2} aria-hidden />}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="VISA">VISA</SelectItem><SelectItem value="MASTERCARD">MASTERCARD</SelectItem><SelectItem value="AMEX">AMEX</SelectItem><SelectItem value="OTHER">OTHER</SelectItem></SelectContent>
                </Select>
              <Input required inputMode="numeric" pattern="\d{4}" maxLength={4} value={card.last4} onChange={(e)=>setCard((v)=>({...v,last4:e.target.value.replace(/\D/g,"").slice(0,4)}))} placeholder="Last 4 digits" aria-label="Last four card digits" className="h-10" startIcon={<Hash size={13} strokeWidth={2} aria-hidden />} />
              {isDeposit && <Input required maxLength={160} value={card.providerReference} onChange={(e) => setCard((v)=>({...v,providerReference:e.target.value}))} placeholder="Card processor transaction reference" aria-label="Card processor transaction reference" className="h-10 sm:col-span-2" startIcon={<Receipt size={13} strokeWidth={2} aria-hidden />} />}
            </div>}
            {method === "BANK_TRANSFER" && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input required maxLength={120} value={bank.accountName} onChange={(e)=>setBank((v)=>({...v,accountName:e.target.value}))} placeholder={isDeposit ? "Sender account name" : "Beneficiary account name"} aria-label="Account name" className="h-10 sm:col-span-2" startIcon={<UserRound size={13} strokeWidth={2} aria-hidden />} />
              {!isDeposit && <Input required maxLength={128} value={bank.accountNumber} onChange={(e)=>setBank((v)=>({...v,accountNumber:e.target.value}))} placeholder="Account number or IBAN" aria-label="Account number or IBAN" className="h-10 sm:col-span-2" startIcon={<Landmark size={13} strokeWidth={2} aria-hidden />} />}
              <Input required maxLength={120} value={bank.institution} onChange={(e)=>setBank((v)=>({...v,institution:e.target.value}))} placeholder="Bank / institution" aria-label="Bank or institution" className="h-10" startIcon={<Landmark size={13} strokeWidth={2} aria-hidden />} />
              <Input required maxLength={2} value={bank.country} onChange={(e)=>setBank((v)=>({...v,country:e.target.value.toUpperCase()}))} placeholder="US" aria-label="Country code" className="h-10 uppercase" />
              {isDeposit ? <Input required maxLength={160} value={bank.transferReference} onChange={(e)=>setBank((v)=>({...v,transferReference:e.target.value}))} placeholder="Bank transfer reference" aria-label="Bank transfer reference" className="h-10 sm:col-span-2" startIcon={<Receipt size={13} strokeWidth={2} aria-hidden />} /> : <Input maxLength={64} value={bank.routingCode} onChange={(e)=>setBank((v)=>({...v,routingCode:e.target.value}))} placeholder="Routing / SWIFT / BIC (optional)" aria-label="Routing or SWIFT code" className="h-10 sm:col-span-2" startIcon={<Hash size={13} strokeWidth={2} aria-hidden />} />}
            </div>}
            {method === "CRYPTO" && <>
              {isDeposit && walletAddresses.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">Send to a platform wallet</p>
                  <div className="space-y-1.5" role="radiogroup" aria-label="Platform deposit wallet">
                    {walletAddresses.map((wallet, index) => (
                      <button
                        key={`${wallet.asset}-${wallet.address}-${index}`}
                        type="button"
                        role="radio"
                        aria-checked={walletIndex === index}
                        onClick={() => selectWallet(index)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition ${
                          walletIndex === index
                            ? "border-primary/50 bg-primary/10"
                            : "border-border bg-card hover:border-primary/30"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <InstrumentIcon symbol={wallet.asset} size={26} />
                          <span className="min-w-0">
                            <span className="block text-xs font-medium text-foreground">
                              {wallet.asset} · {wallet.network}
                              {wallet.label ? <span className="text-muted-foreground"> · {wallet.label}</span> : null}
                            </span>
                            <span className="block truncate font-mono text-xs text-muted-foreground">{wallet.address}</span>
                          </span>
                        </span>
                        <span className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 transition ${
                          walletIndex === index ? "border-primary bg-brand" : "border-border"
                        }`} />
                      </button>
                    ))}
                  </div>
                  {selectedWallet && (
                    <div className="flex flex-col items-center gap-3 p-3 sm:flex-row">
                      <QrCode
                        value={depositQrPayload(selectedWallet)}
                        asset={selectedWallet.asset}
                        label={`Deposit address for ${selectedWallet.asset} on ${selectedWallet.network}`}
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-2 self-stretch">
                        <p className="text-xs font-medium text-muted-foreground">
                          Pay <span className="font-semibold text-foreground">{selectedWallet.asset}</span> on{" "}
                          <span className="font-semibold text-foreground">{selectedWallet.network}</span> only
                        </p>
                        <Input
                          readOnly
                          value={selectedWallet.address}
                          aria-label="Selected deposit address"
                          onFocus={(e) => e.currentTarget.select()}
                          className="min-w-0 font-mono"
                          startIcon={<QrCodeIcon size={13} strokeWidth={2} aria-hidden />}
                        />
                        <Button
                          type="button"
                          variant="brand"
                          size="sm"
                          onClick={() => void copyDepositAddress()}
                          className="h-9 w-full shrink-0"
                        >
                          {copied
                            ? <><Check size={13} strokeWidth={2} aria-hidden /> Copied</>
                            : <><Copy size={13} strokeWidth={2} aria-hidden /> Copy address</>}
                        </Button>
                      </div>
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">Send only {selectedWallet?.asset ?? cryptoDetails.asset} on {selectedWallet?.network ?? cryptoDetails.network} to this address, then paste the transaction hash below.</p>
                </div>
              )}
              {/* Withdrawals: asset + network are locked to the supported set
                  (USDT → TRC20/BEP20, BTC → Bitcoin) — network is a preset
                  select, not free text. Deposits keep free entry unless admin
                  wallets are configured (wallet selection drives the values). */}
              {!isDeposit ? (
                <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-[150px_minmax(0,1fr)]">
                  <Select
                    value={cryptoDetails.asset}
                    onValueChange={(asset) => {
                      setWalletIndex(null);
                      setCryptoDetails((v) => ({ ...v, asset, network: WITHDRAWAL_NETWORKS[asset]?.[0] ?? v.network }));
                    }}
                  >
                      <SelectTrigger aria-label="Crypto asset" className="h-10 w-full" startIcon={<Bitcoin size={13} strokeWidth={2} aria-hidden />}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.keys(WITHDRAWAL_NETWORKS).map((asset) => <SelectItem key={asset} value={asset}>{asset}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  <Select
                    value={cryptoDetails.network}
                    onValueChange={(network) => setCryptoDetails((v) => ({ ...v, network }))}
                  >
                    <SelectTrigger aria-label="Blockchain network" className="h-10 min-w-0" startIcon={<Globe size={13} strokeWidth={2} aria-hidden />}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(WITHDRAWAL_NETWORKS[cryptoDetails.asset] ?? []).map((network) => (
                        <SelectItem key={network} value={network}>{network}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : !(walletAddresses.length > 0) && (
                <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-[150px_minmax(0,1fr)]">
                  <Select value={cryptoDetails.asset} onValueChange={(asset)=>{setWalletIndex(null); setCryptoDetails((v)=>({...v,asset}));}}>
                      <SelectTrigger aria-label="Crypto asset" className="h-10 w-full" startIcon={<Bitcoin size={13} strokeWidth={2} aria-hidden />}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="USDT">USDT</SelectItem><SelectItem value="USDC">USDC</SelectItem><SelectItem value="BTC">BTC</SelectItem><SelectItem value="ETH">ETH</SelectItem></SelectContent>
                  </Select>
                  <Input required maxLength={120} value={cryptoDetails.network} onChange={(e)=>{setWalletIndex(null); setCryptoDetails((v)=>({...v,network:e.target.value}));}} placeholder="Network, e.g. TRON (TRC20)" aria-label="Blockchain network" className="h-10 min-w-0" startIcon={<Globe size={13} strokeWidth={2} aria-hidden />} />
                </div>
              )}
              {isDeposit ? <><Input required maxLength={256} value={cryptoDetails.transactionHash} onChange={(e)=>setCryptoDetails((v)=>({...v,transactionHash:e.target.value}))} placeholder="Transaction hash" aria-label="Transaction hash" className="h-10" startIcon={<Link2 size={13} strokeWidth={2} aria-hidden />} /><Input maxLength={256} value={cryptoDetails.senderAddress} onChange={(e)=>setCryptoDetails((v)=>({...v,senderAddress:e.target.value}))} placeholder="Sender wallet address (optional)" aria-label="Sender wallet address" className="h-10" startIcon={<Wallet size={13} strokeWidth={2} aria-hidden />} /></> : <><Input required maxLength={256} value={cryptoDetails.walletAddress} onChange={(e)=>setCryptoDetails((v)=>({...v,walletAddress:e.target.value}))} placeholder="Destination wallet address" aria-label="Destination wallet address" className="h-10" startIcon={<Wallet size={13} strokeWidth={2} aria-hidden />} /><Input maxLength={120} value={cryptoDetails.destinationTag} onChange={(e)=>setCryptoDetails((v)=>({...v,destinationTag:e.target.value}))} placeholder="Destination tag / memo (optional)" aria-label="Destination tag or memo" className="h-10" startIcon={<Tag size={13} strokeWidth={2} aria-hidden />} /></>}
            </>}
          </fieldset>

          {!isDeposit && needsStepUp && <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/10 p-3"><p className="text-xs text-muted-foreground">Confirm this withdrawal with your password and authenticator or recovery code.</p><Input type="password" required maxLength={128} value={currentPassword} onChange={(e)=>setCurrentPassword(e.target.value)} autoComplete="current-password" placeholder="Current password" aria-label="Current password" className="h-10" startIcon={<Lock size={13} strokeWidth={2} aria-hidden />} /><Input type="text" required maxLength={64} value={mfaCode} onChange={(e)=>setMfaCode(e.target.value)} autoComplete="one-time-code" placeholder="Authenticator or recovery code" aria-label="Authenticator or recovery code" className="h-10" startIcon={<ShieldCheck size={13} strokeWidth={2} aria-hidden />} /></div>}

          <div>
            <Label htmlFor={proofId} className="mb-1.5 block text-xs font-semibold text-foreground">
              {isDeposit ? (method === "CARD" ? "Payment receipt (optional)" : "Payment proof (required)") : "Supporting document (optional)"}
            </Label>
            <input
              ref={proofInputRef}
              id={proofId}
              type="file"
              accept="image/jpeg,image/png,application/pdf"
              required={isDeposit && method !== "CARD"}
              onChange={(event)=>{const input = event.currentTarget; void prepareProofFile(input.files?.[0] ?? null, input); invalidateRequestKey();}}
              className="block w-full cursor-pointer rounded-lg border border-border/70 bg-muted/20 p-2 text-xs text-muted-foreground transition-colors file:mr-3 file:h-8 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary/10 file:px-3 file:font-medium file:text-primary hover:file:bg-primary/15"
            />
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {isDeposit && method === "CARD"
                ? "A receipt is optional for card deposits — finance verifies the card processor reference. JPEG, PNG, or PDF, maximum 1 MB."
                : "JPEG, PNG, or PDF, maximum 1 MB. Images over the limit are resized automatically; PDFs must already be under 1 MB. Files are quarantined, scanned, and stored privately."}
            </p>
            {proofFile && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium">{proofFile.name}</span>
                  <span className="text-[11px] text-muted-foreground">{(proofFile.size / 1024).toFixed(0)} KB</span>
                </span>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove payment proof" onClick={() => { setProofFile(null); if (proofInputRef.current) proofInputRef.current.value = ""; }}>
                  <X aria-hidden />
                </Button>
              </div>
            )}
          </div>
          </div>

          <aside className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-0">
            <section className="rounded-xl border border-border/70 bg-muted/20 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Request summary</p>
              <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums">
                {Number(amount).toLocaleString("en-US", { style: "currency", currency: "USD" })}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{isDeposit ? "Deposit amount" : "Withdrawal amount"}</p>
              <div className="mt-4 flex items-center gap-2 border-t border-border/70 pt-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background text-text-muted">
                  <MethodIcon size={15} strokeWidth={1.8} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-medium">{methodLabel(method)}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {method === "CRYPTO"
                      ? isDeposit
                        ? `${selectedWallet?.asset ?? cryptoDetails.asset} · ${selectedWallet?.network ?? cryptoDetails.network}`
                        : `${cryptoDetails.asset} · ${cryptoDetails.network}`
                      : isDeposit ? "Finance review before settlement" : "Reserved for finance review"}
                  </span>
                </span>
              </div>
            </section>
            <Alert tone="info" className="text-xs leading-relaxed">
              {isDeposit
                ? method === "CARD"
                  ? "Finance checks your processor reference before crediting the deposit."
                  : "Attach clear payment proof. The deposit is credited only after finance review."
                : "The requested amount is reserved from available funds after submission and reviewed by finance."}
            </Alert>
            {!isDeposit && needsStepUp && (
              <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs leading-relaxed text-muted-foreground">
                <ShieldCheck size={15} className="mt-0.5 shrink-0 text-primary" aria-hidden />
                Withdrawal security verification is required before this request can be submitted.
              </div>
            )}
          </aside>
          </div>
            </>
          )}

          {step === 3 && (
            <div className="flex flex-col gap-4">
              <section className="rounded-xl border border-border/70 bg-muted/20 p-4">
                <h3 className="text-sm font-semibold">Review your {isDeposit ? "deposit" : "withdrawal"}</h3>
                <dl className="mt-3 divide-y divide-border/70">
                  <ReviewRow label="Amount" value={Number(amount).toLocaleString("en-US", { style: "currency", currency: "USD" })} />
                  <ReviewRow label="Payment method" value={methodLabel(method)} />
                  {reviewDetails.map(([label, value]) => <ReviewRow key={label} label={label} value={value || "—"} breakAll={label === "Destination wallet" || label === "Transaction hash"} />)}
                  {proofFile && <ReviewRow label="Proof" value={proofFile.name} breakAll />}
                </dl>
              </section>
              {method === "CRYPTO" && (
                <Alert tone="info" className="text-xs">
                  Check the asset and network carefully. Crypto transfers sent using the wrong network may not be recoverable.
                </Alert>
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                {isDeposit
                  ? "Deposits are credited after finance review. Requests are not settled automatically."
                  : "The requested amount is in USD. Funds are reserved immediately and released after finance review."}
              </p>
            </div>
          )}

          <div className="sticky bottom-0 z-10 -mx-4 -mb-4 mt-1 flex flex-col gap-3 border-t border-border/70 bg-overlay-surface/95 px-4 py-3 backdrop-blur-sm sm:-mx-5 sm:-mb-5 sm:px-5 sm:py-4">
            {progress && <Alert tone="info" className="px-3 py-2 text-xs">{progress}</Alert>}
            {error && <Alert tone="err" className="px-3 py-2 text-xs">{error}</Alert>}
            <div className="flex gap-2">
              {step > 1 ? (
                <Button type="button" variant="outline" disabled={loading} onClick={() => { setStep((step - 1) as 1 | 2); setError(null); }} className="h-10 flex-1">
                  <ArrowLeft data-icon="inline-start" aria-hidden /> Back
                </Button>
              ) : (
                <Button type="button" variant="outline" disabled={loading} onClick={onClose} className="h-10 flex-1">
                  <X data-icon="inline-start" aria-hidden /> Cancel
                </Button>
              )}
              <Button type="submit" variant="brand" disabled={enabledMethods.length === 0} loading={loading} loadingLabel={progress ?? (isDeposit ? "Submitting deposit" : "Submitting withdrawal")} className="h-10 flex-2">
                {step < 3
                  ? <>{step === 1 ? "Continue to details" : "Review request"} <ArrowRight data-icon="inline-end" aria-hidden /></>
                  : isDeposit
                    ? <><ArrowDownToLine size={14} strokeWidth={2} aria-hidden /> Submit deposit</>
                    : <><ArrowUpFromLine size={14} strokeWidth={2} aria-hidden /> Submit withdrawal</>}
              </Button>
            </div>
            {step < 3 && <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
              <ShieldCheck size={12} className="mr-1 inline-block align-[-2px]" aria-hidden />
              Requests require finance review and are not settled automatically.
            </p>}
          </div>
        </form>
        )}
      </div>
    </Dialog>
  );
}

function ReviewRow({
  label,
  value,
  breakAll = false,
}: {
  label: string;
  value: string;
  breakAll?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-xs">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 text-right font-medium", breakAll && "break-all")}>{value}</dd>
    </div>
  );
}
