import WebSocket from "ws";

export type KrakenPriceCallback = (
  symbol: string,
  price: number,
  timestamp: number,
) => void;

const KRAKEN_WS_URL = "wss://ws.kraken.com/v2";
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

const KRAKEN_SYMBOL_MAP: Record<string, string> = {
  BTCUSD: "BTC/USD",
  ETHUSD: "ETH/USD",
  SOLUSD: "SOL/USD",
  XRPUSD: "XRP/USD",
  ADAUSD: "ADA/USD",
  DOGEUSD: "DOGE/USD",
  LINKUSD: "LINK/USD",
  AVAXUSD: "AVAX/USD",
  LTCUSD: "LTC/USD",
  BCHUSD: "BCH/USD",
  DOTUSD: "DOT/USD",
  UNIUSD: "UNI/USD",
  ATOMUSD: "ATOM/USD",
  XLMUSD: "XLM/USD",
  ETCUSD: "ETC/USD",
  FILUSD: "FIL/USD",
  ICPUSD: "ICP/USD",
  NEARUSD: "NEAR/USD",
  AAVEUSD: "AAVE/USD",
};

export function krakenSymbolFor(symbol: string): string | null {
  return KRAKEN_SYMBOL_MAP[symbol.toUpperCase()] ?? null;
}

export class KrakenFeed {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private stopped = true;
  private symbols: string[] = [];
  private externalByInternal = new Map<string, string>();
  private internalByExternal = new Map<string, string>();

  constructor(private readonly onPrice: KrakenPriceCallback) {}

  start(symbols: readonly string[], mappings: ReadonlyMap<string, string>): void {
    this.externalByInternal = new Map(mappings);
    this.internalByExternal = new Map([...mappings].map(([symbol, external]) => [external, symbol]));
    const next = symbols
      .map((symbol) => symbol.toUpperCase())
      .filter((symbol) => this.externalByInternal.has(symbol))
      .filter((symbol, index, all) => all.indexOf(symbol) === index);
    const changed = next.length !== this.symbols.length ||
      next.some((symbol, index) => symbol !== this.symbols[index]);
    if (!changed && !this.stopped) return;
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.ws?.close();
    this.ws = null;
    this.symbols = next;
    if (next.length === 0) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.ws?.close();
    this.ws = null;
    this.symbols = [];
  }

  private connect(): void {
    if (this.stopped || this.symbols.length === 0) return;
    const ws = new WebSocket(KRAKEN_WS_URL);
    this.ws = ws;
    ws.on("open", () => {
      if (this.stopped || this.ws !== ws) return;
      ws.send(JSON.stringify({
        method: "subscribe",
        params: {
          channel: "ticker",
          symbol: this.symbols.map((symbol) => this.externalByInternal.get(symbol)!),
          event_trigger: "bbo",
          snapshot: true,
        },
      }));
    });
    ws.on("message", (data) => this.handleMessage(data.toString()));
    ws.on("error", () => {
      if (this.ws === ws) ws.close();
    });
    ws.on("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.stopped) this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectDelayMs = Math.min(RECONNECT_MAX_MS, this.reconnectDelayMs * 2);
      this.connect();
    }, this.reconnectDelayMs);
  }

  private handleMessage(raw: string): void {
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (!payload || typeof payload !== "object") return;
    const message = payload as Record<string, unknown>;
    if (message.channel !== "ticker" || !Array.isArray(message.data)) return;
    for (const entry of message.data) {
      if (!entry || typeof entry !== "object") continue;
      const data = entry as Record<string, unknown>;
      const krakenSymbol = typeof data.symbol === "string" ? data.symbol : null;
      const symbol = krakenSymbol ? this.internalByExternal.get(krakenSymbol) : null;
      const price = typeof data.last === "number" ? data.last : Number.NaN;
      const timestamp = typeof data.timestamp === "string" ? Date.parse(data.timestamp) : Number.NaN;
      if (!symbol || !Number.isFinite(price) || price <= 0 || !Number.isFinite(timestamp) || timestamp <= 0) continue;
      this.onPrice(symbol, price, timestamp);
    }
  }
}

let krakenFeed: KrakenFeed | null = null;

export function getKrakenFeed(onPrice: KrakenPriceCallback): KrakenFeed {
  if (!krakenFeed) krakenFeed = new KrakenFeed(onPrice);
  return krakenFeed;
}
