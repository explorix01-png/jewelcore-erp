// This device's vault: the key that encrypts the local database, protected by the login password and the PIN.
//
//  - First password sign-in on a device: a new random data key is made and stored wrapped by the password.
//  - The user then sets a numeric PIN; the key is also stored wrapped by the PIN.
//  - Opening the app later (also offline): the PIN (or the password) unwraps the key. 5 wrong PINs → password needed;
//    10 wrong attempts in total → this device's copy is wiped and a full sign-in is needed (data is on the server).
//  - The key stays in memory while the app runs (sync keeps working behind the lock screen); for the life of the
//    window it is also kept in sessionStorage so a reload does not ask again, and removed whenever the app locks.
import { kvGetPlain, kvSetPlain, sealLegacyRows, clearRecordCache } from "@/offline/store";
import { wipe } from "@/offline/idb";
import { sealLegacyQueue } from "@/offline/queue";
import {
  newDataKey, wrapWithSecret, unwrapWithSecret, setDataKey, getDataKey, exportRaw, importRaw, toB64, fromB64,
} from "@/offline/cipher";

const VAULT = "vault";
const SESSION_KEY = "jx_session_key";
export const PIN_ATTEMPTS_BEFORE_PASSWORD = 5;
export const MAX_ATTEMPTS = 10;

// ---- device identity (sent with every password sign-in; the server lists and can remove devices)

export function deviceId() {
  let id = localStorage.getItem("jx_device_id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("jx_device_id", id);
  }
  return id;
}

function defaultDeviceName() {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Windows/.test(ua) ? "Windows PC"
    : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux PC" : "Device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${os} · ${browser}`;
}
export const deviceName = () => localStorage.getItem("jx_device_name") || defaultDeviceName();
export const setDeviceName = (name) => localStorage.setItem("jx_device_name", String(name || "").slice(0, 60));

// ---- vault

export const readVault = () => kvGetPlain(VAULT).catch(() => undefined);
const writeVault = (v) => kvSetPlain(VAULT, v);

export function tokenUserId(token) {
  try {
    const payload = JSON.parse(atob(String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.id || null;
  } catch {
    return null;
  }
}

async function activate(key) {
  setDataKey(key);
  clearRecordCache();
  sessionStorage.setItem(SESSION_KEY, toB64(await exportRaw(key)));
  await sealLegacyRows().catch(() => {});
  await sealLegacyQueue().catch(() => {});
}

/** Removes the key from this window's session (the app is locked or signed out). Memory copy is dropped only on sign-out. */
export function forgetSessionKey() { sessionStorage.removeItem(SESSION_KEY); }

/** Restores the key after a reload in the same window. */
export async function resumeSession(vault) {
  const raw = sessionStorage.getItem(SESSION_KEY);
  if (!raw || !vault) return false;
  try {
    setDataKey(await importRaw(fromB64(raw)));
    return true;
  } catch {
    forgetSessionKey();
    return false;
  }
}

/**
 * After a successful password sign-in. Returns 'ready' (key unlocked), or 'needs-pin' when this device holds
 * changes protected by an older password: the PIN then unlocks them.
 */
const LEGACY_USER = "jx_legacy_user";
/** Signed in before device encryption existed: remember who, drop the session, keep the data for that user. */
export function retireLegacySession(token) {
  localStorage.setItem(LEGACY_USER, tokenUserId(token) || "unknown");
  localStorage.removeItem("token");
}

export async function openVaultAfterLogin(user, password) {
  const v = await readVault();
  if (v && v.userId === user.id) {
    const key = await unwrapWithSecret(v.pwd, password);
    if (key) {
      await writeVault({ ...v, fails: 0, email: user.email, name: user.full_name || v.name });
      await activate(key);
      return "ready";
    }
    if (v.pin) return "needs-pin"; // password changed elsewhere: the PIN still opens this device's data
  }
  // Another user's (or unreadable) data on this device: start clean. A device that was signed in before
  // encryption existed keeps its copy (and unsynced changes) only for the same user.
  const legacyUser = localStorage.getItem(LEGACY_USER);
  if (v || (legacyUser && legacyUser !== user.id)) {
    await wipe();
    localStorage.removeItem("active_shop_id");
    localStorage.removeItem("active_tenant_id");
  }
  localStorage.removeItem(LEGACY_USER);
  const key = await newDataKey();
  await writeVault({
    v: 1, userId: user.id, email: user.email, name: user.full_name || "",
    pwd: await wrapWithSecret(key, password), pin: null, pinLength: null, fails: 0, autoLockMin: 5,
    created: new Date().toISOString(),
  });
  await activate(key);
  return "ready";
}

async function failAttempt(v) {
  const fails = (v.fails || 0) + 1;
  if (fails >= MAX_ATTEMPTS) {
    await wipeDevice();
    return { ok: false, wiped: true };
  }
  await writeVault({ ...v, fails });
  return { ok: false, fails, pinBlocked: fails >= PIN_ATTEMPTS_BEFORE_PASSWORD, remaining: MAX_ATTEMPTS - fails };
}

export async function unlockWithPin(pin) {
  const v = await readVault();
  if (!v || !v.pin) return { ok: false };
  if ((v.fails || 0) >= PIN_ATTEMPTS_BEFORE_PASSWORD) return { ok: false, pinBlocked: true, fails: v.fails, remaining: MAX_ATTEMPTS - v.fails };
  const key = await unwrapWithSecret(v.pin, pin);
  if (!key) return failAttempt(v);
  await writeVault({ ...v, fails: 0 });
  await activate(key);
  return { ok: true };
}

export async function unlockWithPassword(password) {
  const v = await readVault();
  if (!v) return { ok: false };
  const key = await unwrapWithSecret(v.pwd, password);
  if (!key) return failAttempt(v);
  await writeVault({ ...v, fails: 0 });
  await activate(key);
  return { ok: true };
}

export async function setPin(pin) {
  const key = getDataKey();
  const v = await readVault();
  if (!key || !v) throw new Error("Unlock the device first");
  if (!/^\d{4,6}$/.test(String(pin))) throw new Error("PIN must be 4 to 6 digits");
  await writeVault({ ...v, pin: await wrapWithSecret(key, String(pin)), pinLength: String(pin).length, fails: 0 });
}

/** After the login password is changed on this device, the new password opens the vault too. */
export async function rewrapPassword(newPassword) {
  const key = getDataKey();
  const v = await readVault();
  if (!key || !v) return;
  await writeVault({ ...v, pwd: await wrapWithSecret(key, newPassword) });
}

export async function setAutoLockMinutes(min) {
  const v = await readVault();
  if (v) await writeVault({ ...v, autoLockMin: Number(min) || 0 });
}

/** Signs this device out and deletes everything stored on it. */
export async function wipeDevice() {
  setDataKey(null);
  forgetSessionKey();
  localStorage.removeItem("token");
  localStorage.removeItem("active_shop_id");
  localStorage.removeItem("active_tenant_id");
  await wipe();
}
