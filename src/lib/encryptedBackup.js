// Encrypted backup files (.jxbackup) for a USB flash drive or external hard drive.
// The shop backup is gzip-compressed and encrypted on this device with AES-256-GCM. The key comes from the
// owner's master password (PBKDF2-SHA256), so the file is useless to anyone who finds the drive.
import { deriveKey, randomBytes } from "@/offline/cipher";

const FORMAT = "jewelx-backup";
const ITERATIONS = 310000;

function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
const canZip = () => typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";

export async function encryptBackup(backup, masterPassword) {
  let plain = new TextEncoder().encode(JSON.stringify(backup));
  const compressed = canZip();
  if (compressed) plain = await pipe(plain, new CompressionStream("gzip"));
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKey(masterPassword, salt, ITERATIONS);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  const file = {
    format: FORMAT, version: 1, created_at: new Date().toISOString(),
    kdf: { name: "PBKDF2-SHA256", iterations: ITERATIONS, salt: b64(salt) },
    cipher: { name: "AES-256-GCM", iv: b64(iv) },
    compressed: compressed ? "gzip" : null,
    data: b64(ct),
  };
  return new Blob([JSON.stringify(file)], { type: "application/octet-stream" });
}

export async function readBackupFile(file) {
  let parsed;
  try { parsed = JSON.parse(await file.text()); } catch { throw new Error("This is not a JewelX backup file."); }
  if (parsed?.format === FORMAT) return { encrypted: true, file: parsed };
  if (parsed?.data && parsed?.backup_date) return { encrypted: false, backup: parsed }; // older plain JSON backup
  throw new Error("This is not a JewelX backup file.");
}

export async function decryptBackup(file, masterPassword) {
  const key = await deriveKey(masterPassword, unb64(file.kdf.salt), file.kdf.iterations);
  let plain;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(file.cipher.iv) }, key, unb64(file.data)));
  } catch { throw new Error("Wrong master password, or the backup file is damaged."); }
  if (file.compressed === "gzip") plain = await pipe(plain, new DecompressionStream("gzip"));
  return JSON.parse(new TextDecoder().decode(plain));
}

/** Lets the owner pick the USB drive in the save dialog (Chrome / Edge); other browsers download the file. */
export async function saveBackupFile(blob, name) {
  if (typeof window.showSaveFilePicker === "function") {
    let handle;
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: name, startIn: "desktop",
        types: [{ description: "JewelX encrypted backup", accept: { "application/octet-stream": [".jxbackup"] } }],
      });
    } catch (e) {
      if (e?.name === "AbortError") return "cancelled";
      handle = null;
    }
    if (handle) {
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return "saved";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return "downloaded";
}
