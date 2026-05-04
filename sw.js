// WorkoutCreator service worker.
// Responsibilities:
//  1. Cache the app shell so it loads offline / on flaky networks.
//  2. Best-effort daily reminder via Periodic Background Sync (Chromium only).
//  3. Refocus an open window when the user taps a notification.
//
// Bump CACHE_VERSION whenever the cached set changes — old caches get cleaned
// up in the activate handler.

const CACHE_VERSION = 'wc-shell-v1';
const SHELL_FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg'
];

// ----- Install: pre-cache the shell -----
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(cache => cache.addAll(SHELL_FILES)).catch(() => {})
  );
  self.skipWaiting();
});

// ----- Activate: drop stale caches, take control immediately -----
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// ----- Fetch: network-first for HTML so updates propagate; cache-first for static assets -----
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const isHTML = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  if (isHTML) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(CACHE_VERSION);
        cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      } catch (e) {
        const cached = await caches.match(req);
        return cached || caches.match('./index.html');
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    try {
      const fresh = await fetch(req);
      // Only cache successful responses on the same origin.
      if (fresh && fresh.ok && new URL(req.url).origin === self.location.origin) {
        const cache = await caches.open(CACHE_VERSION);
        cache.put(req, fresh.clone()).catch(() => {});
      }
      return fresh;
    } catch (e) {
      return new Response('', { status: 504 });
    }
  })());
});

// ----- Periodic background sync (Chromium-only, best-effort) -----
// The page registers a 'workout-reminder' tag with a min interval. The OS
// decides when to actually fire — typically once a day, only when device is
// online and idle. We pull the user's reminder settings from IndexedDB
// (written by the page) and fire a Notification if it's past the time and
// they haven't logged today.
self.addEventListener('periodicsync', event => {
  if (event.tag !== 'workout-reminder') return;
  event.waitUntil(maybeFireReminder());
});

async function maybeFireReminder() {
  try {
    const settings = await idbReadReminderSettings();
    if (!settings || !settings.enabled) return;
    const now = new Date();
    const todayKey = ymd(now);
    if (settings.lastShown === todayKey) return; // already nudged today

    // Parse "HH:MM" — only fire if we're past that local time.
    if (settings.time) {
      const [h, m] = settings.time.split(':').map(Number);
      const target = new Date(now);
      target.setHours(h || 0, m || 0, 0, 0);
      if (now < target) return;
    }
    // If activeDates includes today, the user already worked out — skip.
    if (Array.isArray(settings.activeDates) && settings.activeDates.includes(todayKey)) return;

    await self.registration.showNotification('Time to train 💪', {
      body: "Open WorkoutCreator to log today's session and keep your streak.",
      icon: './icon.svg',
      badge: './icon.svg',
      tag: 'workout-reminder',
      requireInteraction: false
    });
    await idbWriteReminderField('lastShown', todayKey);
  } catch (e) { /* swallow — reminders are best-effort */ }
}

// ----- Click handler: bring the app to foreground -----
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = all.find(c => c.url.includes('index.html') || c.url.endsWith('/'));
    if (existing) {
      existing.focus();
    } else {
      await self.clients.openWindow('./index.html');
    }
  })());
});

// ----- IndexedDB helpers (matches the page-side schema in index.html) -----
const SETTINGS_DB = 'wc-reminder';
const SETTINGS_STORE = 'kv';
const SETTINGS_KEY = 'reminder';

function openSettingsDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SETTINGS_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(SETTINGS_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbReadReminderSettings() {
  try {
    const db = await openSettingsDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SETTINGS_STORE, 'readonly');
      const r = tx.objectStore(SETTINGS_STORE).get(SETTINGS_KEY);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  } catch (e) { return null; }
}

async function idbWriteReminderField(field, value) {
  try {
    const db = await openSettingsDB();
    const current = await idbReadReminderSettings() || {};
    current[field] = value;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SETTINGS_STORE, 'readwrite');
      tx.objectStore(SETTINGS_STORE).put(current, SETTINGS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) { /* swallow */ }
}

function ymd(date) {
  const d = new Date(date);
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}
