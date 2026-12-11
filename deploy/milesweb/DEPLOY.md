# Deploying JewelX on MilesWeb (mPanel)

JewelX runs at `https://jewelx.explorixsolutions.in`, beside the existing Explorix Jewel ERP app (which keeps
`jewelcore-erp.explorixsolutions.in`). Both live in the same MilesWeb site container (SSH user `explorix1`)
and the same PostgreSQL database; JewelX uses its **own schema `jewelx`**.

```
browser ──► jewelx.explorixsolutions.in ──► ~/jewelx/index.php (PHP bridge) ──► JewelX on 127.0.0.1:3001 ──► schema jewelx
```

## What is on the server

| Path | What |
|---|---|
| `~/jewelx-app/` | The app: `server/`, `dist/`, `node_modules/`, `.env` (mode 600), `keep-running.sh`, `jewelx.log` |
| `~/jewelx/` | Web folder (document root) of the subdomain: `index.php` + `.htaccess` bridge, `error_pages/` |
| `~/jewelx-uploads/` | Uploaded logos and images (`UPLOADS_DIR`) |

### How JewelX stays running

The container runs one built-in Node app (Explorix Jewel ERP, `npm start` in `~/explorix-jewel-erp`).
Its `package.json` has a `prestart` step that launches `~/jewelx-app/keep-running.sh` in the background, so
JewelX starts with every container restart. The script:

- runs one copy only (lock file; extra launches exit at once),
- restarts JewelX 5 seconds after it stops,
- does nothing if `~/jewelx-app` is missing, so it can never stop the other app from starting.

The same `prestart` line is in `backend/package.json` of the Explorix Jewel ERP project, so that app's future
releases keep it. On Windows and anywhere without `../jewelx-app/keep-running.sh` it does nothing.

If mPanel ever offers a second Node.js app, you can use that instead (application root `jewelx-app`, startup file
`server/server.js`, Node 22) and remove the `prestart` line.

## 1. Build the release (on your PC)

```bash
cd legacy-erp
npm run release
```

This creates `release/jewelx.zip` with `server/`, `dist/` (the app), `package.json` (server packages only),
`keep-running.sh`, `.env.example`, `bridge/` and this guide. It never contains `.env`, `node_modules` or uploads.

## 2. Subdomain and HTTPS (mPanel, one time)

1. mPanel → **Manage Websites** → add the subdomain `jewelx.explorixsolutions.in` with document root **`jewelx`**
   (the folder already holds the bridge).
2. mPanel → **SSL & Security** → issue the free certificate for `jewelx.explorixsolutions.in` and turn on **Force HTTPS**.
   HTTPS is required: without it browsers do not install the app or run it offline.

Check `https://jewelx.explorixsolutions.in/api/health`. It returns `{"ok":true,...}`.

## 3. Settings (`~/jewelx-app/.env`)

```
NODE_ENV=production
DATABASE_URL=<same as ~/explorix-jewel-erp/.env>
DATABASE_SCHEMA=jewelx
DATABASE_SSL=false
PG_MAX_CONNECTIONS=5
JWT_SECRET=<its own 96-character random value; changing it signs everyone out>
APP_PORT=3001
CORS_ORIGIN=https://jewelx.explorixsolutions.in
UPLOADS_DIR=<home>/jewelx-uploads
LOG_LEVEL=info
```

`APP_PORT=3001` must match `UPSTREAM` in `~/jewelx/index.php`.

## 4. First account: do this immediately

Open `https://jewelx.explorixsolutions.in/register` and create **your own** account first.
The first account on the new schema becomes the **platform owner** (can open every shop and reset shop owners'
passwords). Do not let a client register before you.

Then each client registers their own account and creates their shop on the onboarding screen; they become that
shop's admin. Shop data is fully separated per shop.

Staff: the shop admin adds them in **Admin Control → Invite user** with a starting password, and can reset it later
(key icon). Everyone can change their own password under the key icon next to Log out.

## 5. Installing the app

- **Laptop / PC (Chrome or Edge):** open the site → install icon in the address bar → **Install**. JewelX gets its own
  window and desktop/Start-menu icon.
- **Android (Chrome):** menu → **Install app**.
- **iPhone / iPad (Safari):** Share → **Add to Home Screen**.

## 6. Working offline

- Sign in once **with internet** on each device. JewelX then copies the shop's data to the device.
- Without internet the app opens and works: billing, customers, stock, payments, orders, karagir, rates.
- **Bills made offline are PROVISIONAL** (printed as "Provisional bill, not a tax invoice"). They get their real
  GST invoice number automatically when the device is back online.
- Changes sync automatically, oldest first. **Offline changes** (`/sync`, or the banner) lists anything waiting and
  anything the server refused (e.g. an item already sold from another device), with Retry / Discard.
- Need internet: sign-in, purchases, data import/export/backup, user management, bill delete/cancel, returns/exchange,
  WhatsApp sending, voice assistant.
- Signing out removes the shop's data from that device (shared computers). Sync first: the app warns if changes are waiting.

## 7. Updating

1. `npm run release` on your PC.
2. Upload `release/jewelx.zip` to the home folder (File Manager or `scp`), then over SSH:
   ```bash
   cd ~ && rm -rf jewelx-unpack && mkdir jewelx-unpack && unzip -q jewelx.zip -d jewelx-unpack
   cp -r jewelx-unpack/jewelx/. jewelx-app/ && rm -rf jewelx-unpack   # .env is not in the zip and stays
   cd jewelx-app && npm install --omit=dev   # only needed when packages changed
   pkill -f 'v22.*/bin/node server/server.js'   # keep-running.sh starts the new version within 5 s
   ```
   (Restarting the site from mPanel also works: JewelX comes back with it.)

Open apps show "A new version of JewelX is ready → Reload"; nothing reloads in the middle of a bill.

## 8. Backups

- pgAdmin on your PC: `45.199.139.25:5432`, database `explorix1_jewel_erp` → right-click schema **jewelx** → **Backup…**.
- Command line: `pg_dump -h 45.199.139.25 -U explorix1_jewel -n jewelx -Fc explorix1_jewel_erp > jewelx.dump`.
- In the app: **Data Management → Backup** (JSON per shop).

