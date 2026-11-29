import { registerSW } from 'virtual:pwa-register';

const MIN_FOREGROUND_CHECK_INTERVAL_MS = 15_000;
const PERIODIC_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes while open

export interface PwaUpdateManagerOptions {
  onUpdateAvailable: (applyUpdateAndReload: () => Promise<void>) => void;
  onBeforeReload: () => Promise<void>;
}

/**
 * Registers the Pocket Atoll service worker in 'prompt' mode:
 * - Checks registration.update() on launch, on foreground resume (visibilitychange / focus / online),
 *   and periodically while open.
 * - Notifies the HUD when a new version is waiting, flushing island autosaves before activating & reloading.
 */
export function initPwaUpdateManager(options: PwaUpdateManagerOptions): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  let reloading = false;
  let checking = false;
  let lastCheckAt = 0;

  const triggerReloadAfterSave = async (updateSW: (reloadPage?: boolean) => Promise<void>) => {
    if (reloading) return;
    reloading = true;

    try {
      await options.onBeforeReload();
    } catch {
      // Proceed with reload even if storage is unavailable
    }

    // Safety fallback if controllerchange doesn't reload within 2.5s
    const fallbackTimer = window.setTimeout(() => {
      window.location.reload();
    }, 2500);

    try {
      await updateSW(true);
    } catch {
      window.clearTimeout(fallbackTimer);
      window.location.reload();
    }
  };

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      options.onUpdateAvailable(() => triggerReloadAfterSave(updateSW));
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;

      const checkForUpdate = async (force = false) => {
        if (checking || navigator.onLine === false) return;
        const now = Date.now();
        if (!force && now - lastCheckAt < MIN_FOREGROUND_CHECK_INTERVAL_MS) {
          return;
        }
        checking = true;
        lastCheckAt = now;
        try {
          await registration.update();
        } catch {
          // Ignore offline / transient network errors
        } finally {
          checking = false;
        }
      };

      // 1. Check shortly after launch (especially helpful for iPad Home Screen standalone launches)
      void checkForUpdate(true);

      // 2. Check whenever the PWA returns to the foreground or regains connectivity
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void checkForUpdate(false);
        }
      });

      window.addEventListener('focus', () => {
        void checkForUpdate(false);
      });

      window.addEventListener('online', () => {
        void checkForUpdate(true);
      });

      // 3. Check periodically while kept open
      window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          void checkForUpdate(true);
        }
      }, PERIODIC_CHECK_INTERVAL_MS);
    },
  });
}
