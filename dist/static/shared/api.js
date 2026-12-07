/**
 * Shared lightweight HTTP + single-instance SSE real-time sync client.
 */

let activeEventSource = null;
let activeRetryTimer = null;
let activeListeners = null;
let unloadBound = false;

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

export function subscribeRealtime(onEvent, onStatusChange) {
  // Guarantee only one active EventSource exists at any time
  closeRealtime();
  activeListeners = { onEvent, onStatusChange };

  if (!unloadBound && typeof window !== "undefined") {
    unloadBound = true;
    window.addEventListener("beforeunload", closeRealtime);
  }

  let consecutiveErrors = 0;

  function connect() {
    // Close any lingering instance before opening a fresh stream
    if (activeEventSource) {
      activeEventSource.close();
      activeEventSource = null;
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
        es.close();
        activeEventSource = null;
      } else {
        es.close();
      }
      clearTimeout(activeRetryTimer);
      activeRetryTimer = setTimeout(connect, 2500);
    };
  }

  connect();
  return () => {
    activeListeners = null;
    closeRealtime();
  };
}
