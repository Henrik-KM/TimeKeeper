const { expect, test } = require('./fixtures');

for (const width of [390, 1280]) {
  test(`Codex chat focus survives replay and manual changes at ${width}px`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const now = Date.now();
    const thread = 'logistics-thread';
    const hoursAgo = (hours) => new Date(now - hours * 3600000).toISOString();
    const entry = (id, description, hours) => ({
      id,
      externalId: 'codex-' + id,
      projectId: 'work',
      source: 'codex',
      description: 'Codex: ' + description,
      codexThreadId: thread,
      startTime: hoursAgo(hours),
      endTime: hoursAgo(hours - 1),
      elapsedSeconds: 3600,
      duration: 1800,
      focusFactor: 0.5,
      manualFactor: 0.5,
      codexFocusPolicyVersion: 7,
      codexActivityPolicyVersion: 1,
      isRunning: false
    });
    const earlier = entry('old', 'Grant application', 1300);
    const housing = entry('housing', 'Stanford housing and payment', 1000);
    const other = {
      ...entry('other', 'Stanford sensor study', 5),
      codexThreadId: 'study'
    };
    const profile = {
      projects: [
        {
          id: 'work',
          name: 'Work',
          budgetHours: 200,
          startDate: '2025-01-01',
          deadline: '2027-01-01'
        }
      ],
      entries: [earlier, housing, other],
      codexIntegration: { enabled: true, contextSyncEnabled: false }
    };
    const record = (e) => ({
      id: e.externalId,
      threadId: e.codexThreadId,
      timekeeperProjectId: e.projectId,
      description: e.description,
      startTime: e.startTime,
      endTime: e.endTime,
      wallSeconds: 3600,
      effectiveSeconds: 1800,
      focusFactor: 0.5,
      focusPolicyVersion: 7,
      activityPolicyVersion: 1,
      modelBreakdown: [
        {
          model: 'gpt-6-sol',
          wallSeconds: 3600,
          effectiveSeconds: 1800,
          factor: 0.5
        }
      ]
    });
    const records = [
      { ...record(earlier), description: housing.description },
      record(housing),
      record(entry('later', 'New title <img src=x onerror=alert(1)>', 3))
    ];
    const writes = [];
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
    await page.route('**/assets/strava.json', (route) => route.abort());
    await page.route('https://api.github.com/**', (route) => {
      if (route.request().method() !== 'GET')
        writes.push(route.request().method());
      const url = route.request().url();
      if (url.includes('/contents/assets/timekeeper-codex-inbox?')) {
        return route.fulfill({
          json: [
            {
              type: 'file',
              name: 'chat.json',
              url: 'https://api.github.com/chat-focus-feed'
            }
          ]
        });
      }
      if (url.endsWith('/chat-focus-feed')) {
        return route.fulfill({
          json: {
            source: 'timekeeper-codex-bridge',
            updatedAt: new Date(now).toISOString(),
            records
          }
        });
      }
      return route.fulfill({ status: 404, json: {} });
    });
    await page.addInitScript((initial) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', 'yes');
      localStorage.setItem('timekeeperDataPro', JSON.stringify(initial));
    }, profile);
    const read = () =>
      page.evaluate(async () => {
        const readProfile = Reflect.get(window, 'readTestProfile');
        if (readProfile) return readProfile();
        const path = '/src/shared/profile-storage.mjs';
        const { loadStoredProfile } = await import(path);
        return loadStoredProfile(localStorage, 'timekeeperDataPro');
      });
    const verify = async (credit, study = 1800) => {
      await expect
        .poll(async () => (await read())?.entries?.map((e) => e.duration))
        .toEqual([1800, credit, study, credit]);
      const saved = await read();
      expect(saved.entries[0].description).toBe(earlier.description);
      expect(saved.entries[3]).toMatchObject({
        elapsedSeconds: 3600,
        focusFactor: credit / 3600,
        manualFactor: credit / 3600,
        codexModelBreakdown: [{ effectiveSeconds: credit, wallSeconds: 3600 }]
      });
    };
    await page.goto('/#codex');
    await verify(900);
    const picker = page.getByLabel('Chat focus', { exact: true });
    const audit = page.locator('#codexMappingAudit');
    await expect(picker).toHaveValue(thread);
    await expect(audit).toContainText('Auto · 50%');
    await expect(audit.locator('img')).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1
      )
    ).toBe(true);
    const change = async (percent) => {
      await audit.getByRole('button', { name: 'Edit focus' }).click();
      await page
        .locator('#chatFocusMode')
        .selectOption(percent ? 'custom' : 'auto');
      if (percent)
        await page.locator('#chatFocusPercent').fill(String(percent));
      await page.getByRole('button', { name: 'Save focus' }).click();
    };
    await change(100);
    await verify(1800);
    await page.reload();
    await expect
      .poll(
        async () => (await read())?.codexIntegration.lastImportSummary?.skipped
      )
      .toBe(3);
    await verify(1800);
    await expect(audit).toContainText('Custom · 100%');
    await change(null);
    await verify(900);
    await picker.selectOption('study');
    await change(25);
    await verify(900, 450);
    await change(null);
    await verify(900);
    expect((await read()).codexIntegration.chatFocusRules).toEqual([
      { threadId: thread, automaticFrom: housing.startTime }
    ]);
    await page.evaluate(() => {
      const fail = () => {
        throw new DOMException('Storage full', 'QuotaExceededError');
      };
      if (Reflect.get(window, 'readTestProfile')) {
        IDBObjectStore.prototype.put = fail;
      } else {
        Storage.prototype.setItem = fail;
      }
    });
    await change(75);
    await expect(page.getByText(/Could not save chat focus/)).toBeVisible();
    await verify(900);
    await expect(audit).toContainText('Auto · 100%');
    expect(errors).toEqual([]);
    expect(writes).toEqual([]);
  });
}
