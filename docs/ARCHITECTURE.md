# Platform Architecture

ONE repository → MANY domains → ONE shared platform. Everything below is
enforced by tests (`npm run test:domains`, `tests/platform-deploy.test.ts`,
`tests/registry-freshness.test.ts`).

```
                ONE REPOSITORY — SHARED PLATFORM
                                 │
        ┌────────────────────────┼────────────────────────┐
        │                        │                        │
   PLATFORM CORE            CONTENT SYSTEM           DESIGN SYSTEM
   src/server/**            src/content/contracts.ts src/designs/<key>/
   src/app/api/**           (typed, WHAT)            (landing/ + public/, HOW)
   prisma/ (ONE db)              │                        │
   src/auth.ts                   └──────────┬─────────────┘
   src/components/**                        │
   src/platform/ ◄── RENDERING/RESOLUTION LAYER
   (registry: host→domain; render: domain+content+design = page)
        │                        │
   ┌────┴─────┐            src/domains/<key>/  ◄── DOMAIN LAYER
   Trading      CRM           domain.config.ts (WHICH — manifest, selectors only)
   (shared)   (crm/, own     content/ navigation/ seo/ assets/
              database)      .generated/ (read-only registries)
```

## The five concerns (strictly separated)

| Concern | Location | Rule |
| --- | --- | --- |
| **DOMAIN CONFIG** | `src/domains/<key>/domain.config.ts` | Selects content, landing design, public design, navigation, SEO, assets. NEVER contains implementations. |
| **CONTENT** | `src/domains/<key>/content*/` + `src/content/contracts.ts` | WHAT is shown. Typed contracts; no JSX in the content layer. |
| **DESIGN** | `src/designs/<key>/{landing,public}/` | HOW it is shown. Receives content via typed props; NEVER imports domain implementations. |
| **PUBLIC DESIGN** | `src/designs/<key>/public/` | Independent from landing — a domain may mix `landingDesign: "gbfxs", publicDesign: "default"`. |
| **RENDERING** | `src/platform/` | The only runtime glue: `registry.ts` (host→domain), `render/landing.tsx`, `render/public.tsx`, `composition.tsx`. |

## Host resolution — ONE authoritative module

`src/platform/registry.ts` (`resolveHostContext`) answers every
"which domain/brand/design is this host?" question. Consumers: middleware,
branding, next.config CSP. Domain manifests come from the GENERATED registry
(`src/domains/.generated/domains.ts` — a read-only scan of
`src/domains/<key>/domain.config.ts`).

**Layering (env wins):** `BRAND_OVERRIDES[apex]` → manifest defaults → primary env.

## Generated registries (read-only artifacts)

```
src/domains/.generated/domains.ts    domain manifest list (middleware/CSP-safe)
src/domains/.generated/content.ts    domain key → lazy content loaders
src/designs/.generated/designs.ts    design key → lazy design manifests
```

Every file carries `GENERATED FILE — DO NOT EDIT / SOURCE / REGENERATE`
headers. `npm run registry:generate` owns them; CI freshness tests fail on
drift. Adding a domain or design requires ZERO manual registry edits.

## Domain CLI (canonical onboarding)

```bash
npm run platform -- domain create|validate|doctor|dev|test|deploy|remove
```

See **docs/domains/ADDING_A_DOMAIN.md** for the complete lifecycle.
`create` is transactional; `deploy` writes ONLY the selected domain's Caddy
site file (others preserved — acceptance-tested); `remove` is safe
(dependency graph + `--confirm`).

## Dependency direction (enforced)

```
Domain   → shared platform, shared contracts, selected design/content
Design   → shared contracts ONLY (content via typed props)
Platform → resolves domain + content + design (never imports designs' internals
           beyond manifests)
Shared   → NEVER imports domain-specific code
Domain A → NEVER imports Domain B
Backend  → NEVER imports landing/public implementations
```

## Deployment model

- Manifests are the source of truth for hosts + trade hosts — no numbered
  env slots (repo-wide grep gate).
- `deploy/caddy/render/sites/<key>.caddy` = per-domain deployment state;
  `Caddyfile` (merged, gitignored) is generated.
- `domain deploy <key>` touches only that domain's file.
- Optional `DEPLOY_DOMAINS` scopes a deployment to selected registry domains.

## Application boundaries (Turborepo monorepo, verified not assumed)

Three apps under `apps/`, one deploy pipeline (`deploy/` compose + Caddy):

- **`apps/web/`** — marketing only: the domain-manifest rendering layer
  (`src/platform/`), domain + design packages, public APIs (instruments,
  analysis, calendar, news, contact). Middleware redirects authenticated
  paths to `trade.<domain>`. Owns the domain CLI (`scripts/platform.mjs`);
  deploy artifacts (`deploy/`) live at the repo root and the CLI reaches
  them via `ROOT/../..`.
- **`apps/trade/`** — the trading platform: terminal, account portal, admin
  console, engine + WS server, trader auth. Own copy of the trading Prisma
  schema, DIRECT access to `blackforrestt`. Serves `/api/internal/crm/*`.
- **`apps/crm/`** — CRM with its own DB (`blckforest_crm`);
  `PLATFORM_BRIDGE_URL` → `http://trade:3000`.

**Trade leverage controls:** class defaults and maximums live in the approved
`LEVERAGE_POLICY` risk rule; per-instrument `contractSize` (underlying units
per lot), leverage enablement, and optional default/maximum overrides live on
`Instrument` and use the maker-checker workflow. Every active asset inherits
its class default unless an instrument default overrides it. Admin per-user
trading settings may select a ticket default and reduce the maximum; they can
never raise the effective class/instrument limit. Traders may adjust leverage
on the CFD order ticket for that order only; the slider value is bounded by the
effective maximum and is never persisted as a user preference.
The user Settings → Trading tab exposes per-user ticket defaults and maximum
caps by asset class and displays the current platform class policy; instrument
limits may further reduce the maximum. Legacy account-wide overrides remain as
fallbacks. The Admin Risk controls panel exposes class-policy editing. Class
leverage policy saves require `RISK_MANAGE`, apply immediately, and are recorded
in the audit chain;
other risk-rule changes retain the maker-checker approval workflow.
Class-level minimum, maximum, and default order volumes live in the approved
`MAX_ORDER_VOLUME` rule. The ticket resolves these per instrument category,
then reduces the maximum by the applicable account/group and platform caps;
the order engine enforces the same range.
**Spot holdings:** STOCK and CRYPTO instruments can separately be enabled for
spot ownership through a dedicated batch approval action. One authorized
instrument manager applies and audits those changes; other instrument terms
retain maker-checker review. Spot orders buy at ask and sell at bid, settle
immediately in the user's USD available-funds ledger, and record fractional
asset quantities, average cost, realized P/L, fees, and immutable trade history.
Spot holdings are internal platform book entries only; they are not external
custody or wallet withdrawals. The spot fee is configured per instrument in
basis points. A spot-enabled instrument cannot be disabled while customers
still hold a positive quantity. Account balance remains cash and decreases on
spot purchases; account equity adds the current USD market value of spot
holdings to cash balance and CFD floating P/L. Spot holdings do not increase
available cash or free margin.
**Managed ETF investments:** These are fixed-term managed products, separate
from market-priced STOCK instruments. Admin-configured starting unit prices
grow at a configured daily percentage, with each daily price recorded in ETF
price history. Enrollment snapshots the current unit price and fractional
units; price appreciation is unrealized in account equity until close, when
principal and the price-based gain are settled through idempotent ledger
transactions. Previously credited legacy profit remains in account cash; the
daily cash-profit scheduler does not continue alongside price appreciation. A
distributed Redis-leased
worker catches up missed daily price updates and refreshes affected account
equity projections. Product management and admin enrollment are SUPER_ADMIN-only.
The schema migration is owned by `apps/web/prisma/migrations/`, with the Prisma
model mirrored in both apps.
**Market data ownership:** Trade is the single provider collector. It validates
quotes and publishes freshness records to Redis (`blackforest:market-data:v1:quotes`);
Web reads that shared cache instead of opening a second quote feed. Provider
timestamps remain distinct from fetch/cache times, and unknown timestamps are
never replaced with fetch times. Landing clients share one polling loop and
reject out-of-order updates. Freshness limits can be configured by asset class.
The protected Trade service-health endpoint includes provider, cache, request,
and per-symbol freshness diagnostics.

In Finnhub mode, `FINNHUB_CANDLE_MODE=auto` enables best-effort REST candle
snapshots and seeds rolling 24-hour percentage changes from one-minute candles,
falling back to five-minute candles for approved non-stock instruments when
needed. If candle history is unavailable, the percentage remains unknown until
a valid rolling baseline is established.
Provider failures leave the last quote stale rather than substituting another
asset's price. The Finnhub free-plan feed is limited to 50
symbols: Trade subscribes only to the separate, admin-managed `Instrument`
allowlist, with changes applied by one instrument manager and recorded in
the audit chain. Spot approvals use the same single-admin apply model; other
instrument changes retain maker-checker approval. The migration and initial
seed select the first 50 entries in the
current feed map; future instruments are not automatically selected.
Unselected instruments do not receive Finnhub updates but remain loaded for
existing positions and backend trading permissions; they are omitted from
both apps' public market catalogs,
selectors, analysis, and market-history requests. Approved allowlist changes
broadcast immediately in Trade and reach Web within five seconds. During an open
session, orders, manual closes, and stop-outs may use any valid last-known
quote regardless of age when the provider has not delivered a fresh one; stale
status and quote age remain visible. Missing or invalid quotes, timestamps more
than five seconds in the future, and closed markets still block normal
execution. Finnhub WebSocket liveness is
checked with ping/pong and a timed-out connection reconnects; protected health
diagnostics include per-symbol trade/snapshot timestamps and errors plus
per-endpoint candle REST capability.
Market selectors and market-entry links in both apps keep unavailable
instruments visible but disabled, and re-enable them when valid quote data
returns. This applies only to `UNAVAILABLE`; stale, delayed, unknown, and
market-closed prices remain selectable under the existing execution policy.
Missing/invalid quotes and closed markets still block orders. Finnhub
free-plan endpoint and symbol entitlements are account-specific and are not
inferred from a valid symbol mapping. `enabled` is accepted as a compatibility
alias for `auto`. Finnhub candle history may therefore be unavailable even
while its WebSocket quote feed is active; simulated chart history is
identified as simulated. The market/position engine is process-local and
should not be horizontally scaled; multiple app processes could create
competing Finnhub WebSocket connections for the same API key.
CFD exposure and P/L use contract units: signed price
movement × lots × contract size × quote-currency-to-USD conversion. Margin
uses the corresponding entry notional divided by the order's leverage; disabling
leverage retains the instrument's fixed `marginPerLot` preset. Non-USD quote
currencies convert through fresh active FX quotes, including inverse and
multi-pair paths. `Position.marginUsed`, `Position.appliedLeverage`, and
`Position.appliedContractSize` are opening snapshots; the last conversion rate
is updated as the position is marked. Legacy positions remain on their
snapshotted pip-based model, and STRIKE positions continue using pip terms.
Web and trade schemas mirror these models because both apps share the
database; the migration history is owned by `apps/web`.

**CRM ↔ Trade integration layer** (explicit contracts only — never shared
databases, never cross-app Prisma access): the link is
`Customer.platformUserId` → trade `User.id`, operator-confirmed and
audited. CRM → Trade: read-only, token-gated bridge
(`/api/internal/crm/{lookup,client-360,presence,reporting/summary}` — the
last is the aggregated reporting endpoint; responses versioned via zod
contracts in `trade/src/server/crmContracts.ts`). Trade → CRM: event push
to `/api/internal/trade/events` (bearer `TRADE_EVENTS_TOKEN`), idempotent
via the `PlatformEventLog` primary key, dropped for unlinked users,
owner-routed into CRM notifications. Composed surfaces: the customer
Trading account panel (`/api/customers/[id]/trading-context`) and the
unified funnel report (`/api/reports/unified/activation`).

Data: web and trade share the `blackforrestt` database (web reads public
instruments; trade owns writes + the engine). CRM is fully separate. Shared
client code (UI kit, i18n, ws client) is deliberately DUPLICATED per app;
`packages/` extraction is a tracked follow-up — cross-app `@/` imports do
not resolve and must not be invented.

## AI onboarding

READ `.platform/README.md` → relevant rules/skills/lessons → inspect actual
code → trace dependencies → **USE THE PLATFORM CLI** → implement → validate
(`domain validate` + `doctor`) → test → update the harness when architecture
changes. Never invent a parallel architecture.
