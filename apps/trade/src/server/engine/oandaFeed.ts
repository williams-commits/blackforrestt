export type OandaPriceCallback = (symbol: string, price: number, timestamp: number) => void;

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;

export class OandaFeed {
  private controller: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = RECONNECT_MIN_MS;
  private stopped = true;
  private symbols: string[] = [];
  private externalByInternal = new Map<string, string>();
  private internalByExternal = new Map<string, string>();

  constructor(private readonly onPrice: OandaPriceCallback) {}

  start(symbols: readonly string[], mappings: ReadonlyMap<string, string>): void {
    const key = process.env.OANDA_API_KEY?.trim();
    const account = process.env.OANDA_ACCOUNT_ID?.trim();
    if (!key || !account) return;
    this.externalByInternal = new Map(mappings);
    this.internalByExternal = new Map([...mappings].map(([symbol, external]) => [external, symbol]));
    const next = symbols.map((symbol) => symbol.toUpperCase()).filter((symbol) => this.externalByInternal.has(symbol));
    const changed = next.length !== this.symbols.length || next.some((symbol, index) => symbol !== this.symbols[index]);
    if (!changed && !this.stopped) return;
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.controller?.abort();
    this.controller = null;
    this.symbols = next;
    if (next.length === 0) return;
    this.stopped = false;
    void this.connect(key, account);
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.controller?.abort();
    this.controller = null;
    this.symbols = [];
  }

  private async connect(key: string, account: string): Promise<void> {
    if (this.stopped || this.symbols.length === 0) return;
    const controller = new AbortController();
    this.controller = controller;
    const base = process.env.OANDA_STREAM_URL?.trim() || "https://stream-fxtrade.oanda.com";
    const instruments = this.symbols.map((symbol) => this.externalByInternal.get(symbol)!).join(",");
    try {
      const response = await fetch(`${base}/v3/accounts/${encodeURIComponent(account)}/pricing/stream?instruments=${encodeURIComponent(instruments)}`, {
        signal: controller.signal,
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      });
      if (!response.ok || !response.body) throw new Error(`OANDA stream ${response.status}`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (!this.stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf("\n");
        while (newline >= 0) {
          this.handleLine(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf("\n");
        }
      }
      reader.releaseLock();
    } catch {
      if (!this.stopped) this.scheduleReconnect(key, account);
      return;
    }
    if (!this.stopped) this.scheduleReconnect(key, account);
  }

  private scheduleReconnect(key: string, account: string): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.reconnectDelayMs = Math.min(RECONNECT_MAX_MS, this.reconnectDelayMs * 2);
      void this.connect(key, account);
    }, this.reconnectDelayMs);
  }

  private handleLine(line: string): void {
    let payload: unknown;
    try { payload = JSON.parse(line); } catch { return; }
    if (!payload || typeof payload !== "object") return;
    const message = payload as Record<string, unknown>;
    if (message.type !== "PRICE" || typeof message.instrument !== "string") return;
    const symbol = this.internalByExternal.get(message.instrument);
    const bids = Array.isArray(message.bids) ? message.bids : [];
    const asks = Array.isArray(message.asks) ? message.asks : [];
    const bid = bids[0] && typeof bids[0] === "object"
      ? Number((bids[0] as Record<string, unknown>).price)
      : Number.NaN;
    const ask = asks[0] && typeof asks[0] === "object"
      ? Number((asks[0] as Record<string, unknown>).price)
      : Number.NaN;
    const timestamp = typeof message.time === "string" ? Date.parse(message.time) : Number.NaN;
    if (!symbol || !Number.isFinite(bid) || bid <= 0 || !Number.isFinite(ask) || ask <= 0 || !Number.isFinite(timestamp) || timestamp <= 0) return;
    this.onPrice(symbol, (bid + ask) / 2, timestamp);
  }
}

let oandaFeed: OandaFeed | null = null;

export function getOandaFeed(onPrice: OandaPriceCallback): OandaFeed {
  if (!oandaFeed) oandaFeed = new OandaFeed(onPrice);
  return oandaFeed;
}
