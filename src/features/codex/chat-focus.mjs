// Only the subject of an imported chat can opt it in. Stanford research and
// travel for other destinations often share the very same project or folder.
function isStanfordLogistics(description) {
  const title = String(description || '')
    .replace(/^\s*codex\s*:\s*/i, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return /^stanford (?:housing(?: and payments?)?|(?:health )?insurance|travel(?: and arrival| planning)?|(?:family )?visas?|(?:trip )?budget)$/.test(
    title
  );
}

function isImportedChat(entry) {
  if (!entry || entry.isRunning || entry.manual === true) return false;
  const source = String(entry.source || '').toLowerCase();
  return source === 'codex' || (!source && /^codex[-:]/.test(entry.externalId));
}

function threadKey(entry) {
  return String(entry?.codexThreadId || '').trim();
}

export function normalizeChatFocusRules(value = []) {
  const rules = new Map();
  for (const item of Array.isArray(value) ? value : []) {
    const threadId = String(item?.threadId || '').trim();
    if (!threadId) continue;
    const from = Date.parse(item.automaticFrom || '');
    const percent = Number(item.percent);
    const custom = Number.isInteger(percent) && percent >= 1 && percent <= 200;
    if (Number.isFinite(from) || custom) {
      rules.set(threadId, {
        threadId,
        ...(Number.isFinite(from)
          ? { automaticFrom: new Date(from).toISOString() }
          : {}),
        ...(custom ? { percent } : {})
      });
    }
  }
  return [...rules.values()];
}

// Keep the first matching interval, even when the thread is renamed or
// disappears from the bridge's recent activity window.
export function collectChatFocusRules(entries, savedRules = []) {
  const rules = new Map(
    normalizeChatFocusRules(savedRules).map((rule) => [rule.threadId, rule])
  );
  for (const entry of entries) {
    const threadId = threadKey(entry);
    if (!threadId || !isImportedChat(entry)) continue;
    const rule = rules.get(threadId);
    const time = Date.parse(entry.startTime);
    if (
      !Number.isFinite(time) ||
      (rule?.automaticFrom && time >= Date.parse(rule.automaticFrom))
    )
      continue;
    if (isStanfordLogistics(entry.description)) {
      rules.set(threadId, {
        ...rule,
        threadId,
        automaticFrom: new Date(time).toISOString()
      });
    }
  }
  return rules;
}

export function getChatFocusOptions(entries, config) {
  const chats = new Map();
  for (const entry of entries) {
    const id = threadKey(entry);
    if (!id || !isImportedChat(entry)) continue;
    const last = Date.parse(entry.startTime) || 0;
    if (chats.has(id) && chats.get(id).last >= last) continue;
    const title = String(entry.description || '').replace(/^codex:\s*/i, '');
    chats.set(id, { id, title: title || id, last });
  }
  for (const row of config.sessionMappingAudit) {
    if (!chats.has(row.sessionId)) {
      chats.set(row.sessionId, {
        id: row.sessionId,
        title: row.title || row.sessionId,
        last: Date.parse(row.lastSeenAt) || 0
      });
    }
  }
  const rules = new Map(
    config.chatFocusRules.map((rule) => [rule.threadId, rule])
  );
  return [...chats.values()]
    .map((chat) => ({ ...chat, rule: rules.get(chat.id) }))
    .sort((a, b) => Number(!!b.rule) - Number(!!a.rule) || b.last - a.last);
}

export function chatFocusPatch(entry, rules) {
  if (!isImportedChat(entry)) return null;
  const rule = rules.get(threadKey(entry));
  const beforeTopic =
    rule?.automaticFrom &&
    !(Date.parse(entry.startTime) >= Date.parse(rule.automaticFrom));
  const automatic =
    rule?.automaticFrom || isStanfordLogistics(entry.description);
  const multiplier = beforeTopic
    ? 1
    : (rule?.percent ?? (automatic ? 50 : 100)) / 100;
  const previous = Number(entry.codexChatFocusMultiplier) || 1;
  if (previous === multiplier || previous <= 0 || !Number.isFinite(previous))
    return null;
  const duration = Number(entry.duration);
  const focus =
    Number(entry.focusFactor ?? entry.manualFactor) ||
    duration / Number(entry.elapsedSeconds);
  if (!Number.isFinite(duration) || !Number.isFinite(focus)) return null;

  // Keep fractional seconds until display. Rounding each short interval to
  // seconds would lose time on every change and make undoing a rule lossy.
  const scale = (value) => Number(((value / previous) * multiplier).toFixed(8));
  const adjusted = {
    codexChatFocusMultiplier: multiplier,
    duration: scale(duration),
    focusFactor: scale(focus),
    manualFactor: scale(entry.manualFactor ?? focus)
  };
  if (Array.isArray(entry.codexModelBreakdown)) {
    adjusted.codexModelBreakdown = entry.codexModelBreakdown.map((row) => {
      const next = { ...row };
      for (const key of ['factor', 'creditedFactor', 'effectiveSeconds']) {
        if (Number.isFinite(row?.[key])) next[key] = scale(row[key]);
      }
      return next;
    });
  }
  return adjusted;
}
