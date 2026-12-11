import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/lib/AuthContext";
import { PageHeader } from "@/components/ui/erp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KeyRound, Loader2 } from "lucide-react";
import { toast as showToast } from "@/components/ui/use-toast";

const toast = {
  success: (title) => showToast({ title }),
  error: (title) => showToast({ title, variant: "destructive" }),
};

// My account: available to every role. Password changes need internet.
export default function Account() {
  const { user } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (next.length < 8) return toast.error("New password must be at least 8 characters");
    if (next !== confirm) return toast.error("The new passwords do not match");
    setSaving(true);
    try {
      await base44.auth.changePassword({ currentPassword: current, newPassword: next });
      toast.success("Password changed");
      setCurrent(""); setNext(""); setConfirm("");
    } catch (err) {
      toast.error(err.data?.error || err.message || "Could not change password");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-xl">
      <PageHeader title="My account" subtitle={user?.email} />
      <form onSubmit={submit} className="space-y-4 rounded-xl border bg-card p-5">
        <h3 className="font-display text-base font-semibold flex items-center gap-2"><KeyRound className="w-4 h-4 text-amber-600" /> Change password</h3>
        <div><Label htmlFor="cur">Current password</Label><Input id="cur" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></div>
        <div><Label htmlFor="new">New password</Label><Input id="new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="At least 8 characters" required /></div>
        <div><Label htmlFor="conf">Confirm new password</Label><Input id="conf" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></div>
        <Button type="submit" disabled={saving}>{saving ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Saving…</> : "Change password"}</Button>
      </form>
    </div>
  );
}
