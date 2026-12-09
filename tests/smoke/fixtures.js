const { test: base, expect } = require('@playwright/test');

const test = base.extend({
  serviceWorkers: 'block',
  context: async ({ context }, use) => {
    // Browser tests must never change the operator's desktop blocker state.
    await context.route('http://127.0.0.1:8766/**', (route) =>
      route.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, active: false, blockedSites: [] })
      })
    );
    await context.addInitScript(() => {
      const modulePath = '/src/shared/profile-database.mjs';
      Reflect.set(window, 'readTestProfile', async () => {
        const { readSavedProfile } = await import(modulePath);
        return readSavedProfile();
      });
    });
    await use(context);
  }
});

/** @param {import("@playwright/test").Page} page */
function readProfile(page) {
  return page.evaluate(async () => {
    const path = '/src/shared/profile-database.mjs';
    const { readSavedProfile } = await import(path);
    return readSavedProfile();
  });
}

/** @param {import("@playwright/test").Page} page */
function failProfileWrites(page, once = false) {
  return page.evaluate((restoreAfterFailure) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (profile, key) {
      if (key === 'timekeeperDataPro') {
        if (restoreAfterFailure) IDBObjectStore.prototype.put = put;
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      }
      return put.call(this, profile, key);
    };
  }, once);
}

module.exports = { test, expect, readProfile, failProfileWrites };
