import React, { useCallback, useEffect, useRef, useState } from "react";
import AuthLayout, { AuthInput, AuthSubmit, AuthError } from "@/components/AuthLayout";
import { api } from "@/api/client";
import {
  readVault, tokenUserId, resumeSession, unlockWithPin, unlockWithPassword, setPin, wipeDevice, retireLegacySession,
  PIN_ATTEMPTS_BEFORE_PASSWORD,
} from "@/lib/deviceVault";
import { lockNow, markUnlocked, onLockChange, startInactivityWatch, isLocked } from "@/lib/deviceLock";
import { registerMasterPrompt } from "@/lib/masterPrompt";
import { printRecoveryKey } from "@/lib/printRecoveryKey";
import { queueCounts } from "@/offline/queue";

const initials = (s = "") => s.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "U";

// ------------------------------------------------------------------ PIN pad

function PinPad({ length = 6, minLength = 4, value, onChange, onSubmit, error, disabled }) {
  const press = useCallback((d) => { if (!disabled && value.length < length) onChange(value + d); }, [disabled, value, length, onChange]);
  const back = useCallback(() => { if (!disabled) onChange(value.slice(0, -1)); }, [disabled, value, onChange]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.target && e.target.tagName === "INPUT") return;
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
      else if (e.key === "Backspace") { e.preventDefault(); back(); }
      else if (e.key === "Enter" && value.length >= minLength) { e.preventDefault(); onSubmit(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, back, onSubmit, value, minLength]);
  const shown = Math.max(length, value.length);
  return (
    <div>
      <div className="pin-dots" aria-label={`${value.length} digits entered`}>
        {Array.from({ length: shown }).map((_, i) => <span key={i} className={`pin-dot ${i < value.length ? "on" : ""} ${error ? "err" : ""}`} />)}
      </div>
      <div className="pin-pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" className="pin-key" onClick={() => press(d)} disabled={disabled}>{d}</button>
        ))}
        <button type="button" className="pin-key ghost" onClick={back} disabled={disabled || !value} aria-label="Delete">⌫</button>
        <button type="button" className="pin-key" onClick={() => press("0")} disabled={disabled}>0</button>
        <button type="button" className="pin-key ghost" onClick={onSubmit} disabled={disabled || value.length < minLength}>OK</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ unlock (app start, or after auto-lock)

function UnlockScreen({ vault, overlay, onUnlocked }) {
  const [pin, setPinValue] = useState("");
  const [password, setPassword] = useState("");
  const [usePassword, setUsePassword] = useState(!vault.pin || (vault.fails || 0) >= PIN_ATTEMPTS_BEFORE_PASSWORD);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const handle = async (result) => {
    if (result.ok) { onUnlocked(); return; }
    if (result.wiped) { window.location.href = "/login?wiped=1"; return; }
    if (result.pinBlocked) setUsePassword(true);
    setError(result.pinBlocked
      ? `Too many wrong PINs. Enter your login password. ${result.remaining} attempts left before this device's copy is erased.`
      : `Wrong ${usePassword ? "password" : "PIN"}. ${result.remaining} attempts left before this device's copy is erased.`);
  };

  const submitPin = async () => {
    if (busy || pin.length < 4) return;
    setBusy(true); setError("");
    const r = await unlockWithPin(pin);
    setBusy(false); setPinValue("");
    handle(r);
  };
  // Unlock as soon as the PIN has its full length.
  useEffect(() => { if (!usePassword && vault.pinLength && pin.length === vault.pinLength) submitPin(); }, [pin]); // eslint-disable-line react-hooks/exhaustive-deps

  const submitPassword = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    const r = await unlockWithPassword(password);
    setBusy(false); setPassword("");
    handle(r);
  };

  const signOut = async () => {
    const { pending = 0, failed = 0, conflicts = 0 } = await queueCounts().catch(() => ({}));
    const waiting = pending + failed + conflicts;
    const msg = waiting > 0
      ? `${waiting} change(s) made on this device have not reached the server. Signing out deletes them.\n\nSign out anyway?`
      : "Sign out of this device? Its local copy is deleted; sign in again with your email and password.";
    if (!window.confirm(msg)) return;
    await wipeDevice();
    window.location.href = "/login";
  };

  return (
    <>
      <AuthLayout title={overlay ? "JewelX is locked" : "Unlock JewelX"} subtitle={usePassword ? "Enter your login password" : "Enter your PIN"}
        footer={<>Not you?<button type="button" className="auth-link" style={{ marginLeft: 6 }} onClick={signOut}>Sign out of this device</button></>}
        className={overlay ? "auth-overlay" : ""}>
        <div className="auth-user">
          <span className="av">{initials(vault.name || vault.email)}</span>
          <div style={{ minWidth: 0 }}><strong>{vault.name || vault.email}</strong><span>{vault.email}</span></div>
        </div>
        <AuthError>{error}</AuthError>
        {usePassword ? (
          <form className="auth-form" onSubmit={submitPassword} style={{ marginTop: error ? 12 : 0 }}>
            <AuthInput id="unlock-password" icon="lock" type="password" placeholder="Login password" autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus aria-label="Login password" />
            <AuthSubmit busy={busy}>Unlock</AuthSubmit>
            {vault.pin && (vault.fails || 0) < PIN_ATTEMPTS_BEFORE_PASSWORD && (
              <button type="button" className="auth-link" onClick={() => { setUsePassword(false); setError(""); }}>Use PIN instead</button>
            )}
          </form>
        ) : (
          <div style={{ marginTop: error ? 12 : 0 }}>
            <PinPad length={vault.pinLength || 6} value={pin} onChange={setPinValue} onSubmit={submitPin} error={Boolean(error)} disabled={busy} />
            <div className="auth-actions">
              <button type="button" className="auth-link" onClick={() => { setUsePassword(true); setError(""); }}>Use password instead</button>
              <span style={{ fontSize: 12, color: "var(--text-3)" }}>Works without internet</span>
            </div>
          </div>
        )}
      </AuthLayout>
    </>
  );
}

// ------------------------------------------------------------------ first sign-in on this device: choose a PIN

function PinSetup({ vault, onDone }) {
  const [step, setStep] = useState("enter");
  const [first, setFirst] = useState("");
  const [pin, setPinValue] = useState("");
  const [error, setError] = useState("");

  const next = async () => {
    if (pin.length < 4) return;
    if (step === "enter") { setFirst(pin); setPinValue(""); setStep("confirm"); setError(""); return; }
    if (pin !== first) { setError("The PINs do not match. Choose your PIN again."); setFirst(""); setPinValue(""); setStep("enter"); return; }
    try {
      await setPin(pin);
      onDone();
    } catch (e) { setError(e.message); }
  };

  return (
    <AuthLayout title={step === "enter" ? "Set a PIN for this device" : "Enter the PIN again"}
      subtitle="4 to 6 digits. You will use it to open JewelX on this device, also without internet.">
      <div className="auth-user">
        <span className="av">{initials(vault.name || vault.email)}</span>
        <div style={{ minWidth: 0 }}><strong>{vault.name || vault.email}</strong><span>{vault.email}</span></div>
      </div>
      <AuthError>{error}</AuthError>
      <div style={{ marginTop: error ? 12 : 0 }}>
        <PinPad length={6} value={pin} onChange={setPinValue} onSubmit={next} error={Boolean(error)} />
      </div>
      <p className="auth-hint" style={{ textAlign: "center", marginTop: 12 }}>
        This device's copy of your shop data is encrypted. The PIN and your login password are the only ways to open it.
      </p>
    </AuthLayout>
  );
}

// ------------------------------------------------------------------ master password + printable recovery key

export function SecuritySetup({ email, shopName, onDone, allowLater = true }) {
  const [form, setForm] = useState({ password: "", master: "", confirm: "" });
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (form.master.length < 8) return setError("Master password must be at least 8 characters");
    if (form.master !== form.confirm) return setError("The master passwords do not match");
    setBusy(true);
    try {
      const r = await api.auth.setMasterPassword({ password: form.password, new_master: form.master });
      if (r.recovery_key) setKey(r.recovery_key);
      else onDone();
    } catch (err) {
      setError(err.isNetworkError ? "This needs internet. You can do it later from My account & security." : err.message);
    } finally { setBusy(false); }
  };

  if (key) {
    return (
      <AuthLayout title="Your recovery key" subtitle="Print it or write it down now. It is shown only once.">
        <div className="recovery-key">{key}</div>
        <p className="auth-hint" style={{ margin: "10px 0 14px" }}>
          If you forget both your login password and master password, this key resets them (Forgot password → Use recovery key).
        </p>
        <div className="auth-form">
          <button type="button" className="auth-secondary" onClick={() => printRecoveryKey({ key, email, shopName })}>Print recovery key</button>
          <label className="auth-check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I have printed or written down my recovery key and kept it safe.</label>
          <button type="button" className="auth-submit" disabled={!saved} onClick={onDone}>Continue</button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout wide title="Protect your account" subtitle="A master password is asked for before sensitive actions (deleting bills, resetting staff passwords, removing devices, restoring data) and can reset your login password."
      footer={allowLater ? <>Not now?<button type="button" className="auth-link" style={{ marginLeft: 6 }} onClick={onDone}>Remind me later</button></> : null}>
      <form className="auth-form" onSubmit={submit}>
        <AuthError>{error}</AuthError>
        <AuthInput icon="lock" label="Your login password (to confirm it's you)" type="password" value={form.password} onChange={set("password")} required autoComplete="current-password" />
        <div className="auth-row">
          <AuthInput icon="lock" label="New master password (8+ characters)" type="password" value={form.master} onChange={set("master")} required minLength={8} autoComplete="new-password" />
          <AuthInput icon="lock" label="Confirm master password" type="password" value={form.confirm} onChange={set("confirm")} required minLength={8} autoComplete="new-password" />
        </div>
        <p className="auth-hint" style={{ marginTop: -4 }}>Use something different from your login password. Only the shop owner should know it.</p>
        <AuthSubmit busy={busy}>Save and create recovery key</AuthSubmit>
      </form>
    </AuthLayout>
  );
}

// ------------------------------------------------------------------ master password dialog (asked by the API client)

function MasterPasswordDialog() {
  const [ask, setAsk] = useState(null); // {code, message, resolve}
  const [value, setValue] = useState("");
  useEffect(() => registerMasterPrompt(({ code, message }) => new Promise((resolve) => { setValue(""); setAsk({ code, message, resolve }); })), []);
  if (!ask) return null;
  const close = (result) => { ask.resolve(result); setAsk(null); };
  const notSet = ask.code === "MASTER_NOT_SET";
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="mp-title">
      <form className="w-full max-w-sm rounded-xl border border-border bg-white p-5 shadow-xl" onSubmit={(e) => { e.preventDefault(); if (value) close(value); }}>
        <h2 id="mp-title" className="text-base font-semibold text-foreground">{notSet ? "Master password not set" : "Master password required"}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {notSet ? "This action is protected by a master password. Set one in My account & security, then try again."
            : ask.code === "MASTER_INVALID" ? "That master password was wrong. Try again." : "This is a sensitive action. Enter your master password to continue."}
        </p>
        {!notSet && (
          <input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-label="Master password"
            className="mt-4 h-10 w-full rounded-lg border border-input px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring/30" placeholder="Master password" />
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="h-9 rounded-lg border border-border px-4 text-sm" onClick={() => close(null)}>Cancel</button>
          {notSet
            ? <button type="button" className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground" onClick={() => { close(null); window.location.href = "/account"; }}>Open My account</button>
            : <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground" disabled={!value}>Continue</button>}
        </div>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ gate

/**
 * Decides, before the app starts, whether this device may show the shop's data:
 *   not signed in → sign-in pages · first time on this device → choose a PIN · app reopened → PIN (or password)
 *   unlocked → the app, with auto-lock after inactivity.
 */
export default function DeviceGate({ children }) {
  const [state, setState] = useState("loading"); // loading | public | locked | setup-pin | security | ready
  const [vault, setVault] = useState(null);
  const [overlay, setOverlay] = useState(false);
  const askedSecurity = useRef(false);

  const refresh = useCallback(async () => setVault(await readVault()), []);

  useEffect(() => {
    (async () => {
      const token = localStorage.getItem("token");
      const v = await readVault();
      if (!token) { setState("public"); return; }
      if (!v || v.userId !== tokenUserId(token)) {
        // Signed in before device encryption existed: sign in once more; the data on the device (and any
        // unsynced change) is kept and encrypted. A vault of another user: this device starts clean.
        if (!v) retireLegacySession(token);
        else await wipeDevice();
        setState("public");
        if (!/^\/(login|register|forgot-password)/.test(window.location.pathname)) window.location.replace("/login?secure=1");
        return;
      }
      setVault(v);
      if (await resumeSession(v)) setState(v.pin ? "ready" : "setup-pin");
      else setState("locked");
    })();
  }, []);

  // After the PIN is set on a new device: offer the master password + recovery key if the account has none.
  const afterPin = useCallback(async () => {
    await refresh();
    if (askedSecurity.current) { setState("ready"); return; }
    askedSecurity.current = true;
    try {
      const s = await api.auth.security();
      setState(s.has_master ? "ready" : "security");
    } catch {
      setState("ready");
    }
  }, [refresh]);

  useEffect(() => {
    if (state !== "ready" || !vault) return undefined;
    startInactivityWatch(vault.autoLockMin ?? 5);
    setOverlay(isLocked());
    return onLockChange((l) => { setOverlay(l); if (l) refresh(); });
  }, [state, vault, refresh]);

  if (state === "loading") {
    return <div className="fixed inset-0 flex items-center justify-center"><div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" /></div>;
  }
  if (state === "public") return children;
  if (state === "locked") {
    return <UnlockScreen vault={vault} onUnlocked={async () => { markUnlocked(); const v = await readVault(); setVault(v); if (v.pin) setState("ready"); else setState("setup-pin"); }} />;
  }
  if (state === "setup-pin") return <PinSetup vault={vault} onDone={afterPin} />;
  if (state === "security") return <SecuritySetup email={vault.email} onDone={() => setState("ready")} />;

  return (
    <>
      {children}
      <MasterPasswordDialog />
      {overlay && vault && <UnlockScreen overlay vault={vault} onUnlocked={() => { markUnlocked(); setOverlay(false); }} />}
    </>
  );
}

export { lockNow };
