import React, { useState } from "react";
import showroom from "@/assets/login-showroom.jpg";
import "@/styles/auth.css";

const YEAR = new Date().getFullYear();

/* Small inline line icons used only inside the sign-in card. */
export const AuthIcon = {
  user: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" strokeLinecap="round" /></svg>,
  lock: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></svg>,
  mail: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></svg>,
  eye: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></svg>,
  eyeOff: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M3 3l18 18M10.6 5.6A10 10 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3.2 3.9M6.4 6.9C3.9 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1" strokeLinecap="round" /></svg>,
  check: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.7 2.7L16 9.5" strokeLinecap="round" strokeLinejoin="round" /></svg>,
};

/** Gold diamond brand mark. */
export function BrandMark({ size = 44, id = "jxGold" }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" style={{ flex: "none" }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9b866" /><stop offset=".55" stopColor="#b8913f" /><stop offset="1" stopColor="#8f6f2c" />
        </linearGradient>
      </defs>
      <g fill="none" stroke={`url(#${id})`} strokeWidth="1.6" strokeLinejoin="round">
        <path d="M24 3 45 24 24 45 3 24Z" />
        <path d="M24 9.5 38.5 24 24 38.5 9.5 24Z" opacity=".6" />
        <path d="M17 19h14l3.5 4.5L24 34 13.5 23.5Z" />
        <path d="M17 19l4 4.5h6l4-4.5M13.5 23.5h21M21 23.5 24 34l3-10.5" />
      </g>
    </svg>
  );
}

/**
 * Split sign-in layout: showroom photo on the left, card on the right.
 * `footer` renders under a divider inside the card (e.g. "New here? Create account").
 */
export default function AuthLayout({ title, subtitle, footer, wide = false, children }) {
  return (
    <div className="auth-screen">
      <aside className="auth-photo" style={{ backgroundImage: `url(${showroom})` }}>
        <div className="auth-caption">
          <h2>Billing, stock and accounts for jewellery shops.</h2>
          <p>GST invoices on live gold and silver rates · barcode stock · customers, dues, schemes and repairs. Keeps working offline.</p>
        </div>
      </aside>
      <div className="auth-panel">
        <main className={`auth-card ${wide ? "auth-card-wide" : ""}`}>
          <div className="auth-logo">
            <BrandMark />
            <div className="auth-logo-text">JewelX<small>Jewellery Store Management</small></div>
          </div>
          {(title || subtitle) && (
            <div className="auth-heading">
              {title && <h1>{title}</h1>}
              {subtitle && <p>{subtitle}</p>}
            </div>
          )}
          {children}
          {footer && <div className="auth-switch">{footer}</div>}
          <div className="auth-copy">© {YEAR} Explorix Solutions</div>
        </main>
      </div>
    </div>
  );
}

/** Text input with an optional leading icon, label, hint and a show/hide toggle for passwords. */
export function AuthInput({ icon, label, hint, type = "text", ...props }) {
  const [show, setShow] = useState(false);
  const isPassword = type === "password";
  const classes = [icon ? "" : "no-icon", isPassword ? "has-eye" : ""].join(" ").trim();
  return (
    <label>
      {label && <span className="auth-label">{label}</span>}
      <span className="auth-input">
        {icon && AuthIcon[icon]}
        <input type={isPassword && show ? "text" : type} className={classes} {...props} />
        {isPassword && (
          <button type="button" className="auth-eye" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide password" : "Show password"}>
            {show ? AuthIcon.eyeOff : AuthIcon.eye}
          </button>
        )}
      </span>
      {hint && <span className="auth-hint">{hint}</span>}
    </label>
  );
}

export function AuthSubmit({ busy, children }) {
  return (
    <button type="submit" className="auth-submit" disabled={busy}>
      {busy && <span className="auth-spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function AuthError({ children }) {
  if (!children) return null;
  return <div className="auth-error" role="alert">{children}</div>;
}
