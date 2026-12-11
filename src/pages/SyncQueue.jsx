import React, { useState } from "react";
import { PageHeader, EmptyState } from "@/components/ui/erp";
import { Button } from "@/components/ui/button";
import { CloudUpload, RotateCcw, Trash2, CheckCircle2, AlertTriangle, Clock } from "lucide-react";
import { useSyncQueue } from "@/hooks/useSyncQueue";
import { syncNow, retryItem, discardItem } from "@/offline/sync";

const when = (iso) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Changes made offline: waiting, or refused by the server with its reason. */
export default function SyncQueue() {
  const { items, pending, failed } = useSyncQueue();
  const [busy, setBusy] = useState(false);

  const run = async (fn) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const discard = (item) => {
    if (!window.confirm(`Discard "${item.label}"? This change will not be saved on the server.`)) return;
    run(() => discardItem(item.seq));
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Offline changes"
        subtitle="Changes made without internet are sent to the server automatically, oldest first."
        actions={<Button onClick={() => run(syncNow)} disabled={busy || items.length === 0}><CloudUpload className="w-4 h-4 mr-1.5" /> Sync now</Button>}
      />
      {items.length === 0 ? (
        <EmptyState icon={CheckCircle2} title="Everything is synced" description="There are no offline changes waiting." />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{pending} waiting · {failed} need attention</p>
          <div className="rounded-xl border bg-card divide-y">
            {items.map((item) => (
              <div key={item.seq} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-sm flex items-center gap-2">
                    {item.status === "failed" ? <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" /> : <Clock className="w-4 h-4 text-amber-600 shrink-0" />}
                    {item.label}
                    {item.provisional && <span className="text-[10px] uppercase font-bold bg-amber-100 text-amber-800 px-1.5 rounded">Provisional bill</span>}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">Saved {when(item.created_at)}</p>
                  {item.error && <p className="text-xs text-red-700 mt-1">{item.error}</p>}
                </div>
                <div className="flex gap-2 shrink-0">
                  {item.status === "failed" && (
                    <Button size="sm" variant="outline" onClick={() => run(() => retryItem(item.seq))} disabled={busy}><RotateCcw className="w-3.5 h-3.5 mr-1" /> Retry</Button>
                  )}
                  <Button size="sm" variant="ghost" className="text-red-600" onClick={() => discard(item)} disabled={busy}><Trash2 className="w-3.5 h-3.5 mr-1" /> Discard</Button>
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            A change is refused when the server's data no longer allows it, for example an item that was already sold on another device.
            Fix the cause and press Retry, or Discard the change.
          </p>
        </>
      )}
    </div>
  );
}
