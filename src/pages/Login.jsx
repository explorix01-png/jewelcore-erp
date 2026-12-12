import React, { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { api } from "@/api/client";
import AuthLayout, { AuthIcon, AuthInput, AuthSubmit, AuthError } from "@/components/AuthLayout";
import { safeReturnTo, sanitizeInternalPath } from "@/lib/authReturnTo";
import { useAuth } from "@/lib/AuthContext";

export default function Login() {
  const { isAuthenticated, isLoadingAuth } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Post-login destination: sanitized same-origin relative path only.
  const returnTo = safeReturnTo();

  if (isAuthenticated && !isLoadingAuth) {
    const dest = returnTo && returnTo !== "/login" ? returnTo : "/";
    return <Navigate to={dest} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.auth.loginViaEmailPassword(email.trim(), password);
      window.location.href = sanitizeInternalPath(returnTo, "/");
    } catch (err) {
      setError(err.isNetworkError
        ? "No internet connection. Sign in needs the internet the first time on this device."
        : err.message || "Invalid email or password");
    } finally {
      setLoading(false);
    }
  };

  const params = new URLSearchParams(window.location.search);
  const notice = params.get("removed") ? "This device was removed from the account, and its copy of the shop data was erased. Sign in again to use it."
    : params.get("wiped") ? "Too many wrong attempts: this device's copy of the shop data was erased for safety. Sign in to download it again."
    : params.get("secure") ? "JewelX now encrypts the shop data on each device. Sign in once to secure this device." : "";

  const registerTarget = returnTo && returnTo !== "/" && returnTo !== "/login"
    ? `/register?returnTo=${encodeURIComponent(returnTo)}`
    : "/register";

  return (
    <AuthLayout
      title="Sign in to your account"
      subtitle="Secure store login"
      footer={<>New jewellery shop?<Link to={registerTarget}>Create account</Link></>}
    >
      <form className="auth-form" onSubmit={handleSubmit}>
        {notice && !error && <div className="auth-note" role="status">{notice}</div>}
        <AuthError>{error}</AuthError>
        <AuthInput id="email" icon="user" type="email" placeholder="Email" autoComplete="username" value={email}
          onChange={(e) => setEmail(e.target.value)} required autoFocus aria-label="Email" />
        <AuthInput id="password" icon="lock" type="password" placeholder="Password" autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} required aria-label="Password" />
        <div className="auth-links"><Link to="/forgot-password" className="auth-link">Forgot password?</Link></div>
        <AuthSubmit busy={loading}>{loading ? "Signing in…" : "Sign in"}</AuthSubmit>
      </form>
      <div className="auth-secure">{AuthIcon.check}Authorized personnel only</div>
    </AuthLayout>
  );
}
