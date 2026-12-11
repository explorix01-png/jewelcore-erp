import React, { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { api } from "@/api/client";
import AuthLayout, { AuthInput, AuthSubmit, AuthError } from "@/components/AuthLayout";
import { safeReturnTo, sanitizeInternalPath } from "@/lib/authReturnTo";
import { useAuth } from "@/lib/AuthContext";

// Registration signs the new account in straight away (there is no email verification step).
// A new account then creates its shop on the onboarding screen, or is added to a shop by its owner.
export default function Register() {
  const { isAuthenticated, isLoadingAuth } = useAuth();
  const [form, setForm] = useState({ full_name: "", email: "", password: "", confirm: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const returnTo = safeReturnTo();
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  if (isAuthenticated && !isLoadingAuth) {
    const dest = returnTo && returnTo !== "/register" && returnTo !== "/login" ? returnTo : "/";
    return <Navigate to={dest} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (form.password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (form.password !== form.confirm) {
      setError("Passwords do not match");
      return;
    }
    setLoading(true);
    try {
      await api.auth.register({ email: form.email.trim(), password: form.password, full_name: form.full_name.trim() });
      window.location.href = sanitizeInternalPath(returnTo, "/");
    } catch (err) {
      setError(err.isNetworkError ? "No internet connection. Creating an account needs the internet." : err.message || "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  const loginTarget = "/login" + (returnTo !== "/" ? "?returnTo=" + encodeURIComponent(returnTo) : "");

  return (
    <AuthLayout
      wide
      title="Create your account"
      subtitle="Next you set up your shop: name, GST details and invoice settings."
      footer={<>Already registered?<Link to={loginTarget}>Sign in</Link></>}
    >
      <form className="auth-form" onSubmit={handleSubmit}>
        <AuthError>{error}</AuthError>
        <div className="auth-row">
          <AuthInput icon="user" label="Your name" value={form.full_name} onChange={set("full_name")} required autoFocus autoComplete="name" />
          <AuthInput icon="mail" label="Email (used to sign in)" type="email" value={form.email} onChange={set("email")} required autoComplete="email" />
        </div>
        <div className="auth-row">
          <AuthInput icon="lock" label="Password (8+ characters)" type="password" value={form.password} onChange={set("password")} required minLength={8} autoComplete="new-password" />
          <AuthInput icon="lock" label="Confirm password" type="password" value={form.confirm} onChange={set("confirm")} required minLength={8} autoComplete="new-password" />
        </div>
        <AuthSubmit busy={loading}>{loading ? "Creating account…" : "Create account"}</AuthSubmit>
      </form>
    </AuthLayout>
  );
}
