/**
 * Shared PWA registration, Android/Desktop install prompt, and iOS Add-to-Home-Screen helper.
 */

let deferredPrompt = null;
let onChangeCallback = null;

export function initPwa(swUrl, scopeUrl, onStateChange) {
  onChangeCallback = onStateChange;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(swUrl, { scope: scopeUrl }).catch(() => {});
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    onChangeCallback?.();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    onChangeCallback?.();
  });
}

export function isStandaloneMode() {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

export function isIosSafari() {
  const ua = window.navigator.userAgent || "";
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return isIos && !isStandaloneMode();
}

export function canShowInstallButton() {
  if (isStandaloneMode()) return false;
  return Boolean(deferredPrompt) || isIosSafari();
}

export async function promptInstall(showModalFn, appLabel = "App") {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => null);
    deferredPrompt = null;
    onChangeCallback?.();
    return true;
  }
  if (isIosSafari()) {
    showModalFn?.(appLabel);
    return true;
  }
  return false;
}
