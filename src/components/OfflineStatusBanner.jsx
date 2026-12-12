import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { WifiOff, RotateCcw, CloudUpload, AlertTriangle, CheckCircle2 } from "lucide-react";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useSyncQueue, syncAgo } from "@/hooks/useSyncQueue";
import { QUEUE_EVENT } from "@/offline/queue";

/** Top-of-page status: offline work, changes waiting to sync, and changes the server refused. */
export function OfflineStatusBanner() {
  const { isFullyConnected, isOnline, checking, checkConnection } = useOnlineStatus();
  const { pending, failed, conflicts } = useSyncQueue();
  const [notice, setNotice] = useState(null);

  // Brief confirmation each time something is saved on the device instead of the server.
  useEffect(() => {
    let timer;
    const onQueued = (e) => {
      if (!e.detail?.queued) return;
      setNotice(`${e.detail.queued} saved on this device. It will sync automatically when the internet is back.`);
      clearTimeout(timer);
      timer = setTimeout(() => setNotice(null), 5000);
    };
    window.addEventListener(QUEUE_EVENT, onQueued);
    return () => { window.removeEventListener(QUEUE_EVENT, onQueued); clearTimeout(timer); };
  }, []);

  if (conflicts > 0) {
    return (
      <div role="alert" className="bg-amber-50 text-amber-900 border-b border-amber-200 px-4 py-2 text-xs font-medium">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span className="flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-amber-600" />
            {conflicts} change{conflicts === 1 ? "" : "s"} clash{conflicts === 1 ? "es" : ""} with another device. Nothing was overwritten: choose which version to keep.
          </span>
          <Link to="/sync" className="px-3 py-1 rounded bg-amber-600 text-white hover:bg-amber-700 font-semibold">Review</Link>
        </div>
      </div>
    );
  }

  if (failed > 0) {
    return (
      <div role="alert" className="bg-red-600 text-white px-4 py-2 text-xs font-medium shadow-md">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span className="flex items-center gap-2"><AlertTriangle className="w-4 h-4" />
            {failed} offline change{failed === 1 ? "" : "s"} could not be saved on the server and need{failed === 1 ? "s" : ""} your attention.
          </span>
          <Link to="/sync" className="px-3 py-1 rounded bg-white/20 hover:bg-white/30 font-semibold">Review</Link>
        </div>
      </div>
    );
  }

  if (!isFullyConnected) {
    return (
      <div role="status" className="bg-amber-600 text-white px-4 py-2 text-xs font-medium shadow-md">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>
              <strong>{!isOnline ? "Offline" : "Server unreachable"}</strong>
              <span className="mx-1.5 opacity-70">·</span>
              You can keep working. Bills are saved as provisional and get their invoice number when synced.
              {pending > 0 && <> <strong>{pending}</strong> change{pending === 1 ? "" : "s"} waiting.</>}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {pending > 0 && <Link to="/sync" className="px-3 py-1 rounded bg-white/20 hover:bg-white/30 font-semibold">View</Link>}
            <button onClick={checkConnection} disabled={checking} className="inline-flex items-center gap-1 px-3 py-1 rounded bg-white/20 hover:bg-white/30 font-semibold disabled:opacity-50">
              <RotateCcw className={`w-3 h-3 ${checking ? "animate-spin" : ""}`} /> {checking ? "Checking…" : "Retry"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (pending > 0) {
    return (
      <div role="status" className="bg-sky-600 text-white px-4 py-1.5 text-xs font-medium">
        <div className="max-w-7xl mx-auto flex items-center justify-center gap-2">
          <CloudUpload className="w-4 h-4 animate-pulse" /> Syncing {pending} offline change{pending === 1 ? "" : "s"}…
        </div>
      </div>
    );
  }

  if (notice) {
    return (
      <div role="status" className="bg-emerald-600 text-white px-4 py-1.5 text-xs font-medium">
        <div className="max-w-7xl mx-auto flex items-center justify-center gap-2"><CheckCircle2 className="w-4 h-4" /> {notice}</div>
      </div>
    );
  }
  return null;
}

export function ConnectionIndicator() {
  const { isFullyConnected, checking, checkConnection } = useOnlineStatus();
  const { pending, failed, conflicts, lastSync } = useSyncQueue();
  const waiting = pending + failed + conflicts;

  return (
    <button
      onClick={checkConnection}
      title={`${isFullyConnected ? "Online" : "Offline: changes are saved on this device."} Last synced ${syncAgo(lastSync)}. ${waiting} change${waiting === 1 ? "" : "s"} waiting. Click to check again.`}
      data-testid="sync-status"
      className="hidden md:inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors hover:bg-muted/50"
    >
      <span className="relative flex h-2 w-2">
        {isFullyConnected ? (
          <>
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
          </>
        ) : (
          <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
        )}
      </span>
      <span className={`font-mono text-[10px] ${isFullyConnected ? "text-emerald-700" : "text-amber-700 font-bold"}`}>
        {checking ? "Checking…" : isFullyConnected ? "Online" : "Offline"}
        {waiting > 0 ? ` · ${waiting} waiting` : ` · synced ${syncAgo(lastSync)}`}
      </span>
    </button>
  );
}
