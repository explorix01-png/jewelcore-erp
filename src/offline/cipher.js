// Encryption of the device's local database.
// Every record, queued change and cached response is stored as AES-256-GCM ciphertext. The data key lives only
// in memory while the app is unlocked; on disk it exists only wrapped by the PIN and by the login password
// (see src/lib/deviceVault.js). Without one of those, the local database is unreadable.

let dataKey = null;
const listeners = new Set();

export class LockedError extends Error {
  constructor() { super("This device is locked. Unlock it with your PIN."); this.name = "LockedError"; this.isLocked = true; }
}

export function setDataKey(key) {
  dataKey = key || null;
  listeners.forEach((fn) => fn(Boolean(dataKey)));
}
export const hasDataKey = () => Boolean(dataKey);
export const getDataKey = () => dataKey;
export function onKeyChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Encrypts any JSON value. Returns {iv, ct} (binary, stored as-is in IndexedDB). */
export async function seal(value, key = dataKey) {
  if (!key) throw new LockedError();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(value === undefined ? null : value)));
  return { iv, ct: new Uint8Array(ct) };
}

export async function unseal(box, key = dataKey) {
  if (!box) return undefined;
  if (!key) throw new LockedError();
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv }, key, box.ct);
  return JSON.parse(dec.decode(pt));
}

export const isSealed = (v) => Boolean(v && v.iv && v.ct && (v.ct instanceof Uint8Array || v.ct instanceof ArrayBuffer));

// ---- key derivation / wrapping (used by the vault and by encrypted backups)

export function randomBytes(n) { return crypto.getRandomValues(new Uint8Array(n)); }

export async function deriveKey(secret, salt, iterations = 310000) {
  const base = await crypto.subtle.importKey("raw", enc.encode(String(secret)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export async function newDataKey() {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

export async function exportRaw(key) { return new Uint8Array(await crypto.subtle.exportKey("raw", key)); }
export async function importRaw(raw) {
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, true, ["encrypt", "decrypt"]);
}

/** Wraps the data key with a key derived from `secret` (PIN or password). */
export async function wrapWithSecret(dataKeyToWrap, secret, iterations = 310000) {
  const salt = randomBytes(16);
  const kek = await deriveKey(secret, salt, iterations);
  const raw = await exportRaw(dataKeyToWrap);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, kek, raw));
  return { salt, iv, ct, iterations };
}

/** Returns the data key, or null when the secret is wrong. */
export async function unwrapWithSecret(wrapped, secret) {
  if (!wrapped) return null;
  try {
    const kek = await deriveKey(secret, wrapped.salt, wrapped.iterations || 310000);
    const raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: wrapped.iv }, kek, wrapped.ct));
    return importRaw(raw);
  } catch {
    return null;
  }
}

export const toB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
