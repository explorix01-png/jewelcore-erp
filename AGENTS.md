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
- One email = one shop. The shop is decided by the signed-in account (`server/security/shopAccess.js`), never by the client: a different `x-tenant-id` gets 403 `SHOP_FORBIDDEN`, for every role. No shop lists, no switching. Memberships change only through `onboardShop` / `manageMembers`.
- Roles never come from the request body. The first account on a fresh database is the platform owner; it has no access to any shop but its own.
- Bills are created only through `finalizeBill` (idempotent by `operation_id`), never by direct entity writes.
- Do not change the purchase module (`finalizePurchase`, `src/components/purchase/*`) without the owner's go-ahead.
- Sensitive actions (list in `server/security/accountSecurity.js`, `SENSITIVE`) need the acting user's master password (header `x-master-password`, 428 otherwise); the client prompts via `src/lib/masterPrompt.js`.
- Device data is encrypted (AES-GCM, `src/offline/cipher.js`); the key is unlocked by the PIN or login password (`src/lib/deviceVault.js`). Never store shop data in IndexedDB unencrypted.
- Offline updates carry the version they were based on (`x-base-*` headers); the server refuses stale ones with 409 `CONFLICT` and notifies the owner. Never overwrite silently.

## Checks

```bash
npm run build
npm run test:security
npm run test:account
npm run test:isolation
npm run test:offline-e2e   # after npm run build
npm run test:multitenancy
npm run test:backend
```
