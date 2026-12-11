/** Client-side shared types for the forex broker UI. */

export type PositionType = "CFD" | "STRIKE";
export type PositionSide = "BUY" | "SELL";
export type PositionStatus = "OPEN" | "CLOSED";
export type CandleInterval = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Quote {
  symbol: string;
  bid: number;
  ask: number;
  mid: number;
  time: number;
  marketData: MarketDataRecord;
  open24h: number;
  high24h: number;
  low24h: number;
  changePct: number | null;
}

export type InstrumentCategory = "FOREX" | "COMMODITY" | "INDEX" | "CRYPTO" | "STOCK";

export type MarketDataStatus =
  | "FRESH"
  | "DELAYED"
  | "STALE"
  | "UNAVAILABLE"
  | "MARKET_CLOSED"
  | "UNKNOWN"
  | "SIMULATED";

export interface MarketDataRecord {
  symbol: string;
  current_price: number | null;
  bid: number | null;
  ask: number | null;
  change_pct: number | null;
  provider: string | null;
  provider_timestamp: number | null;
  fetched_at: number | null;
  cache_updated_at: number | null;
  last_successful_fetch: number | null;
  price_age_seconds: number | null;
  fetch_age_seconds: number | null;
  fresh_after_ms?: number;
  stale_after_ms?: number;
  market_closed_max_age_ms?: number;
  market_status: "OPEN" | "CLOSED" | "UNKNOWN";
  data_status: MarketDataStatus;
  is_stale: boolean;
  is_delayed: boolean;
  fallback_used: boolean;
}

export interface InstrumentView {
  symbol: string;
  name: string;
  category: InstrumentCategory;
  base: string;
  quote: string;
  digits: number;
  pipSize: number;
  pipValue: number;
  contractSize: number;
  marginPerLot: number;
  commissionPerLot: number;
  bid: number;
  ask: number;
  mid: number;
  changePct: number | null;
  marketData: MarketDataRecord;
}

export interface AccountMetricsView {
  accountNo: string | null;
  balance: number;
  credit: number;
  /** Ledger available — the pool the server reserves margin+commission from. */
  available: number;
  /** Latest USD market value of spot holdings, excluded from available/free margin. */
  spotMarketValueUsd: number;
  equity: number;
  margin: number;
  marginLevel: number | null;
  free: number;
  floatingPl: number;
}

export interface PositionView {
  id: string;
  symbol: string;
  type: PositionType;
  side: PositionSide;
  volume: number;
  openRate: number;
  strikeRate: number | null;
  currentRate: number;
  pips: number;
  stopLoss: number | null;
  takeProfit: number | null;
  swap: number;
  commission: number;
  tradingCommission: number;
  profit: number;
  adminPnlAdjustment: number;
  netProfit: number;
  status: PositionStatus;
  openedAt: number;
  openedTill: number | null;
  closedAt?: number | null;
  closeReason?: string | null;
}

export const TIMEFRAMES: CandleInterval[] = ["1m", "5m", "15m", "1h", "4h", "1d"];
