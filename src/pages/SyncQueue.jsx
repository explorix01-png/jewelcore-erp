import React, { useState } from "react";
import { PageHeader, EmptyState } from "@/components/ui/erp";
import { Button } from "@/components/ui/button";
import { CloudUpload, RotateCcw, Trash2, CheckCircle2, AlertTriangle, Clock, GitMerge } from "lucide-react";
import { useSyncQueue, syncAgo } from "@/hooks/useSyncQueue";
import { syncNow, retryItem, discardItem, keepMine, keepTheirs } from "@/offline/sync";

const when = (iso) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Changes made on this device: waiting, clashing with another device, or refused by the server with its reason. */
export default function SyncQueue() {
  const { items, pending, failed, conflicts, lastSync } = useSyncQueue();
  const [busy, setBusy] = useState(false);

  const run = async (fn) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const discard = (item) => {
    if (!window.confirm(`Discard "${item.label}"? This change will not be saved on the server.`)) return;
    run(() => discardItem(item.seq));
  };
  const theirs = (item) => {
    if (!window.confirm(`Keep the other device's version and drop "${item.label}" from this device?`)) return;
    run(() => keepTheirs(item.seq));
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <PageHeader
        title="Sync & offline changes"
        subtitle="Changes are saved on this device first and sent to the server automatically, oldest first. Other devices then download them."
        actions={<Button onClick={() => run(syncNow)} disabled={busy}><CloudUpload className="w-4 h-4 mr-1.5" /> Sync now</Button>}
      />
      <div className="grid gap-3 sm:grid-cols-4">
        {[["Last synced", syncAgo(lastSync)], ["Waiting", pending], ["Clashes", conflicts], ["Refused", failed]].map(([k, v]) => (
          <div key={k} className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">{k}</p>
            <p className="text-lg font-semibold mt-0.5" data-testid={`sync-${k.toLowerCase().replace(/\s/g, "-")}`}>{v}</p>
          </div>
        ))}
      </div>
      {items.length === 0 ? (
        <EmptyState icon={CheckCircle2} title="Everything is synced" description="There are no changes waiting on this device." />
      ) : (
        <>
          <div className="rounded-xl border bg-card divide-y">
            {items.map((item) => (
              <div key={item.seq} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm flex items-center gap-2">
                    {item.status === "conflict" ? <GitMerge className="w-4 h-4 text-amber-600 shrink-0" />
                      : item.status === "failed" ? <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                      : <Clock className="w-4 h-4 text-muted-foreground shrink-0" />}
                    {item.label}
                    {item.provisional && <span className="text-[10px] uppercase font-bold bg-amber-100 text-amber-800 px-1.5 rounded">Provisional bill</span>}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">Saved {when(item.created_at)}</p>
                  {item.status === "conflict" && (
                    <p className="text-xs text-amber-800 mt-1">
                      {item.conflict === "stock"
                        ? "This item was already sold or changed on another device. The bill was not saved, so nothing is sold twice. Check the item and Retry, or Discard this bill."
                        : "Another device changed this record after this device last downloaded it. Nothing was overwritten: choose which version to keep."}
                    </p>
                  )}
                  {item.error && item.status !== "conflict" && <p className="text-xs text-red-700 mt-1">{item.error}</p>}
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  {item.status === "conflict" && item.conflict !== "stock" && (
                    <>
                      <Button size="sm" onClick={() => run(() => keepMine(item.seq))} disabled={busy}>Keep mine</Button>
                      <Button size="sm" variant="outline" onClick={() => theirs(item)} disabled={busy}>Keep other device's</Button>
                    </>
                  )}
                  {(item.status === "failed" || (item.status === "conflict" && item.conflict === "stock")) && (
                    <Button size="sm" variant="outline" onClick={() => run(() => retryItem(item.seq))} disabled={busy}><RotateCcw className="w-3.5 h-3.5 mr-1" /> Retry</Button>
                  )}
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => discard(item)} disabled={busy}><Trash2 className="w-3.5 h-3.5 mr-1" /> Discard</Button>
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Clashes are also sent to the shop owner as a notification. Retrying never creates duplicates: each change carries its own id.
          </p>
        </>
      )}
    </div>
  );
}
