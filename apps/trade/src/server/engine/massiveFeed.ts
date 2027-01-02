import WebSocket from "ws";

export type MassivePriceCallback = (symbol: string, price: number, timestamp: number) => void;

const MASSIVE_WS_URL = "wss://socket.massive.com/stocks";
const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export class MassiveFeed {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private stopped = true;
  private symbols: string[] = [];
  private externalByInternal = new Map<string, string>();
  private internalByExternal = new Map<string, string>();

  constructor(private readonly onPrice: MassivePriceCallback) {}

  start(symbols: readonly string[], mappings: ReadonlyMap<string, string>): void {
    const key = process.env.MASSIVE_API_KEY?.trim() || process.env.POLYGON_API_KEY?.trim();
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
    const ws = new WebSocket(MASSIVE_WS_URL);
    this.ws = ws;
    let authenticated = false;
    ws.on("open", () => {
      if (this.stopped || this.ws !== ws) return;
      ws.send(JSON.stringify({ action: "auth", params: key }));
    });
    ws.on("message", (data) => {
      let payload: unknown;
      try { payload = JSON.parse(data.toString()); } catch { return; }
      if (!Array.isArray(payload)) return;
      for (const entry of payload) {
        if (!entry || typeof entry !== "object") continue;
        const message = entry as Record<string, unknown>;
        if (message.ev === "status" && message.status === "auth_success") {
          authenticated = true;
          ws.send(JSON.stringify({
            action: "subscribe",
            params: this.symbols.map((symbol) => `T.${this.externalByInternal.get(symbol)!}`).join(","),
          }));
          continue;
        }
        if (!authenticated || message.ev !== "T" || typeof message.sym !== "string") continue;
        const symbol = this.internalByExternal.get(message.sym);
        const price = typeof message.p === "number" ? message.p : Number.NaN;
        const timestamp = typeof message.t === "number" ? message.t : Number.NaN;
        if (!symbol || !Number.isFinite(price) || price <= 0 || !Number.isFinite(timestamp) || timestamp <= 0) continue;
        this.onPrice(symbol, price, timestamp);
      }
    });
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
}

let massiveFeed: MassiveFeed | null = null;

export function getMassiveFeed(onPrice: MassivePriceCallback): MassiveFeed {
  if (!massiveFeed) massiveFeed = new MassiveFeed(onPrice);
  return massiveFeed;
}
