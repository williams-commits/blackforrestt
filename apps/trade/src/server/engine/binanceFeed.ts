import WebSocket from "ws";

export type BinancePriceCallback = (
  symbol: string,
  price: number,
  timestamp: number,
) => void;

const BINANCE_WS_URL = "wss://stream.binance.com:9443/ws";
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export class BinanceFeed {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private stopped = true;
  private symbols: string[] = [];
  private externalByInternal = new Map<string, string>();
  private internalByExternal = new Map<string, string>();

  constructor(private readonly onPrice: BinancePriceCallback) {}

  start(symbols: readonly string[], mappings: ReadonlyMap<string, string>): void {
    this.externalByInternal = new Map(mappings);
    this.internalByExternal = new Map([...mappings].map(([symbol, external]) => [external.toLowerCase(), symbol]));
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
    const ws = new WebSocket(BINANCE_WS_URL);
    this.ws = ws;
    ws.on("open", () => {
      if (this.stopped || this.ws !== ws) return;
      ws.send(JSON.stringify({
        method: "SUBSCRIBE",
        params: this.symbols.map((symbol) =>
          `${this.externalByInternal.get(symbol)!.toLowerCase()}@bookTicker`,
        ),
        id: 1,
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
    if (message.e !== "bookTicker" || typeof message.s !== "string") return;
    const symbol = this.internalByExternal.get(message.s.toLowerCase());
    const bid = typeof message.b === "string" ? Number(message.b) : Number.NaN;
    const ask = typeof message.a === "string" ? Number(message.a) : Number.NaN;
    const timestamp = typeof message.E === "number" ? message.E : Number.NaN;
    if (
      !symbol ||
      !Number.isFinite(bid) ||
      bid <= 0 ||
      !Number.isFinite(ask) ||
      ask <= 0 ||
      !Number.isFinite(timestamp) ||
      timestamp <= 0
    ) return;
    this.onPrice(symbol, (bid + ask) / 2, timestamp);
  }
}

let binanceFeed: BinanceFeed | null = null;

export function getBinanceFeed(onPrice: BinancePriceCallback): BinanceFeed {
  if (!binanceFeed) binanceFeed = new BinanceFeed(onPrice);
  return binanceFeed;
}
