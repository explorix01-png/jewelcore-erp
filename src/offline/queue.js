// Writes waiting to be sent to the server, oldest first.
// Item: {seq, key, tenant, method, url, body, label, kind, fn, action, refs, creates, provisional,
//        status: 'pending'|'failed', error, attempts, created_at}
import { tx, getAll, put, del, done } from "./idb.js";

export const QUEUE_EVENT = "jx:queue-changed";

export function notifyQueueChanged(detail = {}) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(QUEUE_EVENT, { detail }));
}

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export async function enqueue(item) {
  const entry = {
    key: item.key || newKey(),
    status: "pending",
    error: null,
    attempts: 0,
    created_at: new Date().toISOString(),
    ...item,
  };
  const seq = await tx("queue", "readwrite", (s) => done(s.add(entry)));
  notifyQueueChanged({ queued: entry.label });
  return { ...entry, seq };
}

export async function listQueue() {
  const items = await getAll("queue");
  return items.sort((a, b) => a.seq - b.seq);
}

export async function updateItem(seq, patch) {
  const items = await getAll("queue");
  const item = items.find((i) => i.seq === seq);
  if (!item) return;
  await put("queue", { ...item, ...patch });
  notifyQueueChanged();
}

export async function removeItem(seq) {
  await del("queue", seq);
  notifyQueueChanged();
}

export async function queueCounts() {
  const items = await getAll("queue");
  return {
    pending: items.filter((i) => i.status === "pending").length,
    failed: items.filter((i) => i.status === "failed").length,
  };
}
