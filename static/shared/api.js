/**
 * Shared lightweight HTTP + SSE real-time sync client.
 */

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
  let es = null;
  let retryTimer = null;

  function connect() {
    if (es) es.close();
    es = new EventSource("/api/events");
    es.addEventListener("connected", () => onStatusChange?.(true));
    es.addEventListener("sync", (ev) => {
      try {
        onEvent?.(JSON.parse(ev.data));
      } catch {
        onEvent?.({ type: "refresh" });
      }
    });
    es.onerror = () => {
      onStatusChange?.(false);
      es.close();
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, 3500);
    };
  }

  connect();
  return () => {
    clearTimeout(retryTimer);
    if (es) es.close();
  };
}
