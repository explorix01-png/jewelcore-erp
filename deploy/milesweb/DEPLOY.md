# Deploying JewelX on MilesWeb (mPanel)

JewelX runs as its **own Node.js app** at `https://jewelx.explorixsolutions.in`, next to the existing
Explorix Jewel ERP app (which keeps `jewelcore-erp.explorixsolutions.in` and is not touched).
It uses the same PostgreSQL database, in its **own schema `jewelx`** (already created, tables ready, no users yet).

```
browser ──► jewelx.explorixsolutions.in ──► bridge/index.php (PHP) ──► JewelX Node app on 127.0.0.1:3001 ──► PostgreSQL schema jewelx
```

## 1. Build the release (on your PC)

```bash
cd legacy-erp
node deploy/build-release.mjs
```

This creates `release/jewelx.zip` with `server/`, `dist/` (the app), `package.json` (server packages only),
`.env.example`, `bridge/` and this guide. It never contains `.env`, `node_modules` or uploads.

## 2. Subdomain and HTTPS

1. mPanel → **Domains → Subdomains** → create `jewelx.explorixsolutions.in`. Note its document root
   (for example `~/jewelx.explorixsolutions.in`).
2. mPanel → **SSL & Security** → issue the free certificate for `jewelx.explorixsolutions.in` and turn on **Force HTTPS**.
   HTTPS is required: without it browsers do not install the app or run it offline.

## 3. Upload

mPanel → **File Manager** → your home folder (not `public_html`) → upload `jewelx.zip` → **Extract**.
You get `~/jewelx/`: rename it to `~/jewelx-app/` so the app folder never overlaps the subdomain's web folder (`.env` must not be web-visible).

## 4. Create the Node.js app

mPanel → **Node.js** → **Create application**:

| Setting | Value |
|---|---|
| Node.js version | 20 or 22 |
| Application mode | Production |
| Application root | `jewelx-app` |
| Application URL | `jewelx.explorixsolutions.in` (if offered; traffic arrives through the bridge either way) |
| Startup file | `server/server.js` |

**Environment variables** (or create `~/jewelx-app/.env` from `.env.example`):

```
NODE_ENV=production
DATABASE_URL=postgres://explorix1_jewel:<URL-ENCODED-PASSWORD>@45.199.139.25:5432/explorix1_jewel_erp
DATABASE_SCHEMA=jewelx
DATABASE_SSL=false
PG_MAX_CONNECTIONS=5
JWT_SECRET=<new 64+ random characters, NOT the other app's secret>
APP_PORT=3001
CORS_ORIGIN=https://jewelx.explorixsolutions.in
UPLOADS_DIR=/home/<your-user>/jewelx-uploads
```

- Same database user and password as the existing app; `DATABASE_SCHEMA=jewelx` keeps the data separate.
- Generate the secret: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
- `APP_PORT=3001` must match `UPSTREAM` in `bridge/index.php`. Change both if 3001 is taken.

Then **Run NPM Install** and **Start**.

## 5. Bridge

Copy `~/jewelx-app/bridge/index.php` and `~/jewelx-app/bridge/.htaccess` into the subdomain's document root
(`~/jewelx.explorixsolutions.in/`). Show hidden files in File Manager to see `.htaccess`.

Check `https://jewelx.explorixsolutions.in/api/health`. It returns `{"ok":true,...}` once the app has started.

## 6. First account: do this immediately

Open `https://jewelx.explorixsolutions.in/register` and create **your own** account first.
The first account on the new schema becomes the **platform owner** (can open every shop and reset shop owners'
passwords). Do not let a client register before you.

Then each client registers their own account and creates their shop on the onboarding screen; they become that
shop's admin. Shop data is fully separated per shop.

Staff: the shop admin adds them in **Admin Control → Invite user** with a starting password, and can reset it later
(key icon). Everyone can change their own password under the key icon next to Log out.

## 7. Installing the app

- **Laptop / PC (Chrome or Edge):** open the site → install icon in the address bar → **Install**. JewelX gets its own
  window and desktop/Start-menu icon.
- **Android (Chrome):** menu → **Install app**.
- **iPhone / iPad (Safari):** Share → **Add to Home Screen**.

## 8. Working offline

- Sign in once **with internet** on each device. JewelX then copies the shop's data to the device.
- Without internet the app opens and works: billing, customers, stock, payments, orders, karagir, rates.
- **Bills made offline are PROVISIONAL** (printed as "Provisional bill, not a tax invoice"). They get their real
  GST invoice number automatically when the device is back online.
- Changes sync automatically, oldest first. **Offline changes** (`/sync`, or the banner) lists anything waiting and
  anything the server refused (e.g. an item already sold from another device), with Retry / Discard.
- Need internet: sign-in, purchases, data import/export/backup, user management, bill delete/cancel, returns/exchange,
  WhatsApp sending, voice assistant.
- Signing out removes the shop's data from that device (shared computers). Sync first: the app warns if changes are waiting.

## 9. Updating

1. `node deploy/build-release.mjs` on your PC.
2. Upload the new zip and extract it over `~/jewelx-app/` (your `.env` is not in the zip and stays).
3. **Run NPM Install** (only if packages changed), then **Restart**.

Open apps show "A new version of JewelX is ready → Reload"; nothing reloads in the middle of a bill.

## 10. Backups

- pgAdmin on your PC: `45.199.139.25:5432`, database `explorix1_jewel_erp` → right-click schema **jewelx** → **Backup…**.
- Command line: `pg_dump -h 45.199.139.25 -U explorix1_jewel -n jewelx -Fc explorix1_jewel_erp > jewelx.dump`.
- In the app: **Data Management → Backup** (JSON per shop).

## If the second Node.js app does not start

Some mPanel plans run only one Node.js app per account. If `/api/health` shows the bridge message
"JewelX is starting or unavailable" and the app's log shows it never started, the fallback is to let the existing
Explorix app start JewelX as a companion process on port 3001 (a small, optional change to that app). Ask before
changing the existing app.
