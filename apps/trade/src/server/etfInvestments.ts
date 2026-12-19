import { createHash } from "node:crypto";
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
import { calculateEtfDailyProfit, dueEtfAccrualDays, ETF_DAY_MS } from "./etfMath";

const { Decimal } = Prisma;
const MAX_USD_AMOUNT = new Decimal("1000000000");
const MIN_DAILY_RATE_PERCENT = new Decimal("0.0001");
const MAX_DAILY_RATE_PERCENT = new Decimal("100");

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
  dailyRatePercent: string;
  lockPeriodDays: number;
}

export type EtfProductUpdateInput = Omit<EtfProductInput, "code">;

type EnrollmentWithProduct = Prisma.EtfEnrollmentGetPayload<{
  include: { product: true };
}>;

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

function parseRate(value: string): Prisma.Decimal {
  let rate: Prisma.Decimal;
  try {
    rate = new Decimal(value);
  } catch {
    return invalid("Daily profit rate must be a valid percentage.");
  }
  if (
    !rate.isFinite() ||
    rate.lessThan(MIN_DAILY_RATE_PERCENT) ||
    rate.greaterThan(MAX_DAILY_RATE_PERCENT) ||
    rate.decimalPlaces() > 8
  ) {
    return invalid("Daily profit rate must be between 0.0001% and 100%, with at most 8 decimal places.");
  }
  return rate;
}

function normalizeProductInput(input: EtfProductInput | EtfProductUpdateInput) {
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

  return {
    name,
    description,
    available: input.available,
    minInvestmentUsd,
    maxInvestmentUsd,
    capacityUsd,
    dailyRatePercent: parseRate(input.dailyRatePercent),
    lockPeriodDays: input.lockPeriodDays,
  };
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
    dailyRatePercent: product.dailyRatePercent.toFixed(8),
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
  return {
    id: enrollment.id,
    product: {
      id: enrollment.product.id,
      code: enrollment.product.code,
      name: enrollment.product.name,
    },
    principalUsd: enrollment.principalUsd.toFixed(8),
    dailyRatePercent: enrollment.dailyRatePercent.toFixed(8),
    lockPeriodDays: enrollment.lockPeriodDays,
    source: enrollment.source,
    status: enrollment.status,
    openedAt: enrollment.openedAt.toISOString(),
    unlocksAt: unlocksAt.toISOString(),
    nextAccrualAt: enrollment.nextAccrualAt.toISOString(),
    accruedDays: enrollment.accruedDays,
    profitPaidUsd: enrollment.profitPaidUsd.toFixed(8),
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

export async function createEtfProduct(actorId: string, input: EtfProductInput) {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,15}$/.test(code)) {
    return invalid("Product code must be 2–16 letters, numbers, or hyphens.");
  }
  const data = normalizeProductInput(input);
  return withSerializableRetry(async (tx) => {
    const product = await tx.etfProduct.create({ data: { code, ...data } });
    await appendAuditEvent(tx, {
      actorId,
      domain: "CONFIGURATION",
      action: "ETF_PRODUCT_CREATED",
      entityType: "EtfProduct",
      entityId: product.id,
      metadata: {
        code,
        available: product.available,
        dailyRatePercent: product.dailyRatePercent.toFixed(8),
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
          dailyRatePercent: previous.dailyRatePercent.toFixed(8),
          lockPeriodDays: previous.lockPeriodDays,
        },
        current: {
          available: product.available,
          dailyRatePercent: product.dailyRatePercent.toFixed(8),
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
      const enrollment = await tx.etfEnrollment.create({
        data: {
          productId: product.id,
          userId: input.userId,
          principalUsd,
          dailyRatePercent: product.dailyRatePercent,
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
          dailyRatePercent: product.dailyRatePercent.toFixed(8),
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

async function accrueDueProfit(
  tx: Prisma.TransactionClient,
  enrollment: EnrollmentWithProduct,
  now: Date,
  actorId: string | null,
) {
  const daysDue = dueEtfAccrualDays(enrollment.nextAccrualAt, now);
  if (daysDue === 0) return { daysDue, profitUsd: money(0), nextAccrualAt: enrollment.nextAccrualAt };

  const dailyProfit = calculateEtfDailyProfit(enrollment.principalUsd, enrollment.dailyRatePercent);
  const profitUsd = money(dailyProfit.mul(daysDue));
  const firstAccrualAt = enrollment.nextAccrualAt;
  const lastAccrualAt = new Date(firstAccrualAt.getTime() + (daysDue - 1) * ETF_DAY_MS);
  const nextAccrualAt = new Date(firstAccrualAt.getTime() + daysDue * ETF_DAY_MS);

  if (profitUsd.greaterThan(0)) {
    const balances = await userLedgerBalances(tx, enrollment.userId, "USD");
    const expense = await ensureSystemAccount(tx, "ETF_PROFIT_EXPENSE", "USD");
    const periodKey = `${firstAccrualAt.getTime()}:${daysDue}`;
    await postLedgerTransaction(tx, {
      reference: `ETF_PROFIT:${enrollment.id}:${periodKey}`,
      kind: "ETF_PROFIT",
      description: `${enrollment.product.code} ETF daily profit`,
      createdBy: actorId,
      userId: enrollment.userId,
      sourceType: "EtfEnrollment",
      sourceId: enrollment.id,
      effectiveAt: lastAccrualAt,
      metadata: {
        productCode: enrollment.product.code,
        principalUsd: enrollment.principalUsd.toFixed(8),
        dailyRatePercent: enrollment.dailyRatePercent.toFixed(8),
        days: daysDue,
        profitUsd: profitUsd.toFixed(8),
        periodStart: firstAccrualAt.toISOString(),
        periodEnd: lastAccrualAt.toISOString(),
      },
      lines: [
        { accountId: expense.id, direction: "DEBIT", amount: profitUsd, asset: "USD" },
        { accountId: balances.accounts.available.id, direction: "CREDIT", amount: profitUsd, asset: "USD" },
      ],
    });
    await tx.transaction.create({
      data: {
        userId: enrollment.userId,
        type: "ETF_PROFIT",
        status: "COMPLETED",
        amount: profitUsd,
        asset: "USD",
        description: `${enrollment.product.code} daily ETF profit · ${daysDue} day${daysDue === 1 ? "" : "s"}`,
        reference: `ETF-PROFIT:${enrollment.id}:${periodKey}`,
      },
    });
    await appendAuditEvent(tx, {
      actorId,
      domain: "LEDGER",
      action: "ETF_DAILY_PROFIT_CREDITED",
      entityType: "EtfEnrollment",
      entityId: enrollment.id,
      metadata: {
        userId: enrollment.userId,
        productCode: enrollment.product.code,
        days: daysDue,
        profitUsd: profitUsd.toFixed(8),
        periodStart: firstAccrualAt.toISOString(),
        periodEnd: lastAccrualAt.toISOString(),
      },
    });
  }

  await tx.etfEnrollment.update({
    where: { id: enrollment.id },
    data: {
      accruedDays: { increment: daysDue },
      profitPaidUsd: money(enrollment.profitPaidUsd.add(profitUsd)),
      nextAccrualAt,
    },
  });
  return { daysDue, profitUsd, nextAccrualAt };
}

export async function accrueEtfEnrollment(enrollmentId: string, now = new Date()) {
  return withSerializableRetry(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`etf-enrollment:${enrollmentId}`}))`;
    const enrollment = await tx.etfEnrollment.findUnique({
      where: { id: enrollmentId },
      include: { product: true },
    });
    if (!enrollment || enrollment.status !== "OPEN") return null;
    const accrual = await accrueDueProfit(tx, enrollment, now, null);
    if (accrual.daysDue === 0) return null;
    await refreshLedgerProjections(tx, enrollment.userId, "USD");
    return { userId: enrollment.userId, profitUsd: accrual.profitUsd.toFixed(8) };
  }, { operation: `accrue ETF enrollment ${enrollmentId}`, timeoutMs: 30_000 });
}

export async function runEtfProfitAccrualPass(now = new Date()) {
  const due = await prisma.etfEnrollment.findMany({
    where: { status: "OPEN", nextAccrualAt: { lte: now } },
    orderBy: [{ nextAccrualAt: "asc" }, { id: "asc" }],
    take: 100,
    select: { id: true },
  });
  const userIds = new Set<string>();
  let processedEnrollmentCount = 0;
  let failureCount = 0;
  for (const enrollment of due) {
    try {
      const result = await accrueEtfEnrollment(enrollment.id, now);
      if (result) {
        processedEnrollmentCount += 1;
        userIds.add(result.userId);
      }
    } catch (error) {
      failureCount += 1;
      console.error(`ETF profit accrual failed for enrollment ${enrollment.id}:`, error);
    }
  }
  return { processedEnrollmentCount, failureCount, userIds: Array.from(userIds) };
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
      const accrual = await accrueDueProfit(tx, enrollment, now, input.userId);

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
          profitPaidUsd: money(enrollment.profitPaidUsd.add(accrual.profitUsd)).toFixed(8),
        },
        lines: [
          { accountId: balances.accounts.etfInvested.id, direction: "DEBIT", amount: enrollment.principalUsd, asset: "USD" },
          { accountId: balances.accounts.available.id, direction: "CREDIT", amount: enrollment.principalUsd, asset: "USD" },
        ],
      });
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
          profitPaidUsd: money(enrollment.profitPaidUsd.add(accrual.profitUsd)).toFixed(8),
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

