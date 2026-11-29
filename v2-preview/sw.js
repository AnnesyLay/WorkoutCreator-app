// WorkoutCreator's service worker (spec F10.7, F10.8; step 10.5).
//
// Built from src/pwa/sw-template.js: the build (vite.config.ts) fills in
// the version and the list of the app's own files. Plain JavaScript on
// purpose: it runs as its own script in the browser, outside the bundle.
// src/pwa/sw-template.test.ts runs it in a stand-in worker.
//
// What it does:
// 1. Keeps the app's own files so it opens offline. Pages come from the
//    network first (so a new version arrives), the kept copy when offline;
//    the other files (named by their content) from the kept copy first.
// 2. Never touches anything from another address: Supabase answers (the
//    user's data and session) go straight to the network and are never
//    stored here.
// 3. The daily reminder when the browser wakes it (periodic background
//    sync: Chromium, installed app, best effort), and a tap on the
//    notification brings the app forward.
'use strict';

const VERSION = '272d3bab2705';
const FILES = ["./","./index.html","./assets/big-shoulders-display-900-latin-BUs6_RqM.woff2","./assets/epilogue-500-700-latin-fY6PYDfg.woff2","./assets/index-Bj17c7D3.js","./assets/index-BrcKC2qh.css","./assets/rokkitt-900-latin-BevP5bLV.woff2","./icons/apple-touch-icon.png","./icons/icon-192.png","./icons/icon-512.png","./icons/icon.svg","./manifest.webmanifest"];
const CACHE = 'wc-app-' + VERSION;
const REMINDER_DB = { database: 'wc-reminder', store: 'kv', key: 'reminder' };

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  // Older copies go, the old app's ('wc-shell-…') included.
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('wc-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Only this app's own files, and only reading. */
function ours(request) {
  return request.method === 'GET' && new URL(request.url).origin === self.location.origin;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!ours(request)) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('./index.html').then((kept) => kept || caches.match('./'))));
    return;
  }
  event.respondWith(caches.match(request).then((kept) => kept || fetch(request)));
});

// ------------------------------------------------------------ the reminder

/** A copy of src/data/reminder.ts's rule; the test holds that they agree. */
function dayKey(time) {
  const d = new Date(time);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function reminderDue(reminder, activeDates, now) {
  if (!reminder || !reminder.enabled) return false;
  const today = dayKey(now);
  if (reminder.lastShown === today || (activeDates || []).includes(today)) return false;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(reminder.time || '');
  const target = m === null ? 0 : Number(m[1]) * 60 + Number(m[2]);
  const at = new Date(now);
  return at.getHours() * 60 + at.getMinutes() >= target;
}

function openReminderDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(REMINDER_DB.database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(REMINDER_DB.store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function readReminder(db) {
  return new Promise((resolve, reject) => {
    const get = db.transaction(REMINDER_DB.store, 'readonly').objectStore(REMINDER_DB.store).get(REMINDER_DB.key);
    get.onsuccess = () => resolve(get.result || null);
    get.onerror = () => reject(get.error);
  });
}

function writeReminder(db, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(REMINDER_DB.store, 'readwrite');
    tx.objectStore(REMINDER_DB.store).put(value, REMINDER_DB.key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function remind() {
  try {
    const db = await openReminderDb();
    const saved = await readReminder(db);
    const now = Date.now();
    if (!saved || !reminderDue(saved, saved.activeDates, now)) return;
    await self.registration.showNotification('Time to train', {
      body: 'Open WorkoutCreator to log today’s session and keep your streak.',
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: 'workout-reminder',
    });
    await writeReminder(db, Object.assign({}, saved, { lastShown: dayKey(now) }));
  } catch (e) {
    // Best effort: a reminder that cannot run is skipped.
  }
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'workout-reminder') event.waitUntil(remind());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => {
      const mine = open.find((c) => new URL(c.url).origin === self.location.origin);
      return mine ? mine.focus() : self.clients.openWindow('./');
    }),
  );
});
