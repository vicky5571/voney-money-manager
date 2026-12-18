"use client";

import { useSyncExternalStore } from "react";
import { getOfflineQueueCount } from "@/lib/offline-sync";

function subscribeOfflineQueue(callback: () => void): () => void {
  window.addEventListener("voney:offline-queue-updated", callback);
  window.addEventListener("voney:offline-synced", callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener("voney:offline-queue-updated", callback);
    window.removeEventListener("voney:offline-synced", callback);
    window.removeEventListener("storage", callback);
  };
}

function getOfflineQueueServerSnapshot(): number {
  return 0;
}

/** Subscribes to the localStorage offline queue count without triggering synchronous effect setState. */
export function useOfflineQueueCount(): number {
  return useSyncExternalStore(
    subscribeOfflineQueue,
    getOfflineQueueCount,
    getOfflineQueueServerSnapshot,
  );
}
