import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getChatFocusOptions,
  normalizeChatFocusRules
} from '../../src/features/codex/chat-focus.mjs';
import { migrateCodexEntries } from '../../src/features/codex/revaluation.mjs';
import { reconcileCodexEntries } from '../../src/features/codex/reconciliation.mjs';

function interval(title, day = 2, fields = {}) {
  return {
    id: 'entry-' + day,
    externalId: 'codex-' + day,
    source: 'codex',
    projectId: 'mixed',
    codexThreadId: 'thread-1',
    description: 'Codex: ' + title,
    startTime: new Date(Date.UTC(2026, 9, day, 9)).toISOString(),
    endTime: new Date(Date.UTC(2026, 9, day, 10)).toISOString(),
    duration: 1800,
    elapsedSeconds: 3600,
    focusFactor: 0.5,
    manualFactor: 0.5,
    codexFocusPolicyVersion: 7,
    ...fields
  };
}

test('Stanford logistics receive half of normal credit across projects and models', () => {
  const titles = [
    'Stanford housing and payment',
    'Stanford insurance',
    'Stanford travel and arrival',
    'STANFORD – family visas',
    'Stanford budget'
  ];
  const rows = [0.3, 0.4, 0.5, 0.75, 0.8].map((factor, i) =>
    interval(titles[i], i + 1, {
      codexThreadId: 'chat-' + i,
      codexRepoName: i % 2 ? 'Trip' : 'Lab',
      duration: 3600 * factor,
      manualFactor: factor,
      focusFactor: factor,
      userNote: 'keep'
    })
  );
  const first = migrateCodexEntries(rows);
  assert.equal(first.chatFocusRules.length, 5);
  rows.forEach((row, i) => {
    assert.deepEqual(first.entries[i], {
      ...row,
      duration: row.duration / 2,
      focusFactor: row.focusFactor / 2,
      manualFactor: row.manualFactor / 2,
      codexChatFocusMultiplier: 0.5
    });
  });
  const second = migrateCodexEntries(
    first.entries,
    undefined,
    first.chatFocusRules
  );
  assert.equal(second.report.updated, 0);
  assert.deepEqual(second.entries, first.entries);
});

test('a renamed chat keeps credit after the first matching interval only', () => {
  const first = interval('Stanford visas');
  const before = interval('Grant application', 1);
  const after = interval('Follow up', 3);
  const rows = [after, before, interval('Stanford visas', 4), first];
  const result = migrateCodexEntries(rows);
  assert.equal(result.chatFocusRules[0].automaticFrom, first.startTime);
  assert.deepEqual(
    result.entries.map((e) => e.duration),
    [900, 1800, 900, 900]
  );
  assert.strictEqual(result.entries[1], before);
  const replay = migrateCodexEntries(
    [before, after],
    undefined,
    result.chatFocusRules
  );
  assert.deepEqual(
    replay.entries.map((e) => e.duration),
    [1800, 900]
  );
  const options = getChatFocusOptions(rows, {
    chatFocusRules: result.chatFocusRules,
    sessionMappingAudit: [{ sessionId: 'audit-only', title: 'Unmapped' }]
  });
  assert.deepEqual(
    options.map((chat) => chat.id),
    ['thread-1', 'audit-only']
  );
});

test('manual time, other agents, research and unrelated logistics cannot opt in', () => {
  const rows = [
    interval('Stanford housing', 1, {
      source: 'manual',
      codexFocusPolicyVersion: 3
    }),
    interval('Stanford insurance', 1, {
      source: 'claude',
      externalId: 'claude:abc'
    }),
    interval('Stanford housing', 1, { source: 'timer', isRunning: true }),
    interval('Stanford sensor research'),
    interval('Stanford housing research'),
    interval('Stanford IP and legal'),
    interval('Japan travel and arrival')
  ];
  const result = migrateCodexEntries(rows);
  assert.equal(result.report.updated, 0);
  assert.deepEqual(result.chatFocusRules, []);
  assert.deepEqual(result.entries, rows);
  const isolated = migrateCodexEntries([
    interval('Stanford insurance', 2, { codexThreadId: undefined }),
    interval('Research', 3, { codexThreadId: undefined })
  ]);
  assert.deepEqual(
    isolated.entries.map((row) => row.duration),
    [900, 1800]
  );
  assert.deepEqual(isolated.chatFocusRules, []);
});

test('model revaluation applies chat credit once after Fast and delegation', () => {
  const old = interval('Stanford housing', 2, {
    codexFocusPolicyVersion: 5,
    codexModelBreakdown: [
      {
        model: 'gpt-6-sol',
        role: 'subagent',
        fastMode: true,
        wallSeconds: 3600
      }
    ]
  });
  const result = migrateCodexEntries([old]);
  const entry = result.entries[0];
  const row = entry.codexModelBreakdown[0];
  assert.equal(entry.duration, 378);
  assert.equal(row.effectiveSeconds, 378);
  assert.equal(row.baseFactor, 0.6);
  assert.equal(row.factor, 0.3);
  assert.equal(row.creditMultiplier, 0.35);
  assert.equal(row.creditedFactor, 0.105);
  const refreshed = migrateCodexEntries([
    { ...entry, codexFocusPolicyVersion: 5 }
  ]);
  assert.deepEqual(refreshed.entries[0], entry);
});

test('custom percentages and reset preserve fractional credit and the topic boundary', () => {
  const before = interval('Other topic', 1);
  const row = interval('Stanford budget', 2, {
    duration: 1799,
    codexModelBreakdown: [
      { factor: 0.5, effectiveSeconds: 1799, wallSeconds: 3600 }
    ]
  });
  const initial = migrateCodexEntries([row, before]);
  let state = initial;
  for (const percent of [33, 100, 125, 1, undefined]) {
    const rule = { ...initial.chatFocusRules[0], percent };
    state = migrateCodexEntries(state.entries, undefined, [rule]);
    assert.equal(state.entries[0].duration, (1799 * (percent ?? 50)) / 100);
    assert.equal(
      state.entries[0].codexModelBreakdown[0].effectiveSeconds,
      state.entries[0].duration
    );
    assert.strictEqual(state.entries[1], before);
  }
  assert.deepEqual(state.entries, initial.entries);
  assert.deepEqual(
    normalizeChatFocusRules([
      null,
      {},
      ...[0, -1, 201, 'bad'].map((percent) => ({ threadId: 'id', percent }))
    ]),
    []
  );
});

test('corrections still match the original bridge credit after applying a rule', () => {
  const row = interval('Stanford travel');
  const { entries } = migrateCodexEntries([
    row,
    { ...row, id: 'replacement', externalId: 'codex-replacement' }
  ]);
  const result = reconcileCodexEntries(entries, {
    corrections: [
      {
        entryId: row.id,
        replacementEntryId: 'replacement',
        projectId: row.projectId,
        startTime: row.startTime,
        endTime: row.endTime,
        effectiveSeconds: row.duration,
        reason: 'duplicate'
      }
    ]
  });
  assert.deepEqual(
    result.entries.map((item) => item.id),
    ['replacement']
  );
});
