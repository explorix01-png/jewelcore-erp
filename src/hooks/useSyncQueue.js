import { useCallback, useEffect, useState } from "react";
import { listQueue, QUEUE_EVENT } from "@/offline/queue";
import { lastSyncTime, SYNC_EVENT } from "@/offline/sync";

/** Live view of the offline change queue: { items, pending, failed, conflicts, lastSync, refresh }. */
export function useSyncQueue() {
  const [items, setItems] = useState([]);
  const [lastSync, setLastSync] = useState(null);

  const refresh = useCallback(async () => {
    try { setItems(await listQueue()); } catch { setItems([]); }
    try { setLastSync(await lastSyncTime()); } catch { /* keep */ }
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener(QUEUE_EVENT, refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    const t = setInterval(refresh, 30000); // keeps "synced 2 min ago" current
    return () => { window.removeEventListener(QUEUE_EVENT, refresh); window.removeEventListener(SYNC_EVENT, refresh); clearInterval(t); };
  }, [refresh]);

  return {
    items,
    pending: items.filter((i) => i.status === "pending").length,
    failed: items.filter((i) => i.status === "failed").length,
    conflicts: items.filter((i) => i.status === "conflict").length,
    lastSync,
    refresh,
  };
}

/** "just now", "5 min ago", "3 h ago", or a date. */
export function syncAgo(iso) {
  if (!iso) return "not yet";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}
