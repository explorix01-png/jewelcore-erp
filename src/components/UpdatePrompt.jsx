import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

export const SW_UPDATE_EVENT = "jx:sw-update";

/** Shown when a new JewelX version is installed in the background; reloads only when the user chooses. */
export default function UpdatePrompt() {
  const [waiting, setWaiting] = useState(null);

  useEffect(() => {
    const onUpdate = (e) => setWaiting(e.detail);
    window.addEventListener(SW_UPDATE_EVENT, onUpdate);
    return () => window.removeEventListener(SW_UPDATE_EVENT, onUpdate);
  }, []);

  if (!waiting) return null;

  const reload = () => {
    navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
    waiting.postMessage("SKIP_WAITING");
  };

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[100] flex items-center gap-3 rounded-xl bg-slate-900 text-white px-4 py-3 shadow-2xl text-sm">
      <span>A new version of JewelX is ready.</span>
      <button onClick={reload} className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-900 font-semibold px-3 py-1.5">
        <RefreshCw className="w-3.5 h-3.5" /> Reload
      </button>
      <button onClick={() => setWaiting(null)} className="text-slate-400 hover:text-white">Later</button>
    </div>
  );
}
