import WebSocket from "ws";

export type CoinbasePriceCallback = (
  symbol: string,
  price: number,
  timestamp: number,
) => void;

const COINBASE_WS_URL = "wss://ws-feed.exchange.coinbase.com";
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export class CoinbaseFeed {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private stopped = true;
  private symbols: string[] = [];
  private externalByInternal = new Map<string, string>();
  private internalByExternal = new Map<string, string>();

  constructor(private readonly onPrice: CoinbasePriceCallback) {}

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
    const ws = new WebSocket(COINBASE_WS_URL);
    this.ws = ws;
    ws.on("open", () => {
      if (this.stopped || this.ws !== ws) return;
      ws.send(JSON.stringify({
        type: "subscribe",
        product_ids: this.symbols.map((symbol) => this.externalByInternal.get(symbol)!),
        channels: ["ticker"],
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
    if (message.type !== "ticker" || typeof message.product_id !== "string") return;
    const symbol = this.internalByExternal.get(message.product_id);
    const bid = typeof message.best_bid === "string" ? Number(message.best_bid) : Number.NaN;
    const ask = typeof message.best_ask === "string" ? Number(message.best_ask) : Number.NaN;
    const last = typeof message.price === "string" ? Number(message.price) : Number.NaN;
    const timestamp = typeof message.time === "string" ? Date.parse(message.time) : Number.NaN;
    if (!symbol || !Number.isFinite(timestamp) || timestamp <= 0) return;
    const price = Number.isFinite(bid) && bid > 0 && Number.isFinite(ask) && ask > 0
      ? (bid + ask) / 2
      : last;
    if (!Number.isFinite(price) || price <= 0) return;
    this.onPrice(symbol, price, timestamp);
  }
}

let coinbaseFeed: CoinbaseFeed | null = null;

export function getCoinbaseFeed(onPrice: CoinbasePriceCallback): CoinbaseFeed {
  if (!coinbaseFeed) coinbaseFeed = new CoinbaseFeed(onPrice);
  return coinbaseFeed;
}
