# Common tasks. `make help` lists them.
SHELL := /bin/bash
.DEFAULT_GOAL := help

GITLEAKS_IMAGE := ghcr.io/gitleaks/gitleaks:v8.30.1
NPM_STAMP := web/node_modules/.package-lock.json

.PHONY: help links setup up down test test-py test-web lint secrets web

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

test: test-py test-web ## Run all tests

test-py: links .env
	uv run pytest

test-web: $(NPM_STAMP)
	cd web && npm test

lint: links $(NPM_STAMP) ## Lint and format-check Python and TypeScript
	uv run ruff check .
	uv run ruff format --check .
	cd web && npm run lint

secrets: ## Scan the whole git history for secrets (gitleaks via Docker)
	docker run --rm -v "$(CURDIR):/repo" $(GITLEAKS_IMAGE) git /repo --redact --no-banner

web: $(NPM_STAMP) ## Start the Next.js dev server
	cd web && npm run dev
