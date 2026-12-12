import React, { useState } from "react";
import { api } from "@/api/client";
import { Button } from "@/components/ui/button";
import { askMasterPassword } from "@/lib/masterPrompt";
import { encryptBackup, saveBackupFile } from "@/lib/encryptedBackup";
import { HardDrive, ShieldCheck, Loader2 } from "lucide-react";

/** Asks for the master password and checks it. Returns it, or null if cancelled. */
export async function getCheckedMaster(message) {
  let code = "MASTER_REQUIRED";
  for (let i = 0; i < 3; i++) {
    const master = await askMasterPassword({ code, message });
    if (!master) return null;
    try { await api.auth.verifyMaster(master); return master; }
    catch (e) {
      if (e?.data?.code === "MASTER_NOT_SET") { await askMasterPassword({ code: "MASTER_NOT_SET", message: e.message }); return null; }
      if (e?.data?.code !== "MASTER_INVALID") throw e;
      code = "MASTER_INVALID";
    }
  }
  return null;
}

export default function BackupSection() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState("");

  const backupToDrive = async () => {
    setError(""); setDone(null);
    try {
      const master = await getCheckedMaster("Enter your master password. The backup file is locked with it.");
      if (!master) return;
      setBusy(true);
      const res = await api.functions.invoke("manageData", { action: "backup" });
      if (!res.data?.success) throw new Error(res.data?.error || "Backup failed");
      const blob = await encryptBackup(res.data.backup, master);
      const name = `JewelX-backup-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-")}.jxbackup`;
      const how = await saveBackupFile(blob, name);
      if (how !== "cancelled") setDone({ how, name, size: blob.size, backup: res.data.backup });
    } catch (e) {
      setError(e?.isNetworkError ? "A backup needs internet so it contains every device's latest data." : `Backup failed: ${e.message}`);
    } finally { setBusy(false); }
  };

  return (
    <div className="rounded-xl border bg-card p-5 max-w-2xl">
      <h3 className="font-semibold mb-3 flex items-center gap-2"><HardDrive className="w-4 h-4 text-amber-600" /> Encrypted backup to USB / external drive</h3>
      <ol className="text-sm text-muted-foreground mb-4 list-decimal pl-5 space-y-1">
        <li>Plug in the USB flash drive or external hard drive.</li>
        <li>Click the button and enter your master password.</li>
        <li>In the save window, choose the USB drive and click Save.</li>
      </ol>
      <p className="text-xs text-muted-foreground mb-4 flex items-start gap-1.5">
        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
        Contains all shop data (masters, customers, suppliers, stock, purchases, bills, payments, orders, karagir work, rates, settings), encrypted with AES-256 and your master password. Passwords are never included. Keep the drive somewhere safe; without the master password the file cannot be opened.
      </p>
      <Button onClick={backupToDrive} disabled={busy} data-testid="backup-usb">
        {busy ? <><Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> Creating backup…</> : <><HardDrive className="w-4 h-4 mr-1.5" /> Back up to USB drive</>}
      </Button>
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      {done && (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm">
          <p className="font-medium text-emerald-800">
            {done.how === "saved" ? "Backup saved." : "Backup downloaded. Move the file from Downloads to the USB drive."}
          </p>
          <p className="text-xs text-emerald-900 mt-1">{done.name} · {(done.size / 1024).toFixed(0)} KB · {new Date(done.backup.backup_date).toLocaleString("en-IN")}</p>
          <div className="flex flex-wrap gap-2 mt-2">
            {Object.entries(done.backup.counts || {}).filter(([, c]) => c > 0).map(([k, c]) => (
              <span key={k} className="text-xs px-2 py-1 rounded bg-white border">{k}: {c}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
