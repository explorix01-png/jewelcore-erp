// Writes waiting to be sent to the server, oldest first.
// Item: {seq, key, tenant, method, url, body, label, kind, fn, records, creates, provisional, base,
//        status: 'pending'|'failed'|'conflict', error, attempts, created_at, server_record}
// The request body (and a conflicting server copy) are stored encrypted (`box`); listQueue() returns them decrypted.
import { tx, getAll, get, put, del, done } from "./idb.js";
import { seal, unseal } from "./cipher.js";

export const QUEUE_EVENT = "jx:queue-changed";

export function notifyQueueChanged(detail = {}) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(QUEUE_EVENT, { detail }));
}

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

async function toStored(item) {
  const { body, server_record, ...rest } = item;
  const secret = {};
  if (body !== undefined) secret.body = body;
  if (server_record !== undefined) secret.server_record = server_record;
  return { ...rest, box: await seal(secret) };
}

async function fromStored(row) {
  if (!row.box) return row; // written before encryption existed
  const { box, ...rest } = row;
  const secret = (await unseal(box)) || {};
  return { ...rest, ...secret };
}

export async function enqueue(item) {
  const entry = {
    key: item.key || newKey(),
    status: "pending",
    error: null,
    attempts: 0,
    created_at: new Date().toISOString(),
    ...item,
  };
  const stored = await toStored(entry);
  const seq = await tx("queue", "readwrite", (s) => done(s.add(stored)));
  notifyQueueChanged({ queued: entry.label });
  return { ...entry, seq };
}

/** Encrypts changes queued by the version before device encryption (kept so they still sync). */
export async function sealLegacyQueue() {
  const rows = (await getAll("queue")).filter((r) => !r.box);
  for (const r of rows) await put("queue", await toStored(r));
  return rows.length;
}

export async function listQueue() {
  const rows = await getAll("queue");
  const items = await Promise.all(rows.map(fromStored));
  return items.sort((a, b) => a.seq - b.seq);
}

export async function updateItem(seq, patch) {
  const row = await get("queue", seq);
  if (!row) return;
  const item = await fromStored(row);
  await put("queue", await toStored({ ...item, ...patch }));
  notifyQueueChanged();
}

export async function removeItem(seq) {
  await del("queue", seq);
  notifyQueueChanged();
}

/** Counts without decrypting (status fields are stored in the clear). */
export async function queueCounts() {
  const items = await getAll("queue");
  return {
    pending: items.filter((i) => i.status === "pending").length,
    failed: items.filter((i) => i.status === "failed").length,
    conflicts: items.filter((i) => i.status === "conflict").length,
  };
}
