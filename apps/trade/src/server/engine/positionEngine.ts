/**
 * PositionEngine — position math: contract/PnL computation, stop-loss /
 * take-profit triggering, STRIKE settlement at expiry, and account-metric
 * derivation.
 *
 * Prices remain quote numbers, but every quantity that represents account
 * money is calculated and retained as Prisma.Decimal.
 */
import { Prisma } from "@prisma/client";
import type { PositionSide, PositionType } from "./types";

const { Decimal } = Prisma;

export interface InstrumentCfg {
  symbol: string;
  digits: number;
  pipSize: Prisma.Decimal;
  pipValue: Prisma.Decimal; // legacy value of 1 pip per 1.0 lot, in account currency
  contractSize: Prisma.Decimal; // underlying units per 1.0 lot
  quoteToAccountRate: Prisma.Decimal | null;
  marginPerLot: Prisma.Decimal; // margin per 1.0 lot, in account currency
  commissionPerLot: Prisma.Decimal; // commission per lot round-turn
  // Overnight swap (financing) rate in pips per lot per day, by side.
  swapLongPipsPerDay: Prisma.Decimal;
  swapShortPipsPerDay: Prisma.Decimal;
}

export interface Position {
  id: string;
  symbol: string;
  type: PositionType;
  side: PositionSide;
  volume: number; // lots
  openRate: number;
  strikeRate: number | null;
  currentRate: number;
  stopLoss: number | null;
  takeProfit: number | null;
  swap: Prisma.Decimal;
  commission: Prisma.Decimal;
  tradingCommission: Prisma.Decimal;
  profit: Prisma.Decimal;
  adminPnlAdjustment: Prisma.Decimal;
  netProfit: Prisma.Decimal;
  marginUsed: Prisma.Decimal;
  appliedLeverage: Prisma.Decimal | null;
  appliedContractSize: Prisma.Decimal | null;
  lastQuoteToAccountRate: Prisma.Decimal | null;
  appliedPipSize: Prisma.Decimal | null;
  appliedPipValue: Prisma.Decimal | null;
  openedAtMs: number;
  openedTillMs: number | null;
  // Timestamp swap was last accrued up to (ms). Used to prorate the daily swap.
  lastSwapMs?: number;
}

export interface OpenInput {
  userId: string;
  instrument: InstrumentCfg;
  side: PositionSide;
  volume: number;
  type: PositionType;
  // STRIKE: the strike rate. If null, defaults to current market.
  strikeRate: number | null;
  // STRIKE: expiry in minutes from now. Null for CFD.
  expiryMinutes: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  marketRate: number;
  leverage?: Prisma.Decimal | null;
}

export interface OpenResult {
  position: Position;
  // Margin to lock (account currency).
  margin: Prisma.Decimal;
  // Commission + trading commission charged at open (account currency).
  commissionTotal: Prisma.Decimal;
}

/** Validate protective levels relative to a position's entry or live mark. */
export function protectionLevelError(
  side: PositionSide,
  stopLoss: number | null,
  takeProfit: number | null,
  referenceRate: number,
  referenceLabel = "entry price",
): string | null {
  if (!Number.isFinite(referenceRate) || referenceRate <= 0) {
    return "A valid reference price is required.";
  }
  for (const [name, value] of [["stop loss", stopLoss], ["take profit", takeProfit]] as const) {
    if (value != null && (!Number.isFinite(value) || value <= 0 || value > Number.MAX_SAFE_INTEGER)) {
      return `Invalid ${name}.`;
    }
  }
  if (side === "BUY") {
    if (stopLoss != null && stopLoss >= referenceRate) {
      return `Buy stop loss must be below the ${referenceLabel}.`;
    }
    if (takeProfit != null && takeProfit <= referenceRate) {
      return `Buy take profit must be above the ${referenceLabel}.`;
    }
  } else {
    if (stopLoss != null && stopLoss <= referenceRate) {
      return `Sell stop loss must be above the ${referenceLabel}.`;
    }
    if (takeProfit != null && takeProfit >= referenceRate) {
      return `Sell take profit must be below the ${referenceLabel}.`;
    }
  }
  return null;
}

/**
 * Number of pips between entry and current rate, signed by direction.
 * Positive = in profit for the given side.
 */
export function pipsBetween(
  side: PositionSide,
  openRate: number,
  currentRate: number,
  pipSize: Prisma.Decimal,
): Prisma.Decimal {
  const open = priceDecimal(openRate);
  const current = priceDecimal(currentRate);
  const diff = side === "BUY" ? current.sub(open) : open.sub(current);
  return diff.div(pipSize);
}

/** Gross profit (account currency) = pips × pipValue × volume(lots). */
export function grossProfit(
  pips: Prisma.Decimal,
  pipValue: Prisma.Decimal,
  volume: number,
): Prisma.Decimal {
  return monetary(pips.mul(pipValue).mul(quantityDecimal(volume)));
}

/** CFD P/L = signed price movement × units per lot × lots × quote conversion. */
export function contractGrossProfit(
  priceMovement: Prisma.Decimal,
  contractSize: Prisma.Decimal,
  quoteToAccountRate: Prisma.Decimal,
  volume: number,
): Prisma.Decimal {
  return monetary(
    priceMovement
      .mul(contractSize)
      .mul(quantityDecimal(volume))
      .mul(quoteToAccountRate),
  );
}

/** Margin required for a position. */
export function marginFor(
  volume: number,
  marginPerLot: Prisma.Decimal,
): Prisma.Decimal {
  return monetary(quantityDecimal(volume).mul(marginPerLot));
}

/** Use the locked opening margin; the legacy rate is only for pre-snapshot rows. */
export function marginForPosition(
  position: Pick<Position, "volume" | "marginUsed">,
  legacyMarginPerLot: Prisma.Decimal,
): Prisma.Decimal {
  return position.marginUsed.gt(0)
    ? monetary(position.marginUsed)
    : marginFor(position.volume, legacyMarginPerLot);
}

/** Margin = exposure at entry × lots ÷ selected leverage. */
export function marginForLeverage(
  volume: number,
  entryRate: number,
  contractSize: Prisma.Decimal,
  quoteToAccountRate: Prisma.Decimal | null,
  leverage: Prisma.Decimal,
): Prisma.Decimal {
  if (
    !Number.isFinite(entryRate) ||
    entryRate <= 0 ||
    !contractSize.gt(0) ||
    !quoteToAccountRate?.gt(0) ||
    !leverage.gte(1)
  ) {
    throw new RangeError("A valid entry rate, contract size, quote conversion, and leverage ratio are required.");
  }
  return monetary(
    quantityDecimal(volume)
      .mul(priceDecimal(entryRate))
      .mul(contractSize)
      .mul(quoteToAccountRate)
      .div(leverage),
  );
}

/** Commission charged (commission per lot × volume), split into two line items. */
export function commissionFor(
  volume: number,
  commissionPerLot: Prisma.Decimal,
): { commission: Prisma.Decimal; trading: Prisma.Decimal } {
  const total = monetary(quantityDecimal(volume).mul(commissionPerLot));
  // Show as two halves to match the reference table's two commission columns.
  const commission = monetary(total.div(2));
  return { commission, trading: monetary(total.sub(commission)) };
}

/** Create a new Position from an OpenInput (does NOT persist). */
export function openPosition(input: OpenInput): OpenResult {
  const { instrument, side, volume, type, marketRate } = input;
  const openRate = type === "STRIKE" && input.strikeRate != null ? input.strikeRate : marketRate;
  const normalizedOpenRate = round(openRate, instrument);
  const now = Date.now();
  const openedTillMs = type === "STRIKE" && input.expiryMinutes != null ? now + input.expiryMinutes * 60_000 : null;
  const { commission, trading } = commissionFor(volume, instrument.commissionPerLot);
  const usesContractModel = type === "CFD";
  if (!usesContractModel && input.leverage) {
    throw new RangeError("Leverage can only be applied to CFD positions.");
  }
  if (usesContractModel && !instrument.contractSize.gt(0)) {
    throw new RangeError("A positive contract size is required for CFD positions.");
  }
  if (usesContractModel && !instrument.quoteToAccountRate?.gt(0)) {
    throw new RangeError("A live quote-currency conversion to the account currency is required.");
  }
  const margin = input.leverage
    ? marginForLeverage(
        volume,
        normalizedOpenRate,
        instrument.contractSize,
        instrument.quoteToAccountRate,
        input.leverage,
      )
    : marginFor(volume, instrument.marginPerLot);

  const position: Position = {
    id: "", // assigned by caller (DB id)
    symbol: instrument.symbol,
    type,
    side,
    volume,
    openRate: normalizedOpenRate,
    strikeRate: input.strikeRate != null ? round(input.strikeRate, instrument) : null,
    currentRate: round(openRate, instrument),
    stopLoss: input.stopLoss,
    takeProfit: input.takeProfit,
    swap: monetary(0),
    commission,
    tradingCommission: trading,
    // PnL starts at the spread cost (open rate vs market), recomputed each tick.
    profit: monetary(0),
    adminPnlAdjustment: monetary(0),
    netProfit: monetary(commission.add(trading).neg()),
    marginUsed: margin,
    appliedLeverage: input.leverage ?? null,
    appliedContractSize: usesContractModel ? instrument.contractSize : null,
    lastQuoteToAccountRate: usesContractModel ? instrument.quoteToAccountRate : null,
    appliedPipSize: instrument.pipSize,
    appliedPipValue: instrument.pipValue,
    openedAtMs: now,
    openedTillMs,
    lastSwapMs: now,
  };
  return { position, margin, commissionTotal: monetary(commission.add(trading)) };
}

/**
 * Max distance a STRIKE entry may sit from the live market rate, in percent.
 * Env-tunable dealer control (STRIKE_MAX_DISTANCE_PERCENT). A strike's whole
 * payoff is measured strike→market, so an off-market strike mints synthetic
 * P&L; this limit is the hard gate against that.
 */
export function strikeDistanceLimitPercent(): number {
  const parsed = Number(process.env.STRIKE_MAX_DISTANCE_PERCENT);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 100 ? parsed : 5;
}

/** True when a strike entry is within the allowed distance of the live rate. */
export function strikeRateAllowed(strikeRate: number, marketRate: number): boolean {
  if (!Number.isFinite(strikeRate) || strikeRate <= 0 || !Number.isFinite(marketRate) || marketRate <= 0) {
    return false;
  }
  return (Math.abs(strikeRate - marketRate) / marketRate) * 100 <= strikeDistanceLimitPercent();
}

/**
 * Recompute the P/L percentage adjustment from gross profit. MUST be
 * re-derived (not accumulated) at every application to prevent exponential
 * compounding: gross = profit − priorAdjustment, then adjustment = gross ×
 * pct/100. Applied by the tick loop AND every close path (manual, admin,
 * stop-out) so the booked realized amount always matches the last displayed
 * net P&L on dealer-adjusted accounts.
 */
export function applyPnlAdjustment(pos: Position, pnlPercent: number): Position {
  if (!Number.isFinite(pnlPercent) || pnlPercent === 0) return pos;
  const priorAdjustment = new Prisma.Decimal(pos.adminPnlAdjustment);
  const grossProfit = new Prisma.Decimal(pos.profit).sub(priorAdjustment);
  const newAdjustment = grossProfit.mul(pnlPercent / 100);
  return {
    ...pos,
    adminPnlAdjustment: newAdjustment,
    profit: grossProfit.add(newAdjustment),
    netProfit: new Prisma.Decimal(pos.netProfit).sub(priorAdjustment).add(newAdjustment),
  };
}

/**
 * Recompute a position's floating PnL at a new mark rate.
 * Returns the updated position and whether it should close (SL/TP/STRIKE expiry).
 */
export interface MarkResult {
  position: Position;
  shouldClose: boolean;
  closeReason?: "STOP_LOSS" | "TAKE_PROFIT" | "EXPIRY";
  realized: Prisma.Decimal; // realized net PnL if closed
}

export function markPosition(
  pos: Position,
  markRate: number,
  instrument: InstrumentCfg,
  now = Date.now(),
  evaluateExits = true,
): MarkResult {
  const normalizedMarkRate = round(markRate, instrument);
  const updated: Position = { ...pos, currentRate: normalizedMarkRate };
  const entry = pos.type === "STRIKE" && pos.strikeRate != null ? pos.strikeRate : pos.openRate;
  const pipSize = pos.appliedPipSize ?? instrument.pipSize;
  const pipValue = pos.appliedPipValue ?? instrument.pipValue;
  const pips = pipsBetween(pos.side, entry, normalizedMarkRate, pipSize);
  let baseProfit: Prisma.Decimal;
  if (pos.appliedContractSize) {
    const conversionRate = instrument.quoteToAccountRate ?? pos.lastQuoteToAccountRate;
    if (!conversionRate?.gt(0)) {
      throw new RangeError(`Position ${pos.id} has no valid quote-currency conversion snapshot.`);
    }
    const signedPriceMovement = pos.side === "BUY"
      ? priceDecimal(normalizedMarkRate).sub(priceDecimal(entry))
      : priceDecimal(entry).sub(priceDecimal(normalizedMarkRate));
    baseProfit = contractGrossProfit(
      signedPriceMovement,
      pos.appliedContractSize,
      conversionRate,
      pos.volume,
    );
    updated.lastQuoteToAccountRate = conversionRate;
  } else {
    baseProfit = grossProfit(pips, pipValue, pos.volume);
  }
  const profit = monetary(baseProfit.add(pos.adminPnlAdjustment));
  updated.profit = profit;
  updated.netProfit = monetary(
    profit.add(pos.swap).sub(pos.commission).sub(pos.tradingCommission),
  );

  let shouldClose = false;
  let closeReason: MarkResult["closeReason"];

  // Stop loss / take profit (only for CFD; STRIKE settles at expiry).
  if (evaluateExits && pos.type === "CFD") {
    if (pos.stopLoss != null) {
      const hit = pos.side === "BUY" ? normalizedMarkRate <= pos.stopLoss : normalizedMarkRate >= pos.stopLoss;
      if (hit) {
        shouldClose = true;
        closeReason = "STOP_LOSS";
      }
    }
    if (!shouldClose && pos.takeProfit != null) {
      const hit = pos.side === "BUY" ? normalizedMarkRate >= pos.takeProfit : normalizedMarkRate <= pos.takeProfit;
      if (hit) {
        shouldClose = true;
        closeReason = "TAKE_PROFIT";
      }
    }
  }

  // STRIKE expiry settlement.
  if (evaluateExits && pos.type === "STRIKE" && pos.openedTillMs != null && now >= pos.openedTillMs) {
    shouldClose = true;
    closeReason = "EXPIRY";
  }

  const realized = shouldClose ? updated.netProfit : monetary(0);
  return { position: updated, shouldClose, closeReason, realized };
}

/**
 * Recompute account metrics from cash, spot and ETF holdings, and open positions.
 *   equity      = balance + spot market value + ETF unrealized P/L + Σ unrealized profit/swap
 *   margin      = Σ margin locked by open positions
 *   marginLevel = equity / margin × 100  (null if margin == 0)
 *   free        = available funds + CFD floating P&L
 */
export interface AccountInput {
  balance: Prisma.Decimal;
  /** Outstanding repayable advance; already included in balance and informational here. */
  credit: Prisma.Decimal;
  /** Current USD market value of spot holdings; not available cash or CFD margin. */
  spotMarketValueUsd?: Prisma.Decimal;
  /** Unrealized market-value change on open ETF investments. */
  etfUnrealizedPnlUsd?: Prisma.Decimal;
  /** Ledger-derived client funds that are neither margin nor withdrawal reserved. */
  available: Prisma.Decimal;
  /**
   * Unrealized movement only. Commissions are booked into balance at order
   * open, so including netProfit here would double-charge them in equity.
   */
  positions: { profit: Prisma.Decimal; swap: Prisma.Decimal }[];
  margins: Prisma.Decimal[]; // margin per open position
}

export interface AccountOutput {
  balance: Prisma.Decimal;
  /** Outstanding repayable advance; already included in balance and informational here. */
  credit: Prisma.Decimal;
  /** Ledger available — the pool the server actually reserves margin+commission from. */
  available: Prisma.Decimal;
  /** Mark-to-market USD value of spot holdings, excluded from available/free margin. */
  spotMarketValueUsd: Prisma.Decimal;
  /** Unrealized ETF price movement, excluded from available/free margin. */
  etfUnrealizedPnlUsd: Prisma.Decimal;
  equity: Prisma.Decimal;
  margin: Prisma.Decimal;
  marginLevel: Prisma.Decimal | null;
  free: Prisma.Decimal;
  floatingPl: Prisma.Decimal;
}

export function computeMetrics(input: AccountInput): AccountOutput {
  const floatingPl = monetary(
    input.positions.reduce(
      (sum, position) => sum.add(position.profit).add(position.swap),
      monetary(0),
    ),
  );
  const spotMarketValueUsd = monetary(input.spotMarketValueUsd ?? monetary(0));
  const etfUnrealizedPnlUsd = monetary(input.etfUnrealizedPnlUsd ?? monetary(0));
  const equity = monetary(input.balance.add(floatingPl).add(spotMarketValueUsd).add(etfUnrealizedPnlUsd));
  const margin = monetary(
    input.margins.reduce((sum, amount) => sum.add(amount), monetary(0)),
  );
  const marginLevel = margin.greaterThan(0)
    ? equity.div(margin).mul(100).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN)
    : null;
  const free = monetary(input.available.add(floatingPl));
  return {
    balance: input.balance,
    credit: input.credit,
    available: input.available,
    spotMarketValueUsd,
    etfUnrealizedPnlUsd,
    equity,
    margin,
    marginLevel,
    free,
    floatingPl,
  };
}

/**
 * Accrue overnight swap (financing) on a position since its last accrual.
 * Swap is prorated by elapsed real time at a per-day pip rate × pip value ×
 * volume. Returns the position with updated swap + netProfit + lastSwapMs.
 * Called periodically by the hub (e.g. once per tick is fine; cost is tiny).
 */
export function accrueSwap(
  pos: Position,
  instrument: InstrumentCfg,
  now = Date.now(),
): Position {
  if (pos.type !== "CFD") return pos; // STRIKE trades don't accrue financing.
  const last = pos.lastSwapMs ?? pos.openedAtMs;
  const elapsedMilliseconds = now - last;
  if (elapsedMilliseconds <= 0) return pos;
  const elapsedDays = new Decimal(elapsedMilliseconds).div(86_400_000);
  const ratePips = pos.side === "BUY" ? instrument.swapLongPipsPerDay : instrument.swapShortPipsPerDay;
  // Swap is a cost (negative rate convention): charged to the holder. Keep
  // higher precision (4 dp) so sub-second accrual isn't rounded to zero.
  const conversionRate = instrument.quoteToAccountRate ?? pos.lastQuoteToAccountRate;
  let swapValuePerPip: Prisma.Decimal;
  if (pos.appliedContractSize) {
    if (!conversionRate?.gt(0)) {
      throw new RangeError(`Position ${pos.id} has no valid quote-currency conversion snapshot.`);
    }
    swapValuePerPip = (pos.appliedPipSize ?? instrument.pipSize)
      .mul(pos.appliedContractSize)
      .mul(conversionRate);
  } else {
    swapValuePerPip = pos.appliedPipValue ?? instrument.pipValue;
  }
  const swapDelta = monetary(
    ratePips
      .mul(swapValuePerPip)
      .mul(quantityDecimal(pos.volume))
      .mul(elapsedDays)
      .neg(),
  );
  const swap = monetary(pos.swap.add(swapDelta));
  return {
    ...pos,
    swap,
    netProfit: monetary(
      pos.profit.add(swap).sub(pos.commission).sub(pos.tradingCommission),
    ),
    ...(pos.appliedContractSize && conversionRate?.gt(0)
      ? { lastQuoteToAccountRate: conversionRate }
      : {}),
    lastSwapMs: now,
  };
}

function round(value: number, instrument: { digits: number }): number {
  const step = Math.pow(10, -instrument.digits);
  return Number((Math.round(value / step) * step).toFixed(instrument.digits));
}
function priceDecimal(value: number): Prisma.Decimal {
  if (!Number.isFinite(value)) throw new Error("Price must be finite.");
  return new Decimal(value.toString());
}

function quantityDecimal(value: number): Prisma.Decimal {
  if (!Number.isFinite(value)) throw new Error("Quantity must be finite.");
  return new Decimal(value.toString());
}

function monetary(value: Prisma.Decimal.Value): Prisma.Decimal {
  return new Decimal(value).toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN);
}
