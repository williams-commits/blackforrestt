import WebSocket from "ws";

export type TwelveDataPriceCallback = (symbol: string, price: number, timestamp: number) => void;

const TWELVE_DATA_WS_URL = "wss://ws.twelvedata.com/v1/quotes/price";
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export class TwelveDataFeed {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private stopped = true;
  private symbols: string[] = [];
  private externalByInternal = new Map<string, string>();
  private internalByExternal = new Map<string, string>();

  constructor(private readonly onPrice: TwelveDataPriceCallback) {}

  start(symbols: readonly string[], mappings: ReadonlyMap<string, string>): void {
    const key = process.env.TWELVE_DATA_API_KEY?.trim();
    if (!key) return;
    this.externalByInternal = new Map(mappings);
    this.internalByExternal = new Map([...mappings].map(([symbol, external]) => [external, symbol]));
    const next = symbols.map((symbol) => symbol.toUpperCase()).filter((symbol) => this.externalByInternal.has(symbol));
    const changed = next.length !== this.symbols.length || next.some((symbol, index) => symbol !== this.symbols[index]);
    if (!changed && !this.stopped) return;
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.ws?.close();
    this.ws = null;
    this.symbols = next;
    if (next.length === 0) return;
    this.stopped = false;
    this.connect(key);
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.ws?.close();
    this.ws = null;
    this.symbols = [];
  }

  private connect(key: string): void {
    if (this.stopped || this.symbols.length === 0) return;
    const ws = new WebSocket(`${TWELVE_DATA_WS_URL}?apikey=${encodeURIComponent(key)}`);
    this.ws = ws;
    ws.on("open", () => {
      if (this.stopped || this.ws !== ws) return;
      ws.send(JSON.stringify({
        action: "subscribe",
        params: { symbols: this.symbols.map((symbol) => this.externalByInternal.get(symbol)!).join(",") },
      }));
    });
    ws.on("message", (data) => this.handleMessage(data.toString()));
    ws.on("error", () => {
      if (this.ws === ws) ws.close();
    });
    ws.on("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.stopped) this.scheduleReconnect(key);
    });
  }

  private scheduleReconnect(key: string): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectDelayMs = Math.min(RECONNECT_MAX_MS, this.reconnectDelayMs * 2);
      this.connect(key);
    }, this.reconnectDelayMs);
  }

  private handleMessage(raw: string): void {
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { return; }
    if (!payload || typeof payload !== "object") return;
    const message = payload as Record<string, unknown>;
    if (message.event !== "price" || typeof message.symbol !== "string") return;
    const symbol = this.internalByExternal.get(message.symbol);
    const price = typeof message.price === "number" ? message.price : Number(message.price);
    const rawTimestamp = typeof message.timestamp === "number" ? message.timestamp : Number(message.timestamp);
    const timestamp = rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1_000 : rawTimestamp;
    if (!symbol || !Number.isFinite(price) || price <= 0 || !Number.isFinite(timestamp) || timestamp <= 0) return;
    this.onPrice(symbol, price, timestamp);
  }
}

let twelveDataFeed: TwelveDataFeed | null = null;

export function getTwelveDataFeed(onPrice: TwelveDataPriceCallback): TwelveDataFeed {
  if (!twelveDataFeed) twelveDataFeed = new TwelveDataFeed(onPrice);
  return twelveDataFeed;
}
