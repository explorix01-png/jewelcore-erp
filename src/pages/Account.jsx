import React, { useCallback, useEffect, useState } from "react";
import { api } from "@/api/client";
import { useAuth } from "@/lib/AuthContext";
import { PageHeader } from "@/components/ui/erp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KeyRound, Loader2, ShieldCheck, Smartphone, Laptop, Lock, Printer, Phone, Trash2, Pencil, Timer } from "lucide-react";
import { toast as showToast } from "@/components/ui/use-toast";
import { deviceId, deviceName, setDeviceName, readVault, setPin, setAutoLockMinutes } from "@/lib/deviceVault";
import { setAutoLock } from "@/lib/deviceLock";
import { printRecoveryKey } from "@/lib/printRecoveryKey";

const toast = {
  success: (title) => showToast({ title }),
  error: (title) => showToast({ title, variant: "destructive" }),
};
const errText = (err, fallback) => (err?.isNetworkError ? "This needs internet. Connect and try again." : err?.data?.error || err?.message || fallback);
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—");

function Section({ icon: Icon, title, hint, children }) {
  return (
    <section className="rounded-xl border bg-card p-5 space-y-4">
      <div>
        <h3 className="text-base font-semibold flex items-center gap-2"><Icon className="w-4 h-4 text-amber-600" /> {title}</h3>
        {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

const Busy = ({ busy, children }) => (busy ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Saving…</> : children);

function PasswordSection() {
  const [f, setF] = useState({ current: "", next: "", confirm: "" });
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (f.next.length < 8) return toast.error("New password must be at least 8 characters");
    if (f.next !== f.confirm) return toast.error("The new passwords do not match");
    setSaving(true);
    try {
      await api.auth.changePassword({ currentPassword: f.current, newPassword: f.next });
      toast.success("Password changed");
      setF({ current: "", next: "", confirm: "" });
    } catch (err) { toast.error(errText(err, "Could not change password")); } finally { setSaving(false); }
  };
  return (
    <Section icon={KeyRound} title="Login password" hint="Used to sign in on a new device. Needs internet.">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
        <div><Label htmlFor="cur">Current password</Label><Input id="cur" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} required /></div>
        <div><Label htmlFor="new">New password</Label><Input id="new" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} placeholder="At least 8 characters" required /></div>
        <div><Label htmlFor="conf">Confirm new password</Label><Input id="conf" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required /></div>
        <div className="sm:col-span-3"><Button type="submit" disabled={saving}><Busy busy={saving}>Change password</Busy></Button></div>
      </form>
    </Section>
  );
}

function MasterSection({ info, email, shopName, reload }) {
  const [f, setF] = useState({ secret: "", next: "", confirm: "" });
  const [saving, setSaving] = useState(false);
  const [key, setKey] = useState("");
  const has = info?.has_master;

  const submit = async (e) => {
    e.preventDefault();
    if (f.next.length < 8) return toast.error("Master password must be at least 8 characters");
    if (f.next !== f.confirm) return toast.error("The master passwords do not match");
    setSaving(true);
    try {
      const r = await api.auth.setMasterPassword(has ? { current_master: f.secret, new_master: f.next } : { password: f.secret, new_master: f.next });
      toast.success(has ? "Master password changed" : "Master password set");
      if (r.recovery_key) setKey(r.recovery_key);
      setF({ secret: "", next: "", confirm: "" });
      reload();
    } catch (err) { toast.error(errText(err, "Could not save the master password")); } finally { setSaving(false); }
  };

  const regenerate = async () => {
    if (!window.confirm("Make a new recovery key? The old printed key will stop working.")) return;
    try {
      const r = await api.auth.newRecoveryKey(); // asks for the master password
      setKey(r.recovery_key);
      reload();
    } catch (err) { if (!err?.cancelled) toast.error(errText(err, "Could not make a new recovery key")); }
  };

  return (
    <Section icon={ShieldCheck} title="Master password & recovery key"
      hint="The master password is asked for sensitive actions (cancel or delete bills, remove devices, staff passwords, import, restore, clearing data) and lets you reset a forgotten login password. Keep it different from your login password.">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="ms">{has ? "Current master password" : "Login password"}</Label>
          <Input id="ms" type="password" autoComplete="off" value={f.secret} onChange={(e) => setF({ ...f, secret: e.target.value })} required />
        </div>
        <div><Label htmlFor="mn">{has ? "New master password" : "Master password"}</Label><Input id="mn" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} placeholder="At least 8 characters" required /></div>
        <div><Label htmlFor="mc">Confirm</Label><Input id="mc" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required /></div>
        <div className="sm:col-span-3 flex flex-wrap gap-2">
          <Button type="submit" disabled={saving}><Busy busy={saving}>{has ? "Change master password" : "Set master password"}</Busy></Button>
          {has && <Button type="button" variant="outline" onClick={regenerate}><Printer className="w-4 h-4 mr-1.5" /> New recovery key</Button>}
        </div>
      </form>
      {key && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3">
          <p className="text-sm font-medium">Your recovery key. It is shown only once: print it or write it down and keep it safe, away from this device.</p>
          <p className="font-mono text-lg tracking-wider break-all" data-testid="recovery-key">{key}</p>
          <div className="flex gap-2">
            <Button type="button" onClick={() => printRecoveryKey({ key, email, shopName })}><Printer className="w-4 h-4 mr-1.5" /> Print</Button>
            <Button type="button" variant="ghost" onClick={() => setKey("")}>I have saved it</Button>
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Status: master password {has ? "set" : "not set"} · recovery key {info?.has_recovery ? "created" : "not created"}</p>
    </Section>
  );
}

function PhoneSection({ info, reload }) {
  const [phone, setPhone] = useState("");
  useEffect(() => { setPhone(info?.phone || ""); }, [info?.phone]);
  const save = async (e) => {
    e.preventDefault();
    try { await api.auth.setPhone(phone); toast.success("Mobile number saved"); reload(); }
    catch (err) { toast.error(errText(err, "Could not save the number")); }
  };
  return (
    <Section icon={Phone} title="Mobile number">
      <form onSubmit={save} className="flex gap-2 max-w-md">
        <Input type="tel" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile number" aria-label="Mobile number" />
        <Button type="submit" variant="outline">Save</Button>
      </form>
    </Section>
  );
}

function ThisDeviceSection() {
  const [vault, setVault] = useState(null);
  const [name, setName] = useState(deviceName());
  const [pin, setPinValue] = useState({ a: "", b: "" });
  useEffect(() => { readVault().then((v) => setVault(v || null)); }, []);

  const savePin = async (e) => {
    e.preventDefault();
    if (!/^\d{4,6}$/.test(pin.a)) return toast.error("PIN must be 4 to 6 digits");
    if (pin.a !== pin.b) return toast.error("The PINs do not match");
    try { await setPin(pin.a); setPinValue({ a: "", b: "" }); toast.success("PIN changed for this device"); setVault(await readVault()); }
    catch (err) { toast.error(errText(err, "Could not change the PIN")); }
  };
  const saveLock = async (min) => {
    await setAutoLockMinutes(min);
    setAutoLock(min);
    setVault(await readVault());
    toast.success(Number(min) ? `Locks after ${min} minutes without use` : "Auto-lock turned off");
  };
  const saveName = async () => {
    setDeviceName(name);
    try { await api.auth.renameDevice(deviceId(), name); } catch { /* saved locally; sent at next sign-in */ }
    toast.success("Device name saved");
  };
  const lockMin = vault?.autoLockMin ?? 5;

  return (
    <Section icon={Lock} title="This device" hint="The shop data on this device is encrypted. The PIN opens it here, even without internet.">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="dn">Device name</Label>
          <div className="flex gap-2"><Input id="dn" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /><Button type="button" variant="outline" onClick={saveName}>Save</Button></div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="al" className="flex items-center gap-1"><Timer className="w-3.5 h-3.5" /> Auto-lock</Label>
          <select id="al" value={String(lockMin)} onChange={(e) => saveLock(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
            {[1, 2, 5, 10, 15, 30].map((m) => <option key={m} value={m}>After {m} minute{m === 1 ? "" : "s"} without use</option>)}
            <option value="0">Never</option>
          </select>
        </div>
      </div>
      <form onSubmit={savePin} className="grid gap-3 sm:grid-cols-3 items-end">
        <div><Label htmlFor="p1">New PIN ({vault?.pinLength ? `now ${vault.pinLength} digits` : "4–6 digits"})</Label><Input id="p1" type="password" inputMode="numeric" maxLength={6} value={pin.a} onChange={(e) => setPinValue({ ...pin, a: e.target.value.replace(/\D/g, "") })} /></div>
        <div><Label htmlFor="p2">Confirm PIN</Label><Input id="p2" type="password" inputMode="numeric" maxLength={6} value={pin.b} onChange={(e) => setPinValue({ ...pin, b: e.target.value.replace(/\D/g, "") })} /></div>
        <div><Button type="submit" variant="outline">Change PIN</Button></div>
      </form>
    </Section>
  );
}

function DevicesSection({ info, reload }) {
  const current = info?.current_device || deviceId();
  const devices = (info?.devices || []).filter((d) => !d.revoked_at);
  const revoke = async (d) => {
    if (!window.confirm(`Remove "${d.name || "this device"}"? It is signed out and its copy of the shop data is erased the next time it connects.`)) return;
    try { await api.auth.revokeDevice(d.id); toast.success("Device removed"); reload(); }
    catch (err) { if (!err?.cancelled) toast.error(errText(err, "Could not remove the device")); }
  };
  const rename = async (d) => {
    const name = window.prompt("Device name", d.name || "");
    if (!name) return;
    try { await api.auth.renameDevice(d.id, name); reload(); } catch (err) { toast.error(errText(err, "Could not rename")); }
  };
  return (
    <Section icon={Smartphone} title="Signed-in devices" hint="Every laptop or phone that signed in to your account. Remove one that is lost or no longer used (needs the master password).">
      {devices.length === 0 ? <p className="text-sm text-muted-foreground">No devices listed yet.</p> : (
        <div className="divide-y rounded-lg border">
          {devices.map((d) => (
            <div key={d.id} className="flex flex-col sm:flex-row sm:items-center gap-2 p-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium flex items-center gap-2">
                  {/android|iphone|ipad|mobile/i.test(d.platform || "") ? <Smartphone className="w-4 h-4 text-muted-foreground" /> : <Laptop className="w-4 h-4 text-muted-foreground" />}
                  {d.name || "Unnamed device"}
                  {d.id === current && <span className="text-[10px] font-bold uppercase bg-amber-100 text-amber-800 px-1.5 rounded">This device</span>}
                </p>
                <p className="text-xs text-muted-foreground">Added {when(d.created_at)} · last seen {when(d.last_seen_at)}</p>
              </div>
              <div className="flex gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => rename(d)}><Pencil className="w-3.5 h-3.5 mr-1" /> Rename</Button>
                {d.id !== current && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => revoke(d)}><Trash2 className="w-3.5 h-3.5 mr-1" /> Remove</Button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

// My account & security: available to every role. Changes that touch the server need internet.
export default function Account() {
  const { user, activeShop } = useAuth();
  const [info, setInfo] = useState(null);
  const [offline, setOffline] = useState(false);
  const reload = useCallback(() => {
    api.auth.security().then((r) => { setInfo(r); setOffline(false); }).catch((e) => { if (e?.isNetworkError) setOffline(true); });
  }, []);
  useEffect(() => { reload(); }, [reload]);
  const shopName = activeShop?.name || activeShop?.shop_name || "";

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <PageHeader title="My account & security" subtitle={user?.email} />
      {offline && <p className="text-sm rounded-lg border border-amber-300 bg-amber-50 p-3">You are offline. The PIN and auto-lock for this device can be changed now; the rest needs internet.</p>}
      <ThisDeviceSection />
      <MasterSection info={info} email={user?.email} shopName={shopName} reload={reload} />
      <PasswordSection />
      <PhoneSection info={info} reload={reload} />
      <DevicesSection info={info} reload={reload} />
    </div>
  );
}
