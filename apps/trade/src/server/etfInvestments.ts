import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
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
import {
  calculateEtfPositionValue,
  calculateEtfPriceAfterDays,
  dueEtfPriceDays,
  ETF_DAY_MS,
} from "./etfMath";

const { Decimal } = Prisma;
const MAX_USD_AMOUNT = new Decimal("1000000000");
const MAX_PRICE_CATCH_UP_DAYS = 3650;

export class EtfInvestmentError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "EtfInvestmentError";
  }
}

export interface EtfProductInput {
  code: string;
  name: string;
  description: string | null;
  available: boolean;
  minInvestmentUsd: string;
  maxInvestmentUsd: string;
  capacityUsd: string | null;
  startingPriceUsd: string;
  dailyPriceGrowthPercent: string;
  lockPeriodDays: number;
}

export type EtfProductUpdateInput = Omit<EtfProductInput, "code" | "startingPriceUsd">;

type EnrollmentWithProduct = Prisma.EtfEnrollmentGetPayload<{
  include: { product: true };
}>;

type NormalizedProductFields = {
  name: string;
  description: string | null;
  available: boolean;
  minInvestmentUsd: Prisma.Decimal;
  maxInvestmentUsd: Prisma.Decimal;
  capacityUsd: Prisma.Decimal | null;
  dailyPriceGrowthPercent: Prisma.Decimal;
  lockPeriodDays: number;
};

type NormalizedProductCreate = NormalizedProductFields & {
  startingPriceUsd: Prisma.Decimal;
};

function invalid(message: string): never {
  throw new EtfInvestmentError(message, 400, "INVALID_ETF_INPUT");
}

function parsePositiveUsd(value: string, label: string): Prisma.Decimal {
  let amount: Prisma.Decimal;
  try {
    amount = new Decimal(value);
  } catch {
    return invalid(`${label} must be a valid USD amount.`);
  }
  if (!amount.isFinite() || !amount.greaterThan(0) || amount.greaterThan(MAX_USD_AMOUNT) || amount.decimalPlaces() > 8) {
    return invalid(`${label} must be greater than zero, no more than USD 1,000,000,000, and have at most 8 decimal places.`);
  }
  return amount;
}

function parseGrowthPercent(value: string): Prisma.Decimal {
  let growth: Prisma.Decimal;
  try {
    growth = new Decimal(value);
  } catch {
    return invalid("Daily price growth must be a valid percentage.");
  }
  if (
    !growth.isFinite() ||
    growth.isNegative() ||
    growth.greaterThan(100) ||
    growth.decimalPlaces() > 8
  ) {
    return invalid("Daily price growth must be between 0% and 100%, with at most 8 decimal places.");
  }
  return growth;
}

function normalizeProductInput(input: EtfProductInput): NormalizedProductCreate;
function normalizeProductInput(input: EtfProductUpdateInput): NormalizedProductFields;
function normalizeProductInput(
  input: EtfProductInput | EtfProductUpdateInput,
): NormalizedProductCreate | NormalizedProductFields {
  const minInvestmentUsd = parsePositiveUsd(input.minInvestmentUsd, "Minimum investment");
  const maxInvestmentUsd = parsePositiveUsd(input.maxInvestmentUsd, "Maximum investment");
  const capacityUsd = input.capacityUsd == null || input.capacityUsd.trim() === ""
    ? null
    : parsePositiveUsd(input.capacityUsd, "Product capacity");
  if (minInvestmentUsd.greaterThan(maxInvestmentUsd)) {
    return invalid("Minimum investment cannot exceed maximum investment.");
  }
  if (capacityUsd && capacityUsd.lessThan(minInvestmentUsd)) {
    return invalid("Product capacity cannot be less than the minimum investment.");
  }
  if (!Number.isInteger(input.lockPeriodDays) || input.lockPeriodDays < 0 || input.lockPeriodDays > 3650) {
    return invalid("Lock period must be between 0 and 3,650 days.");
  }
  if (typeof input.available !== "boolean") return invalid("Product availability is required.");
  const name = input.name.trim();
  const description = input.description?.trim() || null;
  if (name.length < 2 || name.length > 120) return invalid("Product name must be between 2 and 120 characters.");
  if (description && description.length > 2000) return invalid("Description cannot exceed 2,000 characters.");

  const fields: NormalizedProductFields = {
    name,
    description,
    available: input.available,
    minInvestmentUsd,
    maxInvestmentUsd,
    capacityUsd,
    dailyPriceGrowthPercent: parseGrowthPercent(input.dailyPriceGrowthPercent),
    lockPeriodDays: input.lockPeriodDays,
  };
  return "startingPriceUsd" in input
    ? { ...fields, startingPriceUsd: parsePositiveUsd(input.startingPriceUsd, "Starting price") }
    : fields;
}

async function applyDueEtfPriceUpdates(
  tx: Prisma.TransactionClient,
  product: Prisma.EtfProductGetPayload<Record<string, never>>,
  now: Date,
) {
  const daysDue = dueEtfPriceDays(product.nextPriceAt, now);
  if (daysDue === 0) return product;
  if (daysDue > MAX_PRICE_CATCH_UP_DAYS) {
    throw new Error(`ETF ${product.code} price is overdue by more than ${MAX_PRICE_CATCH_UP_DAYS} days.`);
  }

  const snapshots: Prisma.EtfPriceSnapshotCreateManyInput[] = [];
  let price = product.currentPriceUsd;
  for (let day = 0; day < daysDue; day += 1) {
    price = calculateEtfPriceAfterDays(price, product.dailyPriceGrowthPercent, 1);
    snapshots.push({
      id: randomUUID(),
      productId: product.id,
      priceUsd: price,
      dailyGrowthPercent: product.dailyPriceGrowthPercent,
      effectiveAt: new Date(product.nextPriceAt.getTime() + day * ETF_DAY_MS),
    });
  }
  await tx.etfPriceSnapshot.createMany({ data: snapshots });
  return tx.etfProduct.update({
    where: { id: product.id },
    data: {
      currentPriceUsd: price,
      nextPriceAt: new Date(product.nextPriceAt.getTime() + daysDue * ETF_DAY_MS),
    },
  });
}

function productView(
  product: Prisma.EtfProductGetPayload<Record<string, never>>,
  committedUsd: Prisma.Decimal,
) {
  return {
    id: product.id,
    code: product.code,
    name: product.name,
    description: product.description,
    available: product.available,
    minInvestmentUsd: product.minInvestmentUsd.toFixed(8),
    maxInvestmentUsd: product.maxInvestmentUsd.toFixed(8),
    capacityUsd: product.capacityUsd?.toFixed(8) ?? null,
    startingPriceUsd: product.startingPriceUsd.toFixed(8),
    currentPriceUsd: product.currentPriceUsd.toFixed(8),
    dailyPriceGrowthPercent: product.dailyPriceGrowthPercent.toFixed(8),
    nextPriceAt: product.nextPriceAt.toISOString(),
    lockPeriodDays: product.lockPeriodDays,
    committedUsd: committedUsd.toFixed(8),
    remainingCapacityUsd: product.capacityUsd == null
      ? null
      : money(product.capacityUsd.sub(committedUsd)).greaterThan(0)
        ? money(product.capacityUsd.sub(committedUsd)).toFixed(8)
        : "0.00000000",
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  };
}

function enrollmentView(enrollment: EnrollmentWithProduct) {
  const unlocksAt = new Date(enrollment.openedAt.getTime() + enrollment.lockPeriodDays * ETF_DAY_MS);
  const currentPriceUsd = enrollment.status === "CLOSED"
    ? enrollment.closePriceUsd ?? enrollment.entryPriceUsd
    : enrollment.product.currentPriceUsd;
  const currentValueUsd = enrollment.status === "CLOSED"
    ? enrollment.closeValueUsd ?? enrollment.principalUsd
    : calculateEtfPositionValue(enrollment.units, currentPriceUsd);
  return {
    id: enrollment.id,
    product: {
      id: enrollment.product.id,
      code: enrollment.product.code,
      name: enrollment.product.name,
    },
    principalUsd: enrollment.principalUsd.toFixed(8),
    units: enrollment.units.toFixed(24),
    entryPriceUsd: enrollment.entryPriceUsd.toFixed(8),
    currentPriceUsd: currentPriceUsd.toFixed(8),
    currentValueUsd: currentValueUsd.toFixed(8),
    unrealizedPnlUsd: enrollment.status === "OPEN"
      ? money(currentValueUsd.sub(enrollment.principalUsd)).toFixed(8)
      : "0.00000000",
    realizedPnlUsd: enrollment.status === "CLOSED"
      ? money(currentValueUsd.sub(enrollment.principalUsd)).toFixed(8)
      : null,
    dailyPriceGrowthPercent: enrollment.product.dailyPriceGrowthPercent.toFixed(8),
    lockPeriodDays: enrollment.lockPeriodDays,
    source: enrollment.source,
    status: enrollment.status,
    openedAt: enrollment.openedAt.toISOString(),
    unlocksAt: unlocksAt.toISOString(),
    profitPaidUsd: enrollment.profitPaidUsd.toFixed(8),
    closePriceUsd: enrollment.closePriceUsd?.toFixed(8) ?? null,
    closedAt: enrollment.closedAt?.toISOString() ?? null,
  };
}

export async function getEtfPortfolio(userId: string) {
  const [products, enrollments, balances, commitments] = await Promise.all([
    prisma.etfProduct.findMany({ where: { available: true }, orderBy: [{ name: "asc" }, { code: "asc" }] }),
    prisma.etfEnrollment.findMany({
      where: { userId },
      include: { product: true },
      orderBy: [{ openedAt: "desc" }, { id: "desc" }],
    }),
    prisma.$transaction((tx) => userLedgerBalances(tx, userId, "USD")),
    prisma.etfEnrollment.groupBy({
      by: ["productId"],
      where: { status: "OPEN" },
      _sum: { principalUsd: true },
    }),
  ]);
  const committedByProduct = new Map(
    commitments.map((item) => [item.productId, item._sum.principalUsd ?? money(0)]),
  );
  return {
    availableUsd: balances.available.toFixed(8),
    products: products.map((product) => productView(product, committedByProduct.get(product.id) ?? money(0))),
    enrollments: enrollments.map(enrollmentView),
  };
}

export async function getAdminEtfProducts() {
  const [products, commitments] = await Promise.all([
    prisma.etfProduct.findMany({ orderBy: [{ createdAt: "desc" }, { code: "asc" }] }),
    prisma.etfEnrollment.groupBy({
      by: ["productId"],
      where: { status: "OPEN" },
      _sum: { principalUsd: true },
      _count: { _all: true },
    }),
  ]);
  const commitmentByProduct = new Map(
    commitments.map((item) => [item.productId, {
      principalUsd: item._sum.principalUsd ?? money(0),
      enrollmentCount: item._count._all,
    }]),
  );
  return {
    products: products.map((product) => {
      const commitment = commitmentByProduct.get(product.id);
      return {
        ...productView(product, commitment?.principalUsd ?? money(0)),
        openEnrollmentCount: commitment?.enrollmentCount ?? 0,
      };
    }),
  };
}

function etfHoldingMark(enrollment: {
  principalUsd: Prisma.Decimal;
  units: Prisma.Decimal;
  product: { code: string; currentPriceUsd: Prisma.Decimal };
}) {
  const marketValueUsd = calculateEtfPositionValue(enrollment.units, enrollment.product.currentPriceUsd);
  return {
    marketValueUsd,
    unrealizedPnlUsd: money(marketValueUsd.sub(enrollment.principalUsd)),
  };
}

export async function getAdminEtfHoldings({
  query,
  cursor,
  limit,
}: {
  query?: string;
  cursor?: string;
  limit: number;
}) {
  const searchTerms = query?.split(/\s+/).filter(Boolean).slice(0, 5) ?? [];
  const activeEnrollment: Prisma.EtfEnrollmentWhereInput = { status: "OPEN" };
  const where: Prisma.UserWhereInput = {
    etfEnrollments: { some: activeEnrollment },
    ...(searchTerms.length
      ? {
          AND: searchTerms.map((term) => ({
            OR: [
              { id: { contains: term, mode: "insensitive" as const } },
              { name: { contains: term, mode: "insensitive" as const } },
              { email: { contains: term, mode: "insensitive" as const } },
              { accountNo: { contains: term } },
              {
                etfEnrollments: {
                  some: {
                    ...activeEnrollment,
                    product: {
                      is: {
                        OR: [
                          { code: { contains: term, mode: "insensitive" as const } },
                          { name: { contains: term, mode: "insensitive" as const } },
                        ],
                      },
                    },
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
        etfEnrollments: {
          where: activeEnrollment,
          include: { product: true },
          orderBy: [{ openedAt: "desc" }, { id: "desc" }],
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
      const holdings = account.etfEnrollments.map((enrollment) => {
        const mark = etfHoldingMark(enrollment);
        return {
          productCode: enrollment.product.code,
          productName: enrollment.product.name,
          principalUsd: enrollment.principalUsd,
          marketValueUsd: mark.marketValueUsd,
          unrealizedPnlUsd: mark.unrealizedPnlUsd,
        };
      });
      const sum = (values: Prisma.Decimal[]) => values.reduce((total, value) => total.add(value), money(0));
      return {
        user: {
          id: account.id,
          name: account.name,
          email: account.email,
          accountNo: account.accountNo,
        },
        holdingCount: holdings.length,
        productCodes: Array.from(new Set(holdings.map((holding) => holding.productCode))),
        productNames: Array.from(new Set(holdings.map((holding) => holding.productName))),
        principalUsd: sum(holdings.map((holding) => holding.principalUsd)).toFixed(8),
        marketValueUsd: sum(holdings.map((holding) => holding.marketValueUsd)).toFixed(8),
        unrealizedPnlUsd: sum(holdings.map((holding) => holding.unrealizedPnlUsd)).toFixed(8),
      };
    }),
    totalAccounts: total,
    nextCursor: hasMore ? accounts.at(-1)?.id ?? null : null,
  };
}

export async function getAdminEtfHoldingsForUser(userId: string) {
  const enrollments = await prisma.etfEnrollment.findMany({
    where: { userId, status: "OPEN" },
    include: { product: true },
    orderBy: [{ openedAt: "desc" }, { id: "desc" }],
  });
  const holdings = enrollments.map((enrollment) => {
    const mark = etfHoldingMark(enrollment);
    return {
      id: enrollment.id,
      product: { code: enrollment.product.code, name: enrollment.product.name },
      principalUsd: enrollment.principalUsd.toFixed(8),
      units: enrollment.units.toFixed(24),
      entryPriceUsd: enrollment.entryPriceUsd.toFixed(8),
      currentPriceUsd: enrollment.product.currentPriceUsd.toFixed(8),
      marketValueUsd: mark.marketValueUsd.toFixed(8),
      unrealizedPnlUsd: mark.unrealizedPnlUsd.toFixed(8),
      profitPaidUsd: enrollment.profitPaidUsd.toFixed(8),
      openedAt: enrollment.openedAt.toISOString(),
      unlocksAt: new Date(enrollment.openedAt.getTime() + enrollment.lockPeriodDays * ETF_DAY_MS).toISOString(),
    };
  });
  return { holdings };
}

export async function createEtfProduct(actorId: string, input: EtfProductInput) {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,15}$/.test(code)) {
    return invalid("Product code must be 2–16 letters, numbers, or hyphens.");
  }
  const data = normalizeProductInput(input);
  return withSerializableRetry(async (tx) => {
    const now = new Date();
    const product = await tx.etfProduct.create({
      data: {
        code,
        ...data,
        currentPriceUsd: data.startingPriceUsd,
        dailyRatePercent: data.dailyPriceGrowthPercent,
        nextPriceAt: new Date(now.getTime() + ETF_DAY_MS),
        createdAt: now,
      },
    });
    await tx.etfPriceSnapshot.create({
      data: {
        productId: product.id,
        priceUsd: product.startingPriceUsd,
        dailyGrowthPercent: 0,
        effectiveAt: now,
      },
    });
    await appendAuditEvent(tx, {
      actorId,
      domain: "CONFIGURATION",
      action: "ETF_PRODUCT_CREATED",
      entityType: "EtfProduct",
      entityId: product.id,
      metadata: {
        code,
        available: product.available,
        startingPriceUsd: product.startingPriceUsd.toFixed(8),
        dailyPriceGrowthPercent: product.dailyPriceGrowthPercent.toFixed(8),
        capacityUsd: product.capacityUsd?.toFixed(8) ?? null,
      },
    });
    return product;
  }, { operation: "create ETF product" });
}

export async function updateEtfProduct(
  actorId: string,
  productId: string,
  input: EtfProductUpdateInput,
) {
  const data = normalizeProductInput(input);
  return withSerializableRetry(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etf-product:${productId}`}))`;
    const previous = await tx.etfProduct.findUnique({ where: { id: productId } });
    if (!previous) throw new EtfInvestmentError("ETF product not found.", 404, "ETF_NOT_FOUND");
    const product = await tx.etfProduct.update({ where: { id: productId }, data });
    await appendAuditEvent(tx, {
      actorId,
      domain: "CONFIGURATION",
      action: "ETF_PRODUCT_UPDATED",
      entityType: "EtfProduct",
      entityId: product.id,
      metadata: {
        previous: {
          available: previous.available,
          dailyPriceGrowthPercent: previous.dailyPriceGrowthPercent.toFixed(8),
          lockPeriodDays: previous.lockPeriodDays,
        },
        current: {
          available: product.available,
          dailyPriceGrowthPercent: product.dailyPriceGrowthPercent.toFixed(8),
          lockPeriodDays: product.lockPeriodDays,
        },
      },
    });
    return product;
  }, { operation: "update ETF product" });
}

function enrollmentFingerprint(productId: string, principalUsd: Prisma.Decimal, source: "USER" | "ADMIN") {
  return createHash("sha256")
    .update(`${productId}:${principalUsd.toFixed(8)}:${source}`)
    .digest("hex");
}

async function openEtfEnrollment(input: {
  actorId: string;
  userId: string;
  productId: string;
  principalUsd: string;
  idempotencyKey: string;
  source: "USER" | "ADMIN";
}) {
  const principalUsd = parsePositiveUsd(input.principalUsd, "Investment amount");
  const key = input.idempotencyKey.trim();
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) {
    throw new EtfInvestmentError("A valid idempotency key is required.", 400, "INVALID_IDEMPOTENCY_KEY");
  }
  const fingerprint = enrollmentFingerprint(input.productId, principalUsd, input.source);

  return userMutationMutex.runExclusive(input.userId, () =>
    withSerializableRetry(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etf-user:${input.userId}:USD`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etf-product:${input.productId}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etf-enrollment:${input.userId}:${key}`}))`;
      const existing = await tx.etfEnrollment.findUnique({
        where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: key } },
        include: { product: true },
      });
      if (existing) {
        if (existing.requestFingerprint !== fingerprint) {
          throw new EtfInvestmentError("Idempotency key is already in use for another ETF enrollment.", 409, "IDEMPOTENCY_CONFLICT");
        }
        const balances = await userLedgerBalances(tx, input.userId, "USD");
        return { enrollment: existing, availableUsd: balances.available.toFixed(8), replayed: true };
      }

      const blocked = await isUserBlocked(input.userId, "TRADE");
      if (blocked) {
        throw new EtfInvestmentError("ETF enrollment is blocked while an account discrepancy is under reconciliation review.", 403, "ACCOUNT_BLOCKED");
      }
      const settings = await resolveUserSettings(input.userId);
      if (!settings.trading.enabled) {
        throw new EtfInvestmentError("Investments are currently disabled for this account.", 403, "TRADING_DISABLED");
      }
      const product = await tx.etfProduct.findUnique({ where: { id: input.productId } });
      if (!product || !product.available) {
        throw new EtfInvestmentError("This ETF is not currently available for enrollment.", 409, "ETF_UNAVAILABLE");
      }
      if (
        principalUsd.lessThan(product.minInvestmentUsd) ||
        principalUsd.greaterThan(product.maxInvestmentUsd)
      ) {
        throw new EtfInvestmentError(
          `Investment amount must be between USD ${product.minInvestmentUsd.toFixed(2)} and USD ${product.maxInvestmentUsd.toFixed(2)}.`,
          400,
          "INVESTMENT_AMOUNT_OUT_OF_RANGE",
        );
      }
      const balances = await userLedgerBalances(tx, input.userId, "USD");
      if (balances.available.lessThan(principalUsd)) {
        throw new EtfInvestmentError("Available USD balance is insufficient for this investment.", 409, "INSUFFICIENT_FUNDS");
      }
      if (product.capacityUsd) {
        const current = await tx.etfEnrollment.aggregate({
          where: { productId: product.id, status: "OPEN" },
          _sum: { principalUsd: true },
        });
        const committed = current._sum.principalUsd ?? money(0);
        if (committed.add(principalUsd).greaterThan(product.capacityUsd)) {
          throw new EtfInvestmentError("This ETF does not have enough remaining capacity for the requested amount.", 409, "ETF_CAPACITY_REACHED");
        }
      }

      const openedAt = new Date();
      const units = principalUsd.div(product.currentPriceUsd).toDecimalPlaces(24, Prisma.Decimal.ROUND_HALF_EVEN);
      if (!units.greaterThan(0)) {
        throw new EtfInvestmentError("Investment amount is too small to purchase ETF units at the current price.", 400, "INVESTMENT_TOO_SMALL");
      }
      const enrollment = await tx.etfEnrollment.create({
        data: {
          productId: product.id,
          userId: input.userId,
          principalUsd,
          units,
          entryPriceUsd: product.currentPriceUsd,
          dailyRatePercent: product.dailyPriceGrowthPercent,
          lockPeriodDays: product.lockPeriodDays,
          source: input.source,
          enrolledById: input.actorId,
          openedAt,
          nextAccrualAt: new Date(openedAt.getTime() + ETF_DAY_MS),
          idempotencyKey: key,
          requestFingerprint: fingerprint,
        },
      });
      const investedAccount = await ensureEtfInvestedAccount(tx, input.userId);
      await postLedgerTransaction(tx, {
        reference: `ETF_INVESTMENT:${enrollment.id}`,
        kind: "ETF_INVESTMENT",
        description: `${product.code} ETF investment`,
        createdBy: input.actorId,
        userId: input.userId,
        sourceType: "EtfEnrollment",
        sourceId: enrollment.id,
        metadata: {
          productCode: product.code,
          principalUsd: principalUsd.toFixed(8),
          units: units.toFixed(24),
          entryPriceUsd: product.currentPriceUsd.toFixed(8),
          dailyPriceGrowthPercent: product.dailyPriceGrowthPercent.toFixed(8),
          source: input.source,
        },
        lines: [
          { accountId: balances.accounts.available.id, direction: "DEBIT", amount: principalUsd, asset: "USD" },
          { accountId: investedAccount.id, direction: "CREDIT", amount: principalUsd, asset: "USD" },
        ],
      });
      await tx.transaction.create({
        data: {
          userId: input.userId,
          type: "ETF_INVESTMENT",
          status: "COMPLETED",
          amount: principalUsd.negated(),
          asset: "USD",
          description: `Invested in ${product.code} · ${product.name}`,
          reference: `ETF-INVESTMENT:${enrollment.id}`,
        },
      });
      await appendAuditEvent(tx, {
        actorId: input.actorId,
        domain: "LEDGER",
        action: "ETF_ENROLLMENT_OPENED",
        entityType: "EtfEnrollment",
        entityId: enrollment.id,
        requestId: key,
        metadata: {
          userId: input.userId,
          productId: product.id,
          productCode: product.code,
          principalUsd: principalUsd.toFixed(8),
          units: units.toFixed(24),
          entryPriceUsd: product.currentPriceUsd.toFixed(8),
          source: input.source,
        },
      });
      const projection = await refreshLedgerProjections(tx, input.userId, "USD");
      const result = await tx.etfEnrollment.findUniqueOrThrow({
        where: { id: enrollment.id },
        include: { product: true },
      });
      return {
        enrollment: result,
        availableUsd: projection.balances.available.toFixed(8),
        replayed: false,
      };
    }, { operation: `open ETF enrollment for ${input.userId}` }),
  );
}

export function enterEtf(input: {
  userId: string;
  productId: string;
  principalUsd: string;
  idempotencyKey: string;
}) {
  return openEtfEnrollment({ ...input, actorId: input.userId, source: "USER" });
}

export function adminEnrollUserInEtf(input: {
  actorId: string;
  userId: string;
  productId: string;
  principalUsd: string;
  idempotencyKey: string;
}) {
  return openEtfEnrollment({ ...input, source: "ADMIN" });
}

async function ensureEtfInvestedAccount(tx: Prisma.TransactionClient, userId: string) {
  const balances = await userLedgerBalances(tx, userId, "USD");
  return balances.accounts.etfInvested;
}

export async function runEtfDailyPriceUpdatePass(now = new Date()) {
  const due = await prisma.etfProduct.findMany({
    where: { nextPriceAt: { lte: now } },
    orderBy: [{ nextPriceAt: "asc" }, { id: "asc" }],
    take: 100,
    select: { id: true },
  });
  const updatedProductIds: string[] = [];
  let failureCount = 0;
  for (const product of due) {
    try {
      const updatedProductId = await withSerializableRetry(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etf-product:${product.id}`}))`;
        const current = await tx.etfProduct.findUnique({ where: { id: product.id } });
        if (!current || dueEtfPriceDays(current.nextPriceAt, now) === 0) return null;
        const updated = await applyDueEtfPriceUpdates(tx, current, now);
        return updated.id;
      }, { operation: `update ETF price ${product.id}`, timeoutMs: 30_000 });
      if (updatedProductId) updatedProductIds.push(updatedProductId);
    } catch (error) {
      failureCount += 1;
      console.error(`ETF daily price update failed for product ${product.id}:`, error);
    }
  }

  const affectedUsers = updatedProductIds.length
    ? await prisma.etfEnrollment.findMany({
        where: { status: "OPEN", productId: { in: updatedProductIds } },
        select: { userId: true },
        distinct: ["userId"],
      })
    : [];
  const userIds: string[] = [];
  for (const { userId } of affectedUsers) {
    try {
      await withSerializableRetry(
        (tx) => refreshLedgerProjections(tx, userId, "USD"),
        { operation: `ETF price equity projection for ${userId}`, timeoutMs: 30_000 },
      );
      userIds.push(userId);
    } catch (error) {
      failureCount += 1;
      console.error(`ETF price equity projection failed for user ${userId}:`, error);
    }
  }
  return {
    updatedProductCount: updatedProductIds.length,
    failureCount,
    userIds,
  };
}

export async function closeEtfEnrollment(input: {
  userId: string;
  enrollmentId: string;
  idempotencyKey: string;
}) {
  const key = input.idempotencyKey.trim();
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) {
    throw new EtfInvestmentError("A valid idempotency key is required.", 400, "INVALID_IDEMPOTENCY_KEY");
  }
  const fingerprint = createHash("sha256").update(`CLOSE:${input.enrollmentId}`).digest("hex");

  return userMutationMutex.runExclusive(input.userId, () =>
    withSerializableRetry(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etf-enrollment:${input.enrollmentId}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etf-user:${input.userId}:USD`}))`;
      const enrollment = await tx.etfEnrollment.findFirst({
        where: { id: input.enrollmentId, userId: input.userId },
        include: { product: true },
      });
      if (!enrollment) throw new EtfInvestmentError("ETF enrollment not found.", 404, "ENROLLMENT_NOT_FOUND");
      if (enrollment.status === "CLOSED") {
        if (enrollment.closeIdempotencyKey === key && enrollment.closeFingerprint === fingerprint) {
          const balances = await userLedgerBalances(tx, input.userId, "USD");
          return {
            enrollment: enrollmentView(enrollment),
            availableUsd: balances.available.toFixed(8),
            replayed: true,
          };
        }
        throw new EtfInvestmentError("This ETF enrollment is already closed.", 409, "ENROLLMENT_CLOSED");
      }
      const closeKeyOwner = await tx.etfEnrollment.findUnique({
        where: { userId_closeIdempotencyKey: { userId: input.userId, closeIdempotencyKey: key } },
        select: { id: true },
      });
      if (closeKeyOwner && closeKeyOwner.id !== enrollment.id) {
        throw new EtfInvestmentError("Idempotency key has already been used to close another ETF enrollment.", 409, "IDEMPOTENCY_CONFLICT");
      }

      const now = new Date();
      const unlocksAt = new Date(enrollment.openedAt.getTime() + enrollment.lockPeriodDays * ETF_DAY_MS);
      if (now < unlocksAt) {
        throw new EtfInvestmentError(`This investment can be closed after ${unlocksAt.toISOString()}.`, 409, "ETF_LOCKED");
      }
      const currentValueUsd = calculateEtfPositionValue(enrollment.units, enrollment.product.currentPriceUsd);
      const priceProfitUsd = money(currentValueUsd.sub(enrollment.principalUsd));
      if (priceProfitUsd.isNegative()) {
        throw new EtfInvestmentError("ETF market value is below the invested principal and cannot be settled automatically.", 409, "ETF_MARKET_VALUE_INVALID");
      }
      const balances = await userLedgerBalances(tx, input.userId, "USD");
      const investedBalance = await ledgerAccountBalance(tx, balances.accounts.etfInvested.id);
      if (investedBalance.lessThan(enrollment.principalUsd)) {
        throw new EtfInvestmentError("ETF principal does not reconcile with the investment ledger.", 409, "ETF_LEDGER_MISMATCH");
      }
      await postLedgerTransaction(tx, {
        reference: `ETF_CLOSE:${enrollment.id}`,
        kind: "ETF_CLOSE",
        description: `${enrollment.product.code} ETF principal returned`,
        createdBy: input.userId,
        userId: input.userId,
        sourceType: "EtfEnrollment",
        sourceId: enrollment.id,
        metadata: {
          productCode: enrollment.product.code,
          principalUsd: enrollment.principalUsd.toFixed(8),
          closePriceUsd: enrollment.product.currentPriceUsd.toFixed(8),
          units: enrollment.units.toFixed(24),
          closeValueUsd: currentValueUsd.toFixed(8),
          priceProfitUsd: priceProfitUsd.toFixed(8),
        },
        lines: [
          { accountId: balances.accounts.etfInvested.id, direction: "DEBIT", amount: enrollment.principalUsd, asset: "USD" },
          { accountId: balances.accounts.available.id, direction: "CREDIT", amount: enrollment.principalUsd, asset: "USD" },
        ],
      });
      if (priceProfitUsd.greaterThan(0)) {
        const expense = await ensureSystemAccount(tx, "ETF_PROFIT_EXPENSE", "USD");
        await postLedgerTransaction(tx, {
          reference: `ETF_PROFIT:${enrollment.id}:close`,
          kind: "ETF_PROFIT",
          description: `${enrollment.product.code} ETF price appreciation`,
          createdBy: input.userId,
          userId: input.userId,
          sourceType: "EtfEnrollment",
          sourceId: enrollment.id,
          metadata: {
            productCode: enrollment.product.code,
            entryPriceUsd: enrollment.entryPriceUsd.toFixed(8),
            closePriceUsd: enrollment.product.currentPriceUsd.toFixed(8),
            units: enrollment.units.toFixed(24),
            priceProfitUsd: priceProfitUsd.toFixed(8),
          },
          lines: [
            { accountId: expense.id, direction: "DEBIT", amount: priceProfitUsd, asset: "USD" },
            { accountId: balances.accounts.available.id, direction: "CREDIT", amount: priceProfitUsd, asset: "USD" },
          ],
        });
        await tx.transaction.create({
          data: {
            userId: input.userId,
            type: "ETF_PROFIT",
            status: "COMPLETED",
            amount: priceProfitUsd,
            asset: "USD",
            description: `${enrollment.product.code} ETF price appreciation`,
            reference: `ETF-PROFIT:${enrollment.id}:close`,
          },
        });
      }
      await tx.transaction.create({
        data: {
          userId: input.userId,
          type: "ETF_CLOSE",
          status: "COMPLETED",
          amount: enrollment.principalUsd,
          asset: "USD",
          description: `Returned principal from ${enrollment.product.code} · ${enrollment.product.name}`,
          reference: `ETF-CLOSE:${enrollment.id}`,
        },
      });
      const closed = await tx.etfEnrollment.update({
        where: { id: enrollment.id },
        data: {
          status: "CLOSED",
          closedAt: now,
          closedById: input.userId,
          closeIdempotencyKey: key,
          closeFingerprint: fingerprint,
          closePriceUsd: enrollment.product.currentPriceUsd,
          closeValueUsd: currentValueUsd,
          profitPaidUsd: money(enrollment.profitPaidUsd.add(priceProfitUsd)),
        },
        include: { product: true },
      });
      await appendAuditEvent(tx, {
        actorId: input.userId,
        domain: "LEDGER",
        action: "ETF_ENROLLMENT_CLOSED",
        entityType: "EtfEnrollment",
        entityId: enrollment.id,
        requestId: key,
        metadata: {
          productCode: enrollment.product.code,
          principalUsd: enrollment.principalUsd.toFixed(8),
          closePriceUsd: enrollment.product.currentPriceUsd.toFixed(8),
          closeValueUsd: currentValueUsd.toFixed(8),
          priceProfitUsd: priceProfitUsd.toFixed(8),
          profitPaidUsd: money(enrollment.profitPaidUsd.add(priceProfitUsd)).toFixed(8),
        },
      });
      const projection = await refreshLedgerProjections(tx, input.userId, "USD");
      return {
        enrollment: enrollmentView(closed),
        availableUsd: projection.balances.available.toFixed(8),
        replayed: false,
      };
    }, { operation: `close ETF enrollment ${input.enrollmentId}` }),
  );
}

