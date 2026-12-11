ALTER TABLE "AccountMetrics"
  ADD COLUMN "spotMarketValueUsd" DECIMAL(36,8) NOT NULL DEFAULT 0;

WITH spot_values AS (
  SELECT
    "userId",
    SUM("quantity" * "averageCostUsd") AS "marketValueUsd"
  FROM "SpotHolding"
  WHERE "quantity" > 0
  GROUP BY "userId"
)
UPDATE "AccountMetrics" AS metrics
SET
  "spotMarketValueUsd" = spot_values."marketValueUsd",
  "equity" = metrics."balance" + metrics."floatingPl" + spot_values."marketValueUsd",
  "marginLevel" = CASE
    WHEN metrics."margin" > 0 THEN ROUND(
      (metrics."balance" + metrics."floatingPl" + spot_values."marketValueUsd") / metrics."margin" * 100,
      4
    )
    ELSE NULL
  END
FROM spot_values
WHERE metrics."userId" = spot_values."userId";
