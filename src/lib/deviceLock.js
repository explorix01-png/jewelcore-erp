// Screen lock: the app locks after a period without use (default 5 minutes), when it has been in the background
// that long, or from "Lock screen" in the user menu. Unlocking needs the PIN (or the password).
import { forgetSessionKey } from "@/lib/deviceVault";

let locked = false;
let minutes = 5;
let lastActivity = Date.now();
let hiddenAt = null;
let timer = null;
const listeners = new Set();

const emit = () => listeners.forEach((fn) => fn(locked));
export const isLocked = () => locked;
export function onLockChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function lockNow() {
  if (locked) return;
  locked = true;
  forgetSessionKey(); // a reload while locked must ask for the PIN again
  emit();
}

export function markUnlocked() {
  locked = false;
  lastActivity = Date.now();
  emit();
}

export function setAutoLock(min) { minutes = Number(min) || 0; }

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "mousemove"];
const touch = () => { if (!locked) lastActivity = Date.now(); };

function onVisibility() {
  if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
  if (hiddenAt && minutes > 0 && Date.now() - hiddenAt >= minutes * 60000) lockNow();
  hiddenAt = null;
}

/** Starts watching for inactivity (idempotent). */
export function startInactivityWatch(initialMinutes) {
  if (initialMinutes !== undefined) setAutoLock(initialMinutes);
  if (timer) return;
  ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true }));
  document.addEventListener("visibilitychange", onVisibility);
  timer = setInterval(() => {
    if (!locked && minutes > 0 && Date.now() - lastActivity >= minutes * 60000) lockNow();
  }, 15000);
}
