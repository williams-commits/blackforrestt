"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Activity, ArrowDownRight, ArrowRight, ArrowUpLeft, Calculator, ChartNoAxesCombined, ChevronDown, Clock3, Radio, LoaderCircle } from "lucide-react";
import { useForexStore } from "@/lib/store";
import type { OpenPositionController } from "@/hooks/useOpenPosition";
import { toast } from "@/lib/toast";
import { fmtAmount, fmtPrice } from "@/lib/format";
import type { InstrumentView, PositionSide } from "@/lib/types";
import {
  estimateCfdProtectionPnl,
  estimateNewCfdStopOutPrice,
} from "@/lib/orderPreview";
import { STOP_OUT_LEVEL_PERCENT } from "@/lib/riskPolicy";
import { Button } from "@/components/ui/Button";
import { ChipGroup } from "@/components/ui/ChipGroup";
import { SimpleTabs as Tabs } from "@/components/ui/Tabs";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import {
  formatQuoteAge,
  hasUsableMarketPrice,
  isValidQuoteTimestamp,
  MAX_EXECUTABLE_QUOTE_AGE_MS,
  staleQuoteDecision,
} from "@/lib/marketFreshness";
import { formatNextMarketOpen, marketHoursForSymbol } from "@/lib/marketHours";
import { Input } from "@/components/ui/Input";
import { useTranslations } from "next-intl";
import { Slider } from "@/components/ui/slider";
import { Alert } from "@/components/ui/Alert";
import {
  LOT_VOLUME_DEFAULT,
  LOT_VOLUME_MAX,
  LOT_VOLUME_MIN,
  LOT_VOLUME_SLIDER_MAX,
  lotVolumeFromSliderPosition,
  lotVolumeSliderMarkers,
  lotVolumeToSliderPosition,
  nextLotVolume,
} from "@/lib/lotVolumeScale";
import { snapSliderValueToAnchors } from "@/lib/leverageSliderScale";

interface Props {
  instrument: InstrumentView;
  orderController: OpenPositionController;
  marketDataConnected: boolean;
  initialSide?: PositionSide | null;
  /** Opens the instrument switcher slide-out (the ticket's selector button). */
  onSwitchInstrument?: () => void;
}

interface InstrumentLeverage {
  enabled: boolean;
  default: number | null;
  maximum: number | null;
  contractSize: number | null;
  quoteToAccountRate: number | null;
  conversionAvailable: boolean;
  minimumTradeEntryAmount: number;
  lots: {
    minimumLots: number;
    maximumLots: number;
    defaultLots: number | null;
    available: boolean;
  };
}

async function loadInstrumentLeverage(symbol: string): Promise<InstrumentLeverage> {
  const response = await fetch(`/api/leverage?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" });
  const data = await response.json().catch(() => ({})) as InstrumentLeverage & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "Unable to load leverage settings.");
  return data;
}

/**
 * Trade panel — enterprise-grade order ticket for placing forex/CFD trades.
 *
 * Two modes:
 *   - CFD: open at the current market rate, hold, close manually. SL/TP optional.
 *   - Strike: open at a strike rate, settle after expiry.
 *
 * Shows live bid/ask, volume with quick-select, margin/commission preview,
 * and prominent Sell/Buy buttons with the dealing rate.
 */
export function TradePanel({
  instrument,
  orderController,
  marketDataConnected,
  initialSide = null,
  onSwitchInstrument,
}: Props) {
  const t = useTranslations("trade");
  const [type, setType] = useState<"CFD" | "STRIKE">("CFD");
  const [volume, setVolume] = useState("0.10");
  const [volumeSliderPosition, setVolumeSliderPosition] = useState(() => lotVolumeToSliderPosition(0.1));
  // Armed side: tapping a live rate card focuses that side of the ticket —
  // the matching submit button is emphasized. Arming never submits.
  const [armed, setArmed] = useState<PositionSide | null>(initialSide);
  const [strikeRate, setStrikeRate] = useState("");
  const [expiryMinutes, setExpiryMinutes] = useState("5");
  const [stopLoss, setStopLoss] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [showSLTP, setShowSLTP] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [leverage, setLeverage] = useState<InstrumentLeverage | null>(null);
  const [leverageDraft, setLeverageDraft] = useState<number | null>(null);
  const leveragePointerInteraction = useRef(false);
  const [leverageStatus, setLeverageStatus] = useState<"loading" | "ready" | "error">("loading");
  const [leverageError, setLeverageError] = useState<string | null>(null);
  const { openPosition, loading, error, clearError, status, lastAcceptedAt } = orderController;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let active = true;
    setLeverage(null);
    setLeverageDraft(null);
    setLeverageStatus("loading");
    setLeverageError(null);
    void loadInstrumentLeverage(instrument.symbol)
      .then((data) => {
        if (!active) return;
        setLeverage(data);
        setLeverageDraft(data.default);
        const defaultLots = data.lots.defaultLots;
        if (defaultLots != null) {
          setVolume(defaultLots.toFixed(2));
          setVolumeSliderPosition(lotVolumeToSliderPosition(
            defaultLots,
            data.lots.minimumLots,
            data.lots.maximumLots,
          ));
        }
        setLeverageStatus("ready");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setLeverageError(cause instanceof Error ? cause.message : "Unable to load leverage settings.");
        setLeverageStatus("error");
      });
    return () => { active = false; };
  }, [instrument.symbol]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    setArmed(initialSide);
  }, [initialSide]);
  const volumeId = useId();
  const strikeId = useId();
  const stopLossId = useId();
  const takeProfitId = useId();
  const riskControlsId = useId();
  const volumeHintId = useId();

  function clearMessages(): void {
    setValidationError(null);
    clearError();
  }

  function reportValidationError(message: string): void {
    setValidationError(message);
    toast.error("Check order details", message);
  }

  function updateVolumeFromInput(nextVolume: string): void {
    setVolume(nextVolume);
    if (nextVolume !== "" && Number.isFinite(Number(nextVolume))) {
      setVolumeSliderPosition(lotVolumeToSliderPosition(
        Number(nextVolume),
        volumeMinimum,
        volumeMaximum,
      ));
    }
    clearMessages();
  }

  function updateVolumeFromSlider(position: number): void {
    setVolumeSliderPosition(position);
    setVolume(lotVolumeFromSliderPosition(position, volumeMinimum, volumeMaximum).toFixed(2));
    clearMessages();
  }

  const quote = useForexStore((s) => s.quote);
  const account = useForexStore((s) => s.account);
  const currentQuote = quote?.symbol === instrument.symbol ? quote : null;
  const bid = currentQuote?.bid ?? instrument.bid;
  const ask = currentQuote?.ask ?? instrument.ask;
  const quoteRecord = currentQuote?.marketData ?? instrument.marketData;
  const quoteTimestamp = currentQuote
    ? currentQuote.time
    : instrument.marketData.provider_timestamp ?? 0;
  const currentQuoteAgeMs = quoteTimestamp > 0 ? Math.max(0, now - quoteTimestamp) : null;
  const freshnessWindowMs = currentQuote?.marketData.fresh_after_ms ??
    instrument.marketData.fresh_after_ms ??
    MAX_EXECUTABLE_QUOTE_AGE_MS;
  const currentMarketHours = marketHoursForSymbol(
    instrument.symbol,
    now,
    quoteTimestamp,
    freshnessWindowMs,
  );
  const quoteDataAvailable = hasUsableMarketPrice(quoteRecord);
  const quoteTimestampValid = isValidQuoteTimestamp(quoteTimestamp, now) &&
    currentQuoteAgeMs != null;
  const staleQuoteLimitMs = quoteRecord.stale_after_ms ?? MAX_EXECUTABLE_QUOTE_AGE_MS;
  const executionQuoteDecision = staleQuoteDecision(currentMarketHours, quoteTimestamp, now);
  const quoteExpired = quoteTimestampValid &&
    currentMarketHours.isOpen &&
    currentQuoteAgeMs > staleQuoteLimitMs;
  const hasFreshQuote = quoteDataAvailable &&
    quoteTimestampValid &&
    currentQuoteAgeMs <= freshnessWindowMs;
  const quoteReady = hasFreshQuote && currentMarketHours.canTrade;
  const staleQuoteAvailable = Boolean(
    quoteDataAvailable &&
    executionQuoteDecision.allowed &&
    !quoteReady,
  );
  const quotePriceAvailable = quoteReady || staleQuoteAvailable;
  const canSubmit = (quoteReady || staleQuoteAvailable) &&
    leverageStatus === "ready" &&
    leverage?.lots.available === true &&
    (type !== "CFD" || leverage?.conversionAvailable !== false);
  const nextOpenLabel = formatNextMarketOpen(currentMarketHours);
  const sessionLabel = currentMarketHours.isOpen ? "Open" : "Closed";
  const quoteStateLabel = !currentMarketHours.isOpen
    ? "Session closed"
    : quoteReady
      ? t("tpFreshLive")
      : staleQuoteAvailable
        ? quoteExpired
          ? t("tpFreshStaleLabel")
          : t("tpFreshDelayed")
        : quoteExpired
          ? t("tpFreshExpired")
        : !currentQuote && !marketDataConnected
          ? t("tpFreshOffline")
          : t("tpFreshWaiting");
  const quoteFreshnessSuffix = !quoteDataAvailable || !quoteTimestampValid
    ? ""
    : quoteExpired || quoteRecord.data_status === "STALE"
      ? t("tpFreshStale")
      : !hasFreshQuote
        ? t("tpFreshDelayedSuffix")
        : "";
  const hasQuotePrice = quoteDataAvailable;
  const changePct = currentQuote ? currentQuote.changePct : instrument.changePct;
  const changeIsPositive = changePct != null && changePct >= 0;
  const changePeriod = instrument.category === "STOCK" ? "today" : "24h";
  const spread = ask - bid;

  const vol = Number(volume);
  const volumeMinimum = leverage?.lots.minimumLots ?? LOT_VOLUME_MIN;
  const volumeMaximum = leverage?.lots.maximumLots ?? LOT_VOLUME_MAX;
  const volumeDefault = leverage ? leverage.lots.defaultLots : LOT_VOLUME_DEFAULT;
  const volumeDefaultValue = volumeDefault ?? LOT_VOLUME_DEFAULT;
  // const volumeDefaultLabel = volumeDefault == null ? "—" : fmtAmount(volumeDefault);
  const volumeRangeAvailable = leverage?.lots.available === true;
  const volumeSliderMaximum = Math.max(volumeMinimum, volumeMaximum);
  const volumeMarkers = lotVolumeSliderMarkers(volumeMinimum, volumeSliderMaximum);
  const volumePresets = [...new Set([
    volumeMinimum,
    0.1,
    1,
    9,
    10,
    volumeDefaultValue,
    volumeMaximum,
  ].filter((value) => volumeRangeAvailable && value >= volumeMinimum && value <= volumeMaximum))].sort((a, b) => a - b);
  const sliderVolume = lotVolumeFromSliderPosition(volumeSliderPosition, volumeMinimum, volumeSliderMaximum);
  const selectedVolume = Number.isFinite(vol) && vol >= volumeMinimum && vol <= volumeMaximum
    ? vol.toFixed(2)
    : "";
  const protectionLevelsSet = Number(Boolean(stopLoss.trim())) + Number(Boolean(takeProfit.trim()));
  const leverageMaximum = Math.max(1, leverage?.maximum ?? 1);
  const leverageTicks = [...new Set(
    Array.from({ length: 5 }, (_, index) => index === 0
      ? 1
      : Math.round((leverageMaximum * index) / 4 * 100) / 100),
  )];
  const leverageMagnetThreshold = Math.max(0.01, (leverageMaximum - 1) * 0.025);
  const selectedLeverage = Math.min(
    leverageMaximum,
    Math.max(1, leverageDraft ?? leverage?.default ?? 1),
  );
  const marginEntryRate = armed === "BUY" ? ask : armed === "SELL" ? bid : Math.max(ask, bid);
  const quoteToAccountRate = currentQuote?.quoteToAccountRate
    ?? instrument.quoteToAccountRate
    ?? leverage?.quoteToAccountRate
    ?? null;
  const contractSize = leverage?.contractSize ?? instrument.contractSize;
  const leveragedMargin = leverage?.enabled &&
    type === "CFD" &&
    contractSize > 0 &&
    quoteToAccountRate != null &&
    quoteToAccountRate > 0
    ? vol * marginEntryRate * contractSize * quoteToAccountRate / selectedLeverage
    : null;
  const margin = Number.isFinite(vol)
    ? leveragedMargin != null && Number.isFinite(leveragedMargin)
      ? leveragedMargin
      : vol * instrument.marginPerLot
    : 0;
  const commission = Number.isFinite(vol) ? vol * instrument.commissionPerLot : 0;
  const positionValueCalculation = type === "CFD" &&
    Number.isFinite(vol) &&
    vol > 0 &&
    marginEntryRate > 0 &&
    contractSize > 0 &&
    quoteToAccountRate != null &&
    quoteToAccountRate > 0
    ? vol * marginEntryRate * contractSize * quoteToAccountRate
    : null;
  const positionValueEstimate = positionValueCalculation != null && Number.isFinite(positionValueCalculation)
    ? positionValueCalculation
    : null;
  const selectedEntryRate = armed === "BUY" ? ask : armed === "SELL" ? bid : null;
  const stopLossRate = stopLoss.trim() ? Number(stopLoss) : null;
  const takeProfitRate = takeProfit.trim() ? Number(takeProfit) : null;
  const stopLossPnl = type === "CFD" &&
    armed != null &&
    selectedEntryRate != null &&
    stopLossRate != null
    ? estimateCfdProtectionPnl({
        side: armed,
        levelType: "STOP_LOSS",
        entryRate: selectedEntryRate,
        targetRate: stopLossRate,
        volume: vol,
        contractSize,
        quoteToAccountRate,
        commission,
      })
    : null;
  const takeProfitPnl = type === "CFD" &&
    armed != null &&
    selectedEntryRate != null &&
    takeProfitRate != null
    ? estimateCfdProtectionPnl({
        side: armed,
        levelType: "TAKE_PROFIT",
        entryRate: selectedEntryRate,
        targetRate: takeProfitRate,
        volume: vol,
        contractSize,
        quoteToAccountRate,
        commission,
      })
    : null;
  const estimatedStopOutPrice = type === "CFD" &&
    account != null &&
    armed != null &&
    selectedEntryRate != null
    ? estimateNewCfdStopOutPrice({
        side: armed,
        entryRate: selectedEntryRate,
        currentRate: armed === "BUY" ? bid : ask,
        accountEquity: account.equity,
        accountMargin: account.margin,
        volume: vol,
        contractSize,
        quoteToAccountRate,
        commission,
        positionMargin: margin,
      })
    : null;
  const pipValue = Number.isFinite(vol)
    ? contractSize > 0 && quoteToAccountRate != null && quoteToAccountRate > 0
      ? vol * instrument.pipSize * contractSize * quoteToAccountRate
      : vol * instrument.pipValue
    : 0;
  const requiredCash = margin + commission;
  const minimumTradeEntryAmount = leverage?.minimumTradeEntryAmount ?? 5;
  const hasMinimumEntry = requiredCash >= minimumTradeEntryAmount;
  // Advances are included in ledger available funds; the Credit metric is
  // informational and must not be added to or subtracted from this pool.
  const freeMargin = account?.available ?? 0;
  const hasValidVolume = volumeRangeAvailable &&
    Number.isFinite(vol) &&
    vol >= volumeMinimum &&
    vol <= volumeMaximum;
  const hasFunds = account != null && freeMargin + 1e-8 >= requiredCash;
  const footerStatus = !currentMarketHours.isOpen
    ? "Session closed · trading paused"
    : !quoteReady && !staleQuoteAvailable
      ? quoteExpired
        ? "Quote expired · trading paused"
        : !currentQuote && !marketDataConnected
          ? "Feed offline · trading paused"
          : "Waiting for quote · trading paused"
      : staleQuoteAvailable
        ? "Using last known quote · review the order"
        : !hasMinimumEntry
          ? `Minimum cash to open: ${fmtAmount(minimumTradeEntryAmount)} USD`
        : armed
          ? `${armed === "BUY" ? "Buy" : "Sell"} selected · ready to submit`
          : type === "CFD"
            ? t("tpFooterMarket")
            : t("tpFooterStrike", { minutes: expiryMinutes });

  useEffect(() => {
    if (error) toast.error("Order placement needs attention", error);
  }, [error]);

  async function submit(side: PositionSide): Promise<void> {
    clearMessages();
    if (leverageStatus !== "ready") {
      reportValidationError(leverageError ?? "Leverage settings are loading. Try again shortly.");
      return;
    }
    if (!currentMarketHours.isOpen) {
      reportValidationError(`The ${instrument.symbol} market is closed.${nextOpenLabel ? ` It reopens ${nextOpenLabel}.` : ""}`);
      return;
    }
    if (!quoteReady && !staleQuoteAvailable) {
      reportValidationError(currentQuote
        ? "No quote is available. Wait for live data."
        : "Market data is offline. Trading is paused.");
      return;
    }
    if (!hasValidVolume) {
      reportValidationError(leverage?.lots.available
        ? `Volume must be between ${volumeMinimum} and ${volumeMaximum} lots for ${instrument.category}.`
        : `Lot limits are not configured for ${instrument.category}. Contact support.`);
      return;
    }
    if (!hasMinimumEntry) {
      reportValidationError(`The minimum cash required to open a trade is USD ${fmtAmount(minimumTradeEntryAmount)} (margin plus commission).`);
      return;
    }
    if (!hasFunds) {
      reportValidationError(t("tpValFunds"));
      return;
    }

    const entryRate = side === "BUY" ? ask : bid;
    const parsedStrike = strikeRate ? Number(strikeRate) : null;
    const parsedStopLoss = stopLoss ? Number(stopLoss) : null;
    const parsedTakeProfit = takeProfit ? Number(takeProfit) : null;
    if (type === "STRIKE" && parsedStrike != null && (!Number.isFinite(parsedStrike) || parsedStrike <= 0)) {
      reportValidationError(t("tpValStrike"));
      return;
    }
    // Mirror of the server's hard gate (hub.validateOpenInput →
    // strikeRateAllowed, env STRIKE_MAX_DISTANCE_PERCENT, default 5%): a
    // strike's payoff is strike→market, so far-from-market strikes are
    // rejected server-side — fail fast with the same rule here.
    if (type === "STRIKE" && parsedStrike != null && entryRate > 0) {
      const distancePercent = (Math.abs(parsedStrike - entryRate) / entryRate) * 100;
      if (distancePercent > 5) {
        reportValidationError("Strike rate must be within 5% of the live market rate.");
        return;
      }
    }
    if (type === "CFD") {
      if (parsedStopLoss != null && (!Number.isFinite(parsedStopLoss) || parsedStopLoss <= 0)) {
        reportValidationError(t("tpValSl"));
        return;
      }
      if (parsedTakeProfit != null && (!Number.isFinite(parsedTakeProfit) || parsedTakeProfit <= 0)) {
        reportValidationError(t("tpValTp"));
        return;
      }
      if (side === "BUY" && parsedStopLoss != null && parsedStopLoss >= entryRate) {
        reportValidationError(t("tpValBuySl"));
        return;
      }
      if (side === "BUY" && parsedTakeProfit != null && parsedTakeProfit <= entryRate) {
        reportValidationError(t("tpValBuyTp"));
        return;
      }
      if (side === "SELL" && parsedStopLoss != null && parsedStopLoss <= entryRate) {
        reportValidationError(t("tpValSellSl"));
        return;
      }
      if (side === "SELL" && parsedTakeProfit != null && parsedTakeProfit >= entryRate) {
        reportValidationError(t("tpValSellTp"));
        return;
      }
    }

    const result = await openPosition({
      symbol: instrument.symbol,
      side,
      volume: vol,
      type,
      strikeRate: type === "STRIKE" ? parsedStrike : null,
      expiryMinutes: type === "STRIKE" ? Number(expiryMinutes) : null,
      stopLoss: type === "CFD" ? parsedStopLoss : null,
      takeProfit: type === "CFD" ? parsedTakeProfit : null,
      ...(type === "CFD" && leverage?.enabled && leverageDraft != null
        ? { leverage: leverageDraft }
        : {}),
    });
    if (result.ok) {
      // Immediate local confirmation — the DB notification follows separately
      // for history and other sessions.
      toast.success(
        result.replayed ? "Order confirmed" : "Order opened",
        result.replayed
          ? "This order was already accepted; no additional position was created."
          : `${side === "BUY" ? "Buy" : "Sell"} ${fmtAmount(vol)} ${instrument.symbol} at ${fmtPrice(entryRate, instrument.digits)}${staleQuoteAvailable ? " using the last known quote." : "."}`,
      );
      setStopLoss("");
      setTakeProfit("");
    }
  }

  return (
    <div className="glass-noise flex min-h-0 min-w-0 w-full flex-1 flex-col">
      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pb-4">
      {/* ── Instrument header — the ticket's asset selector ──────────────── */}
      <div data-modern-ticket-header="true" className="bg-panel-2/60 px-4 py-3">
        {onSwitchInstrument ? (
          <button
            type="button"
            onClick={onSwitchInstrument}
            aria-haspopup="dialog"
            title="Switch instrument"
            className="flex w-full items-center gap-2 rounded-lg bg-canvas px-3 py-2.5 text-left transition-colors hover:bg-panel-2 focus-visible:outline-2 focus-visible:outline-brand"
          >
            <InstrumentIcon symbol={instrument.symbol} size={24} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight">{instrument.symbol}</span>
                <span className="text-(length:--term-text-2xs) font-semibold uppercase px-1.5 py-0.5 rounded bg-brand-soft text-brand">
                  {instrument.category}
                </span>
              </span>
              <span
                title={instrument.name}
                className="block line-clamp-2 text-(length:--term-text-2xs) text-text-faint"
              >
                {instrument.name}
              </span>
            </span>
            <ArrowRight size={14} strokeWidth={2} aria-hidden className="shrink-0 text-text-faint" />
          </button>
        ) : (
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-2">
                <InstrumentIcon symbol={instrument.symbol} size={24} />
                <h2 className="text-base font-bold tracking-tight">{instrument.symbol}</h2>
                <span className="text-(length:--term-text-2xs) font-semibold uppercase px-1.5 py-0.5 rounded bg-brand-soft text-brand">
                  {instrument.category}
                </span>
              </div>
              <p className="text-(length:--term-text-2xs) text-text-faint mt-0.5">{instrument.name}</p>
            </div>
          </div>
        )}

        <div className="mt-3 flex items-center justify-between gap-2 px-1">
          <span className={`inline-flex min-w-0 items-center gap-1 text-(length:--term-text-2xs) font-medium ${quoteReady ? "text-up" : "text-text-faint"}`}>
            <Radio size={11} strokeWidth={2} aria-hidden />
            <span className="truncate">{quoteStateLabel}</span>
          </span>
          <span className={`shrink-0 text-(length:--term-text-2xs) font-medium tabular-nums ${
            hasQuotePrice && changePct != null
              ? (changeIsPositive ? "text-up" : "text-down")
              : "text-text-faint"
          }`}>
            {hasQuotePrice && changePct != null
              ? `${changeIsPositive ? "+" : ""}${changePct.toFixed(2)}% ${changePeriod}`
              : `${changePeriod} change unavailable`}
          </span>
        </div>

        {!currentMarketHours.isOpen && (
          <div
            data-modern-ticket-session="true"
            role="status"
            className="mx-1 mt-2 flex min-w-0 items-start gap-2 rounded-xl bg-panel/75 px-3 py-2.5 shadow-card ring-1 ring-border-soft backdrop-blur-xl"
          >
            <Clock3 size={15} strokeWidth={1.8} aria-hidden className="mt-0.5 shrink-0 text-brand" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-(length:--term-text-xs) font-semibold text-text">Session closed</p>
              <p className="wrap-break-words text-(length:--term-text-2xs) leading-relaxed text-text-muted">
                {currentMarketHours.venue === "Schedule unavailable"
                  ? "Trading hours are not configured for this market."
                  : `Outside regular trading hours for ${currentMarketHours.venue}.`}
              </p>
              <p className="wrap-break-words text-(length:--term-text-2xs) font-medium leading-relaxed text-brand">
                {nextOpenLabel ? `Opens ${nextOpenLabel}` : "Next opening time is unavailable."}
              </p>
            </div>
          </div>
        )}

        {/* Trade type toggle — Radix Tabs (segmented): roving focus, arrow keys. */}
        <div data-modern-ticket-tabs="true" className="mt-2">
          <Tabs
            variant="segmented"
            label="Order type"
            className="w-full rounded-lg bg-panel-2 p-1"
            triggerClassName="flex-1 py-2.5"
            tabs={[
              { key: "CFD", label: "CFD" },
              { key: "STRIKE", label: "STRIKE" },
            ]}
            active={type}
            onChange={(key) => { setType(key as "CFD" | "STRIKE"); clearMessages(); }}
          />
        </div>
      </div>

      {/* ── Bid / Ask — quick entry: tap a side to arm it ────────────────── */}
      <div data-modern-ticket-side-cards="true" className="px-4 py-3">
        <div data-mobile-side-picker="true" className="hidden grid-cols-2 gap-2.5">
          <button
            type="button"
            aria-pressed={armed === "BUY" || armed == null}
            disabled={!quotePriceAvailable}
            onClick={() => setArmed((current) => (current === "BUY" ? null : "BUY"))}
            className={`h-12 rounded-none text-base font-semibold ${armed === "BUY" || armed == null ? "bg-up text-canvas" : "bg-panel-2 text-text-muted"}`}
          >
            Long
          </button>
          <button
            type="button"
            aria-pressed={armed === "SELL"}
            disabled={!quotePriceAvailable}
            onClick={() => setArmed((current) => (current === "SELL" ? null : "SELL"))}
            className={`h-12 rounded-none text-base font-semibold ${armed === "SELL" ? "bg-down text-canvas" : "bg-panel-2 text-text-muted"}`}
          >
            Short
          </button>
        </div>
        <div data-desktop-side-cards="true" className="grid grid-cols-2 gap-2.5">
          {/* Sell / Bid */}
          <button
            type="button"
            aria-pressed={armed === "SELL"}
            disabled={!quotePriceAvailable}
            onClick={() => setArmed((current) => (current === "SELL" ? null : "SELL"))}
            className={`flex min-h-10 flex-col items-center justify-center gap-1 rounded-lg bg-down/10 px-2 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-brand ${
              armed === "SELL" ? "ring-2 ring-down" : "hover:bg-down/15"
            }`}
          >
            <span className="text-[9px] font-semibold uppercase text-down tracking-wide">Sell · Bid{armed === "SELL" ? " · armed" : ""}</span>
            <span className="text-sm font-bold leading-tight tabular-nums text-down">
              {quotePriceAvailable ? fmtPrice(bid, instrument.digits) : "—"}
            </span>
          </button>
          {/* Buy / Ask */}
          <button
            type="button"
            aria-pressed={armed === "BUY"}
            disabled={!quotePriceAvailable}
            onClick={() => setArmed((current) => (current === "BUY" ? null : "BUY"))}
            className={`flex min-h-10 flex-col items-center justify-center gap-1 rounded-lg bg-up/10 px-2 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-brand ${
              armed === "BUY" ? "ring-2 ring-up" : "hover:bg-up/15"
            }`}
          >
            <span className="text-[9px] font-semibold uppercase text-up tracking-wide">Buy · Ask{armed === "BUY" ? " · armed" : ""}</span>
            <span className="text-sm font-bold leading-tight tabular-nums text-up">
              {quotePriceAvailable ? fmtPrice(ask, instrument.digits) : "—"}
            </span>
          </button>
        </div>
        <div data-desktop-side-cards="true" className="mt-2 flex items-center justify-center gap-3 text-[9px] text-text-faint">
          <span>{t("tpSpread")} <span className="tnum text-text-muted font-medium">{quotePriceAvailable ? fmtPrice(spread, instrument.digits) : "—"}</span></span>
          <span className="w-px h-3 bg-panel-3" />
          <span>{t("tpPip")} <span className="tnum text-text-muted font-medium">{instrument.pipSize}</span></span>
        </div>

        <div data-mobile-available="true" className="hidden items-center justify-between px-4 py-3 text-sm">
          <span className="text-text-muted">Available</span>
          <span className="font-semibold tabular-nums text-text">{fmtAmount(freeMargin, 2)} USD</span>
        </div>
      </div>

      {/* ── Volume ─────────────────────────────────────────────────────────── */}
      <div data-modern-ticket-volume="true" className="space-y-3 px-4 pb-4">
        {leverageStatus === "ready" && !volumeRangeAvailable && (
          <Alert tone="err">
            No valid lot size is available for {instrument.category} under the configured class and account limits. Contact an administrator.
          </Alert>
        )}
        <div className="flex items-center justify-between gap-3">
          <label htmlFor={volumeId} className="text-(length:--term-text-2xs) font-medium uppercase tracking-wide text-text-muted">
            <span data-mobile-volume-label="false">{t("tpVolume")}</span>
            <span data-mobile-volume-label="true" className="hidden">Amount (USD)</span>
          </label>
          <span className="text-[8px] font-medium tabular-nums text-text-faint">
            Range {volumeMinimum}–{volumeMaximum} lots
          </span>
        </div>
        <div className="space-y-2">
          <div className="rounded-xl bg-panel-2/60 p-2.5 pb-0">
            <Input
              id={volumeId}
              type="number"
              inputMode="decimal"
              step="0.01"
              min={volumeMinimum}
              max={volumeSliderMaximum}
              disabled={!volumeRangeAvailable}
              value={volume}
              onChange={(e) => updateVolumeFromInput(e.target.value)}
              aria-describedby={volumeHintId}
              startIcon={<Activity size={13} strokeWidth={2} />}
              className="h-11 rounded-lg pr-3 text-right font-semibold tabular-nums transition-colors"
            />
            <Slider
              aria-label="Order volume in lots"
              aria-valuetext={`${fmtAmount(sliderVolume)} lots`}
              aria-describedby={volumeHintId}
              className="mt-1 h-10"
              trackClassName="h-2 bg-panel-3"
              rangeClassName="bg-brand"
              thumbClassName="size-4 border-2 border-canvas bg-brand shadow-md ring-2 ring-brand/25 transition-transform duration-150 hover:scale-110 focus-visible:ring-4 focus-visible:ring-brand/35"
              markers={
                <div aria-hidden className="pointer-events-none absolute inset-x-2 top-1/2 z-10 h-0 -translate-y-1/2">
                  {volumeMarkers.map(({ label, position }) => (
                    <span
                      key={label}
                      className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-canvas ring-1 ring-border"
                      style={{ left: `${(position / LOT_VOLUME_SLIDER_MAX) * 100}%` }}
                    />
                  ))}
                </div>
              }
              min={0}
              max={LOT_VOLUME_SLIDER_MAX}
              step={1}
              value={[volumeSliderPosition]}
              disabled={!volumeRangeAvailable}
              onValueChange={(value) => {
                if (value[0] != null) updateVolumeFromSlider(value[0]);
              }}
              onKeyDownCapture={(event) => {
                const direction = event.key === "ArrowRight" || event.key === "ArrowUp"
                  ? 1
                  : event.key === "ArrowLeft" || event.key === "ArrowDown"
                    ? -1
                    : null;
                if (direction === null) return;
                event.preventDefault();
                event.stopPropagation();
                updateVolumeFromInput(nextLotVolume(
                  Number.isFinite(vol) ? vol : sliderVolume,
                  direction,
                  volumeMinimum,
                  volumeSliderMaximum,
                ).toFixed(2));
              }}
            />
          </div>
          {/* <div aria-hidden className="relative mx-2 h-4 text-[10px] font-medium tabular-nums text-text-faint">
            {volumeMarkers.map(({ label, position }, index) => (
              <span
                key={label}
                className={`absolute top-0 ${index === 0 ? "left-0" : index === volumeMarkers.length - 1 ? "right-0" : "-translate-x-1/2"}`}
                style={position > 0 && position < LOT_VOLUME_SLIDER_MAX
                  ? { left: `${(position / LOT_VOLUME_SLIDER_MAX) * 100}%` }
                  : undefined}
              >
                {label}
              </span>
            ))}
          </div> */}
          {/* <p id={volumeHintId} className="text-[9px] leading-relaxed text-text-faint">
            Default {volumeDefaultLabel} lots · step 0.01 below 0.1, 0.1 below 10, then 1
          </p> */}
          <ChipGroup
            ariaLabel="Quick volume select"
            className="flex gap-1.5 overflow-x-auto pb-1"
            chipClassName="h-7 min-w-[3.75rem] shrink-0 px-2 text-[11px] tabular-nums"
            size="sm"
            value={selectedVolume}
            onChange={updateVolumeFromInput}
            options={volumePresets.map((value) => ({
              value: value.toFixed(2),
              label: fmtAmount(Number(value.toFixed(2))),
            }))}
          />
        </div>
      </div>

      {/* ── CFD leverage ──────────────────────────────────────────────────── */}
      {/* Changed pb-4 to pb-0 for future consistent spacing */}
      {type === "CFD" && (
        <div data-modern-ticket-leverage="true" className="space-y-2 px-4 pb-4" aria-label="Leverage">
          <div className="rounded-xl bg-panel-2/60 p-2.5 pb-0">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-(length:--term-text-2xs) font-medium uppercase tracking-wide text-text-muted">Order leverage</p>
                <p className="text-[9px] text-text-faint">{instrument.symbol} · This order only</p>
              </div>
              {leverageStatus === "ready" && leverage?.enabled && leverage.conversionAvailable && (
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-canvas px-2.5 py-1 font-semibold tabular-nums text-text">{Number(selectedLeverage.toFixed(2))}x</span>
                </div>
              )}
            </div>
            {leverageStatus === "ready" && leverage?.enabled && leverage.conversionAvailable && (
              <Slider
                aria-label={`${instrument.symbol} leverage`}
                aria-valuetext={`${Number(selectedLeverage.toFixed(2))}x`}
                className="mt-1 h-10"
                trackClassName="h-2 bg-panel-3"
                rangeClassName="bg-gradient-to-r from-up via-brand to-down"
                thumbClassName="size-4 border-2 border-canvas bg-brand shadow-md ring-2 ring-brand/25 transition-transform duration-150 hover:scale-110 focus-visible:ring-4 focus-visible:ring-brand/35"
                markers={
                  <div aria-hidden className="pointer-events-none absolute inset-x-1 top-1/2 z-10 flex -translate-y-1/2 justify-between">
                    {leverageTicks.map((tick) => (
                      <span
                        key={tick}
                        className={`size-2 rounded-full ring-1 ring-panel-2 ${
                          tick <= selectedLeverage ? "bg-brand" : "bg-panel-2"
                        }`}
                      />
                    ))}
                  </div>
                }
                min={1}
                max={leverageMaximum}
                step={0.01}
                value={[selectedLeverage]}
                disabled={leverageMaximum === 1}
                onPointerDownCapture={() => { leveragePointerInteraction.current = true; }}
                onPointerUpCapture={() => { leveragePointerInteraction.current = false; }}
                onPointerCancelCapture={() => { leveragePointerInteraction.current = false; }}
                onBlurCapture={() => { leveragePointerInteraction.current = false; }}
                onValueChange={(value) => {
                  if (value[0] != null) {
                    setLeverageDraft(leveragePointerInteraction.current
                      ? snapSliderValueToAnchors(value[0], leverageTicks, leverageMagnetThreshold)
                      : value[0]);
                    setLeverageError(null);
                    clearMessages();
                  }
                }}
              />
            )}
          </div>
          {leverageStatus === "loading" && (
            <p className="flex items-center space-x-2 text-(length:--term-text-2xs) text-text-faint"><LoaderCircle size={12} className="mr-1 animate-spin" /> Loading leverage settings…</p>
          )}
          {leverageStatus === "error" && (
            <Alert tone="err" className="rounded-md px-3 py-2 text-(length:--term-text-xs)">
              {leverageError ?? "Unable to load leverage settings."}
            </Alert>
          )}
          {leverageStatus === "ready" && leverage?.enabled && leverage.conversionAvailable && (
            <>
              {/* <div className="flex justify-between text-(length:--term-text-2xs) tabular-nums text-text-faint">
                {leverageTicks.map((tick) => <span key={tick}>{Number(tick.toFixed(2))}x</span>)}
              </div>
              <div className="flex items-center justify-between gap-3 text-(length:--term-text-2xs) text-text-faint">
                <span><span className="text-text-muted">Default</span> <strong className="font-semibold tabular-nums text-text">{leverage.default ?? 1}x</strong></span>
                <span><span className="text-text-muted">Maximum</span> <strong className="font-semibold tabular-nums text-text">{leverageMaximum}x</strong></span>
              </div> */}
              {leverageError && <Alert tone="err">{leverageError}</Alert>}
            </>
          )}
          {leverageStatus === "ready" && leverage?.enabled && !leverage.conversionAvailable && (
            <Alert tone="err" className="rounded-md px-3 py-2 text-(length:--term-text-xs)">
              Live USD conversion unavailable. Orders are paused; the margin preview uses the fixed preset.
            </Alert>
          )}
          {leverageStatus === "ready" && !leverage?.enabled && leverage?.conversionAvailable !== false && (
            <Alert tone="info" className="rounded-md px-3 py-2 text-(length:--term-text-xs)">
              Leverage is off for this instrument. Fixed margin applies.
            </Alert>
          )}
        </div>
      )}

      {/* ── STRIKE fields ──────────────────────────────────────────────────── */}
      {type === "STRIKE" && (
        <div className="space-y-3 px-4 pb-4">
          <div>
            <label htmlFor={strikeId} className="text-(length:--term-text-2xs) font-medium text-text-muted uppercase tracking-wide">{t("tpStrikeRate")}</label>
            <Input
              id={strikeId}
              type="number"
              inputMode="decimal"
              value={strikeRate}
              onChange={(e) => { setStrikeRate(e.target.value); clearMessages(); }}
              placeholder={quotePriceAvailable ? t("tpStrikePlaceholder", { price: fmtPrice(ask, instrument.digits) }) : t("tpFreshWaiting")}
              className="mt-1.5 h-10 rounded-lg px-3 transition-colors"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-(length:--term-text-2xs) font-medium uppercase tracking-wide text-text-muted">{t("tpExpiry")}</label>
            <ChipGroup
              ariaLabel="Strike expiry"
              className="mt-1.5 grid grid-cols-4"
              chipClassName="w-full h-7 min-w-[3.75rem] shrink-0 px-2 text-[11px] tabular-nums"
              size="sm"
              value={expiryMinutes}
              onChange={(m) => { setExpiryMinutes(String(m)); clearMessages(); }}
              options={[1, 5, 15, 30].map((m) => ({ value: String(m), label: `${m}m` }))}
            />
          </div>
        </div>
      )}

      {/* ── SL / TP (CFD only) ─────────────────────────────────────────────── */}
      {type === "CFD" && (
        <div data-modern-ticket-sltp="true" className="px-4 pb-4">
          <button
            type="button"
            aria-expanded={showSLTP}
            aria-controls={riskControlsId}
            onClick={() => setShowSLTP((v) => !v)}
            className="flex min-h-9 w-full items-center gap-2 rounded-md text-left text-(length:--term-text-2xs) font-semibold uppercase tracking-wide text-text-muted transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-brand bg-primary/10 px-2.5 py-1.5"
          >
            <span className="min-w-0 flex-1 truncate">{t("tpSlTp")}</span>
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium normal-case tracking-normal ${
                protectionLevelsSet > 0 ? "bg-brand-soft text-brand" : "bg-panel-2 text-text-faint"
              }`}
            >
              {protectionLevelsSet}/2 set
            </span>
            <ChevronDown size={15} strokeWidth={2} aria-hidden className={`shrink-0 transition-transform ${showSLTP ? "rotate-180" : ""}`} />
          </button>
          {showSLTP && (
            <div id={riskControlsId} className="mt-2 flex w-full flex-col gap-2.5">
              <div className="w-full min-w-0 rounded-lg bg-panel-2/60 p-2">
                <div className="relative">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-(length:--term-text-2xs) font-semibold text-down">{t("tpSlBadge")}</span>
                  <label htmlFor={stopLossId} className="sr-only">{t("tpSlRate")}</label>
                  <Input
                    id={stopLossId}
                    type="number"
                    inputMode="decimal"
                    value={stopLoss}
                    onChange={(e) => { setStopLoss(e.target.value); clearMessages(); }}
                    placeholder="—"
                    className="h-10 rounded-md pl-7 pr-2 text-xs font-medium tabular-nums transition-colors"
                  />
                </div>
                <p className="mt-2 flex items-center justify-between gap-1 text-[10px] leading-tight text-text-faint">
                  <span className="shrink-0">Est. P/L</span>
                  <span className="whitespace-nowrap font-semibold tabular-nums text-down">
                    {stopLossPnl == null ? "—" : `${fmtAmount(stopLossPnl, 2)} USD`}
                  </span>
                </p>
              </div>
              <div className="w-full min-w-0 rounded-lg bg-panel-2/60 p-2">
                <div className="relative">
                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-(length:--term-text-2xs) font-semibold text-up">{t("tpTpBadge")}</span>
                  <label htmlFor={takeProfitId} className="sr-only">{t("tpTpRate")}</label>
                  <Input
                    id={takeProfitId}
                    type="number"
                    inputMode="decimal"
                    value={takeProfit}
                    onChange={(e) => { setTakeProfit(e.target.value); clearMessages(); }}
                    placeholder="—"
                    className="h-10 rounded-md pl-7 pr-2 text-xs font-medium tabular-nums transition-colors"
                  />
                </div>
                <p className="mt-2 flex items-center justify-between gap-1 text-[10px] leading-tight text-text-faint">
                  <span className="shrink-0">Est. P/L</span>
                  <span className={`whitespace-nowrap font-semibold tabular-nums ${takeProfitPnl == null ? "text-text-faint" : takeProfitPnl >= 0 ? "text-up" : "text-down"}`}>
                    {takeProfitPnl == null ? "—" : `${fmtAmount(takeProfitPnl, 2)} USD`}
                  </span>
                </p>
              </div>
              <p className="text-[10px] leading-relaxed text-text-faint">
                {armed
                  ? `At the displayed ${armed} entry price. Includes commission; excludes slippage and overnight financing.`
                  : "Select a side for an estimate. Includes commission; excludes slippage and overnight financing."}
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Order summary ──────────────────────────────────────────────────── */}
      <div data-modern-ticket-estimate="true" className="mx-4 mb-4 space-y-4 rounded-xl bg-panel-2 p-3.5 sm:p-4">
        <section aria-label="Order estimate" className="space-y-3">
          <div className="flex items-center gap-2">
            <Calculator size={14} strokeWidth={1.8} aria-hidden className="text-text-muted"/>
            <h3 className="text-(length:--term-text-2xs) font-semibold uppercase tracking-[0.12em] text-text">
              <span data-mobile-estimate-label="false">Order estimate</span>
              <span data-mobile-estimate-label="true" className="hidden">Order preview</span>
            </h3>
          </div>
          <div className="space-y-2">
            <SummaryRow
              label="Leverage"
              value={type !== "CFD"
                ? "Not applied to Strike"
                : leverage?.enabled && leverage.conversionAvailable
                  ? `${Number(selectedLeverage.toFixed(2))}x`
                  : "Fixed margin preset"}
            />
            {type === "CFD" && (
              <>
                <SummaryRow
                  label="Position value"
                  value={positionValueEstimate == null ? "—" : `${fmtAmount(positionValueEstimate, 2)} USD`}
                />
                <SummaryRow
                  label="Est. Liq price"
                  value={armed == null
                    ? "Select side"
                    : estimatedStopOutPrice == null
                      ? "—"
                      : fmtPrice(estimatedStopOutPrice, instrument.digits)}
                />
              </>
            )}
            <SummaryRow label={t("tpSumMargin")} value={`${fmtAmount(margin, 2)} USD`} />
            <SummaryRow label={t("tpSumCommission")} value={`${fmtAmount(commission, 2)} USD`} />
            <SummaryRow label="Required to open" value={`${fmtAmount(requiredCash, 2)} USD`} highlight valueClass="font-bold text-brand" />
            <SummaryRow
              label="Minimum to open"
              value={`${fmtAmount(minimumTradeEntryAmount, 2)} USD`}
              valueClass={!hasMinimumEntry ? "font-semibold text-down" : ""}
            />
          </div>
          {type === "CFD" && (
            <p className="rounded-md bg-canvas/35 px-2.5 py-2 text-[10px] leading-relaxed text-text-faint">
              Estimated liquidation uses the {STOP_OUT_LEVEL_PERCENT}% account threshold. Other open positions can affect the result.
            </p>
          )}
        </section>
        <div className="h-px bg-panel-3/80" aria-hidden />
        <section aria-label="Impact" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ChartNoAxesCombined size={14} strokeWidth={1.8} aria-hidden className="text-text-muted" />
              <h3 className="text-(length:--term-text-2xs) font-semibold uppercase tracking-[0.12em] text-text">Impact</h3>
            </div>
            <span className="shrink-0 rounded bg-canvas/45 px-2 py-1 text-(length:--term-text-2xs) tabular-nums text-text-muted">
              Pip {fmtAmount(pipValue, 2)} USD
            </span>
          </div>
          <div className="space-y-2">
            <SummaryRow
              label="Session"
              value={sessionLabel}
              valueClass={currentMarketHours.isOpen ? "text-up font-semibold" : "text-down font-semibold"}
            />
            <SummaryRow
              label={t("tpSumFreshness")}
              value={currentQuoteAgeMs == null ? t("tpFreshWaiting") : `${formatQuoteAge(currentQuoteAgeMs)}${quoteFreshnessSuffix}`}
              valueClass={quoteReady ? "text-up font-semibold" : staleQuoteAvailable ? "text-down font-semibold" : "text-text-muted font-semibold"}
            />
            <SummaryRow label={t("tpSumFreeMargin")} value={`${fmtAmount(freeMargin, 2)} USD`} valueClass={!hasFunds ? "font-semibold text-down" : "font-medium"} />
            <SummaryRow
              label="Remaining free margin"
              value={`${fmtAmount(freeMargin - requiredCash, 2)} USD`}
              highlight
              valueClass={!hasFunds ? "font-bold text-down" : "font-semibold text-up"}
            />
          </div>
        </section>
      </div>

      <div className="mx-4 mb-3 rounded-md bg-panel-2 px-3 py-2 text-(length:--term-text-2xs) leading-relaxed" role="status" aria-live="polite">
        <span className="font-semibold text-text">Order status</span>
        <span className="px-1.5 text-text-faint" aria-hidden>·</span>
        {status === "submitting" && <span className="text-brand">{t("tpSubmitting")}</span>}
        {status === "accepted" && <span className="text-up">{t("tpAccepted")}{lastAcceptedAt ? t("tpAcceptedAt", { time: new Date(lastAcceptedAt).toLocaleTimeString() }) : ""}</span>}
        {status === "failed" && <span className="text-down">{t("tpFailed")}</span>}
        {status === "unknown" && <span className="text-down">Confirmation pending — retry the same order</span>}
        {status === "idle" && <span className={quoteReady ? "text-text-muted" : staleQuoteAvailable ? "text-brand" : "text-down"}>{quoteReady ? t("tpIdle") : quoteStateLabel}</span>}
      </div>

      {/* ── Error ──────────────────────────────────────────────────────────── */}
      {(validationError || error) && (
        <Alert tone="err" className="mx-4 mb-3 w-auto gap-x-2 rounded-md px-3 py-2 text-(length:--term-text-xs) wrap-break-words">
          {validationError ?? error}
        </Alert>
      )}

      </div>

      {/* Keep order actions outside the scrolling content so they stay
          reachable without covering volume, risk, or margin controls. */}
      <div data-modern-ticket-footer="true" className="relative z-10 shrink-0 border-t border-border-soft bg-canvas px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-lift">
        <button
          type="button"
          data-mobile-open-position="true"
          disabled={!canSubmit || !hasValidVolume || !hasFunds || !hasMinimumEntry}
          onClick={() => submit(armed === "SELL" ? "SELL" : "BUY")}
          className="hidden h-12 w-full items-center justify-center bg-brand text-base font-semibold text-canvas disabled:opacity-50"
        >
          Open position
        </button>
        <div data-desktop-submit-actions="true" className="grid grid-cols-2 gap-2.5">
          <Button variant="sell" size="default" loading={loading} disabled={!canSubmit || !hasValidVolume || !hasFunds || !hasMinimumEntry} loadingLabel={t("tpSellLoading")} onClick={() => submit("SELL")} className={`h-12 w-full min-w-0 rounded-lg px-2 ${armed === "SELL" ? "ring-2 ring-down ring-offset-2 ring-offset-canvas" : ""}`}>
            <span className="flex flex-col items-center gap-0.5 leading-tight">
              <span className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide">
                <ArrowDownRight size={14} strokeWidth={2.25} aria-hidden />
                {t("tpSellBtn")} · Bid
              </span>
              <span className="text-(length:--term-text-xs) font-medium tabular-nums opacity-90">{quotePriceAvailable ? fmtPrice(bid, instrument.digits) : "—"}</span>
            </span>
          </Button>
          <Button variant="buy" size="default" loading={loading} disabled={!canSubmit || !hasValidVolume || !hasFunds || !hasMinimumEntry} loadingLabel={t("tpBuyLoading")} onClick={() => submit("BUY")} className={`h-12 w-full min-w-0 rounded-lg px-2 ${armed === "BUY" ? "ring-2 ring-up ring-offset-2 ring-offset-canvas" : ""}`}>
            <span className="flex flex-col items-center gap-0.5 leading-tight">
              <span className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide">
                <ArrowUpLeft size={14} strokeWidth={2.25} aria-hidden />
                {t("tpBuyBtn")} · Ask
              </span>
              <span className="text-(length:--term-text-xs) font-medium tabular-nums opacity-90">{quotePriceAvailable ? fmtPrice(ask, instrument.digits) : "—"}</span>
            </span>
          </Button>
        </div>
        <p
          className="mt-2 min-w-0 truncate text-center text-[10px] leading-4 text-text-faint"
          role="status"
          aria-live="polite"
          title={footerStatus}
        >
          {footerStatus}
        </p>
      </div>
    </div>
  );
}

function SummaryRow({ label, value, valueClass = "", highlight = false }: { label: string; value: string; valueClass?: string; highlight?: boolean }) {
  return (
    <div className={`flex min-w-0 items-center justify-between gap-3 ${highlight ? "rounded-md bg-canvas/45 px-2.5 py-2" : ""}`}>
      <span className={`min-w-0 flex-1 text-(length:--term-text-xs) ${highlight ? "font-semibold text-text" : "text-text-muted"}`}>{label}</span>
      <span className={`shrink-0 whitespace-nowrap text-right text-(length:--term-text-xs) tabular-nums text-text ${valueClass}`}>{value}</span>
    </div>
  );
}
