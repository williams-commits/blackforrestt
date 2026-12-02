import type { PositionSide } from "./types";
import { STOP_OUT_LEVEL_PERCENT } from "./riskPolicy";

type ProtectionLevelType = "STOP_LOSS" | "TAKE_PROFIT";

interface CfdProtectionPnlInput {
  side: PositionSide;
  levelType: ProtectionLevelType;
  entryRate: number;
  targetRate: number;
  volume: number;
  contractSize: number | null;
  quoteToAccountRate: number | null;
  pipSize?: number | null;
  pipValue?: number | null;
  commission: number;
  accruedSwap?: number;
}

interface CrossAccountStopOutInput {
  side: PositionSide;
  currentRate: number;
  accountEquity: number;
  accountMargin: number;
  positionExposure: number;
}

interface NewCfdStopOutInput {
  side: PositionSide;
  currentRate: number;
  entryRate: number;
  accountEquity: number;
  accountMargin: number;
  volume: number;
  contractSize: number;
  quoteToAccountRate: number | null;
  commission: number;
  positionMargin: number;
}

export function estimateCrossAccountStopOutPrice({
  side,
  currentRate,
  accountEquity,
  accountMargin,
  positionExposure,
}: CrossAccountStopOutInput): number | null {
  if (
    ![currentRate, accountEquity, accountMargin, positionExposure].every(Number.isFinite) ||
    currentRate <= 0 ||
    accountMargin <= 0 ||
    positionExposure <= 0
  ) {
    return null;
  }

  const equityAboveStopOut = accountEquity - accountMargin * STOP_OUT_LEVEL_PERCENT / 100;
  if (equityAboveStopOut <= 0) return null;

  const adverseMove = equityAboveStopOut / positionExposure;
  const price = side === "BUY" ? currentRate - adverseMove : currentRate + adverseMove;
  return Number.isFinite(price) && price > 0 ? price : null;
}

export function estimateNewCfdStopOutPrice(input: NewCfdStopOutInput): number | null {
  const {
    side,
    currentRate,
    entryRate,
    accountEquity,
    accountMargin,
    volume,
    contractSize,
    quoteToAccountRate,
    commission,
    positionMargin,
  } = input;
  if (
    quoteToAccountRate == null ||
    ![
      currentRate,
      entryRate,
      accountEquity,
      accountMargin,
      volume,
      contractSize,
      quoteToAccountRate,
      commission,
      positionMargin,
    ].every(Number.isFinite) ||
    currentRate <= 0 ||
    entryRate <= 0 ||
    accountMargin < 0 ||
    volume <= 0 ||
    contractSize <= 0 ||
    quoteToAccountRate <= 0 ||
    commission < 0 ||
    positionMargin <= 0
  ) {
    return null;
  }

  const positionExposure = volume * contractSize * quoteToAccountRate;
  if (!Number.isFinite(positionExposure) || positionExposure <= 0) return null;

  const openingMove = side === "BUY" ? currentRate - entryRate : entryRate - currentRate;
  const equityAfterOpen = accountEquity + openingMove * positionExposure - commission;
  return estimateCrossAccountStopOutPrice({
    side,
    currentRate,
    accountEquity: equityAfterOpen,
    accountMargin: accountMargin + positionMargin,
    positionExposure,
  });
}

export function estimateCfdProtectionPnl({
  side,
  levelType,
  entryRate,
  targetRate,
  volume,
  contractSize,
  quoteToAccountRate,
  pipSize,
  pipValue,
  commission,
  accruedSwap = 0,
}: CfdProtectionPnlInput): number | null {
  if (
    ![entryRate, targetRate, volume, commission, accruedSwap].every(Number.isFinite) ||
    entryRate <= 0 ||
    targetRate <= 0 ||
    volume <= 0 ||
    commission < 0
  ) {
    return null;
  }

  let grossPnl: number;
  if (contractSize != null) {
    if (
      quoteToAccountRate == null ||
      ![contractSize, quoteToAccountRate].every(Number.isFinite) ||
      contractSize <= 0 ||
      quoteToAccountRate <= 0
    ) return null;
    grossPnl = (side === "BUY" ? targetRate - entryRate : entryRate - targetRate) *
      contractSize * volume * quoteToAccountRate;
  } else {
    if (
      pipSize == null ||
      pipValue == null ||
      ![pipSize, pipValue].every(Number.isFinite) ||
      pipSize <= 0 ||
      pipValue <= 0
    ) return null;
    grossPnl = ((side === "BUY" ? targetRate - entryRate : entryRate - targetRate) / pipSize) *
      pipValue * volume;
  }

  const signedPriceMovement = side === "BUY"
    ? targetRate - entryRate
    : entryRate - targetRate;
  if (levelType === "STOP_LOSS" ? signedPriceMovement >= 0 : signedPriceMovement <= 0) {
    return null;
  }

  const netPnl = grossPnl + accruedSwap - commission;
  return Number.isFinite(netPnl) ? netPnl : null;
}
