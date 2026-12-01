import WebSocket from "ws";
import { FEED_SYMBOL_MAP, feedSymbolFor } from "../src/server/engine/symbolMap";

const FINNHUB_BASE = "https://finnhub.io/api/v1";
const FINNHUB_WS_URL = "wss://ws.finnhub.io";

interface CatalogEntry {
  symbol?: unknown;
  displaySymbol?: unknown;
  description?: unknown;
  currency?: unknown;
}

interface AuditResult {
  symbol: string;
  category: string;
  feedSymbol: string;
  catalogStatus: "FOUND" | "NOT_FOUND" | "UNAVAILABLE";
  liveTrade: boolean;
  livePrice: number | null;
  liveTimestamp: number | null;
  candleStatus: "OK" | "NO_DATA" | "DENIED" | "ERROR" | "SKIPPED";
}

function argEnabled(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function argValue(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url, {
    headers: { "User-Agent": "blckforest-coverage-audit/1.0" },
    signal: AbortSignal.timeout(10_000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function loadCatalogs(token: string): Promise<{
  forex: Set<string>;
  crypto: Set<string>;
  stock: Set<string>;
  unavailable: Set<"forex" | "crypto" | "stock">;
}> {
  const catalogs = {
    forex: new Set<string>(),
    crypto: new Set<string>(),
    stock: new Set<string>(),
    unavailable: new Set<"forex" | "crypto" | "stock">(),
  };

  const probes: Array<[ "forex" | "crypto" | "stock", string ]> = [
    ["forex", `${FINNHUB_BASE}/forex/symbol?exchange=oanda&token=${token}`],
    ["crypto", `${FINNHUB_BASE}/crypto/symbol?exchange=binance&token=${token}`],
    ["stock", `${FINNHUB_BASE}/stock/symbol?exchange=US&token=${token}`],
  ];

  for (const [kind, url] of probes) {
    const result = await fetchJson(url);
    if (result.status !== 200 || !Array.isArray(result.body)) {
      catalogs.unavailable.add(kind);
      await sleep(1100);
      continue;
    }
    for (const item of result.body as CatalogEntry[]) {
      for (const value of [item.symbol, item.displaySymbol]) {
        if (typeof value === "string" && value.trim()) catalogs[kind].add(value.trim().toUpperCase());
      }
    }
    await sleep(1100);
  }

  return catalogs;
}

async function probeCandle(
  symbol: string,
  feedSymbol: string,
  endpoint: "forex" | "crypto" | "stock",
  token: string,
): Promise<"OK" | "NO_DATA" | "DENIED" | "ERROR"> {
  const now = Math.floor(Date.now() / 1000);
  const url =
    `${FINNHUB_BASE}/${endpoint}/candle` +
    `?symbol=${encodeURIComponent(feedSymbol)}&resolution=1&from=${now - 300}&to=${now - 1}&token=${token}`;
  const result = await fetchJson(url);
  if (result.status === 401 || result.status === 403) return "DENIED";
  if (result.status !== 200) return "ERROR";
  if (typeof result.body !== "object" || result.body == null) return "ERROR";
  const body = result.body as { s?: unknown; c?: unknown[] };
  if (body.s === "no_data") return "NO_DATA";
  if (body.s === "ok" && Array.isArray(body.c) && body.c.length > 0) return "OK";
  return "ERROR";
}

async function main() {
  const token = process.env.FINNHUB_API_KEY?.trim();
  if (!token) {
    console.error("FINNHUB_API_KEY is required.");
    process.exit(1);
  }

  const args = process.argv.slice(2);
  const auditCandles = argEnabled("candles");
  const jsonOutput = argEnabled("json");
  const wsSeconds = Math.min(120, Math.max(5, Number(argValue("seconds", "30"))));
  const entries = Object.values(FEED_SYMBOL_MAP);
  const catalogs = args.includes("--catalog-only")
    ? null
    : await loadCatalogs(token);
  const catalogOnly = catalogs == null;
  const livePrices = new Map<string, { price: number; timestamp: number }>();
  const results = new Map<string, AuditResult>();

  for (const entry of entries) {
    const feedSymbol = feedSymbolFor(entry.symbol);
    if (!feedSymbol) continue;
    const kind = entry.candleEndpoint;
    let catalogStatus: AuditResult["catalogStatus"] = "UNAVAILABLE";
    if (!catalogOnly && catalogs) {
      if (catalogs.unavailable.has(kind)) {
        catalogStatus = "UNAVAILABLE";
      } else if (
        kind === "forex" ? catalogs.forex.has(feedSymbol) :
        kind === "crypto" ? catalogs.crypto.has(feedSymbol) :
        catalogs.stock.has(feedSymbol)
      ) {
        catalogStatus = "FOUND";
      } else {
        catalogStatus = "NOT_FOUND";
      }
    }
    results.set(entry.symbol, {
      symbol: entry.symbol,
      category: entry.category,
      feedSymbol,
      catalogStatus,
      liveTrade: false,
      livePrice: null,
      liveTimestamp: null,
      candleStatus: auditCandles ? "SKIPPED" : "SKIPPED",
    });
  }

  if (catalogOnly) {
    await printResults(results, jsonOutput);
    return;
  }

  if (auditCandles) {
    for (const entry of entries) {
      const feedSymbol = feedSymbolFor(entry.symbol);
      if (!feedSymbol) continue;
      const result = results.get(entry.symbol);
      if (!result) continue;
      result.candleStatus = await probeCandle(entry.symbol, feedSymbol, entry.candleEndpoint, token);
      await sleep(1100);
    }
  }

  await auditWebSocket(entries.map((entry) => entry.feedSymbol), livePrices, wsSeconds, token);

  for (const entry of entries) {
    const result = results.get(entry.symbol);
    const live = livePrices.get(entry.feedSymbol);
    if (!result) continue;
    if (live) {
      result.liveTrade = true;
      result.livePrice = live.price;
      result.liveTimestamp = live.timestamp;
    }
  }

  await printResults(results, jsonOutput);
}

async function auditWebSocket(
  feedSymbols: string[],
  livePrices: Map<string, { price: number; timestamp: number }>,
  seconds: number,
  token: string,
): Promise<void> {
  await new Promise<void>((resolve) => {
    const ws = new WebSocket(`${FINNHUB_WS_URL}?token=${token}`);
    const timeout = setTimeout(() => {
      ws.close();
      resolve();
    }, seconds * 1000);

    ws.on("open", () => {
      for (const feedSymbol of feedSymbols) {
        ws.send(JSON.stringify({ type: "subscribe", symbol: feedSymbol }));
      }
    });
    ws.on("message", (raw) => {
      try {
        const message = JSON.parse(raw.toString()) as {
          type?: string;
          data?: Array<{ s?: string; p?: number; t?: number }>;
        };
        if (message.type !== "trade" || !Array.isArray(message.data)) return;
        for (const trade of message.data) {
          if (
            typeof trade.s !== "string" ||
            !Number.isFinite(trade.p) ||
            trade.p! <= 0 ||
            !Number.isFinite(trade.t)
          ) continue;
          livePrices.set(trade.s, {
            price: trade.p!,
            timestamp: trade.t!,
          });
        }
      } catch {
        // Ignore malformed Finnhub messages.
      }
    });
    ws.on("error", () => undefined);
    ws.on("close", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

async function printResults(results: Map<string, AuditResult>, jsonOutput: boolean): Promise<void> {
  const ordered = [...results.values()].sort((left, right) => left.symbol.localeCompare(right.symbol));
  if (jsonOutput) {
    console.log(JSON.stringify(ordered, null, 2));
    return;
  }

  console.log("\nFINNHUB COVERAGE AUDIT");
  console.log("Symbol | Category | Finnhub symbol | Catalog | Live trade | Candle");
  for (const result of ordered) {
    console.log(
      [
        result.symbol,
        result.category,
        result.feedSymbol,
        result.catalogStatus,
        result.liveTrade ? "YES" : "NO",
        result.candleStatus,
      ].join(" | "),
    );
  }
  const liveCount = ordered.filter((result) => result.liveTrade).length;
  const foundCount = ordered.filter((result) => result.catalogStatus === "FOUND").length;
  const candleCount = ordered.filter((result) => result.candleStatus === "OK").length;
  console.log(`\nLive trades: ${liveCount}/${ordered.length}`);
  console.log(`Catalog matches: ${foundCount}/${ordered.length}`);
  console.log(`Candle access: ${candleCount}/${ordered.length}`);
}

void main();
