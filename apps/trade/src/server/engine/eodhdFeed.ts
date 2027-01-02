import WebSocket from "ws";

export type EodhdPriceCallback = (symbol: string, price: number, timestamp: number) => void;

const EODHD_WS_BASE = "wss://ws.eodhistoricaldata.com/ws";
const RECONNECT_MIN_MS = 1_000;

export class EodhdFeed {
  private sockets = new Map<string, WebSocket>();
  private reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stopped = true;
  private symbols: string[] = [];
  private externalByInternal = new Map<string, string>();
  private internalByExternal = new Map<string, string>();
  private endpointByInternal = new Map<string, string>();

  constructor(private readonly onPrice: EodhdPriceCallback) {}

  start(
    symbols: readonly string[],
    mappings: ReadonlyMap<string, string>,
    endpoints: ReadonlyMap<string, string>,
  ): void {
    const key = process.env.EODHD_API_KEY?.trim();
    if (!key) return;
    this.externalByInternal = new Map(mappings);
    this.internalByExternal = new Map([...mappings].map(([symbol, external]) => [external, symbol]));
    this.endpointByInternal = new Map(endpoints);
    const next = symbols.map((symbol) => symbol.toUpperCase()).filter((symbol) => this.externalByInternal.has(symbol));
    const changed = next.length !== this.symbols.length || next.some((symbol, index) => symbol !== this.symbols[index]);
    if (!changed && !this.stopped) return;
    this.stop();
    this.symbols = next;
    if (next.length === 0) return;
    this.stopped = false;
    for (const endpoint of new Set(next.map((symbol) => this.endpointByInternal.get(symbol)).filter(Boolean))) {
      this.connect(endpoint as string, key);
    }
  }

  stop(): void {
    this.stopped = true;
    for (const timer of this.reconnectTimers.values()) clearTimeout(timer);
    this.reconnectTimers.clear();
    for (const socket of this.sockets.values()) socket.close();
    this.sockets.clear();
    this.symbols = [];
  }

  private connect(endpoint: string, key: string): void {
    if (this.stopped) return;
    const ws = new WebSocket(`${EODHD_WS_BASE}/${endpoint}?api_token=${encodeURIComponent(key)}`);
    this.sockets.set(endpoint, ws);
    ws.on("open", () => {
      const symbols = this.symbols
        .filter((symbol) => this.endpointByInternal.get(symbol) === endpoint)
        .map((symbol) => this.externalByInternal.get(symbol)!);
      ws.send(JSON.stringify({ action: "subscribe", symbols: symbols.join(",") }));
    });
    ws.on("message", (data) => this.handleMessage(endpoint, data.toString()));
    ws.on("error", () => {
      if (this.sockets.get(endpoint) === ws) ws.close();
    });
    ws.on("close", () => {
      if (this.sockets.get(endpoint) !== ws) return;
      this.sockets.delete(endpoint);
      if (!this.stopped) this.scheduleReconnect(endpoint, key);
    });
  }

  private scheduleReconnect(endpoint: string, key: string): void {
    if (this.stopped || this.reconnectTimers.has(endpoint)) return;
    const timer = setTimeout(() => {
      this.reconnectTimers.delete(endpoint);
      this.connect(endpoint, key);
    }, RECONNECT_MIN_MS);
    this.reconnectTimers.set(endpoint, timer);
  }

  private handleMessage(endpoint: string, raw: string): void {
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { return; }
    if (!payload || typeof payload !== "object") return;
    const message = payload as Record<string, unknown>;
    const external = typeof message.s === "string"
      ? message.s
      : typeof message.symbol === "string"
        ? message.symbol
        : null;
    const symbol = external ? this.internalByExternal.get(external) : null;
    const price = typeof message.p === "number"
      ? message.p
      : typeof message.price === "number"
        ? message.price
        : Number.NaN;
    const rawTimestamp = typeof message.t === "number"
      ? message.t
      : typeof message.timestamp === "number"
        ? message.timestamp
        : Number.NaN;
    const timestamp = rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1_000 : rawTimestamp;
    if (!symbol || !Number.isFinite(price) || price <= 0 || !Number.isFinite(timestamp) || timestamp <= 0) return;
    void endpoint;
    this.onPrice(symbol, price, timestamp);
  }
}

let eodhdFeed: EodhdFeed | null = null;

export function getEodhdFeed(onPrice: EodhdPriceCallback): EodhdFeed {
  if (!eodhdFeed) eodhdFeed = new EodhdFeed(onPrice);
  return eodhdFeed;
}
