import { useCallback, useEffect, useState } from "react";
import { listQueue, QUEUE_EVENT } from "@/offline/queue";

/** Live view of the offline change queue: { items, pending, failed, refresh }. */
export function useSyncQueue() {
  const [items, setItems] = useState([]);

  const refresh = useCallback(async () => {
    try { setItems(await listQueue()); } catch { setItems([]); }
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener(QUEUE_EVENT, refresh);
    return () => window.removeEventListener(QUEUE_EVENT, refresh);
  }, [refresh]);

  return {
    items,
    pending: items.filter((i) => i.status === "pending").length,
    failed: items.filter((i) => i.status === "failed").length,
    refresh,
  };
}
