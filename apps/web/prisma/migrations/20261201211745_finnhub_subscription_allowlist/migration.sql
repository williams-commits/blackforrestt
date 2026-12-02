ALTER TABLE "Instrument"
  ADD COLUMN "finnhubEnabled" BOOLEAN NOT NULL DEFAULT FALSE;

-- Preserve the current feed-map ordering as the initial free-plan allowlist.
UPDATE "Instrument"
SET "finnhubEnabled" = TRUE
WHERE "symbol" IN (
  'AUDCAD', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'NZDUSD', 'EURGBP',
  'USDCHF', 'EURJPY', 'GBPJPY', 'EURCHF', 'EURAUD', 'GBPCAD', 'CHFJPY', 'AUDJPY',
  'XAUUSD', 'XAGUSD', 'WTIUSD', 'XBRUSD', 'XPTUSD', 'XPDUSD', 'NGUSD', 'HGUSD',
  'US30', 'NAS100', 'SPX500', 'US2000', 'GER40', 'UK100', 'FRA40', 'JPN225',
  'VIXY', 'VIX', 'BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD', 'ADAUSD', 'DOGEUSD',
  'LINKUSD', 'AVAXUSD', 'POLUSD', 'LTCUSD', 'BCHUSD', 'DOTUSD', 'UNIUSD', 'ATOMUSD',
  'BNBUSD', 'TRXUSD'
);
