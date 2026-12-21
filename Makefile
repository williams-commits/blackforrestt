ROOT := $(patsubst %/,%,$(dir $(abspath $(lastword $(MAKEFILE_LIST)))))
DC := docker compose --env-file $(ROOT)/.env.production -f $(ROOT)/deploy/docker-compose.prod.yml

# .PHONY is required: e.g. the deploy/ directory would otherwise make Make
# consider the "deploy" target already up to date and silently skip its recipe.
.PHONY: help build build-no-cache deploy update restart-app only-env dev dev-gbfxs dev-open-gbfxs stop \
        ps logs log-app log-caddy log-crm log-trade health diagnose preflight auth-doctor env-verify \
        psql crm-psql studio migrate crm-migrate seed crm-seed crm-grant promote-admin \
        backup restore test test-fast test-crm lint typecheck \
        caddy-render caddy-validate down

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

# ── Deploy & lifecycle ────────────────────────────────────────────────────────

build: ## Build production images (web + trade + crm + malware-scanner)
	$(DC) build app trade crm malware-scanner

build-no-cache: ## Build without Docker layer cache (after big changes)
	$(DC) build --no-cache app trade crm malware-scanner

deploy: ## Full deploy (optionally scoped: make deploy gbfxs)
	bash $(ROOT)/deploy/deploy.sh $(filter-out $@,$(MAKECMDGOALS))

# Swallow extra goals after `make deploy <domain>` so make does not treat
# the domain key as a missing file target.
%:
	@:

update: ## Routine update: pull code, rebuild web + trade + crm, restart + caddy
	git pull && $(DC) build app trade crm && $(DC) up -d app trade crm caddy

restart-app: ## Restart the app container only (no rebuild, no seed)
	$(DC) restart app

only-env: ## Recreate web + trade + crm from .env.production changes (no rebuild)
	$(DC) up -d --no-deps --force-recreate app trade crm

down: ## Stop the whole production stack
	$(DC) down

# ── Local development ─────────────────────────────────────────────────────────

dev: ## Run all app dev servers via turbo (web :3000, crm :3100, trade :3101)
	npm run dev

dev-gbfxs: ## Dev servers + GBFXS brand (http://gbfxs.localhost:3000)
	npm run dev

dev-open-gbfxs: ## Open the GBFXS local site in your browser (server must be running)
	@echo "GBFXS      → http://gbfxs.localhost:3000"
	@echo "BlackForest → http://localhost:3000"
	@if command -v open >/dev/null 2>&1; then open http://gbfxs.localhost:3000; fi

stop: ## Stop local dev servers (web :3000, crm :3100, trade :3101)
	@for port in 3000 3100 3101; do \
	  lsof -ti tcp:$$port | xargs kill 2>/dev/null || true; \
	done

# ── Status & logs ─────────────────────────────────────────────────────────────

ps: ## Status of all services
	$(DC) ps

logs: ## Tail app + caddy logs together
	$(DC) logs -f app caddy

log-app: ## Tail app logs
	$(DC) logs -f app

log-caddy: ## Tail caddy (proxy/TLS) logs
	$(DC) logs -f caddy

log-crm: ## Tail CRM app logs
	$(DC) logs -f crm

log-trade: ## Tail trade app logs
	$(DC) logs -f trade

diagnose: ## Layer-by-layer outage diagnostic (seed, logs, health, ports)
	@echo "=== 1. Is deploy.sh current (has seed + CRM steps)? ==="
	@grep -q "db:seed" $(ROOT)/deploy/deploy.sh && echo "[OK] seed step present" || echo "[FAIL] OLD deploy.sh — git pull"
	@echo "=== 2. Why is the app failing? (last 40 log lines) ==="
	@$(DC) logs --tail=40 app
	@echo "=== 3. Did instruments get seeded? (expect 45) ==="
	@$(DC) exec -T postgres psql -U $${POSTGRES_USER:-blackforrestt} -d blackforrestt -c 'SELECT COUNT(*) AS instruments FROM "Instrument";'
	@echo "=== 4. App container status (restart-looping?) ==="
	@docker ps -a --filter "name=app" --format '{{.Names}}\t{{.Status}}'
	@echo "=== 5. What does the health endpoint say? ==="
	@$(DC) exec app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log).catch(e=>console.error(e.message))"
	@echo "=== 6. Are 80/443 bound? ==="
	@sudo ss -ltnp | grep -E ':80|:443' || echo "(nothing on 80/443 — Caddy not started)"

preflight: ## Fail-closed production readiness check (same gate deploy.sh runs)
	$(DC) run --rm app npm run production:check

auth-doctor: ## Verify Auth.js origin, DB, identities, admins, Redis
	$(DC) exec app npm run auth:doctor

env-verify: ## Check .env.production for leftover placeholders
	@grep -nE "replace-with|resend_api_key_goes_here|ChangeMe" $(ROOT)/.env.production && { echo "[FAIL] placeholders remain — fix before deploying"; exit 1; } || echo "[OK] no placeholders found"

health: ## Hit the public health endpoint
	curl -sS https://$(shell grep -E '^DOMAIN=' $(ROOT)/.env.production | head -1 | cut -d= -f2)/api/health; echo

# ── Database & admin operations ──────────────────────────────────────────────

psql: ## Interactive PostgreSQL shell in the postgres container
	$(DC) exec postgres psql -U $${POSTGRES_USER:-blackforrestt} -d $${POSTGRES_DB:-blackforrestt}

studio: ## Prisma Studio on 127.0.0.1:5555 (SSH-tunnel: ssh -L 5555:localhost:5555 host)
	$(DC) run --rm --no-deps -p 127.0.0.1:5555:5555 app npx prisma studio --hostname 0.0.0.0 --port 5555

migrate: ## Apply pending Prisma migrations (same step deploy.sh runs)
	$(DC) run --rm app npx prisma migrate deploy

seed: ## (Re)seed tradeable instruments — idempotent
	$(DC) run --rm app npm run db:seed

promote-admin: ## Promote an admin: make promote-admin E=user@example.com
	@if [ -z "$(E)" ]; then echo "Usage: make promote-admin E=<email>"; exit 1; fi
	$(DC) exec app node --import tsx scripts/promote-admin.ts $(E)

# ── CRM module operations (blckforest_crm database) ──────────────────────────

crm-psql: ## Interactive PostgreSQL shell in the CRM database
	$(DC) exec postgres psql -U $${POSTGRES_USER:-blackforrestt} -d blckforest_crm

crm-migrate: ## Apply pending CRM Prisma migrations (deploy.sh runs this too)
	$(DC) run --rm crm npx prisma migrate deploy

crm-grant: ## Roll out new CRM role permissions additively (idempotent)
	bash $(ROOT)/deploy/crm-grant-permissions.sh

crm-seed: ## Bootstrap the CRM database (roles + first demo users) — change passwords after!
	docker build --target builder -t blckforest-crm-seed:tmp $(ROOT)/apps/crm
	PG_CID=$$($(DC) ps -q postgres); \
	NET=$$(docker inspect -f '{{range $$k, $$v := .NetworkSettings.Networks}}{{$$k}}{{end}}' $$PG_CID); \
	if [ -z "$$NET" ]; then echo "Cannot resolve the postgres network — run make deploy first."; exit 1; fi; \
	CRM_DB=$$(sed -n 's/^CRM_DATABASE_URL=//p' $(ROOT)/.env.production | head -1 | sed -e 's/^"//' -e 's/"$$//'); \
	PGPWD=$$(sed -n 's/^POSTGRES_PASSWORD=//p' $(ROOT)/.env.production | head -1 | sed -e 's/^"//' -e 's/"$$//'); \
	docker run --rm --network $$NET \
	  -e DATABASE_URL="$${CRM_DB:-postgresql://blackforrestt:$${PGPWD}@postgres:5432/blckforest_crm}" \
	  blckforest-crm-seed:tmp sh -c "npx prisma migrate deploy && node --import tsx prisma/seed.ts"

# Clean production bootstrap: structural minimum (roles/statuses/pipeline) +
# ONE SUPER_ADMIN — no demo users or demo records. Set CRM_ADMIN_EMAIL /
# CRM_ADMIN_PASSWORD (a strong password is generated+printed if omitted).
# Existing admins keep their password on re-runs. Add staff from Settings → Users.
crm-seed-admin: ## CRM admin-only bootstrap (no demo data); CRM_ADMIN_EMAIL/CRM_ADMIN_PASSWORD override defaults
	docker build --target builder -t blckforest-crm-seed:tmp $(ROOT)/apps/crm
	PG_CID=$$($(DC) ps -q postgres); \
	NET=$$(docker inspect -f '{{range $$k, $$v := .NetworkSettings.Networks}}{{$$k}}{{end}}' $$PG_CID); \
	if [ -z "$$NET" ]; then echo "Cannot resolve the postgres network — run make deploy first."; exit 1; fi; \
	CRM_DB=$$(sed -n 's/^CRM_DATABASE_URL=//p' $(ROOT)/.env.production | head -1 | sed -e 's/^"//' -e 's/"$$//'); \
	PGPWD=$$(sed -n 's/^POSTGRES_PASSWORD=//p' $(ROOT)/.env.production | head -1 | sed -e 's/^"//' -e 's/"$$//'); \
	docker run --rm --network $$NET \
	  -e DATABASE_URL="$${CRM_DB:-postgresql://blackforrestt:$${PGPWD}@postgres:5432/blckforest_crm}" \
	  -e CRM_ADMIN_EMAIL="$${CRM_ADMIN_EMAIL:-}" \
	  -e CRM_ADMIN_PASSWORD="$${CRM_ADMIN_PASSWORD:-}" \
	  blckforest-crm-seed:tmp sh -c "npx prisma migrate deploy && node --import tsx prisma/seed.ts --admin-only"

# ── Backup & restore ─────────────────────────────────────────────────────────

backup: ## Backup databases + data files (override destination with DEST=...)
	bash $(ROOT)/deploy/backup.sh "$(DEST)"

restore: ## Destructive full restore (BACKUP=... CONFIRM_RESTORE=YES)
	@test -n "$(BACKUP)" || { echo "Usage: make restore BACKUP=/path/to/backup CONFIRM_RESTORE=YES" >&2; exit 2; }
	@CONFIRM_RESTORE="$(CONFIRM_RESTORE)" bash $(ROOT)/deploy/restore.sh "$(BACKUP)"

# ── Validation ───────────────────────────────────────────────────────────────

test: ## Unit tests via turbo (apps that define test:unit — currently web only)
	npm test

test-crm: ## CRM service-layer suites (needs local Postgres blckforest_crm)
	cd $(ROOT)/apps/crm && npm run test:all

test-fast: ## Quick web suites: multibrand + admin + payments + email (needs local Postgres)
	cd $(ROOT)/apps/web && npm run test:multibrand && npm run test:admin && npm run test:payments && npm run test:email-templates

lint: ## ESLint (zero warnings enforced)
	npm run lint

typecheck: ## TypeScript strict check
	npm run typecheck

# ── Multi-brand / proxy helpers ──────────────────────────────────────────────

caddy-render: ## Re-render deploy/caddy/render/Caddyfile from the domain manifests
	bash $(ROOT)/deploy/render-caddy.sh $(ROOT)/.env.production

caddy-validate: ## Validate the rendered Caddy config with the official image
	docker run --rm -v $(ROOT)/deploy/caddy/render/Caddyfile:/etc/caddy/Caddyfile:ro \
		caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile

# Simple nano 
clear-env-production:
	: > .env.production

# Redact sensitive values in .env.production (for sharing or screenshots)
redact-env-production:
	@sed -E 's/(PASSWORD|SECRET|TOKEN|KEY)=.*/\1=***REDACTED***/' .env.production.sample.saved 