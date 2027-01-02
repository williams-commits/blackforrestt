import { createRequire } from "node:module";

const require = createRequire(__filename);
const dbMod = require("../src/server/db") as typeof import("../src/server/db");
const symbolMod = require("../src/server/engine/symbolMap") as typeof import("../src/server/engine/symbolMap");
const fallbackMod = require("../src/server/engine/fallbackFeed") as typeof import("../src/server/engine/fallbackFeed");
const krakenMod = require("../src/server/engine/krakenFeed") as typeof import("../src/server/engine/krakenFeed");

const prisma = dbMod.prisma;
const FEED_SYMBOL_MAP = symbolMod.FEED_SYMBOL_MAP;
const coingeckoIdFor = fallbackMod.coingeckoIdFor;
const yahooTickerFor = fallbackMod.yahooTickerFor;
const krakenSymbolFor = krakenMod.krakenSymbolFor;
const COINBASE_PAIRS: Record<string, string> = {
  BTCUSD: "BTC-USD", ETHUSD: "ETH-USD", SOLUSD: "SOL-USD", XRPUSD: "XRP-USD",
  ADAUSD: "ADA-USD", DOGEUSD: "DOGE-USD", LINKUSD: "LINK-USD", AVAXUSD: "AVAX-USD",
  LTCUSD: "LTC-USD", BCHUSD: "BCH-USD", DOTUSD: "DOT-USD", UNIUSD: "UNI-USD",
  ATOMUSD: "ATOM-USD", XLMUSD: "XLM-USD", ETCUSD: "ETC-USD", FILUSD: "FIL-USD",
  ICPUSD: "ICP-USD", NEARUSD: "NEAR-USD", AAVEUSD: "AAVE-USD", APTUSD: "APT-USD",
  SUIUSD: "SUI-USD", SHIBUSD: "SHIB-USD", POLUSD: "POL-USD",
};
const avEntryFor = require("../src/server/engine/alphavantageMap").avEntryFor;
const translateSymbol = require("../src/server/engine/genericFeed").translateSymbol;

type Mapping = {
  provider: string;
  externalSymbol: string;
  endpoint?: string;
  enabled: boolean;
  priority: number;
};

async function main(): Promise<void> {
  const instruments = await prisma.instrument.findMany({
    where: { active: true },
    select: { symbol: true, category: true, base: true, quote: true, finnhubEnabled: true },
    orderBy: { symbol: "asc" },
  });

  for (const instrument of instruments) {
  const mappings: Mapping[] = [];
  const finnhub = FEED_SYMBOL_MAP[instrument.symbol];
  if (finnhub) {
    mappings.push({
      provider: "finnhub",
      externalSymbol: finnhub.feedSymbol,
      endpoint: finnhub.candleEndpoint,
      enabled: instrument.finnhubEnabled,
      priority: 100,
    });
  }
  const kraken = krakenSymbolFor(instrument.symbol);
  if (kraken) {
    mappings.push({ provider: "kraken", externalSymbol: kraken, endpoint: "crypto", enabled: true, priority: 20 });
  }
  if (instrument.category === "CRYPTO") {
    mappings.push({
      provider: "binance",
      externalSymbol: `${instrument.symbol.slice(0, -3)}USDT`,
      endpoint: "crypto",
      enabled: true,
      priority: 30,
    });
  }
  const coinbase = COINBASE_PAIRS[instrument.symbol];
  if (coinbase) {
    mappings.push({ provider: "coinbase", externalSymbol: coinbase, endpoint: "crypto", enabled: true, priority: 35 });
  }
  mappings.push({
    provider: "massive",
    externalSymbol: instrument.symbol,
    endpoint: instrument.category === "STOCK" ? "stock" : instrument.category.toLowerCase(),
    enabled: false,
    priority: 55,
  });
  mappings.push({
    provider: "twelvedata",
    externalSymbol: instrument.category === "FOREX" || instrument.category === "CRYPTO" || instrument.category === "COMMODITY"
      ? `${instrument.base}/${instrument.quote}`
      : instrument.symbol,
    endpoint: instrument.category.toLowerCase(),
    enabled: false,
    priority: 65,
  });
  if (instrument.category === "FOREX") {
    mappings.push({
      provider: "oanda",
      externalSymbol: `${instrument.base}_${instrument.quote}`,
      endpoint: "forex",
      enabled: false,
      priority: 15,
    });
  }
  mappings.push({
    provider: "eodhd",
    externalSymbol: instrument.symbol,
    endpoint: instrument.category === "STOCK" ? "stock" : instrument.category === "FOREX" ? "forex" : instrument.category === "CRYPTO" ? "crypto" : instrument.category.toLowerCase(),
    enabled: false,
    priority: 75,
  });
  const coingecko = coingeckoIdFor(instrument.symbol);
  if (coingecko) {
    mappings.push({ provider: "coingecko", externalSymbol: coingecko, endpoint: "crypto", enabled: true, priority: 40 });
  }
  const yahoo = yahooTickerFor(instrument.symbol, instrument.category);
  if (yahoo) {
    mappings.push({ provider: "yahoo", externalSymbol: yahoo, endpoint: instrument.category.toLowerCase(), enabled: true, priority: 50 });
  }
  const avEntry = avEntryFor(instrument.symbol);
  if (avEntry) {
    mappings.push({
      provider: "alphavantage",
      externalSymbol: avEntry.feedSymbol,
      endpoint: avEntry.endpoint,
      enabled: false,
      priority: 60,
    });
  }
  for (const provider of ["tickerlayer", "sifting", "lse"]) {
    const translated = translateSymbol(instrument.symbol, provider);
    mappings.push({
      provider,
      externalSymbol: translated?.ticker ?? instrument.symbol,
      endpoint: translated?.endpoint ?? instrument.category.toLowerCase(),
      enabled: false,
      priority: 70,
    });
  }

    await prisma.$transaction(
    mappings.map((mapping) =>
      prisma.instrumentProviderMapping.upsert({
        where: { symbol_provider: { symbol: instrument.symbol, provider: mapping.provider } },
        create: { symbol: instrument.symbol, ...mapping },
        update: {
          externalSymbol: mapping.externalSymbol,
          endpoint: mapping.endpoint ?? null,
          enabled: mapping.enabled,
          priority: mapping.priority,
        },
      }),
    ),
    );
  }

  console.log(`Seeded provider mappings for ${instruments.length} active instruments.`);
  await prisma.$disconnect();
}

void main().catch(async (error) => {
  console.error("Provider mapping seed failed.", error);
  await prisma.$disconnect();
  process.exitCode = 1;
});
