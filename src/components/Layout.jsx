import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/AuthContext";
import { usePermission } from "@/lib/permissions";
import { useI18n } from "@/lib/i18n";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import NotificationBell from "@/components/NotificationBell";
import VoiceAssistant from "@/components/voice/VoiceAssistant";
import ShopSwitcher from "@/components/ShopSwitcher";
import PWAInstallButton from "@/components/PWAInstallButton";
import ErrorBoundary from "@/components/ErrorBoundary";
import BrandMark from "@/components/BrandMark";
import { OfflineStatusBanner, ConnectionIndicator } from "@/components/OfflineStatusBanner";
import { queueCounts } from "@/offline/queue";
import { lockNow } from "@/lib/deviceLock";
import "@/styles/shell.css";
import {
  LayoutDashboard, Receipt, History, Users, Truck, ShoppingBag,
  ClipboardList, Hammer, Shield, Database, Percent, Settings as SettingsIcon, SlidersHorizontal,
  LogOut, Menu, Coins, BookOpen, Plus, Gem, KeyRound, CalendarDays, ChevronUp, ChevronDown, Lock, RefreshCw,
} from "lucide-react";

const NAV = [
  { group: "nav.group.overview", items: [
    { label: "nav.dashboard", path: "/", icon: LayoutDashboard, module: "dashboard", end: true },
  ] },
  { group: "nav.group.sales", items: [
    { label: "nav.billing", path: "/billing", icon: Receipt, module: "billing" },
    { label: "nav.bills", path: "/bills", icon: History, module: "bills" },
    { label: "nav.customers", path: "/customers", icon: Users, module: "customers" },
    { label: "nav.orders", path: "/orders", icon: ClipboardList, module: "orders" },
    { label: "nav.karagir", path: "/karagir", icon: Hammer, module: "karagir" },
  ] },
  { group: "nav.group.stock", items: [
    { label: "nav.goldInventory", path: "/inventory/gold", icon: Coins, module: "inventory" },
    { label: "nav.silverInventory", path: "/inventory/silver", icon: Gem, module: "inventory" },
    { label: "nav.suppliers", path: "/suppliers", icon: Truck, module: "suppliers" },
    { label: "nav.purchase", path: "/purchase/management", icon: ShoppingBag, module: "purchase", match: "/purchase" },
  ] },
  { group: "nav.group.config", items: [
    { label: "nav.rates", path: "/rates", icon: Percent, module: "rates" },
    { label: "nav.master", path: "/master", icon: SlidersHorizontal, module: "master" },
    { label: "nav.settings", path: "/settings", icon: SettingsIcon, module: "settings" },
    { label: "nav.admin", path: "/admin", icon: Shield, module: "admin" },
    { label: "nav.data", path: "/data", icon: Database, module: "data" },
    { label: "nav.workflow", path: "/workflow", icon: BookOpen, module: "admin" },
  ] },
];

const ROUTE_TITLES = {
  "/": "Dashboard",
  "/billing": "New Bill",
  "/bills": "Bill History",
  "/customers": "Customers",
  "/orders": "Customer Orders",
  "/karagir": "Karagir",
  "/inventory/gold": "Gold Stock",
  "/inventory/silver": "Silver Stock",
  "/suppliers": "Suppliers",
  "/purchase/add": "New Purchase",
  "/purchase/management": "Purchase Management",
  "/rates": "Daily Metal Rates",
  "/master": "Master Catalog",
  "/settings": "Store Settings",
  "/admin": "Users & Roles",
  "/data": "Data Management",
  "/workflow": "Workflow Guide",
  "/account": "My Account & Security",
  "/sync": "Sync & Offline Changes",
};

const initials = (name = "") => name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "U";

function UserMenu({ onLogout }) {
  const { user, activeShop } = useAuth();
  const { role } = usePermission();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const name = user?.full_name || user?.email?.split("@")[0] || "User";
  return (
    <div className="jx-user" ref={ref}>
      {open && (
        <div className="jx-user-pop" role="menu">
          <div className="jx-user-pop-head"><strong>{name}</strong><span>{user?.email}</span></div>
          <Link to="/account" role="menuitem" onClick={() => setOpen(false)}><KeyRound />My account &amp; security</Link>
          <Link to="/sync" role="menuitem" onClick={() => setOpen(false)}><RefreshCw />Sync &amp; offline changes</Link>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); lockNow(); }}><Lock />Lock screen</button>
          <button type="button" role="menuitem" className="danger" onClick={onLogout}><LogOut />Sign out</button>
        </div>
      )}
      <button type="button" className={`jx-user-trigger ${open ? "open" : ""}`} onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}>
        <span className="jx-avatar">{initials(user?.full_name || user?.email)}</span>
        <span className="jx-user-meta"><strong>{name}</strong><span>{role}{activeShop?.shop_name ? ` · ${activeShop.shop_name}` : ""}</span></span>
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
      </button>
    </div>
  );
}

export default function Layout() {
  const { logout, activeShop } = useAuth();
  const { canAny, can } = usePermission();
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const contentRef = useRef(null);

  // The page area may only scroll up and down. Something wider than the screen (or a focus/scrollIntoView call)
  // must never slide it sideways under the sidebar.
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return undefined;
    const reset = () => { if (el.scrollLeft !== 0) el.scrollLeft = 0; };
    el.addEventListener("scroll", reset, { passive: true });
    return () => el.removeEventListener("scroll", reset);
  }, []);
  useEffect(() => { setOpen(false); if (contentRef.current) contentRef.current.scrollTo({ top: 0, left: 0 }); }, [location.pathname]);

  const handleLogout = async () => {
    // Signing out wipes this device's copy, including changes not yet synced: warn first.
    const { pending = 0, failed = 0, conflicts = 0 } = await queueCounts().catch(() => ({}));
    const waiting = pending + failed + conflicts;
    if (waiting > 0 && !window.confirm(
      `${waiting} offline change${waiting === 1 ? " has" : "s have"} not reached the server yet. ` +
      "Signing out now deletes them from this device.\n\nConnect to the internet and wait for sync, or press OK to sign out anyway."
    )) return;
    await logout();
    window.location.href = "/login";
  };

  const title = useMemo(() => {
    if (ROUTE_TITLES[location.pathname]) return ROUTE_TITLES[location.pathname];
    if (location.pathname.startsWith("/customers/")) return "Customer Profile";
    if (location.pathname.startsWith("/purchase")) return "Purchase";
    return "JewelX";
  }, [location.pathname]);
  const today = new Date().toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });

  return (
    <div className="jx-shell">
      {open && <div className="jx-scrim" onClick={() => setOpen(false)} />}
      <aside className={`jx-sidebar ${open ? "open" : ""}`} aria-label="Main menu">
        <div className="jx-brand">
          <BrandMark size={36} id="jxGoldSide" />
          <div className="jx-brand-name">JewelX<small>{activeShop?.shop_name || "Jewellery Store"}</small></div>
        </div>
        <nav className="jx-nav">
          {NAV.map((section) => {
            const visible = section.items.filter((it) => canAny(it.module));
            if (!visible.length) return null;
            return (
              <div key={section.group}>
                <div className="jx-nav-title">{t(section.group)}</div>
                {visible.map((it) => {
                  const Icon = it.icon;
                  const forceActive = it.match && location.pathname.startsWith(it.match);
                  return (
                    <NavLink key={it.path} to={it.path} end={it.end}
                      className={({ isActive }) => `jx-nav-link ${isActive || forceActive ? "active" : ""}`}>
                      <Icon />
                      <span>{t(it.label)}</span>
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <UserMenu onLogout={handleLogout} />
      </aside>

      <div className="jx-main">
        <OfflineStatusBanner />
        <header className="jx-topbar">
          <button type="button" className="jx-icon-btn jx-menu-btn" onClick={() => setOpen(true)} aria-label="Open menu"><Menu /></button>
          <div className="jx-topbar-title">
            <strong>{title}</strong>
            <span><CalendarDays />{today}</span>
          </div>
          <div className="jx-spacer" />
          <div className="jx-controls">
            {can("billing", "create") && location.pathname !== "/billing" && (
              <button type="button" className="jx-btn-primary" onClick={() => navigate("/billing")} title="Create a new bill">
                <Plus /><span>New Bill</span>
              </button>
            )}
            <ConnectionIndicator />
            <ShopSwitcher />
            <PWAInstallButton />
            <NotificationBell />
            <LanguageSwitcher />
          </div>
        </header>
        <main className="jx-content" ref={contentRef}>
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>

      <VoiceAssistant />
    </div>
  );
}
