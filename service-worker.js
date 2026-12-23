/// <reference lib="webworker" />

const sw = /** @type {ServiceWorkerGlobalScope} */ (
  /** @type {unknown} */ (self)
);
const CACHE_NAME = 'timekeeper-app-v78';
const APP_SHELL = [
  './',
  './index.html',
  './codex-analysis.html',
  './style.css?v=52',
  './src/main.mjs?v=73',
  './src/shared/vendor/chart.umd.js?v=4.6.1',
  './src/features/agents/activity.mjs?v=1',
  './src/features/claude/policy.mjs?v=3',
  './src/features/claude/inbox.mjs?v=4',
  './src/features/agents/inbox.mjs',
  './src/features/antigravity/inbox.mjs?v=2',
  './src/features/antigravity/policy.mjs',
  './src/features/codex/performance-worker.mjs',
  './src/features/codex/top-performance-cache.mjs',
  './src/features/codex/analysis-page.mjs?v=4',
  './src/features/codex/analytics.mjs?v=2',
  './src/features/codex/reconciliation.mjs?v=3',
  './src/features/codex/policy.mjs',
  './src/features/codex/revaluation.mjs?v=3',
  './src/features/codex/chat-focus.mjs',
  './src/shared/runtime-helpers.mjs',
  './src/shared/id.mjs',
  './src/shared/profile-storage.mjs',
  './src/shared/profile-database.mjs?v=2',
  './src/shared/profile-session.mjs?v=3',
  './src/shared/profile-changes.mjs',
  './src/shared/profile-compression-worker.mjs',
  './src/shared/vendor/lz-string.mjs',
  './src/shared/vendor/lz-string.mjs?v=2',
  './src/shared/ui.mjs',
  './src/features/codex/context.mjs?v=14',
  './src/features/codex/encryption.mjs?v=13',
  './src/features/time-usage/core.mjs?v=2',
  './src/features/strava/core.mjs',
  './src/features/strava/import.mjs',
  './src/features/strava/score-model.mjs',
  './src/features/strava/sessions.mjs',
  './src/features/finance/core.mjs',
  './src/features/wealth/core.mjs',
  './src/features/workouts/runtime.mjs',
  './src/features/company-operator/core.mjs',
  './src/features/company-operator/runtime.mjs',
  './src/features/outreach/core.mjs',
  './src/features/outreach/runtime.mjs',
  './src/styles/outreach.css?v=1',
  './src/styles/base.css',
  './src/styles/components.css?v=50',
  './src/styles/features.css?v=50',
  './src/styles/layout.css',
  './src/styles/interface.css?v=49',
  './assets/icons/house.svg',
  './assets/icons/timer.svg',
  './assets/icons/briefcase-business.svg',
  './assets/icons/list.svg',
  './assets/icons/folder.svg',
  './assets/icons/cloud-upload.svg',
  './assets/icons/bot.svg',
  './assets/icons/chart-no-axes-combined.svg',
  './assets/icons/dumbbell.svg',
  './assets/icons/wallet.svg',
  './assets/icons/ellipsis.svg',
  './assets/strava.json',
  './assets/strava_overrides.json',
  './assets/timekeeper-codex-usage-history.json',
  './assets/timekeeper-icon.svg',
  './manifest.webmanifest'
];

sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => sw.skipWaiting())
  );
});

sw.addEventListener('activate', (event) => {
  let refreshExistingClients = false;
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        refreshExistingClients = keys.some(
          (key) => key.startsWith('timekeeper-app-') && key !== CACHE_NAME
        );
        return Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        );
      })
      .then(() => sw.clients.claim())
      .then(() =>
        sw.clients.matchAll({
          type: 'window',
          includeUncontrolled: true
        })
      )
      .then((clients) => {
        if (!refreshExistingClients) return;
        clients.forEach((client) => {
          const url = new URL(client.url);
          if (url.searchParams.get('timekeeper-update') === '78') return;
          url.searchParams.set('timekeeper-update', '78');
          client.navigate(url.href).catch(() => undefined);
        });
      })
  );
});

sw.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    sw.skipWaiting();
  }
});

sw.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== sw.location.origin) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, copy).catch(() => {});
        });
        return response;
      })
      .catch(() =>
        caches.match(event.request, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return Response.error();
        })
      )
  );
});
