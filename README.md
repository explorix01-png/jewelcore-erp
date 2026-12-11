# JewelX — Jewellery Store Management

JewelX is a multi-shop jewellery ERP: billing with GST, gold/silver rate and wastage
calculation, inventory and barcodes, customers and dues, schemes, repairs, reports and
invoice printing / WhatsApp sharing.

It is self-hosted (Node.js + PostgreSQL), installs as an app from the browser (PWA) and
keeps working when the internet drops: changes made offline are queued on the device and
sent to the server when the connection returns.

---

## How it fits together

| Part | Where | Notes |
| :--- | :--- | :--- |
| Web app | `src/` | React 18, Vite 6, Tailwind, Radix UI, TanStack Query |
| Offline layer | `src/offline/` | IndexedDB copy of shop data, write queue, sync engine |
| Service worker | `public/sw.js` | Precaches the whole build so the app opens with no network |
| API server | `server/server.js` | Express 4, JWT auth, generic entity CRUD + business functions |
| Database | `server/db/` | PostgreSQL (JSONB documents per entity, one schema per deployment). PGlite is used automatically in development when `DATABASE_URL` is not set |
| Deployment | `deploy/` | Release builder and MilesWeb guide |

### Shops and roles

- Every record carries a `tenant_id` (the shop). The server checks the `x-tenant-id` header
  against the user's `ShopMembership` on every request; a forged header gets nothing.
- The **first account registered on a new database becomes the platform owner** (super admin).
  Everyone after that registers as a normal user and is added to a shop by its owner.
- Shop owners add staff from **Admin Control** with a starting password, and can reset a
  staff member's password there. Users change their own password under **Account**.
  There is no email-based password reset.

### Offline behaviour

- After sign-in the app downloads the shop's working data to the device (customers, items,
  rates, settings, recent bills…), refreshed at most every 10 minutes.
- Reads come from the server when online and from the device copy when offline.
- Writes made offline (customers, bills, due collections and other allowed actions) are
  saved on the device at once, shown in the UI, and queued. Each queued write has an
  idempotency key, so a retry after a dropped connection can never create a duplicate.
- **Bills made offline are provisional.** They print as "PROVISIONAL BILL" with no GST
  invoice number. When the device syncs, the server finalises the bill, gives it the next
  real invoice number and the device swaps the provisional copy for the real one.
- The banner at the top shows offline / syncing / failed state. **Offline changes**
  (`/sync`) lists queued items and lets the user retry or discard a failed one.
- Signing out wipes the device copy. If unsynced changes exist, the user is warned first.
- When a new version is deployed, open apps show an "Update available" prompt.

The purchase module (`server/functions/finalizePurchase.js`, `src/components/purchase/`)
is online-only for now.

---

## Local development

```bash
npm install
cp .env.example .env        # leave DATABASE_URL empty to use embedded PGlite
npm run server              # API on http://localhost:3001
npm run dev                 # web app on http://localhost:5173 (proxies /api)
```

Optional dev data: `npm run seed:admin` creates a demo shop and an admin account
(development only; never run it against production).

The service worker is only registered in production builds. To try offline behaviour
locally, run `npm run build` and then `npm start`, and open http://localhost:3001.

### Environment

See `.env.example` for the full list. The important ones:

| Variable | Purpose |
| :--- | :--- |
| `NODE_ENV` | `production` on the server |
| `DATABASE_URL` | PostgreSQL connection string |
| `DATABASE_SCHEMA` | Schema holding this deployment's tables (created on first start), e.g. `jewelx` |
| `DATABASE_SSL` | `true`, `false` or `auto` |
| `JWT_SECRET` | Long random string; changing it signs everyone out |
| `APP_PORT` | Port to listen on (falls back to `PORT`, then 3001) |
| `UPLOADS_DIR` | Folder for uploaded logos and images |
| `PG_MAX_CONNECTIONS` | Pool size (keep small on shared hosting) |
| `GEMINI_API_KEY` | Optional, for the voice assistant |

Tables are created and migrated automatically when the server starts.
`npm run db:migrate` does the same without starting the server.

---

## Tests

```bash
npm run test:security       # auth, role escalation, uploads, field-name injection
npm run test:multitenancy   # cross-shop isolation
npm run test:backend        # billing, stock and ERP workflows
npm run test:auth
npm run test:postgres
npm run test:deep           # RBAC, stock deduction, returns
npm run test:offline        # replayed writes are applied exactly once
npm run test:parity         # device query engine matches the server's results
npm run test:offline-e2e    # real Chrome: go offline, create a customer and a bill, come back online
npm run lint
npm run build
```

`test:offline-e2e` needs Google Chrome installed (it uses Playwright with the Chrome
channel; set `PW_CHANNEL` to use another browser).

Known stale suites: `npm test` (expects sample barcode data that is not loaded),
`test:client` and `test:qa` (hard-coded September 2026 rate dates). Their failures are in
the tests, not the app.

---

## Deploying

Production runs on MilesWeb as its own Node.js app on its own subdomain.

```bash
npm run release             # builds the web app and writes release/jewelx.zip
```

Then follow [`deploy/milesweb/DEPLOY.md`](deploy/milesweb/DEPLOY.md). It covers the
subdomain and SSL, the Node app and environment, the PHP bridge, creating the platform
owner account, installing the app on laptops and phones, updates and backups.

### Backups

```bash
pg_dump "$DATABASE_URL" -n jewelx -F c -f jewelx_$(date +%Y%m%d).dump
pg_restore --clean --if-exists -d "$DATABASE_URL" jewelx_YYYYMMDD.dump
```

The Render staging service (`render.yaml`) is the old pre-JewelX deployment and is not
used for production.
