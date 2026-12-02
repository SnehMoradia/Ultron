"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const subscribeNoop = () => () => {};

function getIsIosEligible(): boolean {
  if (typeof window === "undefined") return false;
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((navigator as { standalone?: boolean }).standalone);
  if (isStandalone) return false;
  const isIos =
    /iPad|iPhone|iPod/.test(navigator.userAgent) && !("MSStream" in window);
  return isIos && !sessionStorage.getItem("ultron_pwa_dismissed");
}

export function PwaManager() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const showIosHint = useSyncExternalStore(
    subscribeNoop,
    getIsIosEligible,
    () => false
  );
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        navigator.serviceWorker
          .register("/sw.js", { scope: "/", updateViaCache: "none" })
          .catch((err) => {
            console.warn("Service worker registration failed:", err);
          });
      } else {
        // Unregister any cached dev service workers so Next.js HMR never serves stale chunks
        navigator.serviceWorker.getRegistrations().then((regs) => {
          regs.forEach((reg) => reg.unregister());
        });
        if ("caches" in window) {
          caches.keys().then((keys) => {
            keys.forEach((key) => caches.delete(key));
          });
        }
      }
    }

    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((navigator as { standalone?: boolean }).standalone);
    if (isStandalone) return;

    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

    const handler = (e: Event) => {
      if (!isMobile) return;
      e.preventDefault();
      if (!sessionStorage.getItem("ultron_pwa_dismissed")) {
        setDeferredPrompt(e as BeforeInstallPromptEvent);
      }
    };

    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  if (dismissed || (!deferredPrompt && !showIosHint)) return null;

  const dismiss = () => {
    setDismissed(true);
    sessionStorage.setItem("ultron_pwa_dismissed", "1");
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  return (
    <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,380px)] rounded-2xl border border-[#00e5ff]/30 bg-[#0a0b12]/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-xl flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="h-8 w-8 rounded-lg bg-[#ff3046]/15 border border-[#ff3046]/40 flex items-center justify-center shrink-0">
          {showIosHint ? (
            <Share className="h-4 w-4 text-[#00e5ff]" />
          ) : (
            <Download className="h-4 w-4 text-[#ff3046]" />
          )}
        </div>
        <div className="text-xs leading-snug text-zinc-200 truncate">
          {showIosHint ? (
            <span>
              Install ULTRON: tap <strong>Share</strong> →{" "}
              <strong>Add to Home Screen</strong>
            </span>
          ) : (
            <span>Install ULTRON as a standalone phone app</span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {deferredPrompt && (
          <button
            type="button"
            onClick={handleInstall}
            className="rounded-lg bg-[#ff3046] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#ff4659] transition"
          >
            Install
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss install hint"
          className="p-1 text-zinc-400 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
