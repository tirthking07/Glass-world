/**
 * Shared lightweight HTTP + single-instance SSE real-time sync client
 * with 12-30s reconnect backoff and visibility awareness.
 */

const BASE_RECONNECT_MS = 12000;
const MAX_RECONNECT_MS = 30000;

let activeEventSource = null;
let activeRetryTimer = null;
let activeListeners = null;
let lifecycleBound = false;
let consecutiveErrors = 0;

export function closeRealtime() {
  clearTimeout(activeRetryTimer);
  activeRetryTimer = null;
  if (activeEventSource) {
    activeEventSource.close();
    activeEventSource = null;
  }
}

export async function apiRequest(url, options = {}) {
  const opts = {
    credentials: "same-origin",
    headers: { ...(options.headers || {}) },
    ...options,
  };
  if (opts.body && !(opts.body instanceof FormData) && !opts.headers["Content-Type"]) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function scheduleReconnect() {
  clearTimeout(activeRetryTimer);
  activeRetryTimer = null;
  if (!activeListeners) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

  // 12s after clean close/first error; step up to 18s -> 27s -> 30s on consecutive failures
  const delay =
    consecutiveErrors <= 1
      ? BASE_RECONNECT_MS
      : Math.min(MAX_RECONNECT_MS, Math.round(BASE_RECONNECT_MS * Math.pow(1.5, consecutiveErrors - 1)));
  activeRetryTimer = setTimeout(connectSingleton, delay);
}

function connectSingleton() {
  clearTimeout(activeRetryTimer);
  activeRetryTimer = null;
  if (!activeListeners) return;
  if (activeEventSource && activeEventSource.readyState !== EventSource.CLOSED) {
    return; // Single EventSource already open or connecting
  }

  const es = new EventSource("/api/events");
  activeEventSource = es;

  es.addEventListener("connected", () => {
    consecutiveErrors = 0;
    activeListeners?.onStatusChange?.(true);
  });

  es.addEventListener("sync", (ev) => {
    consecutiveErrors = 0;
    try {
      activeListeners?.onEvent?.(JSON.parse(ev.data));
    } catch {
      activeListeners?.onEvent?.({ type: "refresh" });
    }
  });

  es.onerror = () => {
    consecutiveErrors += 1;
    if (consecutiveErrors > 1 || navigator.onLine === false) {
      activeListeners?.onStatusChange?.(false);
    }
    if (activeEventSource === es) {
      activeEventSource = null;
    }
    es.close();
    scheduleReconnect();
  };
}

export function subscribeRealtime(onEvent, onStatusChange) {
  activeListeners = { onEvent, onStatusChange };

  if (!lifecycleBound && typeof window !== "undefined") {
    lifecycleBound = true;
    window.addEventListener("beforeunload", closeRealtime);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && activeListeners && !activeEventSource && !activeRetryTimer) {
        consecutiveErrors = 0;
        connectSingleton();
      }
    });
  }

  connectSingleton();
  return () => {
    activeListeners = null;
    closeRealtime();
  };
}
