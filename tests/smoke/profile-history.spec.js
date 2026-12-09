const { test, expect, readProfile } = require('./fixtures');

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true
});

const project = {
  id: 'legacy-project',
  name: 'History project',
  budgetHours: 20000,
  startDate: '2021-01-01',
  deadline: '2099-12-31'
};

async function seedUncompressedDatabase(page, count) {
  const entries = Array.from({ length: count }, (_, index) => {
    const start = Date.UTC(2021, 0, 1, 0, 20 * index);
    return {
      id: 'historical-' + index,
      projectId: project.id,
      description: 'Training notes café 🏃 ' + (index % 40),
      startTime: new Date(start).toISOString(),
      endTime: new Date(start + 600000).toISOString(),
      createdAt: new Date(start).toISOString(),
      duration: 600,
      focusFactor: 0.5,
      manualFactor: 0.5,
      isRunning: false,
      unknownEntryField: { original: index }
    };
  });
  const raw = JSON.stringify({
    projects: [project],
    entries,
    backupRevision: 42,
    updatedAt: '2026-01-01T10:00:00Z',
    unknownProfileField: { preserve: true }
  });

  await page.route('**/database-fixture.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
  );
  await page.goto('/database-fixture.html');
  await page.evaluate(
    (snapshot) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('timekeeper-profile', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('profile');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('profile', 'readwrite');
          tx.objectStore('profile').put(
            { raw: snapshot, version: 7, conflicts: [] },
            'timekeeperDataPro'
          );
          tx.oncomplete = () => {
            db.close();
            resolve(undefined);
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    raw
  );
  return raw;
}

async function databaseLayout(page) {
  return page.evaluate(async () => {
    const modulePath = '/src/shared/profile-database.mjs?v=2';
    const { openProfileDatabase } = await import(modulePath);
    const db = await openProfileDatabase();
    const tx = db.transaction(['profile', 'entry-blocks'], 'readonly');
    const header = tx.objectStore('profile').get('timekeeperDataPro');
    const history = tx.objectStore('entry-blocks').getAll();
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => {
        const chunks = history.result;
        resolve({
          oldSnapshot: header.result.raw ?? null,
          version: header.result.version,
          binaryBlocks: chunks.every((block) => block instanceof Uint8Array),
          sizes: chunks.map((block) => block.byteLength),
          totalBytes: chunks.reduce(
            (total, block) => total + block.byteLength,
            header.result.body?.byteLength ?? 0
          ),
          blockVersions: header.result.blocks?.map((block) => block.version)
        });
      };
      tx.onabort = () => reject(tx.error);
    });
  });
}

test('mobile upgrade compresses old history and timer changes write only the last block', async ({
  page
}) => {
  const entryCount = 10000;
  const raw = await seedUncompressedDatabase(page, entryCount);
  await page.goto('/#timer');
  const start = page.locator('#startTimerBtnPro');
  await expect(start).toBeEnabled();

  const upgraded = await databaseLayout(page);
  expect(upgraded).toMatchObject({ oldSnapshot: null, binaryBlocks: true });
  expect(upgraded.version).toBeGreaterThan(7);
  expect(upgraded.sizes.length).toBeGreaterThan(1);
  expect(upgraded.totalBytes).toBeLessThan(Buffer.byteLength(raw) / 4);
  test.info().annotations.push({
    type: 'history payload bytes',
    description:
      Buffer.byteLength(raw) + ' before, ' + upgraded.totalBytes + ' after'
  });

  await page.evaluate(() => {
    const stats = { puts: [], bulkReads: 0 };
    Reflect.set(window, 'historyWrites', stats);
    const put = IDBObjectStore.prototype.put;
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'entry-blocks') stats.puts.push(key);
      return put.call(this, value, key);
    };
    IDBObjectStore.prototype.getAll = function (...args) {
      if (this.name === 'entry-blocks') stats.bulkReads++;
      return getAll.apply(this, args);
    };
  });

  await start.click();
  const running = page.locator('#runningTimerPro');
  await expect(running).toContainText(project.name);
  await running.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(running).toBeHidden();
  const lastBlock = upgraded.sizes.length - 1;
  expect(
    await page.evaluate(() => Reflect.get(window, 'historyWrites'))
  ).toEqual({
    puts: [lastBlock, lastBlock],
    bulkReads: 0
  });

  const after = await databaseLayout(page);
  expect(after.blockVersions.slice(0, -1)).toEqual(
    upgraded.blockVersions.slice(0, -1)
  );
  expect(after.blockVersions.at(-1)).toBeGreaterThan(
    upgraded.blockVersions.at(-1)
  );

  await page.reload();
  const saved = await readProfile(page);
  expect(saved.unknownProfileField).toEqual({ preserve: true });
  expect(saved.entries).toHaveLength(entryCount + 1);
  expect(
    saved.entries
      .slice(0, entryCount)
      .every(
        (entry, index) =>
          entry.id === 'historical-' + index &&
          entry.unknownEntryField.original === index &&
          entry.description === 'Training notes café 🏃 ' + (index % 40) &&
          entry.duration === 600
      )
  ).toBe(true);
  expect(saved.entries.at(-1)).toMatchObject({
    projectId: project.id,
    isRunning: false
  });
});

test('mobile interrupted history migration keeps the original records and can retry', async ({
  page,
  context
}) => {
  const raw = await seedUncompressedDatabase(page, 131);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'profile' && key === 'timekeeperDataPro')
        throw new DOMException(
          'Test upgrade quota error',
          'QuotaExceededError'
        );
      return put.call(this, value, key);
    };
  });
  await page.goto('/#timer');
  await expect(
    page.getByText(
      'TimeKeeper could not open its saved data. Reload to try again.'
    )
  ).toBeVisible();
  expect(await databaseLayout(page)).toMatchObject({
    oldSnapshot: raw,
    version: 7,
    sizes: []
  });

  const reopened = await context.newPage();
  await reopened.goto('/#timer');
  await expect(reopened.locator('#startTimerBtnPro')).toBeEnabled();
  expect(await databaseLayout(reopened)).toMatchObject({
    oldSnapshot: null,
    binaryBlocks: true
  });
  const saved = await readProfile(reopened);
  expect(saved.backupRevision).toBeGreaterThanOrEqual(42);
  expect(saved.entries).toHaveLength(131);
  expect(saved.entries.at(-1)).toMatchObject({
    id: 'historical-130',
    unknownEntryField: { original: 130 }
  });
});
