import React, { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/api/client";
import AuthLayout, { AuthInput, AuthSubmit, AuthError } from "@/components/AuthLayout";
import { printRecoveryKey } from "@/lib/printRecoveryKey";

// Forgotten password, without email:
//   owner → master password, or the printed recovery key (which also resets the master password);
//   staff → their shop owner resets it (Admin Control).
export default function ForgotPassword() {
  const [method, setMethod] = useState(null); // null | 'master' | 'recovery'
  const [form, setForm] = useState({ email: "", secret: "", password: "", confirm: "", master: "", masterConfirm: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null); // {recovery_key?}
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (form.password.length < 8) return setError("New password must be at least 8 characters");
    if (form.password !== form.confirm) return setError("The new passwords do not match");
    if (method === "recovery") {
      if (form.master.length < 8) return setError("New master password must be at least 8 characters");
      if (form.master !== form.masterConfirm) return setError("The new master passwords do not match");
    }
    setBusy(true);
    try {
      const r = await api.auth.recover({
        email: form.email.trim(), method, secret: form.secret, new_password: form.password,
        ...(method === "recovery" ? { new_master: form.master } : {}),
      });
      setDone(r);
    } catch (err) {
      setError(err.isNetworkError ? "This needs internet. Connect and try again." : err.message);
    } finally { setBusy(false); }
  };

  if (done) {
    return (
      <AuthLayout title="Password reset" subtitle="Sign in with your new password."
        footer={<>Ready?<Link to="/login">Sign in</Link></>}>
        {done.recovery_key ? (
          <div className="auth-form">
            <div className="auth-note">Your old recovery key no longer works. This is your new one: print it or write it down now.</div>
            <div className="recovery-key">{done.recovery_key}</div>
            <button type="button" className="auth-secondary" onClick={() => printRecoveryKey({ key: done.recovery_key, email: form.email.trim() })}>Print recovery key</button>
          </div>
        ) : <div className="auth-note">Your login password was changed.</div>}
      </AuthLayout>
    );
  }

  if (!method) {
    return (
      <AuthLayout title="Forgot your password?" subtitle="Choose how to reset it"
        footer={<>Remembered it?<Link to="/login">Back to sign in</Link></>}>
        <div className="auth-form">
          <button type="button" className="auth-secondary" onClick={() => setMethod("master")}>Use my master password</button>
          <button type="button" className="auth-secondary" onClick={() => setMethod("recovery")}>Use my printed recovery key</button>
          <div className="auth-note">
            <p><strong>Staff and cashiers:</strong> ask your shop owner. They set a new password for you in <em>Admin Control → Reset password</em>.</p>
            <p>The master password and recovery key are set up by the shop owner in <em>My account &amp; security</em>.</p>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout wide={method === "recovery"}
      title={method === "master" ? "Reset with master password" : "Reset with recovery key"}
      subtitle={method === "master" ? "Your master password lets you set a new login password." : "The recovery key resets both your login password and your master password."}
      footer={<>Other options?<button type="button" className="auth-link" style={{ marginLeft: 6 }} onClick={() => { setMethod(null); setError(""); }}>Go back</button></>}>
      <form className="auth-form" onSubmit={submit}>
        <AuthError>{error}</AuthError>
        <AuthInput icon="mail" label="Email ID" type="email" value={form.email} onChange={set("email")} required autoComplete="username" autoFocus />
        {method === "master"
          ? <AuthInput icon="lock" label="Master password" type="password" value={form.secret} onChange={set("secret")} required autoComplete="off" />
          : <AuthInput icon="lock" label="Recovery key" value={form.secret} onChange={set("secret")} required autoComplete="off" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" />}
        <div className="auth-row">
          <AuthInput icon="lock" label="New login password" type="password" value={form.password} onChange={set("password")} required minLength={8} autoComplete="new-password" />
          <AuthInput icon="lock" label="Confirm new password" type="password" value={form.confirm} onChange={set("confirm")} required minLength={8} autoComplete="new-password" />
        </div>
        {method === "recovery" && (
          <div className="auth-row">
            <AuthInput icon="lock" label="New master password" type="password" value={form.master} onChange={set("master")} required minLength={8} autoComplete="new-password" />
            <AuthInput icon="lock" label="Confirm master password" type="password" value={form.masterConfirm} onChange={set("masterConfirm")} required minLength={8} autoComplete="new-password" />
          </div>
        )}
        <AuthSubmit busy={busy}>Reset password</AuthSubmit>
      </form>
    </AuthLayout>
  );
}
