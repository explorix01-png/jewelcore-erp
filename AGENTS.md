# AGENTS.md

## Project

JewelX: multi-tenant jewellery ERP. React + Vite PWA (`src/`) served by an Express + PostgreSQL server (`server/`).
Self-hosted, no third-party backend platform. Production runs on MilesWeb (Node.js app + PostgreSQL schema `jewelx`).

## Layout

- `src/api/client.js`: the only API client (`api.entities.*`, `api.functions.invoke`, `api.auth.*`). Import `{ api } from "@/api/client"`.
- `src/offline/`: offline cache, change queue and sync (see README "Offline").
- `server/server.js`: auth, tenant resolution, generic entity routes, function router.
- `server/functions/*.js`: business actions (`/api/functions/<name>`), each calls `authorize(appClient, user, action)`.
- `server/db/entityService.js`: tenant-scoped JSONB document store. Field/table names are validated identifiers.
- `server/shared/permissions.js`: default-deny role → action map (admin / staff / cashier).

## Rules

- Every tenant-scoped read/write goes through `entityService.forTenant(...)` or `createClientFromRequest(req)`; never query entity tables without the tenant filter.
- Roles never come from the request body. The first account on a fresh database is the platform owner.
- Bills are created only through `finalizeBill` (idempotent by `operation_id`), never by direct entity writes.
- Do not change the purchase module (`finalizePurchase`, `src/components/purchase/*`) without the owner's go-ahead.

## Checks

```bash
npm run build
npm run test:security
npm run test:multitenancy
npm run test:backend
```
