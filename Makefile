# Common tasks. `make help` lists them.
SHELL := /bin/bash
.DEFAULT_GOAL := help

GITLEAKS_IMAGE := ghcr.io/gitleaks/gitleaks:v8.30.1
NPM_STAMP := web/node_modules/.package-lock.json

.PHONY: help links setup up down refresh refresh-remote label sample test test-py test-web e2e e2e-deployed lint secrets web

help: ## List the targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  %-10s %s\n", $$1, $$2}'

links: # keep .venv, data and web/.next out of iCloud (no-op elsewhere)
	@./scripts/local_storage.sh

.env:
	cp .env.example .env

$(NPM_STAMP): web/package-lock.json | links
	cd web && npm ci --no-fund --no-audit

setup: links $(NPM_STAMP) ## Install Python and Node dependencies
	uv sync

up: links .env ## Start Postgres (127.0.0.1:5436) and apply migrations
	docker compose up -d --wait
	uv run engine db migrate

down: ## Stop Postgres (its data stays in the Docker volume)
	docker compose down

CITY ?= boston
SEED ?= 0

refresh: up $(NPM_STAMP) ## Fetch fresh data, build a new index, gate it on the eval, switch it live, export OSM data
	uv run engine models fetch
	cd web && npm run fetch-model
	uv run engine fetch --city $(CITY)
	uv run engine index build --city $(CITY) --no-switch
	uv run engine eval gate
	uv run engine index promote
	uv run engine export osm-attributes

refresh-remote: links $(NPM_STAMP) ## The same refresh against the database in ENV_FILE (e.g. ENV_FILE=.env.neon), with migrations first
	@test -n "$(ENV_FILE)" || { echo "set ENV_FILE, e.g. ENV_FILE=.env.neon make refresh-remote"; exit 2; }
	@test -f "$(ENV_FILE)" || { echo "$(ENV_FILE) doesn't exist"; exit 2; }
	uv run engine db migrate
	uv run engine models fetch
	cd web && npm run fetch-model
	uv run engine fetch --city $(CITY)
	uv run engine index build --city $(CITY) --no-switch
	uv run engine eval gate
	uv run engine index promote
	uv run engine export osm-attributes

label: up ## Grade pooled places for the eval (resumable)
	uv run engine eval label

sample: up ## Show 10 random live places next to their source records
	uv run engine inspect sample --n 10 --seed $(SEED)

test: test-py test-web ## Run all tests

test-py: links .env
	uv run pytest

test-web: $(NPM_STAMP) .env
	cd web && npm run fetch-model && npm test

# The e2e suites run in the installed Google Chrome; PW_CHANNEL= (empty) uses Playwright's
# own Chromium instead (npx playwright install chromium), as CI does.
PW_CHANNEL ?= chrome

e2e: $(NPM_STAMP) .env ## Run the browser suites: smoke, accessibility, keyboard (needs make up)
	cd web && npm run fetch-model && PW_CHANNEL=$(PW_CHANNEL) npm run e2e

e2e-deployed: $(NPM_STAMP) ## The browser suites against a deployment: make e2e-deployed E2E_BASE_URL=https://...
	@test -n "$(E2E_BASE_URL)" || { echo "set E2E_BASE_URL to the deployment's https:// address"; exit 2; }
	@test -f .env.deploy || { echo ".env.deploy is missing; see docs/RUNBOOK.md"; exit 2; }
	@# The suite would trip the site's rate-limit rule (docs/RUNBOOK.md "The firewall rule").
	@printf 'Pause the rate-limit rule (Vercel → bostonbites → Firewall) and press Enter '; read _
	@cd web && E2E_BASE_URL=$(E2E_BASE_URL) PW_CHANNEL=$(PW_CHANNEL) npm run e2e; status=$$?; \
		printf '\nTurn the rule back on now, then press Enter '; read _; exit $$status

lint: links $(NPM_STAMP) ## Lint and format-check Python and TypeScript
	uv run ruff check .
	uv run ruff format --check .
	cd web && npm run lint

secrets: ## Scan the whole git history for secrets (gitleaks via Docker)
	docker run --rm -v "$(CURDIR):/repo" $(GITLEAKS_IMAGE) git /repo --redact --no-banner

web: $(NPM_STAMP) .env ## Start the Next.js dev server (reads the repo's .env)
	cd web && npm run fetch-model && npm run dev
