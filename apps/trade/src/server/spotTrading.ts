import { createHash } from "node:crypto";
import { Prisma, type Instrument, type InstrumentCategory, type SpotTradeSide } from "@prisma/client";
import { hub } from "./engine/hub";
import { isUserBlocked } from "./reconciliation";
import { resolveUserSettings } from "./userSettings";
import { userMutationMutex } from "./locks";
import { prisma, withSerializableRetry } from "./db";
import {
  appendAuditEvent,
  ensureSystemAccount,
  ledgerAccountBalance,
  money,
  postLedgerTransaction,
  refreshLedgerProjections,
  userLedgerBalances,
} from "./ledger";
import { calculateSpotAmounts, realizedSpotPnl, weightedSpotCostBasis } from "./spotMath";
import { isValidQuoteTimestamp } from "../lib/marketFreshness";

const { Decimal } = Prisma;
const MAX_SPOT_QUANTITY = new Decimal("1000000000");
const SPOT_CATEGORIES: InstrumentCategory[] = ["STOCK", "CRYPTO"];

export class SpotTradeError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "SpotTradeError";
  }
}

export interface SpotTradeInput {
  userId: string;
  side: SpotTradeSide;
  symbol: string;
  quantity: Prisma.Decimal;
  idempotencyKey: string;
}

type SpotHoldingRecord = Prisma.SpotHoldingGetPayload<{ include: { instrument: true } }>;
type SpotInstrumentRecord = Pick<Instrument, "symbol" | "name" | "category" | "base" | "quote" | "digits" | "spotFeeBps">;

function spotInstrumentView(instrument: SpotInstrumentRecord) {
  const quote = hub.spotQuote(instrument.symbol);
  const conversion = quote?.quoteToAccountRate;
  const usable = quote && conversion != null && conversion > 0 &&
    quote.marketData.data_status !== "UNAVAILABLE" &&
    quote.marketData.data_status !== "UNKNOWN";

  return {
    symbol: instrument.symbol,
    name: instrument.name,
    category: instrument.category,
    base: instrument.base,
    quoteCurrency: instrument.quote,
    digits: instrument.digits,
    feeBps: instrument.spotFeeBps.toFixed(4),
    bidUsd: usable ? money(new Decimal(quote.bid).mul(conversion)).toFixed(8) : null,
    askUsd: usable ? money(new Decimal(quote.ask).mul(conversion)).toFixed(8) : null,
    marketStatus: quote?.marketHours.isOpen ? "OPEN" : "CLOSED",
    dataStatus: quote?.marketData.data_status ?? "UNAVAILABLE",
  };
}

function spotHoldingView(holding: SpotHoldingRecord) {
  const asset = spotInstrumentView(holding.instrument);
  const bid = asset.bidUsd == null ? null : new Decimal(asset.bidUsd);
  const marketValue = bid ? money(holding.quantity.mul(bid)) : null;
  const costBasis = money(holding.quantity.mul(holding.averageCostUsd));

  return {
    symbol: holding.symbol,
    name: holding.instrument.name,
    category: holding.instrument.category,
    quantity: holding.quantity.toFixed(8),
    averageCostUsd: holding.averageCostUsd.toFixed(8),
    costBasisUsd: costBasis.toFixed(8),
    realizedPnlUsd: holding.realizedPnlUsd.toFixed(8),
    bidUsd: asset.bidUsd,
    marketValueUsd: marketValue?.toFixed(8) ?? null,
    unrealizedPnlUsd: marketValue ? money(marketValue.sub(costBasis)).toFixed(8) : null,
    dataStatus: asset.dataStatus,
  };
}

export async function getSpotHoldings(userId: string) {
  const holdings = await prisma.spotHolding.findMany({
    where: { userId, quantity: { gt: new Decimal(0) } },
    include: { instrument: true },
    orderBy: { symbol: "asc" },
  });
  return holdings.map(spotHoldingView);
}

export async function getAdminSpotHoldings({
  query,
  category,
  cursor,
  limit,
}: {
  query?: string;
  category?: Extract<InstrumentCategory, "STOCK" | "CRYPTO">;
  cursor?: string;
  limit: number;
}) {
  const searchTerms = query?.split(/\s+/).filter(Boolean).slice(0, 5) ?? [];
  const activeHoldingWhere: Prisma.SpotHoldingWhereInput = {
    quantity: { gt: new Decimal(0) },
    ...(category ? { instrument: { is: { category } } } : {}),
  };
  const where: Prisma.UserWhereInput = {
    spotHoldings: { some: activeHoldingWhere },
    ...(searchTerms.length
      ? {
          AND: searchTerms.map((term) => ({
            OR: [
              { id: { contains: term, mode: "insensitive" as const } },
              { name: { contains: term, mode: "insensitive" as const } },
              { email: { contains: term, mode: "insensitive" as const } },
              { accountNo: { contains: term } },
              {
                spotHoldings: {
                  some: {
                    ...activeHoldingWhere,
                    OR: [
                      { symbol: { contains: term, mode: "insensitive" as const } },
                      { instrument: { is: { name: { contains: term, mode: "insensitive" as const } } } },
                    ],
                  },
                },
              },
            ],
          })),
        }
      : {}),
  };
  const [page, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: {
        spotHoldings: {
          where: activeHoldingWhere,
          include: { instrument: true },
          orderBy: { symbol: "asc" },
        },
      },
      orderBy: { id: "asc" },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    }),
    prisma.user.count({ where }),
  ]);
  const hasMore = page.length > limit;
  const accounts = page.slice(0, limit);

  return {
    accounts: accounts.map((account) => {
      const holdings = account.spotHoldings.map(spotHoldingView);
      const pricedHoldings = holdings.filter((holding) => holding.marketValueUsd != null);
      const markedHoldings = holdings.filter((holding) => holding.unrealizedPnlUsd != null);
      const sum = (values: Array<string | null>) => values.reduce(
        (total, value) => total.add(value == null ? 0 : new Decimal(value)),
        new Decimal(0),
      );

      return {
        user: {
          id: account.id,
          name: account.name,
          email: account.email,
          accountNo: account.accountNo,
        },
        positionCount: holdings.length,
        assetSymbols: holdings.map((holding) => holding.symbol),
        costBasisUsd: sum(holdings.map((holding) => holding.costBasisUsd)).toFixed(8),
        realizedPnlUsd: sum(holdings.map((holding) => holding.realizedPnlUsd)).toFixed(8),
        marketValueUsd: pricedHoldings.length
          ? sum(pricedHoldings.map((holding) => holding.marketValueUsd)).toFixed(8)
          : null,
        unrealizedPnlUsd: markedHoldings.length
          ? sum(markedHoldings.map((holding) => holding.unrealizedPnlUsd)).toFixed(8)
          : null,
        pricedPositions: pricedHoldings.length,
        markedPositions: markedHoldings.length,
      };
    }),
    totalAccounts: total,
    nextCursor: hasMore ? accounts.at(-1)?.id ?? null : null,
  };
}

export async function getSpotPortfolio(userId: string) {
  const [instruments, holdings, balances] = await Promise.all([
    prisma.instrument.findMany({
      where: { active: true, spotEnabled: true, category: { in: SPOT_CATEGORIES } },
      orderBy: [{ category: "asc" }, { symbol: "asc" }],
    }),
    prisma.spotHolding.findMany({
      where: { userId, quantity: { gt: new Decimal(0) } },
      include: { instrument: true },
      orderBy: { symbol: "asc" },
    }),
    prisma.$transaction((tx) => userLedgerBalances(tx, userId, "USD")),
  ]);
  const instrumentData = instruments.map(spotInstrumentView);
  const portfolioHoldings = holdings.map(spotHoldingView);

  return {
    instruments: instrumentData,
    holdings: portfolioHoldings,
    availableUsd: balances.available.toFixed(8),
  };
}

export async function executeSpotTrade(input: SpotTradeInput) {
  const symbol = input.symbol.trim().toUpperCase();
  if (!input.quantity.isFinite() || !input.quantity.greaterThan(0) ||
      input.quantity.greaterThan(MAX_SPOT_QUANTITY) || input.quantity.decimalPlaces() > 8) {
    throw new SpotTradeError("Enter a quantity greater than zero with at most 8 decimal places.", 400, "INVALID_QUANTITY");
  }

  const fingerprint = createHash("sha256")
    .update(`${input.side}:${symbol}:${input.quantity.toFixed(8)}`)
    .digest("hex");

  return userMutationMutex.runExclusive(input.userId, async () => {
    const quote = hub.spotQuote(symbol);

    const result = await withSerializableRetry(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`spot-order:${input.userId}:${input.idempotencyKey}`}))`;
      const existing = await tx.spotTrade.findUnique({
        where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
      });
      if (existing) {
        if (existing.requestFingerprint !== fingerprint) {
          throw new SpotTradeError("Idempotency key is already in use for a different spot order.", 409, "IDEMPOTENCY_CONFLICT");
        }
        const [holding, balances] = await Promise.all([
          tx.spotHolding.findUnique({ where: { userId_symbol: { userId: input.userId, symbol } } }),
          userLedgerBalances(tx, input.userId, "USD"),
        ]);
        return {
          trade: existing,
          quantityHeld: holding?.quantity.toFixed(8) ?? "0.00000000",
          availableUsd: balances.available.toFixed(8),
          metrics: null,
          replayed: true,
        };
      }

      const blocked = await isUserBlocked(input.userId, "TRADE");
      if (blocked) {
        throw new SpotTradeError("Trading is blocked while an account discrepancy is under reconciliation review.", 403, "ACCOUNT_BLOCKED");
      }
      const settings = await resolveUserSettings(input.userId);
      if (!settings.trading.enabled) {
        throw new SpotTradeError("Trading is currently disabled for this account.", 403, "TRADING_DISABLED");
      }
      if (!quote || !SPOT_CATEGORIES.includes(quote.category)) {
        throw new SpotTradeError("This asset is not available for spot trading.", 404, "ASSET_UNAVAILABLE");
      }
      if (!settings.trading.allowedCategories.includes(quote.category)) {
        throw new SpotTradeError(`Spot trading ${quote.category} assets is not enabled for this account.`, 403, "CATEGORY_BLOCKED");
      }
      const quoteStatus = quote.marketData.data_status;
      if (
        !quote.marketHours.isOpen ||
        !isValidQuoteTimestamp(quote.time) ||
        !Number.isFinite(quote.bid) ||
        !Number.isFinite(quote.ask) ||
        quote.bid <= 0 ||
        quote.ask <= 0 ||
        quote.quoteToAccountRate == null ||
        !Number.isFinite(quote.quoteToAccountRate) ||
        quote.quoteToAccountRate <= 0 ||
        !["FRESH", "DELAYED", "SIMULATED"].includes(quoteStatus)
      ) {
        throw new SpotTradeError("A valid executable market quote is unavailable for this asset.", 409, "QUOTE_UNAVAILABLE");
      }
      const unitPriceUsd = money(
        new Decimal(input.side === "BUY" ? quote.ask : quote.bid)
          .mul(quote.quoteToAccountRate),
      );
      if (!unitPriceUsd.greaterThan(0)) {
        throw new SpotTradeError("The asset price could not be converted to USD.", 409, "PRICE_CONVERSION_UNAVAILABLE");
      }
      const quoteAt = new Date(quote.time);

      const instrument = await tx.instrument.findUnique({
        where: { symbol },
        select: { active: true, spotEnabled: true, category: true, spotFeeBps: true },
      });
      if (
        !instrument ||
        !instrument.active ||
        !instrument.spotEnabled ||
        !SPOT_CATEGORIES.includes(instrument.category)
      ) {
        throw new SpotTradeError("This asset is not currently approved for spot trading.", 403, "SPOT_NOT_APPROVED");
      }

      const [holding, balances] = await Promise.all([
        tx.spotHolding.findUnique({ where: { userId_symbol: { userId: input.userId, symbol } } }),
        userLedgerBalances(tx, input.userId, "USD"),
      ]);
      const available = await ledgerAccountBalance(tx, balances.accounts.available.id);
      const feeBps = instrument.spotFeeBps;
      if (feeBps.lessThan(0) || feeBps.greaterThan(1_000)) {
        throw new SpotTradeError("Spot fee configuration is invalid.", 500, "INVALID_FEE_POLICY");
      }
      const amounts = calculateSpotAmounts(input.quantity, unitPriceUsd, feeBps);
      if (!amounts.gross.greaterThan(0)) {
        throw new SpotTradeError("Order value must be greater than zero.", 400, "ORDER_VALUE_TOO_SMALL");
      }

      let quantityHeld: Prisma.Decimal;
      let cashAmount: Prisma.Decimal;
      let realizedPnl = money(0);
      if (input.side === "BUY") {
        const totalCost = money(amounts.gross.add(amounts.fee));
        if (available.lessThan(totalCost)) {
          throw new SpotTradeError("Insufficient available USD balance for this purchase and fee.", 409, "INSUFFICIENT_FUNDS");
        }
        const basis = weightedSpotCostBasis({
          existingQuantity: holding?.quantity ?? money(0),
          existingAverageCostUsd: holding?.averageCostUsd ?? money(0),
          addedQuantity: input.quantity,
          addedCostUsd: totalCost,
        });
        quantityHeld = basis.quantity;
        cashAmount = totalCost.negated();
      } else {
        if (!holding || holding.quantity.lessThan(input.quantity)) {
          throw new SpotTradeError("You do not hold enough of this asset to sell that quantity.", 409, "INSUFFICIENT_HOLDING");
        }
        quantityHeld = money(holding.quantity.sub(input.quantity));
        cashAmount = money(amounts.gross.sub(amounts.fee));
        realizedPnl = realizedSpotPnl({
          quantitySold: input.quantity,
          averageCostUsd: holding.averageCostUsd,
          grossProceedsUsd: amounts.gross,
          feeUsd: amounts.fee,
        });
      }

      const trade = await tx.spotTrade.create({
        data: {
          userId: input.userId,
          symbol,
          side: input.side,
          quantity: input.quantity,
          unitPrice: unitPriceUsd,
          grossAmountUsd: amounts.gross,
          feeUsd: amounts.fee,
          cashAmountUsd: cashAmount,
          quoteAt,
          idempotencyKey: input.idempotencyKey,
          requestFingerprint: fingerprint,
        },
      });

      if (input.side === "BUY") {
        const basis = weightedSpotCostBasis({
          existingQuantity: holding?.quantity ?? money(0),
          existingAverageCostUsd: holding?.averageCostUsd ?? money(0),
          addedQuantity: input.quantity,
          addedCostUsd: money(amounts.gross.add(amounts.fee)),
        });
        await tx.spotHolding.upsert({
          where: { userId_symbol: { userId: input.userId, symbol } },
          update: { quantity: basis.quantity, averageCostUsd: basis.averageCostUsd },
          create: {
            userId: input.userId,
            symbol,
            quantity: basis.quantity,
            averageCostUsd: basis.averageCostUsd,
          },
        });
      } else {
        await tx.spotHolding.update({
          where: { userId_symbol: { userId: input.userId, symbol } },
          data: {
            quantity: quantityHeld,
            averageCostUsd: quantityHeld.isZero() ? money(0) : holding!.averageCostUsd,
            realizedPnlUsd: money(holding!.realizedPnlUsd.add(realizedPnl)),
          },
        });
      }

      const cashClearing = await ensureSystemAccount(tx, "CASH_CLEARING", "USD");
      const feeRevenue = amounts.fee.greaterThan(0)
        ? await ensureSystemAccount(tx, "FEE_REVENUE", "USD")
        : null;
      const ledgerLines = input.side === "BUY"
        ? [
            { accountId: balances.accounts.available.id, direction: "DEBIT" as const, amount: money(amounts.gross.add(amounts.fee)), asset: "USD" },
            { accountId: cashClearing.id, direction: "CREDIT" as const, amount: amounts.gross, asset: "USD" },
            ...(feeRevenue ? [{ accountId: feeRevenue.id, direction: "CREDIT" as const, amount: amounts.fee, asset: "USD" }] : []),
          ]
        : [
            { accountId: cashClearing.id, direction: "DEBIT" as const, amount: amounts.gross, asset: "USD" },
            { accountId: balances.accounts.available.id, direction: "CREDIT" as const, amount: cashAmount, asset: "USD" },
            ...(feeRevenue ? [{ accountId: feeRevenue.id, direction: "CREDIT" as const, amount: amounts.fee, asset: "USD" }] : []),
          ];
      await postLedgerTransaction(tx, {
        reference: `SPOT_TRADE:${trade.id}`,
        kind: "SPOT_TRADE",
        description: `${symbol} spot ${input.side.toLowerCase()}`,
        userId: input.userId,
        sourceType: "SpotTrade",
        sourceId: trade.id,
        metadata: {
          symbol,
          side: input.side,
          quantity: input.quantity.toFixed(8),
          unitPriceUsd: unitPriceUsd.toFixed(8),
          feeBps: feeBps.toFixed(4),
        },
        lines: ledgerLines,
      });
      await tx.transaction.create({
        data: {
          userId: input.userId,
          type: "SPOT_TRADE",
          status: "COMPLETED",
          amount: cashAmount,
          asset: "USD",
          description: `${input.side === "BUY" ? "Bought" : "Sold"} ${input.quantity.toFixed(8)} ${symbol} · fee USD ${amounts.fee.toFixed(2)}`,
          reference: `SPOT-${trade.id}`,
        },
      });
      const currentHoldings = await tx.spotHolding.findMany({
        where: { userId: input.userId, quantity: { gt: 0 } },
        select: { symbol: true, quantity: true, averageCostUsd: true },
      });
      const spotMarketValueUsd = hub.spotMarketValueUsd(currentHoldings);
      const refreshed = await refreshLedgerProjections(
        tx,
        input.userId,
        "USD",
        undefined,
        { spotMarketValueUsd },
      );
      await appendAuditEvent(tx, {
        domain: "EXECUTION",
        actorId: input.userId,
        action: input.side === "BUY" ? "SPOT_ASSET_BOUGHT" : "SPOT_ASSET_SOLD",
        entityType: "SpotTrade",
        entityId: trade.id,
        requestId: input.idempotencyKey,
        metadata: {
          symbol,
          quantity: input.quantity.toFixed(8),
          unitPriceUsd: unitPriceUsd.toFixed(8),
          grossAmountUsd: amounts.gross.toFixed(8),
          feeUsd: amounts.fee.toFixed(8),
          cashAmountUsd: cashAmount.toFixed(8),
          quoteAt: quoteAt.toISOString(),
        },
      });
      return {
        trade,
        quantityHeld: quantityHeld.toFixed(8),
        availableUsd: refreshed.balances.available.toFixed(8),
        metrics: null,
        replayed: false,
      };
    }, { operation: "spot trade", timeoutMs: 15_000 });
    if (result.replayed) return result;
    return {
      ...result,
      metrics: await hub.publishAccountMetrics(input.userId),
    };
  });
}
