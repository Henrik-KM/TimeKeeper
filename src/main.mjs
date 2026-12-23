/* eslint-disable no-inner-declarations */
/* global Chart */
// @ts-nocheck

import {
  addLocalDays,
  countWorkdays,
  createEntryHoursIndex,
  diffCalendarDays,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatDuration,
  formatLocalDateString,
  formatRelativeTime,
  getProjectDeadlineDay,
  getProjectDeadlineEndExclusive,
  getProjectPlannedHoursForPeriod,
  getProjectPlanningSnapshot,
  getProjectStartDate,
  getProjectWeeklyExpectedHours,
  getRollingWindowBounds,
  isProjectActive,
  isWeeklyPaceProject,
  maxDate,
  parseLocalDateString,
  startOfLocalDay
} from './shared/runtime-helpers.mjs';
import { uuid } from './shared/id.mjs';
import { acceptsCodexActivityRecord } from './features/agents/activity.mjs?v=1';
import { openProfileSession } from './shared/profile-session.mjs?v=3';
import { readSavedProfile } from './shared/profile-database.mjs?v=2';
import { openFormDialog, requestConfirm, showToast } from './shared/ui.mjs';
import { encryptCodexContext } from './features/codex/encryption.mjs?v=13';
import {
  normalizeCodexCorrections,
  normalizeCodexRecordIds,
  reconcileCodexEntries
} from './features/codex/reconciliation.mjs?v=3';
import {
  buildWealthGoalChartSeries,
  calculateHistoricalRegression,
  calculateWealthFreshness,
  calculateWealthGoalTrajectory,
  calculateWealthPeriodChange,
  findWealthSnapshotByDate,
  getLatestWealthSnapshot,
  getWealthAccountReferences,
  getWealthComposition,
  normalizeWealthAccount,
  normalizeWealthData,
  makeDefaultWealthGoal,
  parseWealthDate,
  parseOptionalWealthAmount,
  previewWealthCsvImport,
  applyWealthCsvImport,
  resolveWealthSnapshotConflict,
  rollUpWealthBreakdown,
  validateWealthGoal
} from './features/wealth/core.mjs';
import {
  FINANCE_BUCKETS,
  FINANCE_BUCKET_LABELS,
  FINANCE_PLANNING_GROUPS,
  FINANCE_PLANNING_GROUP_LABELS,
  calculateFinanceSnapshot,
  getFinanceMigrationReview,
  getPeriodBounds,
  getRecurringDueDate,
  mapPurchaseBudgetBucket,
  normalizeBudgetBucket,
  normalizeFinanceData,
  normalizePlanningGroup,
  normalizeRecurringPayment,
  normalizeRecurringPayments,
  normalizeFinanceState,
  parseFinanceMoney,
  syncLegacyFinanceFields,
  toLocalDate
} from './features/finance/core.mjs';
import {
  STRAVA_SCORE_DEFAULT_SCALE,
  computeStravaScoreScale,
  estimateStravaExertion,
  formatExertion,
  isStravaActivityFaulty,
  parseExertionValue,
  resolveStravaExertion
} from './features/strava/core.mjs';
import { buildStravaPayloadFromCsv } from './features/strava/import.mjs';
import { buildCodexDevelopmentContext } from './features/codex/context.mjs?v=14';
import {
  buildCodexAnalytics,
  buildCodexSourceAverages,
  computeCodexQuotaProgress,
  rankCodexModelPerformance,
  rankCodexRepositoryPerformance
} from './features/codex/analytics.mjs?v=2';
import {
  getCodexAnalyticsDataSignature,
  readCodexTopPerformanceCache,
  writeCodexTopPerformanceCache
} from './features/codex/top-performance-cache.mjs';
import {
  DEFAULT_CODEX_FOCUS_FACTOR,
  DEFAULT_CODEX_FOCUS_POLICY
} from './features/codex/policy.mjs';
import {
  migrateCodexEntries,
  resolveCodexEntryFocus
} from './features/codex/revaluation.mjs?v=3';
import {
  collectChatFocusRules,
  getChatFocusOptions,
  normalizeChatFocusRules
} from './features/codex/chat-focus.mjs';
import { DEFAULT_CLAUDE_POLICY } from './features/claude/policy.mjs?v=3';
import {
  CLAUDE_INBOX_PATH,
  importClaudeInboxRecords,
  normalizeClaudeIntegration
} from './features/claude/inbox.mjs?v=4';
import {
  ANTIGRAVITY_INBOX_PATH,
  importAntigravityInboxRecords,
  normalizeAntigravityIntegration
} from './features/antigravity/inbox.mjs?v=2';
import {
  ANTIGRAVITY_FOCUS_POLICY,
  getAntigravityModelLabel
} from './features/antigravity/policy.mjs';
import {
  AGENT_SOURCE_LABELS,
  computeRollingPersonalHourlyRate,
  computeRollingSourceTotals,
  computeUnionSeconds,
  getActivitySource,
  getEntryElapsedSeconds,
  getEntrySource,
  getRecentProjectHours,
  groupTimeEntries,
  normalizeEntryTiming
} from './features/time-usage/core.mjs?v=2';
import { createCompanyOperatorController } from './features/company-operator/runtime.mjs';
import {
  applyFitnessDefaults,
  applyWorkoutDefaults,
  clampMultiplier,
  createWorkoutRuntime,
  formatCustomIntensityValue,
  formatDateKey,
  formatPoints,
  formatTimestampForInput,
  formatWorkoutTimestamp,
  getWeekKey,
  getWeekStart,
  makeCustomIntensity,
  makeDefaultFitness,
  makeDefaultWorkouts,
  normalizeIntensity,
  normalizeWeekKey,
  parseCustomIntensity,
  parseDateTimeInput,
  sanitizeCustomPoints,
  weekKeyToDate
} from './features/workouts/runtime.mjs';

(async function () {
  let activeSectionId = null;
  let renderStatsCache = null;
  let localAuditCache = null;
  let timerShortcutGroupsCache = null;
  let appHealthRefreshQueued = false;

  function getRenderStatsCache() {
    if (!renderStatsCache) {
      const cache = {
        projects: new WeakMap(),
        projectLookup: null,
        completedEntries: null,
        nonCodexEntries: new Map(),
        entryHours: new WeakMap(),
        global: null
      };
      renderStatsCache = cache;
      // Share calculations only within this task; dates and unsaved changes
      // must be read again on the next interaction.
      queueMicrotask(() => {
        if (renderStatsCache === cache) renderStatsCache = null;
      });
    }
    return renderStatsCache;
  }

  function ensureFitnessDefaults() {
    data.fitness = applyFitnessDefaults(data.fitness);
    const fitness = data.fitness;
    if (fitness.lastProcessedMonday) {
      const normalized = normalizeWeekKey(fitness.lastProcessedMonday);
      if (normalized) {
        fitness.lastProcessedMonday = normalized;
      }
    }
    if (fitness.weekendBoostUnlockedWeek) {
      const normalized = normalizeWeekKey(fitness.weekendBoostUnlockedWeek);
      if (normalized) {
        fitness.weekendBoostUnlockedWeek = normalized;
      }
    }
    if (fitness.pausedWeeks && typeof fitness.pausedWeeks === 'object') {
      const normalizedPaused = {};
      Object.keys(fitness.pausedWeeks).forEach((key) => {
        const normalizedKey = normalizeWeekKey(key);
        if (normalizedKey) {
          normalizedPaused[normalizedKey] = !!fitness.pausedWeeks[key];
        }
      });
      fitness.pausedWeeks = normalizedPaused;
    }
    if (
      fitness.lastWeekSummary &&
      typeof fitness.lastWeekSummary === 'object'
    ) {
      const summary = fitness.lastWeekSummary;
      if (summary.weekStart) {
        const normalizedStart = normalizeWeekKey(summary.weekStart);
        if (normalizedStart) summary.weekStart = normalizedStart;
      }
      if (summary.weekEnd) {
        const normalizedEnd = normalizeWeekKey(summary.weekEnd);
        if (normalizedEnd) summary.weekEnd = normalizedEnd;
      }
    }
    return fitness;
  }
  function ensureWorkoutData() {
    if (!data.workouts) {
      data.workouts = makeDefaultWorkouts();
    }
    data.workouts = applyWorkoutDefaults(data.workouts);
    return data.workouts;
  }
  const {
    collectWorkoutPoints,
    computeWorkoutPlanActualTotal,
    computeWorkoutPlanExpectedSlice,
    computeWorkoutPlanExpectedTotal,
    computeWorkoutPlanRequiredSlice,
    computeWorkoutWeekPlan,
    getIntensitySummary,
    getWorkoutPointPlan,
    migrateLegacyTodosToWorkouts
  } = createWorkoutRuntime({
    ensureFitnessDefaults: () => ensureFitnessDefaults(),
    ensureWorkoutData: () => ensureWorkoutData(),
    isWeekPaused: (weekKey) => isWeekPaused(weekKey),
    processWorkoutWeekIfNeeded: () => processWorkoutWeekIfNeeded(),
    applyStravaExertionOverrides,
    resolveStravaExertion: (activity) =>
      resolveStravaExertion(activity, cachedStravaScoreScale),
    getStravaActivities: () => window.stravaActivitiesCache || []
  });
  function isWeekPaused(weekKey) {
    const fitness = ensureFitnessDefaults();
    return !!(fitness.pausedWeeks && fitness.pausedWeeks[weekKey]);
  }
  function setWeekPaused(weekKey, paused) {
    const fitness = ensureFitnessDefaults();
    if (!fitness.pausedWeeks) fitness.pausedWeeks = {};
    const wasPaused = !!fitness.pausedWeeks[weekKey];
    if (paused) {
      if (!wasPaused) {
        fitness.pausedWeeks[weekKey] = true;
        saveData();
      }
    } else if (wasPaused) {
      delete fitness.pausedWeeks[weekKey];
      saveData();
    }
  }
  function ensureMonthlyRecurringPayments() {
    data.monthlyRecurringPayments = normalizeRecurringPayments(
      data.monthlyRecurringPayments
    );
    return data.monthlyRecurringPayments;
  }
  function ensureWealthData() {
    const before = JSON.stringify({
      wealthSchemaVersion: data.wealthSchemaVersion,
      wealthAccounts: data.wealthAccounts,
      wealthHistory: data.wealthHistory,
      wealthGoal: data.wealthGoal,
      wealthSettings: data.wealthSettings
    });
    const normalized = normalizeWealthData(data, { now: new Date() });
    data.wealthSchemaVersion = normalized.wealthSchemaVersion;
    data.wealthAccounts = normalized.wealthAccounts;
    data.wealthHistory = normalized.wealthHistory;
    data.wealthGoal = normalized.wealthGoal;
    data.wealthSettings = normalized.wealthSettings;
    if (
      before !==
      JSON.stringify({
        wealthSchemaVersion: data.wealthSchemaVersion,
        wealthAccounts: data.wealthAccounts,
        wealthHistory: data.wealthHistory,
        wealthGoal: data.wealthGoal,
        wealthSettings: data.wealthSettings
      })
    ) {
      saveData();
    }
    return data.wealthHistory;
  }
  const scheduleRender =
    typeof requestAnimationFrame === 'function'
      ? (cb) => requestAnimationFrame(cb)
      : (cb) => setTimeout(cb, 0);
  let fitnessRenderQueued = false;
  let groceryRenderQueued = false;
  let financeControlsBound = false;
  let financeActiveView = 'overview';
  let financeWealthRange = 'one-year';
  let financeHistoryPeriod = 'all';
  let financeHistoryBucket = 'all';
  function ensureWorkoutPreset(workouts, name, intensity) {
    const trimmedName = (name || '').trim();
    if (!trimmedName) return null;
    const normalized = normalizeIntensity(intensity);
    let preset = workouts.presets.find(
      (p) =>
        p.name === trimmedName && normalizeIntensity(p.intensity) === normalized
    );
    if (!preset) {
      preset = { id: uuid(), name: trimmedName, intensity: normalized };
      workouts.presets.push(preset);
    } else {
      preset.intensity = normalized;
      preset.name = trimmedName;
    }
    return preset;
  }
  function logWorkoutEntry({ name, intensity, timestamp, presetId } = {}) {
    const workouts = ensureWorkoutData();
    const trimmedName = (name || '').trim();
    if (!trimmedName) return null;
    const normalized = normalizeIntensity(intensity);
    let preset = null;
    if (presetId) {
      preset = workouts.presets.find((p) => p.id === presetId) || null;
    }
    if (
      !preset ||
      preset.name !== trimmedName ||
      normalizeIntensity(preset.intensity) !== normalized
    ) {
      preset = ensureWorkoutPreset(workouts, trimmedName, normalized);
    }
    const when = timestamp ? new Date(timestamp) : new Date();
    if (isNaN(when)) return null;
    const entry = {
      id: uuid(),
      name: trimmedName,
      intensity: normalized,
      timestamp: when.toISOString(),
      presetId: preset ? preset.id : null
    };
    workouts.entries.push(entry);
    saveData();
    updateFitnessCards();
    updateTodoSection();
    return entry;
  }
  function updateEntriesForPreset(preset) {
    const workouts = ensureWorkoutData();
    if (!preset || !preset.id) return;
    workouts.entries.forEach((entry) => {
      if (entry.presetId === preset.id) {
        entry.name = preset.name;
        entry.intensity = preset.intensity;
      }
    });
  }
  function deleteWorkoutPreset(presetId) {
    const workouts = ensureWorkoutData();
    const idx = workouts.presets.findIndex((p) => p.id === presetId);
    if (idx >= 0) {
      workouts.presets.splice(idx, 1);
      workouts.entries.forEach((entry) => {
        if (entry.presetId === presetId) {
          entry.presetId = null;
        }
      });
    }
  }
  function updateWorkoutEntry(entryId, updates = {}) {
    const workouts = ensureWorkoutData();
    const entry = workouts.entries.find((e) => e.id === entryId);
    if (!entry) return null;
    const newName = updates.name !== undefined ? updates.name : entry.name;
    const trimmedName = (newName || '').trim();
    if (!trimmedName) return null;
    const newIntensity = normalizeIntensity(
      updates.intensity !== undefined ? updates.intensity : entry.intensity
    );
    const preset = ensureWorkoutPreset(workouts, trimmedName, newIntensity);
    entry.name = preset ? preset.name : trimmedName;
    entry.intensity = preset ? preset.intensity : newIntensity;
    entry.presetId = preset ? preset.id : null;
    if (updates.timestamp) {
      const dt = new Date(updates.timestamp);
      if (!isNaN(dt)) {
        entry.timestamp = dt.toISOString();
      }
    }
    saveData();
    updateFitnessCards();
    updateTodoSection();
    return entry;
  }

  function parseWorkoutIntensityInput(value) {
    const raw = String(value || '').trim();
    if (!raw) return null;
    const normalized = normalizeIntensity(raw);
    if (['intense', 'medium', 'light'].includes(normalized)) {
      return normalized;
    }
    if (normalized.startsWith('custom:')) {
      const customValue = sanitizeCustomPoints(normalized.slice(7));
      return customValue === null ? null : makeCustomIntensity(customValue);
    }
    const customValue = sanitizeCustomPoints(raw);
    return customValue === null ? null : makeCustomIntensity(customValue);
  }

  function getWorkoutIntensityOptions(currentIntensity) {
    const normalized = normalizeIntensity(currentIntensity);
    const options = [
      { value: 'intense', label: 'Intense' },
      { value: 'medium', label: 'Medium' },
      { value: 'light', label: 'Light' }
    ];
    if (normalized.startsWith('custom:')) {
      const customPoints = parseCustomIntensity(normalized);
      options.push({
        value: normalized,
        label: `Custom (${formatCustomIntensityValue(customPoints)})`
      });
    }
    return options;
  }

  function deleteWorkoutEntry(entryId) {
    const workouts = ensureWorkoutData();
    const idx = workouts.entries.findIndex((e) => e.id === entryId);
    if (idx >= 0) {
      workouts.entries.splice(idx, 1);
      saveData();
      updateFitnessCards();
      updateTodoSection();
    }
  }

  function formatSek(value, decimals = -1) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return '0 SEK';
    const maximumFractionDigits = decimals >= 0 ? decimals : 2;
    return `${new Intl.NumberFormat('sv-SE', {
      maximumFractionDigits
    }).format(amount)} SEK`;
  }

  function getFinanceSnapshot(now = new Date(), { persist = true } = {}) {
    const before = JSON.stringify({
      finance: data.finance,
      groceries: data.groceries,
      monthlyRecurringPayments: data.monthlyRecurringPayments
    });
    const normalized = normalizeFinanceData(data, { now });
    const snapshot = calculateFinanceSnapshot({
      state: normalized.finance,
      purchases: normalized.groceries,
      recurringPayments: normalized.monthlyRecurringPayments,
      now
    });
    data.finance = snapshot.state;
    data.groceries = normalized.groceries;
    data.monthlyRecurringPayments = normalized.monthlyRecurringPayments;
    const synced = syncLegacyFinanceFields(data, snapshot.state);
    Object.assign(data, synced);
    const after = JSON.stringify({
      finance: data.finance,
      groceries: data.groceries,
      monthlyRecurringPayments: data.monthlyRecurringPayments
    });
    if (persist && before !== after) saveData();
    return snapshot;
  }

  function _getFinanceBudgetSnapshot(now = new Date()) {
    return getFinanceSnapshot(now);
  }

  function getWorkoutMobileSummary(now = new Date()) {
    const fitness = ensureFitnessDefaults();
    const monday = getWeekStart(now);
    const nextMonday = new Date(monday);
    nextMonday.setDate(nextMonday.getDate() + 7);
    const pointsInfo = collectWorkoutPoints({ start: monday, end: nextMonday });
    const weeklyPlan = computeWorkoutWeekPlan({
      fitness,
      pointsInfo,
      weekStart: monday,
      weekEnd: nextMonday,
      now
    });
    const remaining = weeklyPlan.paused
      ? 0
      : Math.max(0, weeklyPlan.requiredPoints - weeklyPlan.actualPoints);
    const todayStart = startOfLocalDay(now);
    const daysLeftThisWeek = Math.max(
      1,
      Math.ceil((nextMonday.getTime() - todayStart.getTime()) / 86400000)
    );
    const dailyTarget = weeklyPlan.paused ? 0 : remaining / daysLeftThisWeek;
    let state = 'On track';
    let tone = '';
    if (weeklyPlan.paused) {
      state = 'Week paused';
      tone = 'muted';
    } else if (weeklyPlan.scheduleDelta <= -1) {
      state = `${formatPoints(Math.abs(weeklyPlan.scheduleDelta))} pts behind`;
      tone = 'risk';
    } else if (weeklyPlan.scheduleDelta >= 1) {
      state = `${formatPoints(weeklyPlan.scheduleDelta)} pts ahead`;
      tone = 'primary';
    }
    return {
      weeklyPlan,
      pointsInfo,
      remaining,
      dailyTarget,
      label: weeklyPlan.paused
        ? 'Paused'
        : `${formatPoints(dailyTarget)} pts today`,
      detail: `${formatPoints(weeklyPlan.actualPoints)} / ${formatPoints(
        weeklyPlan.requiredPoints
      )} pts scheduled`,
      state,
      tone
    };
  }

  function getRecentManualWorkoutEntry() {
    return ensureWorkoutData()
      .entries.slice()
      .filter((entry) => entry && entry.timestamp)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
  }

  function getFavoriteWorkoutPreset() {
    const workouts = ensureWorkoutData();
    const recent = getRecentManualWorkoutEntry();
    if (recent) {
      const preset = workouts.presets.find(
        (candidate) => candidate.id === recent.presetId
      );
      if (preset) return preset;
      return {
        id: null,
        name: recent.name,
        intensity: recent.intensity
      };
    }
    return workouts.presets.slice().sort((a, b) => {
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    })[0];
  }

  function logWorkoutShortcut(presetOrEntry) {
    if (!presetOrEntry) {
      openMobileWorkoutSheet();
      return null;
    }
    const snapshot = cloneData();
    const entry = logWorkoutEntry({
      name: presetOrEntry.name,
      intensity: presetOrEntry.intensity,
      presetId: presetOrEntry.id || presetOrEntry.presetId || null
    });
    if (!entry) {
      showToast('Could not log workout.');
      return null;
    }
    offerUndo('Workout logged.', snapshot);
    provideHaptic('beep');
    renderTodayCommandPanel();
    return entry;
  }

  function getRecentArchivedPurchase() {
    return (Array.isArray(data.groceries) ? data.groceries : [])
      .filter((item) => item && item.archived && item.purchasedDate)
      .sort((a, b) => new Date(b.purchasedDate) - new Date(a.purchasedDate))[0];
  }

  const SHOPPING_GROUPS = ['soon', 'later', 'recurring', 'someday'];
  const SHOPPING_GROUP_LABELS = {
    soon: 'Soon',
    later: 'Later',
    recurring: 'Recurring',
    someday: 'Someday'
  };
  const LEGACY_FREQUENCY_GROUPS = {
    weekly: 'soon',
    monthly: 'later',
    biannual: 'someday'
  };

  function normalizeShoppingGroup(item) {
    const explicit = normalizePlanningGroup(
      item && (item.planningGroup || item.shoppingGroup || item.group),
      ''
    );
    if (SHOPPING_GROUPS.includes(explicit)) return explicit;
    const legacy = String(item && item.frequency ? item.frequency : '')
      .trim()
      .toLowerCase();
    return LEGACY_FREQUENCY_GROUPS[legacy] || 'soon';
  }

  function formatShoppingGroup(group) {
    return SHOPPING_GROUP_LABELS[group] || SHOPPING_GROUP_LABELS.soon;
  }

  function parseOptionalMoney(value) {
    if (value === null || value === undefined || value === '') return null;
    const amount = parseFinanceMoney(value);
    return amount === null ? NaN : amount;
  }

  function getShoppingEstimate(item) {
    const estimate = parseOptionalMoney(item && item.estimate);
    if (estimate === null || Number.isNaN(estimate)) return null;
    return estimate;
  }

  function formatOptionalSek(value) {
    const amount = parseOptionalMoney(value);
    if (amount === null) return 'No cost';
    if (Number.isNaN(amount)) return 'No cost';
    return formatSek(amount);
  }

  function logGroceryPurchase(
    item,
    parsedCost,
    { snapshot = null, purchasedDate = null, budgetBucket = null } = {}
  ) {
    if (!item) {
      showToast('Choose an item to buy.');
      return null;
    }
    const originalCost = parseOptionalMoney(parsedCost);
    if (Number.isNaN(originalCost)) {
      showToast('Enter a valid cost.');
      return null;
    }
    const undoSnapshot = snapshot || cloneData();
    item.originalCost = originalCost;
    item.cost = originalCost;
    item.budgetBucket = budgetBucket
      ? normalizeBudgetBucket(budgetBucket, mapPurchaseBudgetBucket(item))
      : mapPurchaseBudgetBucket(item);
    item.planningGroup = normalizeShoppingGroup(item);
    item.shoppingGroup = item.planningGroup;
    item.appliedCredits = 0;
    item.boostApplied = false;
    item.boostPercentApplied = 0;
    item.archived = true;
    const purchaseDate = purchasedDate
      ? typeof purchasedDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(purchasedDate)
        ? parseLocalDateString(purchasedDate)
        : new Date(purchasedDate)
      : new Date();
    if (purchaseDate && !Number.isNaN(purchaseDate.getTime())) {
      purchaseDate.setHours(12, 0, 0, 0);
      item.purchasedDate = purchaseDate.toISOString();
    } else {
      item.purchasedDate = new Date().toISOString();
    }
    saveData();
    updateGrocerySection();
    updateTodoSection();
    renderTodayCommandPanel();
    offerUndo('Purchase logged.', undoSnapshot);
    provideHaptic('beep');
    return { originalCost, cost: originalCost };
  }

  function createAndLogGroceryPurchase({
    name,
    shoppingGroup = 'soon',
    budgetBucket = null,
    estimate = null,
    cost,
    purchasedDate = null
  }) {
    const trimmed = String(name || '').trim();
    if (!trimmed) {
      showToast('Enter an item name.');
      return null;
    }
    const snapshot = cloneData();
    if (!Array.isArray(data.groceries)) data.groceries = [];
    const item = {
      id: uuid(),
      name: trimmed,
      shoppingGroup: SHOPPING_GROUPS.includes(shoppingGroup)
        ? shoppingGroup
        : 'soon',
      planningGroup: SHOPPING_GROUPS.includes(shoppingGroup)
        ? shoppingGroup
        : 'soon',
      budgetBucket: budgetBucket
        ? normalizeBudgetBucket(budgetBucket, 'weekly')
        : null,
      estimate: parseOptionalMoney(estimate),
      archived: false,
      createdAt: new Date().toISOString()
    };
    data.groceries.push(item);
    return logGroceryPurchase(item, cost, {
      snapshot,
      purchasedDate,
      budgetBucket
    });
  }

  function repeatRecentPurchase() {
    const recent = getRecentArchivedPurchase();
    if (!recent) {
      openMobileFinanceSheet();
      return null;
    }
    return createAndLogGroceryPurchase({
      name: recent.name,
      shoppingGroup: normalizeShoppingGroup(recent),
      estimate: getShoppingEstimate(recent),
      cost: Number.isFinite(Number(recent.originalCost))
        ? Number(recent.originalCost)
        : Number(recent.cost) || 0
    });
  }

  let wealthChartInstance = null;
  let pendingWealthCsvPreview = null;
  let editingWealthAccountId = null;
  let wealthHistoryExpanded = !isMobileViewport();
  let wealthProjectionNotice = null;
  let wealthProjectionNoticeRevision = 0;
  let wealthProjectionNoticeAnimatedRevision = 0;

  function createChartIfAvailable(context, config) {
    if (typeof Chart === 'undefined' || !context) return null;
    return new Chart(context, {
      ...config,
      options: { ...config.options, animation: false }
    });
  }

  function destroyChartsIn(container) {
    if (typeof Chart === 'undefined' || typeof Chart.getChart !== 'function')
      return;
    container.querySelectorAll('canvas').forEach((canvas) => {
      Chart.getChart(canvas)?.destroy();
    });
  }

  function setWealthText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
    return element;
  }

  function formatWealthDateLabel(value) {
    const date = parseWealthDate(value);
    return date
      ? date.toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric'
        })
      : 'Unknown date';
  }

  function formatWealthPercentLabel(value) {
    if (
      value === null ||
      value === undefined ||
      !Number.isFinite(Number(value))
    )
      return '—';
    const amount = Number(value);
    return `${amount >= 0 ? '+' : ''}${amount.toFixed(1)}%`;
  }

  function wealthSaveError(reason) {
    const messages = {
      date: 'Enter a valid date.',
      amount: 'Enter a valid amount.',
      breakdown: 'Enter a non-negative balance for every account.',
      name: 'Enter an account name.',
      category: 'Enter an account category.',
      'date-past': 'Choose a date after today.'
    };
    return messages[reason] || 'Check the highlighted values and try again.';
  }

  function setWealthProjectionUpdateNotice({
    previousPlan,
    nextPlan,
    date = '',
    action = 'added',
    count = 1
  } = {}) {
    const label = count === 1 ? 'Wealth point' : `${count} wealth points`;
    const verb = action === 'updated' ? 'updated' : 'added';
    const message = [`${label} ${verb}${date ? ` for ${date}` : ''}.`];
    const previousProjection = Number(previousPlan?.projectedAtGoal);
    const nextProjection = Number(nextPlan?.projectedAtGoal);
    const hasPreviousProjection = Number.isFinite(previousProjection);
    const hasNextProjection = Number.isFinite(nextProjection);

    if (hasPreviousProjection && hasNextProjection && nextPlan?.goalDate) {
      message.push(
        `Goal-date projection moved ${formatFinanceSignedAmount(nextProjection - previousProjection)} to ${formatFinanceAmount(nextProjection)}.`
      );
    } else if (hasNextProjection && nextPlan?.goalDate) {
      message.push(
        `Goal-date projection is ${formatFinanceAmount(nextProjection)}.`
      );
    } else if (nextPlan?.goalAmount !== null && nextPlan?.goalDate) {
      message.push('The goal trajectory was recalculated.');
    } else {
      message.push('Set a goal amount and date to see updated projections.');
    }

    const pace = nextPlan?.observedPace;
    if (pace?.available && Number.isFinite(Number(pace.slopePerDay))) {
      message.push(
        `Observed net-worth pace is ${formatFinanceSignedAmount(pace.slopePerDay)}/day.`
      );
    } else {
      message.push(
        'Current trajectory needs at least three snapshots spanning 90 days.'
      );
    }

    wealthProjectionNotice = {
      text: message.join(' '),
      revision: ++wealthProjectionNoticeRevision
    };
  }

  function renderWealthProjectionUpdate() {
    const notice = document.getElementById('wealthProjectionUpdate');
    if (!notice) return;
    if (!wealthProjectionNotice) {
      notice.hidden = true;
      notice.textContent = '';
      return;
    }

    notice.textContent = wealthProjectionNotice.text;
    notice.hidden = false;
    if (
      wealthProjectionNotice.revision === wealthProjectionNoticeAnimatedRevision
    ) {
      return;
    }
    wealthProjectionNoticeAnimatedRevision = wealthProjectionNotice.revision;
    const pulseTargets = [
      notice,
      document.getElementById('wealthMetricGrid'),
      document.querySelector('#wealthDashboardCard .wealth-chart-wrapper')
    ].filter(Boolean);
    pulseTargets.forEach((element) => {
      element.classList.remove('wealth-projection-pulse');
      void element.offsetWidth;
      element.classList.add('wealth-projection-pulse');
      window.setTimeout(() => {
        element.classList.remove('wealth-projection-pulse');
      }, 1100);
    });
  }

  function getWealthAccountsForUpdate() {
    const references = getWealthAccountReferences(data.wealthHistory);
    return data.wealthAccounts
      .filter(
        (account) => !account.archived || references.has(String(account.id))
      )
      .slice()
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  function parseWealthBreakdownForSave(breakdown) {
    if (!Array.isArray(breakdown) || !breakdown.length) {
      return { ok: false, reason: 'breakdown' };
    }
    const rows = breakdown.map((row) => {
      const balance = parseOptionalWealthAmount(row?.balance);
      return {
        ...(row && typeof row === 'object' ? row : {}),
        accountId: String(row?.accountId || '').trim(),
        balance
      };
    });
    if (
      rows.some(
        (row) => !row.accountId || row.balance === null || row.balance < 0
      )
    ) {
      return { ok: false, reason: 'breakdown' };
    }
    const composition = rollUpWealthBreakdown(rows, data.wealthAccounts);
    if (!composition.complete) return { ok: false, reason: 'breakdown' };
    return { ok: true, rows, composition };
  }

  async function saveWealthSnapshot({
    id = null,
    date,
    amountRaw,
    noteRaw = '',
    breakdown = null,
    confirmConflict = true
  } = {}) {
    const parsedDate = parseWealthDate(date);
    if (!parsedDate) return { ok: false, reason: 'date' };
    let amount = parseOptionalWealthAmount(amountRaw);
    if (amount === null) {
      return { ok: false, reason: 'amount' };
    }
    let normalizedBreakdown = null;
    if (Array.isArray(breakdown)) {
      const parsedBreakdown = parseWealthBreakdownForSave(breakdown);
      if (!parsedBreakdown.ok) return parsedBreakdown;
      normalizedBreakdown = parsedBreakdown.rows;
      amount = parsedBreakdown.composition.netWorth;
    }
    const dateKey = formatDateKey(parsedDate);
    const note = typeof noteRaw === 'string' ? noteRaw.trim() : '';
    const history = ensureWealthData();
    const projectionNow = new Date();
    const previousPlan = calculateWealthGoalTrajectory(
      history,
      data.wealthGoal || makeDefaultWealthGoal(),
      { now: projectionNow }
    );
    const resolution = resolveWealthSnapshotConflict(
      history,
      { id, date: dateKey, amount, breakdown: normalizedBreakdown, note },
      { replace: false }
    );
    if (resolution.action === 'conflict' && confirmConflict) {
      const replace = await requestConfirm({
        title: 'Replace wealth snapshot?',
        message: `A different snapshot already exists for ${dateKey}. Replace it?`,
        confirmLabel: 'Replace snapshot',
        danger: true
      });
      if (!replace) return { ok: false, reason: 'cancelled' };
    }
    const existing = resolution.existing;
    if (existing) {
      const index = history.findIndex(
        (entry) => String(entry.id) === String(existing.id)
      );
      if (index < 0) return { ok: false, reason: 'missing' };
      const next = {
        ...existing,
        date: dateKey,
        amount,
        note
      };
      if (normalizedBreakdown) next.breakdown = normalizedBreakdown;
      else delete next.breakdown;
      history[index] = next;
    } else {
      const next = { id: uuid(), date: dateKey, amount, note };
      if (normalizedBreakdown) next.breakdown = normalizedBreakdown;
      history.push(next);
    }
    history.sort((left, right) => {
      const leftDate = parseWealthDate(left.date)?.getTime() || 0;
      const rightDate = parseWealthDate(right.date)?.getTime() || 0;
      return leftDate - rightDate;
    });
    const nextPlan = calculateWealthGoalTrajectory(
      history,
      data.wealthGoal || makeDefaultWealthGoal(),
      { now: projectionNow }
    );
    setWealthProjectionUpdateNotice({
      previousPlan,
      nextPlan,
      date: dateKey,
      action: existing ? 'updated' : 'added'
    });
    saveData();
    renderWealthHistoryTable();
    renderWealthAccounts();
    updateWealthDashboard();
    renderTodayCommandPanel();
    return { ok: true, entry: findWealthSnapshotByDate(history, dateKey) };
  }

  async function editWealthHistoryEntry(entry) {
    const values = await openFormDialog({
      title: 'Edit wealth snapshot',
      fields: [
        {
          name: 'date',
          label: 'Snapshot date',
          type: 'date',
          value: entry.date,
          required: true
        },
        {
          name: 'amount',
          label: 'Net worth (SEK)',
          type: 'number',
          step: 0.01,
          value: entry.amount,
          required: true
        },
        { name: 'note', label: 'Note (optional)', value: entry.note || '' }
      ],
      submitLabel: 'Save snapshot'
    });
    if (!values) return;
    const snapshot = cloneData();
    const result = await saveWealthSnapshot({
      id: entry.id,
      date: values.date,
      amountRaw: values.amount,
      noteRaw: values.note,
      breakdown: entry.breakdown || null,
      confirmConflict: true
    });
    if (!result.ok) {
      if (result.reason !== 'cancelled')
        showToast(wealthSaveError(result.reason));
      return;
    }
    offerUndo('Wealth snapshot updated.', snapshot);
    if (isMobileViewport()) showToast('Wealth snapshot updated.');
  }

  async function deleteWealthHistoryEntryWithUndo(entry) {
    const ok = await requestConfirm({
      title: 'Delete wealth snapshot',
      message: 'Delete this wealth snapshot? It can be undone immediately.',
      confirmLabel: 'Delete snapshot',
      danger: true
    });
    if (!ok) return;
    const snapshot = cloneData();
    const history = ensureWealthData();
    const index = history.findIndex(
      (candidate) => String(candidate.id) === String(entry.id)
    );
    if (index < 0) return;
    history.splice(index, 1);
    wealthProjectionNotice = null;
    saveData();
    renderWealthHistoryTable();
    updateWealthDashboard();
    renderTodayCommandPanel();
    offerUndo('Wealth snapshot deleted.', snapshot);
  }

  function createWealthHistoryActions(entry) {
    const actions = document.createElement('div');
    actions.className = 'finance-row-actions';
    actions.appendChild(
      createFinanceActionButton('Edit', 'secondary', () =>
        editWealthHistoryEntry(entry)
      )
    );
    actions.appendChild(
      createFinanceActionButton('Delete', 'danger', () =>
        deleteWealthHistoryEntryWithUndo(entry)
      )
    );
    return actions;
  }

  function renderWealthHistoryTable() {
    if (activeSectionId !== 'grocery') return;
    const body = document.getElementById('wealthHistoryBody');
    const mobileList = document.getElementById('wealthHistoryList');
    if (!body && !mobileList) return;
    const history = ensureWealthData()
      .slice()
      .sort((left, right) => {
        const leftDate = parseWealthDate(left.date)?.getTime() || 0;
        const rightDate = parseWealthDate(right.date)?.getTime() || 0;
        return rightDate - leftDate;
      });
    if (body) body.replaceChildren();
    if (mobileList) mobileList.replaceChildren();
    if (!history.length) {
      if (body) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 5;
        cell.textContent =
          'No snapshots yet. Update wealth to start a trustworthy history.';
        row.appendChild(cell);
        body.appendChild(row);
      }
      if (mobileList) {
        const empty = document.createElement('p');
        empty.className = 'finance-empty-state';
        empty.textContent =
          'No snapshots yet. Update wealth to start a trustworthy history.';
        mobileList.appendChild(empty);
      }
      return;
    }
    history.forEach((entry) => {
      const isFuture =
        parseWealthDate(entry.date)?.getTime() >
        startOfLocalDay(new Date()).getTime();
      const typeLabel =
        Array.isArray(entry.breakdown) && entry.breakdown.length
          ? 'Detailed'
          : 'Quick total';
      const displayType = isFuture ? typeLabel + ' · Future date' : typeLabel;
      if (body) {
        const row = document.createElement('tr');
        [
          entry.date || 'Unknown date',
          formatFinanceAmount(entry.amount),
          displayType,
          entry.note || '—'
        ].forEach((value) => {
          const cell = document.createElement('td');
          cell.textContent = value;
          row.appendChild(cell);
        });
        const actionsCell = document.createElement('td');
        actionsCell.appendChild(createWealthHistoryActions(entry));
        row.appendChild(actionsCell);
        body.appendChild(row);
      }
      if (mobileList) {
        const row = document.createElement('div');
        row.className = 'wealth-history-mobile-row';
        const copy = document.createElement('div');
        copy.className = 'finance-row-copy';
        const title = document.createElement('strong');
        title.textContent = entry.date || 'Snapshot';
        const detail = document.createElement('span');
        detail.textContent = `${formatFinanceAmount(entry.amount)} · ${displayType}${entry.note ? ` · ${entry.note}` : ''}`;
        copy.appendChild(title);
        copy.appendChild(detail);
        row.appendChild(copy);
        row.appendChild(createWealthHistoryActions(entry));
        mobileList.appendChild(row);
      }
    });
  }

  function renderWealthChart(history) {
    const chartEl = document.getElementById('wealthChart');
    if (!chartEl) return;
    if (wealthChartInstance) {
      wealthChartInstance.destroy();
      wealthChartInstance = null;
    }
    const series = buildWealthGoalChartSeries(history, data.wealthGoal, {
      now: new Date(),
      range: financeWealthRange
    });
    const trajectory = series.trajectory;
    const first = series.recorded[0];
    const last = series.recorded.at(-1);
    const recordedSummary = first
      ? 'Recorded history for ' +
        series.rangeLabel +
        ': ' +
        series.recorded.length +
        ' snapshot' +
        (series.recorded.length === 1 ? '' : 's') +
        ', from ' +
        formatFinanceAmount(first.amount) +
        ' on ' +
        first.date +
        ' to ' +
        formatFinanceAmount(last.amount) +
        ' on ' +
        last.date +
        '.'
      : 'No recorded snapshots fall within ' + series.rangeLabel + '.';
    const projectionSummary =
      trajectory.available &&
      trajectory.goalDate &&
      trajectory.projectedAtGoal !== null
        ? 'Estimated wealth today ' +
          formatFinanceAmount(trajectory.estimatedToday) +
          '. Current data-derived trajectory reaches ' +
          formatFinanceAmount(trajectory.projectedAtGoal) +
          ' on ' +
          trajectory.goalDate +
          '; required trajectory reaches ' +
          formatFinanceAmount(trajectory.goalAmount) +
          '.'
        : trajectory.goalAmount !== null && trajectory.goalDate
          ? 'Current trajectory cannot yet be estimated. Required trajectory reaches ' +
            formatFinanceAmount(trajectory.goalAmount) +
            ' on ' +
            trajectory.goalDate +
            '.'
          : 'Set a goal amount and date to draw the required trajectory.';
    const freshness = calculateWealthFreshness(
      history,
      new Date(),
      data.wealthSettings
    );
    const hasMetricValue = (value) =>
      value !== null && value !== undefined && Number.isFinite(Number(value));
    const metricSummary = [];
    if (hasMetricValue(trajectory.annualGrowthSek)) {
      const annualPercent = hasMetricValue(trajectory.annualGrowthPercent)
        ? ` (${(trajectory.annualGrowthPercent * 100).toFixed(1)}%)`
        : '';
      metricSummary.push(
        `Observed net-worth growth is ${formatFinanceSignedAmount(trajectory.annualGrowthSek)} per year${annualPercent}.`
      );
    }
    if (hasMetricValue(trajectory.requiredMonthlyGrowth)) {
      metricSummary.push(
        `Required net-worth increase is ${formatFinanceSignedAmount(trajectory.requiredMonthlyGrowth)} per month and ${formatFinanceSignedAmount(trajectory.requiredAnnualGrowth)} per year.`
      );
    }
    if (hasMetricValue(trajectory.projectedShortfallOrSurplus)) {
      metricSummary.push(
        `Projected outcome is ${formatFinanceSignedAmount(trajectory.projectedShortfallOrSurplus)} versus the goal.`
      );
    }
    if (hasMetricValue(trajectory.additionalMonthlyPace)) {
      metricSummary.push(
        `Additional monthly pace needed is ${formatFinanceSignedAmount(trajectory.additionalMonthlyPace)}.`
      );
    }
    if (trajectory.estimatedGoalDateAtCurrentPace) {
      metricSummary.push(
        `At the current pace, the goal is estimated for ${trajectory.estimatedGoalDateAtCurrentPace}.`
      );
    }
    const recordedEnd = trajectory.latestSnapshot
      ? ' Recorded data ends on ' + trajectory.latestSnapshot.date + '.'
      : '';
    const futureWarning = trajectory.futureSnapshots.length
      ? ' ' +
        trajectory.futureSnapshots.length +
        ' future-dated snapshot' +
        (trajectory.futureSnapshots.length === 1 ? '' : 's') +
        ' excluded; correct the date' +
        (trajectory.futureSnapshots.length === 1 ? '' : 's') +
        ' in history.'
      : '';
    const duplicateDates = trajectory.observedPace?.duplicateDates || [];
    const duplicateWarning = duplicateDates.length
      ? ` Same-date snapshots were found for ${duplicateDates.join(', ')}; calculations use the latest record for each date.`
      : '';
    const summary =
      recordedSummary +
      ' ' +
      projectionSummary +
      (metricSummary.length ? ' ' + metricSummary.join(' ') : '') +
      recordedEnd +
      (freshness.status === 'stale'
        ? ' The latest recorded total is stale (' + freshness.label + ').'
        : '') +
      futureWarning +
      duplicateWarning;
    setWealthText('wealthAccessibleSummary', summary);
    setWealthText(
      'wealthHistoryTableSummary',
      summary +
        ' Chart series: Recorded wealth, Current data-derived trajectory, Required trajectory, Goal, and historical pace range.'
    );
    chartEl.setAttribute('aria-label', summary);
    chartEl.dataset.seriesKeys = series.datasets
      .map((item) => item.key)
      .join(',');
    setWealthText('wealthChartFallback', summary);
    const compact = (value) =>
      Number.isFinite(Number(value))
        ? new Intl.NumberFormat('sv-SE', {
            notation: 'compact',
            maximumFractionDigits: 1
          }).format(Number(value))
        : '';
    wealthChartInstance = createChartIfAvailable(chartEl.getContext('2d'), {
      type: 'line',
      data: {
        datasets: series.datasets.map((dataset) => ({
          label: dataset.label,
          data: dataset.data,
          borderColor:
            dataset.key === 'recorded'
              ? '#2563eb'
              : dataset.key === 'projected'
                ? '#0f766e'
                : dataset.key === 'required'
                  ? '#c2410c'
                  : dataset.key === 'goal'
                    ? '#b45309'
                    : 'rgba(15, 118, 110, 0.22)',
          backgroundColor:
            dataset.key === 'pace-upper'
              ? 'rgba(15, 118, 110, 0.10)'
              : 'transparent',
          pointBackgroundColor: dataset.key === 'goal' ? '#b45309' : undefined,
          borderWidth: dataset.key === 'goal' ? 3 : 2,
          borderDash:
            dataset.key === 'projected'
              ? [7, 5]
              : dataset.key === 'required'
                ? [3, 4]
                : undefined,
          pointRadius:
            dataset.key === 'goal'
              ? 8
              : dataset.key === 'recorded'
                ? series.recorded.length > 36
                  ? 2
                  : 4
                : 0,
          pointHoverRadius: dataset.key === 'goal' ? 10 : 6,
          tension: dataset.key === 'recorded' ? 0.18 : 0,
          fill: dataset.key === 'pace-upper' ? '-1' : false,
          spanGaps: false,
          showLine: dataset.key !== 'goal',
          hidden: dataset.key.startsWith('pace-') && !dataset.data.length
        }))
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'nearest', intersect: false },
        layout: { padding: { top: 8, right: 10, bottom: 2, left: 2 } },
        scales: {
          x: {
            type: 'linear',
            min: series.xMin,
            max: series.xMax,
            title: { display: true, text: 'Date' },
            ticks: {
              maxRotation: 0,
              autoSkip: true,
              callback: (value) => {
                const date = new Date(value);
                return Number.isNaN(date.getTime())
                  ? ''
                  : date.toLocaleDateString(undefined, {
                      month: 'short',
                      year: '2-digit'
                    });
              }
            }
          },
          y: {
            title: { display: true, text: 'Net worth (SEK)' },
            grace: '10%',
            ticks: { callback: (value) => compact(value), maxTicksLimit: 6 }
          }
        },
        plugins: {
          legend: { position: 'bottom', labels: { usePointStyle: true } },
          tooltip: {
            callbacks: {
              title: (items) => {
                const date = new Date(items[0]?.parsed?.x);
                return Number.isNaN(date.getTime())
                  ? ''
                  : date.toLocaleDateString();
              },
              label: (context) =>
                `${context.dataset.label}: ${formatFinanceAmount(context.parsed.y)}`
            }
          }
        }
      }
    });
    const fallbackEl = document.getElementById('wealthChartFallback');
    if (fallbackEl) fallbackEl.hidden = !!wealthChartInstance;
  }

  function renderWealthGoalPlan(plan) {
    const summaryEl = document.getElementById('wealthGoalPlanSummary');
    const metricGrid = document.getElementById('wealthMetricGrid');
    const statusEl = document.getElementById('wealthGoalStatus');
    const detailEl = document.getElementById('wealthGoalStatusDetail');
    if (summaryEl) summaryEl.replaceChildren();
    if (metricGrid) metricGrid.replaceChildren();

    const hasMetricValue = (value) =>
      value !== null && value !== undefined && Number.isFinite(Number(value));
    const formatMetric = (value) =>
      hasMetricValue(value) ? formatFinanceAmount(Number(value)) : '—';
    const formatSignedMetric = (value) =>
      hasMetricValue(value) ? formatFinanceSignedAmount(Number(value)) : '—';
    const formatAnnualGrowth = (value) =>
      hasMetricValue(value)
        ? formatFinanceSignedAmount(Number(value)) +
          ' / ' +
          (hasMetricValue(plan.annualGrowthPercent)
            ? Number(plan.annualGrowthPercent * 100).toFixed(1) + '%'
            : '—')
        : '—';
    const statusLabels = {
      'no-goal': 'Set a goal amount and date',
      expired: 'Goal date needs revision',
      'insufficient-history': 'Current trajectory cannot yet be estimated',
      achieved: 'Goal reached in the estimated total',
      'on-track': 'Current pace reaches the goal',
      shortfall: 'Current pace leaves a projected shortfall'
    };
    const status = statusLabels[plan.status] || statusLabels['no-goal'];
    if (statusEl) {
      statusEl.textContent = status;
      statusEl.className =
        'wealth-status wealth-status-' + (plan.status || 'empty');
    }

    let detail = '';
    if (plan.reason === 'missing-goal-amount') {
      detail = 'Enter the two goal fields and save to draw the goal plan.';
    } else if (plan.reason === 'missing-goal-date') {
      detail = 'Enter a future goal date to calculate the required pace.';
    } else if (plan.reason === 'invalid-goal-date') {
      detail = 'The saved goal date is invalid and needs revision.';
    } else if (plan.reason === 'expired-goal') {
      detail =
        'This goal was set for ' +
        plan.goalDate +
        '. Existing data is preserved; choose a date after today.';
    } else if (plan.status === 'insufficient-history') {
      detail =
        'Need at least three valid snapshots spanning 90 days before a current trajectory can be estimated.';
    } else if (plan.available) {
      detail =
        'Linear net-worth estimate from recorded totals; this is not investment advice or a guarantee.';
    } else {
      detail = 'Add a dated wealth update to calculate the plan.';
    }
    if (detailEl) detailEl.textContent = detail;

    if (plan.available) {
      const metrics = [
        [
          'Estimated wealth today',
          formatMetric(plan.estimatedToday),
          'Based on the latest recorded total' +
            (plan.latestSnapshot ? ' from ' + plan.latestSnapshot.date : '')
        ],
        [
          'Net-worth growth / year',
          formatAnnualGrowth(plan.annualGrowthSek),
          'SEK and percent derived from recorded pace'
        ],
        [
          'Projected wealth on goal date',
          formatMetric(plan.projectedAtGoal),
          'Current data-derived trajectory at ' + plan.goalDate
        ],
        [
          'Projected shortfall / surplus',
          formatSignedMetric(plan.projectedShortfallOrSurplus),
          'Projected wealth minus goal amount'
        ],
        [
          'Required monthly net-worth increase',
          formatSignedMetric(plan.requiredMonthlyGrowth),
          'Required from estimated wealth today'
        ],
        [
          'Required yearly net-worth increase',
          formatSignedMetric(plan.requiredAnnualGrowth),
          'Required from estimated wealth today'
        ],
        [
          'Additional monthly pace needed',
          formatSignedMetric(plan.additionalMonthlyPace),
          plan.paceAvailable
            ? 'Beyond the observed net-worth pace'
            : 'Observed pace is not yet available'
        ],
        [
          'Estimated goal date at current pace',
          plan.estimatedGoalDateAtCurrentPace || 'Not reached at current pace',
          plan.estimatedGoalDateAtCurrentPace
            ? 'Estimate from today'
            : 'Flat or falling pace cannot reach the goal'
        ]
      ];
      metrics.forEach(([label, value, metricDetail]) => {
        metricGrid?.appendChild(
          createFinanceMetric(label, value, metricDetail)
        );
      });
    }

    const message = document.createElement('p');
    message.className = 'wealth-plan-message';
    if (plan.available) {
      message.textContent =
        'Goal ' +
        formatFinanceAmount(plan.goalAmount) +
        ' by ' +
        plan.goalDate +
        '. Required pace: ' +
        formatSignedMetric(plan.requiredMonthlyGrowth) +
        ' per month / ' +
        formatSignedMetric(plan.requiredAnnualGrowth) +
        ' per year.';
      if (plan.observedPace?.available) {
        message.textContent +=
          ' Historical pace range: ' +
          formatSignedMetric(plan.historicalPaceRange?.lowerMonthlyGrowth) +
          ' to ' +
          formatSignedMetric(plan.historicalPaceRange?.upperMonthlyGrowth) +
          ' per month; this is a range of observed history, not a probability or guarantee.';
      } else {
        message.textContent +=
          ' The current trajectory cannot yet be estimated from the available history.';
      }
    } else {
      message.textContent = detail;
    }
    summaryEl?.appendChild(message);
    renderWealthProjectionUpdate();
  }

  function renderWealthComposition(latest) {
    const card = document.getElementById('wealthCompositionCard');
    const rowsEl = document.getElementById('wealthCompositionRows');
    if (!card || !rowsEl) return;
    const detailed =
      latest && Array.isArray(latest.breakdown) && latest.breakdown.length > 0;
    card.hidden = !detailed;
    rowsEl.replaceChildren();
    if (!detailed) return;
    const composition = getWealthComposition(latest, data.wealthAccounts);
    const summary = document.createElement('p');
    summary.className = 'wealth-composition-summary';
    summary.textContent = composition.complete
      ? `Assets ${formatFinanceAmount(composition.assets)} · Debt ${formatFinanceAmount(composition.liabilities)} · Recorded net worth ${formatFinanceAmount(latest.amount)} as of ${latest.date}.`
      : 'Some account references are unavailable. The stored total remains unchanged until the accounts are restored.';
    rowsEl.appendChild(summary);
    const accountMap = new Map(
      data.wealthAccounts.map((account) => [String(account.id), account])
    );
    composition.rows.forEach((row) => {
      const account = accountMap.get(String(row.accountId));
      const line = document.createElement('div');
      line.className = 'wealth-composition-row';
      const label = document.createElement('span');
      label.textContent = account
        ? `${account.name} · ${account.kind === 'liability' ? 'Liability' : 'Asset'}`
        : `Unavailable account · ${row.accountId || 'unknown'}`;
      const value = document.createElement('strong');
      value.textContent = formatFinanceAmount(row.balance);
      line.appendChild(label);
      line.appendChild(value);
      rowsEl.appendChild(line);
    });
  }

  function renderWealthAccounts() {
    const list = document.getElementById('wealthAccountsList');
    if (!list) return;
    list.replaceChildren();
    const references = getWealthAccountReferences(data.wealthHistory);
    if (!data.wealthAccounts.length) {
      const empty = document.createElement('p');
      empty.className = 'finance-empty-state';
      empty.textContent =
        'No accounts configured. Quick total updates remain available.';
      list.appendChild(empty);
      return;
    }
    data.wealthAccounts.forEach((account) => {
      const row = document.createElement('div');
      row.className = 'wealth-account-row';
      const copy = document.createElement('div');
      copy.className = 'finance-row-copy';
      const title = document.createElement('strong');
      title.textContent = account.name;
      const detail = document.createElement('span');
      detail.textContent = `${account.kind === 'liability' ? 'Liability' : 'Asset'} · ${account.category}${account.archived ? ' · Archived' : ''}${references.has(String(account.id)) ? ' · Used in history' : ''}`;
      copy.appendChild(title);
      copy.appendChild(detail);
      const actions = document.createElement('div');
      actions.className = 'finance-row-actions';
      actions.appendChild(
        createFinanceActionButton('Edit', 'secondary', () =>
          isMobileViewport()
            ? openMobileWealthAccountSheet(account)
            : editWealthAccount(account)
        )
      );
      actions.appendChild(
        createFinanceActionButton(
          account.archived ? 'Restore' : 'Archive',
          'secondary',
          () => toggleWealthAccountArchive(account)
        )
      );
      row.appendChild(copy);
      row.appendChild(actions);
      list.appendChild(row);
    });
  }

  async function editWealthAccount(account) {
    const values = await openFormDialog({
      title: 'Edit wealth account',
      fields: [
        {
          name: 'name',
          label: 'Account name',
          value: account.name,
          required: true
        },
        {
          name: 'kind',
          label: 'Kind',
          type: 'select',
          value: account.kind,
          options: [
            { value: 'asset', label: 'Asset' },
            { value: 'liability', label: 'Liability' }
          ]
        },
        {
          name: 'category',
          label: 'Category',
          value: account.category,
          required: true
        }
      ],
      submitLabel: 'Save account'
    });
    if (!values) return;
    const result = saveWealthAccountValues(values, account.id);
    if (!result.ok) showToast(wealthSaveError(result.reason));
  }

  function saveWealthAccountValues(values, id = null) {
    const name = String(values?.name || '').trim();
    const category = String(values?.category || '').trim();
    const kind = values?.kind === 'liability' ? 'liability' : 'asset';
    if (!name) return { ok: false, reason: 'name' };
    if (!category) return { ok: false, reason: 'category' };
    ensureWealthData();
    const before = cloneData();
    const existing = id
      ? data.wealthAccounts.find((account) => String(account.id) === String(id))
      : null;
    const next = normalizeWealthAccount({
      ...(existing || {}),
      id: existing?.id || uuid(),
      name,
      kind,
      category,
      archived: existing?.archived || false
    });
    if (existing) {
      Object.assign(existing, next);
    } else {
      data.wealthAccounts.push(next);
    }
    saveData();
    renderWealthAccounts();
    updateWealthDashboard();
    offerUndo(
      existing ? 'Wealth account updated.' : 'Wealth account added.',
      before
    );
    if (isMobileViewport()) {
      showToast(existing ? 'Wealth account updated.' : 'Wealth account added.');
    }
    return { ok: true, account: next };
  }

  function toggleWealthAccountArchive(account) {
    const current =
      data.wealthAccounts.find(
        (candidate) => String(candidate.id) === String(account.id)
      ) || account;
    const before = cloneData();
    current.archived = !current.archived;
    saveData();
    renderWealthAccounts();
    updateWealthDashboard();
    offerUndo(
      current.archived
        ? 'Wealth account archived.'
        : 'Wealth account restored.',
      before
    );
    if (isMobileViewport()) {
      showToast(
        current.archived
          ? 'Wealth account archived.'
          : 'Wealth account restored.'
      );
    }
  }

  function renderWealthCsvPreview(preview) {
    const target = document.getElementById('wealthCsvPreview');
    const applyButton = document.getElementById('wealthCsvApplyButton');
    if (!target) return;
    target.replaceChildren();
    if (!preview) {
      target.textContent = 'Choose a CSV to preview before importing.';
      if (applyButton) applyButton.disabled = true;
      return;
    }
    const summary = document.createElement('p');
    summary.textContent = `${preview.validRows} valid row${preview.validRows === 1 ? '' : 's'} · ${preview.newAccounts.length} new account${preview.newAccounts.length === 1 ? '' : 's'} · ${preview.conflictDates.length} existing date${preview.conflictDates.length === 1 ? '' : 's'}.`;
    target.appendChild(summary);
    [...preview.errors, ...preview.warnings].forEach((item) => {
      const line = document.createElement('p');
      line.className =
        item.code && item.code.startsWith('existing')
          ? 'wealth-import-warning'
          : 'wealth-import-error';
      line.textContent = `${item.row ? `Row ${item.row}: ` : ''}${item.message}`;
      target.appendChild(line);
    });
    if (applyButton) applyButton.disabled = !preview.ok;
  }

  function renderWealthTrendDiagnostic(history) {
    const target = document.getElementById('wealthTrendDiagnostic');
    if (!target) return;
    const diagnostic = calculateHistoricalRegression(history, {
      now: new Date(),
      settings: data.wealthSettings,
      range: 'all'
    });
    if (!diagnostic.available) {
      target.textContent = diagnostic.label;
      return;
    }
    target.textContent = diagnostic.canProject
      ? `Historical net-worth pace diagnostic: observed change of ${formatFinanceSignedAmount(diagnostic.monthlyChange)} per month across the recorded points. This is not a return, savings pace, or promise.`
      : diagnostic.label;
  }

  function updateWealthDashboard() {
    if (activeSectionId !== 'grocery') return;
    ensureWealthData();
    const history = data.wealthHistory;
    const latest = getLatestWealthSnapshot(history);
    const freshness = calculateWealthFreshness(
      history,
      new Date(),
      data.wealthSettings
    );
    const change = calculateWealthPeriodChange(history, latest);
    const composition = getWealthComposition(latest, data.wealthAccounts);
    const goal = data.wealthGoal || makeDefaultWealthGoal();
    const goalPlan = calculateWealthGoalTrajectory(history, goal, {
      now: new Date()
    });

    setWealthText(
      'wealthCurrentValue',
      latest ? formatFinanceAmount(latest.amount) : 'No snapshot yet'
    );
    setWealthText(
      'wealthCurrentAsOf',
      latest
        ? `As of ${latest.date} · ${formatWealthDateLabel(latest.date)}`
        : 'Update wealth to establish a dated total.'
    );
    const paceEl = document.getElementById('wealthCurrentPace');
    if (paceEl) {
      const pace = goalPlan.observedPace;
      if (pace?.available && Number.isFinite(Number(pace.slopePerDay))) {
        paceEl.textContent = `${formatFinanceSignedAmount(pace.slopePerDay)}/day · observed net-worth pace`;
        paceEl.className =
          'wealth-current-pace ' +
          (Number(pace.slopePerDay) >= 0 ? 'positive' : 'negative');
      } else {
        paceEl.textContent = latest
          ? 'Observed pace pending · need 3 snapshots spanning 90 days'
          : 'Observed pace starts after 3 snapshots spanning 90 days.';
        paceEl.className = 'wealth-current-pace pending';
      }
    }
    const freshnessEl = setWealthText('wealthFreshness', freshness.label);
    if (freshnessEl) {
      freshnessEl.className = `wealth-freshness-label ${freshness.status}`;
    }
    setWealthText('wealthFreshnessDetail', freshness.detail);
    const statusEl = setWealthText(
      'wealthStatus',
      !latest
        ? 'Needs first update'
        : freshness.status === 'stale'
          ? 'Update recommended'
          : 'Current total is fresh'
    );
    if (statusEl) {
      statusEl.className = `wealth-status wealth-status-${freshness.status}`;
    }
    setWealthText(
      'wealthChangeValue',
      change.available ? formatFinanceSignedAmount(change.amount) : '—'
    );
    setWealthText(
      'wealthChangeDetail',
      change.available
        ? `${formatWealthPercentLabel(change.percentage)} over ${change.elapsedDays} day${change.elapsedDays === 1 ? '' : 's'} since ${change.previous.date}.`
        : 'A second dated snapshot will show change.'
    );
    setWealthText(
      'wealthCompositionValue',
      composition.detailed && composition.complete
        ? `Assets ${formatFinanceAmount(composition.assets)} · Debt ${formatFinanceAmount(composition.liabilities)}`
        : 'Available after a detailed account update.'
    );
    const goalInputs = {
      amount: document.getElementById('wealthGoalAmount'),
      date: document.getElementById('wealthGoalDate')
    };
    if (goalInputs.amount && document.activeElement !== goalInputs.amount) {
      goalInputs.amount.value = goal.amount ?? '';
    }
    if (goalInputs.date && document.activeElement !== goalInputs.date) {
      goalInputs.date.value = goal.date || '';
    }
    document.querySelectorAll('[data-wealth-range]').forEach((button) => {
      button.classList.toggle(
        'active',
        (button.dataset.wealthRange || 'all') === financeWealthRange
      );
      button.setAttribute(
        'aria-pressed',
        (button.dataset.wealthRange || 'all') === financeWealthRange
          ? 'true'
          : 'false'
      );
    });
    renderWealthChart(history);
    renderWealthGoalPlan(goalPlan);
    renderWealthComposition(latest);
    renderWealthTrendDiagnostic(history);
    const entryDateInput = document.getElementById('wealthEntryDate');
    if (
      entryDateInput &&
      !entryDateInput.value &&
      document.activeElement !== entryDateInput
    ) {
      entryDateInput.value = formatLocalDateString(new Date());
    }
  }
  function finalizeFitnessWeek(lastMonday, thisMonday) {
    const fitness = ensureFitnessDefaults();
    const lastMondayKey = getWeekKey(lastMonday);
    const thisMondayKey = getWeekKey(thisMonday);
    const defaults = makeDefaultFitness();
    const prevNextRaw =
      typeof fitness.nextMultiplier === 'number' &&
      isFinite(fitness.nextMultiplier)
        ? fitness.nextMultiplier
        : null;
    const prevCurrentRaw =
      typeof fitness.currentMultiplier === 'number' &&
      isFinite(fitness.currentMultiplier)
        ? fitness.currentMultiplier
        : null;
    const fallbackMultiplier = clampMultiplier(
      prevNextRaw !== null
        ? prevNextRaw
        : prevCurrentRaw !== null
          ? prevCurrentRaw
          : defaults.currentMultiplier
    );
    let resultingMultiplier = fallbackMultiplier;
    const pausedWeeks = fitness.pausedWeeks || {};
    const wasPaused = !!pausedWeeks[lastMondayKey];
    if (wasPaused) {
      delete pausedWeeks[lastMondayKey];
      fitness.pausedWeeks = pausedWeeks;
    }
    const plan = getWorkoutPointPlan(fitness);
    const boundedStart = lastMonday < plan.start ? plan.start : lastMonday;
    const boundedEnd =
      thisMonday > plan.endExclusive ? plan.endExclusive : thisMonday;
    const emptyWeekSummary = {
      totalPoints: 0,
      counts: { intense: 0, medium: 0, light: 0, custom: 0, strava: 0 },
      pointsByIntensity: {
        intense: 0,
        medium: 0,
        light: 0,
        custom: 0,
        strava: 0
      }
    };
    const weeklySummary =
      boundedEnd > boundedStart
        ? collectWorkoutPoints({ start: boundedStart, end: boundedEnd })
        : emptyWeekSummary;

    const expectedWeekPoints = computeWorkoutPlanExpectedSlice(
      plan,
      lastMonday,
      thisMonday
    );
    const actualBeforeWeek = computeWorkoutPlanActualTotal(plan, boundedStart);
    const expectedAtWeekEnd = computeWorkoutPlanExpectedTotal(plan, boundedEnd);
    const requiredPoints = wasPaused
      ? 0
      : computeWorkoutPlanRequiredSlice(
          plan,
          boundedStart,
          boundedEnd,
          actualBeforeWeek
        );
    const actualPoints = weeklySummary.totalPoints;
    const actualAtWeekEnd = actualBeforeWeek + actualPoints;
    const scheduleDeltaEnd = actualAtWeekEnd - expectedAtWeekEnd;

    const settings = fitness.pointSettings || {};
    const multiplierPerPoint = Number(settings.multiplierPerPoint);
    const creditsPerPoint = Number(settings.creditsPerPoint);
    const effectiveMultiplierPerPoint = Number.isFinite(multiplierPerPoint)
      ? multiplierPerPoint
      : 0;
    const effectiveCreditsPerPoint = Number.isFinite(creditsPerPoint)
      ? creditsPerPoint
      : 0;
    const improvementPoints = Math.max(0, actualPoints - expectedWeekPoints);
    const creditsEarned = improvementPoints * effectiveCreditsPerPoint;
    const currentCredits = Number.isFinite(fitness.wellnessCredits)
      ? fitness.wellnessCredits
      : defaults.wellnessCredits;
    const cap = Number.isFinite(fitness.creditsCap)
      ? fitness.creditsCap
      : defaults.creditsCap;
    const newCredits = Math.max(
      0,
      Math.min(cap, currentCredits + creditsEarned)
    );
    const metTarget = wasPaused ? true : actualAtWeekEnd >= expectedAtWeekEnd;
    const previousStreak = Number.isFinite(fitness.streakCount)
      ? fitness.streakCount
      : 0;
    const streakCount = metTarget ? previousStreak + 1 : 0;

    if (wasPaused) {
      resultingMultiplier = fallbackMultiplier;
      fitness.lastWeekSummary = {
        weekStart: lastMondayKey,
        weekEnd: formatDateKey(thisMonday),
        totalPoints: actualPoints,
        expectedWeekPoints,
        requiredPoints,
        scheduleDeltaEnd,
        multiplierDelta: 0,
        creditsEarned: 0,
        paused: true,
        counts: weeklySummary.counts,
        pointsByIntensity: weeklySummary.pointsByIntensity,
        lockedMultiplier: resultingMultiplier
      };
    } else {
      resultingMultiplier = clampMultiplier(
        1 + effectiveMultiplierPerPoint * scheduleDeltaEnd
      );
      fitness.wellnessCredits = newCredits;
      fitness.streakCount = streakCount;
      fitness.lastWeekSummary = {
        weekStart: lastMondayKey,
        weekEnd: formatDateKey(thisMonday),
        totalPoints: actualPoints,
        expectedWeekPoints,
        requiredPoints,
        scheduleDeltaEnd,
        multiplierDelta: resultingMultiplier - 1,
        creditsEarned,
        paused: false,
        counts: weeklySummary.counts,
        pointsByIntensity: weeklySummary.pointsByIntensity,
        lockedMultiplier: resultingMultiplier
      };
    }
    // Intentionally set both currentMultiplier and nextMultiplier to the same value here
    // to synchronize the multipliers at the end of the week. This ensures consistency
    // when starting a new week or after a pause/reset.
    fitness.currentMultiplier = resultingMultiplier;
    fitness.nextMultiplier = resultingMultiplier;
    fitness.weekendBoostUnlockedWeek = null;
    fitness.lastProcessedMonday = thisMondayKey;
  }
  function evaluateWeekendBoostUnlock() {
    const fitness = ensureFitnessDefaults();
    if (!fitness.weekendBoostEnabled) return false;
    const weekKey = getWeekKey(new Date());
    if (fitness.weekendBoostUnlockedWeek === weekKey) return true;
    const monday = getWeekStart(new Date());
    const fridayCutoff = new Date(monday);
    fridayCutoff.setDate(fridayCutoff.getDate() + 4);
    fridayCutoff.setHours(18, 0, 0, 0);
    const now = new Date();
    if (now < fridayCutoff) return false;
    const statsInfo = collectWorkoutPoints({
      start: monday,
      end: fridayCutoff
    });
    const plan = computeWorkoutWeekPlan({
      fitness,
      weekStart: monday,
      pointsInfo: { totalPoints: statsInfo.totalPoints }
    });
    if (
      plan.requiredPoints <= 0 ||
      statsInfo.totalPoints >= plan.requiredPoints
    ) {
      fitness.weekendBoostUnlockedWeek = weekKey;
      saveData();
      return true;
    }
    return false;
  }
  function isWeekendBoostActive() {
    const fitness = ensureFitnessDefaults();
    if (!fitness.weekendBoostEnabled) return false;
    const weekKey = getWeekKey(new Date());
    if (fitness.weekendBoostUnlockedWeek !== weekKey) {
      return evaluateWeekendBoostUnlock();
    }
    const now = new Date();
    const monday = getWeekStart(now);
    const friday = new Date(monday);
    friday.setDate(friday.getDate() + 4);
    friday.setHours(18, 0, 0, 0);
    const sunday = new Date(monday);
    sunday.setDate(sunday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);
    return now >= friday && now <= sunday;
  }
  function _formatPercent(value, decimals = 1) {
    if (!isFinite(value)) return '0%';
    return (value * 100).toFixed(decimals) + '%';
  }
  // Load and save data

  const DEFAULT_FOCUS_BLOCKED_WEBSITES = [
    'reddit.com',
    'www.reddit.com',
    'old.reddit.com',
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtu.be',
    'youtube-nocookie.com',
    'www.youtube-nocookie.com',
    'youtubei.googleapis.com',
    'youtube.googleapis.com',
    'ytimg.com',
    'www.ytimg.com',
    'i.ytimg.com'
  ];

  function normalizeFocusBlockedSite(raw) {
    const cleaned = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split('/')[0]
      .split(':')[0];
    if (!cleaned) return null;
    if (!/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(cleaned)) return null;
    return cleaned;
  }

  function normalizeFocusBlockedSites(value, fallback = []) {
    const rawItems = Array.isArray(value)
      ? value
      : String(value || '')
          .split(/[\s,]+/)
          .filter(Boolean);
    const normalized = [
      ...new Set(rawItems.map(normalizeFocusBlockedSite).filter(Boolean))
    ];
    if (normalized.length) return normalized;
    return [...fallback];
  }

  const CODEX_INTEGRATION_TOKEN_KEY = 'timekeeperCodexIntegrationToken';
  const CODEX_DEFAULT_REPOSITORY = 'Henrik-KM/TimeKeeper';
  const CODEX_DEFAULT_BRANCH = 'main';
  const CODEX_DEFAULT_CONFIG_PATH = 'assets/timekeeper-codex-config.json';
  const CODEX_DEFAULT_INBOX_PATH = 'assets/timekeeper-codex-inbox';
  const CODEX_CONTEXT_DEFAULT_REPOSITORY =
    'Henrik-KM/timekeeper-private-context';
  const CODEX_CONTEXT_DEFAULT_BRANCH = 'main';
  const CODEX_CONTEXT_DEFAULT_PATH = 'codex-context.json';
  const CODEX_CONTEXT_ENCRYPTED_BRANCH = 'codex-context';
  const CODEX_CONTEXT_ENCRYPTED_PATH = 'codex-context.enc.json';
  const CODEX_CONTEXT_PUBLISH_DEBOUNCE_MS = 5000;
  const CODEX_CONTEXT_RETRY_MS = 60 * 1000;
  const CODEX_CONTEXT_RUNNING_REFRESH_MS = 5 * 60 * 1000;
  const CODEX_IMPORT_INTERVAL_MS = 60 * 1000;
  const CODEX_IMPORT_LOOKBACK_DAYS = 7;
  const CODEX_USAGE_STALE_MS = 2 * 60 * 60 * 1000;
  const CODEX_ANALYTICS_WORKER_TIMEOUT_MS = 8000;
  const CODEX_FOCUS_FACTOR = DEFAULT_CODEX_FOCUS_FACTOR;
  const CODEX_FOCUS_POLICY = {
    ...DEFAULT_CODEX_FOCUS_POLICY,
    repositoryMultipliers: {
      research: 0.5,
      'email-helper': 0.5
    },
    repositoryBackfillDays: 90
  };
  const CODEX_DEFAULT_SESSION_MAPPINGS = [
    {
      sessionId: '01a05bde-fee1-7303-89e3-8f54b5e16505',
      projectName: 'IFLAI',
      repoName: 'email-helper',
      backfillDays: 90
    }
  ];

  function normalizeGitHubRepository(value = '') {
    const repository = String(value || '')
      .trim()
      .replace(/^https:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');
    const [owner = '', repo = ''] = repository.split('/');
    return owner && repo ? `${owner}/${repo}` : repository;
  }

  function normalizeCodexPath(value, fallback) {
    const path = String(value || fallback || '')
      .trim()
      .replace(/^\/+/, '')
      .replace(/\/+/g, '/');
    return path || fallback;
  }

  function normalizeCodexMappings(value = []) {
    if (!Array.isArray(value)) return [];
    return value
      .map((mapping) => {
        const obj = mapping && typeof mapping === 'object' ? mapping : {};
        const match = String(obj.match || obj.repoName || '').trim();
        if (!match) return null;
        const projectId =
          obj.projectId === null ? null : String(obj.projectId || '').trim();
        return {
          matchType:
            obj.matchType === 'pathIncludes' ? 'pathIncludes' : 'repoName',
          match,
          projectId: projectId || null
        };
      })
      .filter(Boolean);
  }

  function normalizeCodexSessionMappings(value = []) {
    if (!Array.isArray(value)) return [];
    return value
      .map((mapping) => {
        const obj = mapping && typeof mapping === 'object' ? mapping : {};
        const sessionId = String(
          obj.sessionId || obj.threadId || obj.id || ''
        ).trim();
        if (!sessionId) return null;
        const projectId =
          obj.projectId === null ? null : String(obj.projectId || '').trim();
        const projectName = String(
          obj.projectName || obj.timekeeperProjectName || ''
        ).trim();
        const repoName = String(
          obj.repoName || obj.repository || obj.codexRepoName || ''
        ).trim();
        const backfillDays = Math.min(
          365,
          Math.max(7, Math.floor(Number(obj.backfillDays) || 7))
        );
        return {
          sessionId,
          projectId: projectId || null,
          projectName,
          repoName,
          backfillDays
        };
      })
      .filter(Boolean);
  }

  function normalizeCodexMappingAudit(value = []) {
    if (!Array.isArray(value)) return [];
    const rows = new Map();
    value.forEach((item) => {
      const source = item && typeof item === 'object' ? item : {};
      const displayPath = String(
        source.displayPath || source.path || source.repoName || ''
      ).trim();
      if (!displayPath) return;
      const key = String(source.key || displayPath)
        .trim()
        .toLowerCase();
      const sessionCount = Math.max(
        0,
        Math.floor(Number(source.sessionCount) || 0)
      );
      const assistantSessionCount = Math.max(
        0,
        Math.floor(Number(source.assistantSessionCount) || 0)
      );
      const lastSeenAt = source.lastSeenAt || null;
      const existing = rows.get(key);
      if (!existing) {
        rows.set(key, {
          key,
          displayPath,
          projectFolder: String(source.projectFolder || '').trim(),
          repoName: String(source.repoName || '').trim(),
          status: ['automatic', 'mapped', 'stale', 'unmapped'].includes(
            source.status
          )
            ? source.status
            : 'unmapped',
          projectId: source.projectId ? String(source.projectId) : null,
          projectName: String(source.projectName || '').trim(),
          matchType:
            source.matchType === 'pathIncludes'
              ? 'pathIncludes'
              : source.matchType === 'repoName' ||
                  source.matchType === 'githubParentFolder'
                ? source.matchType
                : null,
          match: String(source.match || '').trim(),
          sessionCount,
          assistantSessionCount,
          lastSeenAt
        });
        return;
      }
      existing.sessionCount += sessionCount;
      existing.assistantSessionCount += assistantSessionCount;
      if (
        lastSeenAt &&
        (!existing.lastSeenAt ||
          Date.parse(lastSeenAt) > Date.parse(existing.lastSeenAt))
      ) {
        existing.lastSeenAt = lastSeenAt;
      }
      if (
        existing.status === 'unmapped' ||
        (existing.status === 'stale' && source.status === 'mapped') ||
        (existing.status === 'mapped' && source.status === 'automatic')
      ) {
        existing.status = source.status;
        existing.projectId = source.projectId ? String(source.projectId) : null;
        existing.projectName = String(source.projectName || '').trim();
        existing.matchType = source.matchType || null;
        existing.match = String(source.match || '').trim();
      }
    });
    const statusOrder = { unmapped: 0, stale: 1, mapped: 2, automatic: 3 };
    return [...rows.values()].sort(
      (left, right) =>
        (statusOrder[left.status] ?? 9) - (statusOrder[right.status] ?? 9) ||
        (Date.parse(right.lastSeenAt || '') || 0) -
          (Date.parse(left.lastSeenAt || '') || 0) ||
        left.displayPath.localeCompare(right.displayPath)
    );
  }

  function normalizeCodexSessionMappingAudit(value = []) {
    if (!Array.isArray(value)) return [];
    const rows = new Map();
    value.forEach((item) => {
      const source = item && typeof item === 'object' ? item : {};
      const sessionId = String(
        source.sessionId || source.threadId || source.id || ''
      ).trim();
      if (!sessionId) return;
      const key = sessionId.toLowerCase();
      const existing = rows.get(key);
      const row = {
        key,
        sessionId,
        title: String(source.title || '').trim(),
        threadSource: String(source.threadSource || '').trim(),
        displayPath: String(source.displayPath || '').trim(),
        repoName: String(source.repoName || '').trim(),
        status: ['automatic', 'mapped', 'stale', 'unmapped'].includes(
          source.status
        )
          ? source.status
          : 'unmapped',
        mappingSource: String(source.mappingSource || '').trim(),
        projectId: source.projectId ? String(source.projectId) : null,
        projectName: String(source.projectName || '').trim(),
        match: String(source.match || '').trim(),
        backfillDays: Math.min(
          365,
          Math.max(7, Math.floor(Number(source.backfillDays) || 7))
        ),
        activityCount: Math.max(
          0,
          Math.floor(Number(source.activityCount) || 0)
        ),
        assistantActivity: source.assistantActivity === true,
        lastSeenAt: source.lastSeenAt || null
      };
      if (!existing) {
        rows.set(key, row);
        return;
      }
      existing.activityCount += row.activityCount;
      existing.assistantActivity ||= row.assistantActivity;
      if (
        row.lastSeenAt &&
        (!existing.lastSeenAt ||
          Date.parse(row.lastSeenAt) > Date.parse(existing.lastSeenAt))
      ) {
        existing.lastSeenAt = row.lastSeenAt;
      }
      if (!existing.title && row.title) existing.title = row.title;
      if (!existing.projectName && row.projectName) {
        existing.projectName = row.projectName;
      }
      if (!existing.repoName && row.repoName) existing.repoName = row.repoName;
      if (existing.status === 'unmapped' && row.status !== 'unmapped') {
        existing.status = row.status;
        existing.mappingSource = row.mappingSource;
        existing.projectId = row.projectId;
        existing.match = row.match;
      }
    });
    const statusOrder = { unmapped: 0, stale: 1, mapped: 2, automatic: 3 };
    return [...rows.values()].sort(
      (left, right) =>
        (statusOrder[left.status] ?? 9) - (statusOrder[right.status] ?? 9) ||
        (Date.parse(right.lastSeenAt || '') || 0) -
          (Date.parse(left.lastSeenAt || '') || 0) ||
        left.title.localeCompare(right.title) ||
        left.sessionId.localeCompare(right.sessionId)
    );
  }

  function makeDefaultCodexIntegration() {
    return {
      enabled: false,
      repository: CODEX_DEFAULT_REPOSITORY,
      branch: CODEX_DEFAULT_BRANCH,
      configPath: CODEX_DEFAULT_CONFIG_PATH,
      inboxPath: CODEX_DEFAULT_INBOX_PATH,
      contextSyncEnabled: false,
      contextRepository: CODEX_CONTEXT_DEFAULT_REPOSITORY,
      contextBranch: CODEX_CONTEXT_DEFAULT_BRANCH,
      contextPath: CODEX_CONTEXT_DEFAULT_PATH,
      mappings: [],
      sessionMappings: CODEX_DEFAULT_SESSION_MAPPINGS,
      chatFocusRules: [],
      mappingAudit: [],
      sessionMappingAudit: [],
      importedCodexRecordIds: [],
      retractedCodexRecordIds: [],
      codexEntryCorrections: [],
      lastImportAt: null,
      lastImportSummary: null,
      codexPolicyMigration: null,
      usageLimits: null
    };
  }

  function normalizeCodexUsageWindow(value) {
    const source = value && typeof value === 'object' ? value : {};
    const usedPercent = Number(source.usedPercent);
    const remainingPercent = Number(source.remainingPercent);
    const windowMinutes = Number(source.windowMinutes);
    const resetsAt = new Date(source.resetsAt || '');
    if (
      !Number.isFinite(usedPercent) ||
      !Number.isFinite(remainingPercent) ||
      !Number.isFinite(windowMinutes) ||
      windowMinutes <= 0
    ) {
      return null;
    }
    return {
      usedPercent: Math.min(100, Math.max(0, usedPercent)),
      remainingPercent: Math.min(100, Math.max(0, remainingPercent)),
      windowMinutes: Math.round(windowMinutes),
      resetsAt: Number.isNaN(resetsAt.getTime()) ? null : resetsAt.toISOString()
    };
  }

  function normalizeCodexUsageLimits(value) {
    const source = value && typeof value === 'object' ? value : {};
    const observedAt = new Date(source.observedAt || '');
    const primary = normalizeCodexUsageWindow(source.primary);
    if (Number.isNaN(observedAt.getTime()) || !primary) return null;
    return {
      observedAt: observedAt.toISOString(),
      primary,
      secondary: normalizeCodexUsageWindow(source.secondary)
    };
  }

  function normalizeCodexPolicyMigration(value) {
    if (!value || typeof value !== 'object') return null;
    const number = (candidate) =>
      Number.isFinite(Number(candidate))
        ? Math.max(0, Math.floor(Number(candidate)))
        : 0;
    return {
      version: number(value.version),
      scanned: number(value.scanned),
      updated: number(value.updated),
      unable: number(value.unable),
      unchanged: number(value.unchanged),
      lastRunAt:
        typeof value.lastRunAt === 'string' && value.lastRunAt
          ? value.lastRunAt
          : null
    };
  }

  function normalizeCodexIntegration(value = {}) {
    const config = value && typeof value === 'object' ? value : {};
    const defaults = makeDefaultCodexIntegration();
    const hasContextSyncPreference = Object.prototype.hasOwnProperty.call(
      config,
      'contextSyncEnabled'
    );
    const importedIds = Array.isArray(config.importedCodexRecordIds)
      ? config.importedCodexRecordIds.map((id) => String(id)).filter(Boolean)
      : [];
    const hasSessionMappings = Object.prototype.hasOwnProperty.call(
      config,
      'sessionMappings'
    );
    return {
      enabled: config.enabled === true,
      repository:
        normalizeGitHubRepository(config.repository) || defaults.repository,
      branch:
        String(config.branch || defaults.branch).trim() || defaults.branch,
      configPath: normalizeCodexPath(config.configPath, defaults.configPath),
      inboxPath: normalizeCodexPath(config.inboxPath, defaults.inboxPath),
      contextSyncEnabled: hasContextSyncPreference
        ? config.contextSyncEnabled === true
        : config.enabled === true,
      contextRepository:
        normalizeGitHubRepository(config.contextRepository) ||
        defaults.contextRepository,
      contextBranch:
        String(config.contextBranch || defaults.contextBranch).trim() ||
        defaults.contextBranch,
      contextPath: normalizeCodexPath(config.contextPath, defaults.contextPath),
      mappings: normalizeCodexMappings(config.mappings),
      sessionMappings: normalizeCodexSessionMappings(
        hasSessionMappings
          ? config.sessionMappings
          : CODEX_DEFAULT_SESSION_MAPPINGS
      ),
      chatFocusRules: normalizeChatFocusRules(config.chatFocusRules),
      mappingAudit: normalizeCodexMappingAudit(config.mappingAudit),
      sessionMappingAudit: normalizeCodexSessionMappingAudit(
        config.sessionMappingAudit
      ),
      importedCodexRecordIds: [...new Set(importedIds)].slice(-1000),
      retractedCodexRecordIds: normalizeCodexRecordIds(
        config.retractedCodexRecordIds
      ),
      codexEntryCorrections: normalizeCodexCorrections(
        config.codexEntryCorrections
      ),
      lastImportAt: config.lastImportAt || null,
      lastImportSummary:
        config.lastImportSummary && typeof config.lastImportSummary === 'object'
          ? config.lastImportSummary
          : null,
      codexPolicyMigration: normalizeCodexPolicyMigration(
        config.codexPolicyMigration
      ),
      usageLimits: normalizeCodexUsageLimits(config.usageLimits)
    };
  }

  function normalizeProjectData(project) {
    const obj = project && typeof project === 'object' ? { ...project } : {};
    if (!obj.id) obj.id = uuid();
    if (!obj.createdAt) obj.createdAt = new Date().toISOString();
    const explicitType =
      typeof obj.scheduleType === 'string' ? obj.scheduleType : '';
    const weeklyHours = Number(obj.weeklyExpectedHours);
    obj.scheduleType =
      explicitType === 'weekly' ||
      (!obj.deadline && Number.isFinite(weeklyHours) && weeklyHours > 0)
        ? 'weekly'
        : 'deadline';
    obj.weeklyExpectedHours =
      obj.scheduleType === 'weekly' && Number.isFinite(weeklyHours)
        ? Math.max(0, weeklyHours)
        : 0;
    if (obj.scheduleType === 'weekly') {
      obj.deadline = '';
      const budgetHours = Number(obj.budgetHours);
      obj.budgetHours = Number.isFinite(budgetHours)
        ? Math.max(0, budgetHours)
        : 0;
    }
    obj.archived = obj.archived === true || obj.isActive === false;
    obj.isActive = !obj.archived;
    const parsedStart = parseLocalDateString(obj.startDate || obj.createdAt);
    obj.startDate = parsedStart ? formatLocalDateString(parsedStart) : '';
    return obj;
  }

  function normalizeTimerPreset(preset) {
    if (!preset || typeof preset !== 'object') return null;
    const projectId = String(preset.projectId || '').trim();
    if (!projectId) return null;
    const focusFactor = Number(preset.focusFactor);
    return {
      id: preset.id || uuid(),
      projectId,
      description: String(preset.description || '').trim(),
      focusFactor:
        Number.isFinite(focusFactor) && focusFactor > 0 ? focusFactor : 1,
      createdAt:
        typeof preset.createdAt === 'string' && preset.createdAt
          ? preset.createdAt
          : new Date().toISOString(),
      updatedAt:
        typeof preset.updatedAt === 'string' && preset.updatedAt
          ? preset.updatedAt
          : typeof preset.createdAt === 'string' && preset.createdAt
            ? preset.createdAt
            : new Date().toISOString()
    };
  }

  function normalizeTimerPresets(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const normalized = [];
    value.forEach((preset) => {
      const item = normalizeTimerPreset(preset);
      if (!item) return;
      const key = [
        String(item.projectId),
        item.description.toLowerCase(),
        String(item.focusFactor)
      ].join('::');
      if (seen.has(key)) return;
      seen.add(key);
      normalized.push(item);
    });
    return normalized;
  }

  function normalizeReminderSettings(value = {}) {
    const input = value && typeof value === 'object' ? value : {};
    const staleTimerMinutes = Number(input.staleTimerMinutes);
    const backupAgeHours = Number(input.backupAgeHours);
    return {
      enabled: input.enabled === true,
      staleTimerMinutes:
        Number.isFinite(staleTimerMinutes) && staleTimerMinutes >= 15
          ? Math.min(1440, Math.round(staleTimerMinutes))
          : 240,
      backupAgeHours:
        Number.isFinite(backupAgeHours) && backupAgeHours >= 1
          ? Math.min(168, Math.round(backupAgeHours))
          : 24
    };
  }

  function normalizeBillingViews(value = []) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    return value
      .map((view) => {
        const item = view && typeof view === 'object' ? view : {};
        const name = String(item.name || '').trim();
        if (!name) return null;
        const filters =
          item.filters && typeof item.filters === 'object' ? item.filters : {};
        const id = item.id || uuid();
        return {
          id,
          name,
          filters: {
            projectId: String(filters.projectId || ''),
            search: String(filters.search || ''),
            from: String(filters.from || ''),
            to: String(filters.to || ''),
            showAll: filters.showAll === true
          },
          createdAt:
            typeof item.createdAt === 'string' && item.createdAt
              ? item.createdAt
              : new Date().toISOString()
        };
      })
      .filter((view) => {
        if (!view) return false;
        const key = view.name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  function normalizeUsagePreferences(value = {}) {
    const input = value && typeof value === 'object' ? value : {};
    return {
      groupEntries: input.groupEntries !== false
    };
  }

  function normalizeProfile(parsed) {
    if (!parsed) {
      return normalizeFinanceData(
        {
          projects: [],
          entries: [],
          todos: [],
          workouts: makeDefaultWorkouts(),
          monthlyRecurringPayments: [],
          groceries: [],
          groceryBudgetWeekly: 1000,
          groceryBudgetMonthly: 4000,
          groceryBudgetBiYearly: 20000,
          groceryBudgetWeeklyCarry: 0,
          groceryBudgetMonthlyCarry: 0,
          groceryBudgetBiYearlyCarry: 0,
          groceryBudgetWeeklyCarryBaseline: 0,
          groceryBudgetMonthlyCarryBaseline: 0,
          groceryBudgetBiYearlyCarryBaseline: 0,
          groceryBudgetStartDate: null,
          backupDirName: null,
          lastBackupAt: null,
          lastBackupFile: null,
          lastBackupSnapshotAt: null,
          lastBackupVerifiedAt: null,
          backupRevision: 0,
          updatedAt: null,
          timerPresets: [],
          entryBillingViews: [],
          usagePreferences: normalizeUsagePreferences(),
          reminderSettings: normalizeReminderSettings(),
          codexIntegration: makeDefaultCodexIntegration(),
          claudeIntegration: normalizeClaudeIntegration(),
          antigravityIntegration: normalizeAntigravityIntegration(),
          focusBlockerSites: [...DEFAULT_FOCUS_BLOCKED_WEBSITES],
          fitness: makeDefaultFitness(),
          wealthSchemaVersion: 3,
          wealthAccounts: [],
          wealthHistory: [],
          wealthGoal: makeDefaultWealthGoal(),
          wealthSettings: { staleAfterDays: 45, remindersEnabled: true }
        },
        { now: new Date() }
      );
    }
    return normalizeFinanceData(
      {
        ...parsed,
        projects: Array.isArray(parsed.projects)
          ? parsed.projects.map(normalizeProjectData)
          : [],
        entries: Array.isArray(parsed.entries)
          ? parsed.entries.map((entry) => normalizeEntryTiming(entry))
          : [],
        todos: Array.isArray(parsed.todos) ? parsed.todos : [],
        workouts: applyWorkoutDefaults(
          parsed.workouts || migrateLegacyTodosToWorkouts(parsed.todos)
        ),
        monthlyRecurringPayments: Array.isArray(parsed.monthlyRecurringPayments)
          ? parsed.monthlyRecurringPayments
          : [],
        groceries: Array.isArray(parsed.groceries) ? parsed.groceries : [],
        // Single-item purchase quotas have been removed. Now, budgets control overall spending rather than item counts.
        // As a result, carry-over counts for purchases are no longer tracked or persisted in the data structure.
        groceryBudgetWeekly: parsed.groceryBudgetWeekly ?? 1000,
        groceryBudgetMonthly: parsed.groceryBudgetMonthly ?? 4000,
        groceryBudgetBiYearly: parsed.groceryBudgetBiYearly ?? 20000,
        groceryBudgetWeeklyCarry: parsed.groceryBudgetWeeklyCarry ?? 0,
        groceryBudgetMonthlyCarry: parsed.groceryBudgetMonthlyCarry ?? 0,
        groceryBudgetBiYearlyCarry: parsed.groceryBudgetBiYearlyCarry ?? 0,
        groceryBudgetWeeklyCarryBaseline:
          parsed.groceryBudgetWeeklyCarryBaseline ??
          parsed.groceryBudgetWeeklyCarry ??
          0,
        groceryBudgetMonthlyCarryBaseline:
          parsed.groceryBudgetMonthlyCarryBaseline ??
          parsed.groceryBudgetMonthlyCarry ??
          0,
        groceryBudgetBiYearlyCarryBaseline:
          parsed.groceryBudgetBiYearlyCarryBaseline ??
          parsed.groceryBudgetBiYearlyCarry ??
          0,
        // Start date for budgeting periods (YYYY-MM-DD); defaults to null to use current date on first run
        groceryBudgetStartDate: parsed.groceryBudgetStartDate || null,
        // Preserve additional persisted properties like backupDirName if present in saved data
        backupDirName: parsed.backupDirName || null,
        lastBackupAt: parsed.lastBackupAt || null,
        lastBackupFile: parsed.lastBackupFile || null,
        lastBackupSnapshotAt: parsed.lastBackupSnapshotAt || null,
        lastBackupVerifiedAt: parsed.lastBackupVerifiedAt || null,
        backupRevision:
          typeof parsed.backupRevision === 'number' ? parsed.backupRevision : 0,
        updatedAt: parsed.updatedAt || null,
        timerPresets: normalizeTimerPresets(parsed.timerPresets),
        entryBillingViews: normalizeBillingViews(parsed.entryBillingViews),
        usagePreferences: normalizeUsagePreferences(parsed.usagePreferences),
        reminderSettings: normalizeReminderSettings(parsed.reminderSettings),
        codexIntegration: normalizeCodexIntegration(parsed.codexIntegration),
        claudeIntegration: normalizeClaudeIntegration(parsed.claudeIntegration),
        antigravityIntegration: normalizeAntigravityIntegration(
          parsed.antigravityIntegration
        ),
        focusBlockerSites: normalizeFocusBlockedSites(
          parsed.focusBlockerSites,
          DEFAULT_FOCUS_BLOCKED_WEBSITES
        ),
        fitness: applyFitnessDefaults(parsed.fitness),
        wealthSchemaVersion: parsed.wealthSchemaVersion,
        wealthAccounts: parsed.wealthAccounts,
        wealthHistory: parsed.wealthHistory,
        wealthGoal: parsed.wealthGoal,
        wealthSettings: parsed.wealthSettings
      },
      { now: new Date() }
    );
  }
  async function persistProfileData(options) {
    renderStatsCache = localAuditCache = timerShortcutGroupsCache = null;
    const merged = await profileSession.save(data, options);
    if (merged) replaceSharedProfile(merged);
  }

  function saveData({ wait = false, requireCurrent = false } = {}) {
    data.updatedAt = new Date().toISOString();
    data.backupRevision = (Number(data.backupRevision) || 0) + 1;
    const commit = persistProfileData({ requireCurrent }).then(() => {
      needsBackup = true;
      scheduleBackupSoon();
      scheduleCodexRemoteContextPublish();
      renderMobileSyncStatus();
    });
    return wait ? commit : commit.catch(reportProfileSaveFailure);
  }

  async function reportProfileSaveFailure(error) {
    await reloadSharedProfile(true);
    showToast(
      error?.message || 'Changes could not be saved. Please try again.'
    );
  }

  function runCodexPolicyMigration({ persist = true } = {}) {
    const config = data.codexIntegration;
    const result = migrateCodexEntries(
      data.entries,
      CODEX_FOCUS_POLICY,
      config.chatFocusRules
    );
    const rulesChanged =
      JSON.stringify(config.chatFocusRules) !==
      JSON.stringify(result.chatFocusRules);
    config.chatFocusRules = result.chatFocusRules;
    const previous = data.codexIntegration.codexPolicyMigration;
    if (result.report.updated > 0) {
      data.entries = result.entries;
    }
    const shouldRecordReport =
      result.report.scanned > 0 &&
      (!previous ||
        result.report.updated > 0 ||
        result.report.unable !== previous.unable);
    if (shouldRecordReport) {
      data.codexIntegration.codexPolicyMigration = {
        ...result.report,
        lastRunAt: new Date().toISOString()
      };
    }
    if (
      persist &&
      (rulesChanged || result.report.updated > 0 || shouldRecordReport)
    )
      saveData();
    return result.report;
  }

  const undoGenerations = new WeakMap();
  function cloneData(value = data) {
    const copy = JSON.parse(JSON.stringify(value));
    undoGenerations.set(
      copy,
      undoGenerations.get(value) ?? profileSession.generation
    );
    return copy;
  }

  function refreshAllViews() {
    data.codexIntegration = normalizeCodexIntegration(data.codexIntegration);
    data.claudeIntegration = normalizeClaudeIntegration(data.claudeIntegration);
    data.antigravityIntegration = normalizeAntigravityIntegration(
      data.antigravityIntegration
    );
    ensureFitnessDefaults();
    ensureWorkoutData();
    ensureMonthlyRecurringPayments();
    ensureWealthData();
    ensureTimerPresets();
    ensureBillingViews();
    ensureReminderSettings();
    updateProjectSelects();
    updateEntriesTable();
    updateProjectsPage();
    updateDashboard();
    updateTimerSection();
    updateTodoSection();
    updateGrocerySection();
    updateFocusBlocker();
    updateAutoSyncStatus();
    updateCodexIntegrationPanel();
    updateCodexPage();
    updateReminderSettingsPanel();
    updatePwaStatusPanel();
    renderMobileSyncStatus();
    renderMobileUndoTray();
  }

  async function restoreDataSnapshot(snapshot) {
    if (undoGenerations.get(snapshot) !== profileSession.generation) {
      showToast('Another tab changed this profile. This undo has expired.');
      return false;
    }
    const revision = data.backupRevision;
    data = cloneData(snapshot);
    data.backupRevision = revision;
    try {
      await saveData({ wait: true, requireCurrent: true });
    } catch (error) {
      await reloadSharedProfile(true);
      showToast(
        error.name === 'ProfileConflictError'
          ? error.message
          : 'Undo could not be saved. Please try again.'
      );
      return false;
    }
    wealthProjectionNotice = null;
    refreshAllViews();
    scheduleAgentInboxImports();
    return true;
  }

  const MOBILE_UNDO_TRAY_VISIBLE_MS = 3500;
  const mobileActionHistory = [];
  let mobileUndoTrayTimer = null;
  let mobileUndoTrayDismissedActionId = null;

  function clearMobileUndoTrayTimer() {
    if (mobileUndoTrayTimer) {
      clearTimeout(mobileUndoTrayTimer);
      mobileUndoTrayTimer = null;
    }
  }

  function scheduleMobileUndoTrayDismiss(actionId) {
    clearMobileUndoTrayTimer();
    mobileUndoTrayTimer = setTimeout(() => {
      if (mobileActionHistory[0]?.id !== actionId) return;
      mobileUndoTrayDismissedActionId = actionId;
      const tray = document.getElementById('mobileUndoTray');
      if (tray) tray.classList.add('hidden');
      mobileUndoTrayTimer = null;
    }, MOBILE_UNDO_TRAY_VISIBLE_MS);
  }

  function pushMobileActionHistory(message, snapshot) {
    mobileUndoTrayDismissedActionId = null;
    mobileActionHistory.unshift({
      id: uuid(),
      message,
      snapshot: cloneData(snapshot),
      createdAt: new Date().toISOString()
    });
    mobileActionHistory.splice(5);
    renderMobileUndoTray();
  }

  function renderMobileUndoTray() {
    let tray = document.getElementById('mobileUndoTray');
    if (!isMobileViewport()) {
      if (tray) tray.classList.add('hidden');
      clearMobileUndoTrayTimer();
      return;
    }
    if (!tray) {
      tray = document.createElement('div');
      tray.id = 'mobileUndoTray';
      tray.className = 'mobile-undo-tray hidden';
      tray.setAttribute('aria-live', 'polite');
      document.body.appendChild(tray);
    }
    tray.innerHTML = '';
    if (!mobileActionHistory.length) {
      tray.classList.add('hidden');
      mobileUndoTrayDismissedActionId = null;
      clearMobileUndoTrayTimer();
      return;
    }
    const latest = mobileActionHistory[0];
    if (mobileUndoTrayDismissedActionId === latest.id) {
      tray.classList.add('hidden');
      clearMobileUndoTrayTimer();
      return;
    }
    tray.classList.remove('hidden');
    const label = document.createElement('span');
    label.textContent = latest.message;
    tray.appendChild(label);
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn secondary';
    undoBtn.textContent = 'Undo';
    undoBtn.addEventListener('click', async () => {
      clearMobileUndoTrayTimer();
      if (!(await restoreDataSnapshot(latest.snapshot))) return;
      mobileActionHistory.shift();
      renderMobileUndoTray();
      if (!isMobileViewport()) showToast('Undo applied.');
    });
    tray.appendChild(undoBtn);
    const historyBtn = document.createElement('button');
    historyBtn.type = 'button';
    historyBtn.className = 'btn secondary';
    historyBtn.textContent = 'History';
    historyBtn.addEventListener('click', openMobileUndoHistory);
    tray.appendChild(historyBtn);
    scheduleMobileUndoTrayDismiss(latest.id);
  }

  function openMobileUndoHistory() {
    const sheet = createMobileSheet('Recent actions', {
      className: 'mobile-history-sheet'
    });
    const list = document.createElement('div');
    list.className = 'mobile-history-list';
    if (!mobileActionHistory.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No recent actions.';
      list.appendChild(empty);
    } else {
      mobileActionHistory.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'mobile-history-row';
        const text = document.createElement('span');
        text.textContent = `${item.message} - ${formatRelativeTime(item.createdAt)}`;
        row.appendChild(text);
        const undo = document.createElement('button');
        undo.type = 'button';
        undo.className = 'btn secondary';
        undo.textContent = 'Undo';
        undo.addEventListener('click', async () => {
          sheet.close();
          if (!(await restoreDataSnapshot(item.snapshot))) return;
          const index = mobileActionHistory.findIndex(
            (candidate) => candidate.id === item.id
          );
          if (index >= 0) mobileActionHistory.splice(index, 1);
          renderMobileUndoTray();
          if (!isMobileViewport()) showToast('Undo applied.');
        });
        row.appendChild(undo);
        list.appendChild(row);
      });
    }
    sheet.body.appendChild(list);
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function offerUndo(message, snapshot) {
    if (undoGenerations.get(snapshot) !== profileSession.generation) {
      showToast(message);
      return;
    }
    pushMobileActionHistory(message, snapshot);
    if (isMobileViewport()) return;
    showToast(message, {
      actionLabel: 'Undo',
      onAction: async () => {
        if (!(await restoreDataSnapshot(snapshot))) return;
        renderMobileUndoTray();
        showToast('Undo applied.');
      }
    });
  }

  function ensureTimerPresets() {
    data.timerPresets = normalizeTimerPresets(data.timerPresets);
    return data.timerPresets;
  }

  function ensureBillingViews() {
    data.entryBillingViews = normalizeBillingViews(data.entryBillingViews);
    return data.entryBillingViews;
  }

  function ensureUsagePreferences() {
    data.usagePreferences = normalizeUsagePreferences(data.usagePreferences);
    return data.usagePreferences;
  }

  function ensureReminderSettings() {
    data.reminderSettings = normalizeReminderSettings(data.reminderSettings);
    return data.reminderSettings;
  }

  function makeTimerPresetKey(projectId, description, focusFactor) {
    return [
      String(projectId || ''),
      String(description || '')
        .trim()
        .toLowerCase(),
      String(normalizeFocusFactor(focusFactor))
    ].join('::');
  }

  function formatTimerPresetLabel(project, description, focusFactor) {
    const focusText = formatFocusPercent(focusFactor);
    return description
      ? `${project.name} - ${description} - ${focusText}`
      : `${project.name} - ${focusText}`;
  }

  function isValidDateValue(value) {
    const date = new Date(value);
    return !Number.isNaN(date.getTime());
  }

  function getLocalDataAudit(now = new Date()) {
    const day = startOfLocalDay(now).getTime();
    if (
      localAuditCache?.data === data &&
      localAuditCache.revision === data.backupRevision &&
      localAuditCache.day === day &&
      localAuditCache.entries === data.entries &&
      localAuditCache.entryCount === data.entries.length &&
      localAuditCache.projects === data.projects &&
      localAuditCache.projectCount === data.projects.length
    ) {
      return localAuditCache.audit;
    }
    const audit = getLocalDataAuditUncached(now);
    localAuditCache = {
      data,
      revision: data.backupRevision,
      day,
      entries: data.entries,
      entryCount: data.entries.length,
      projects: data.projects,
      projectCount: data.projects.length,
      audit
    };
    return audit;
  }

  function getLocalDataAuditUncached(now) {
    const projectIds = new Set();
    const duplicateProjectIds = new Set();
    data.projects.forEach((project) => {
      const id = String(project.id || '');
      if (!id) return;
      if (projectIds.has(id)) duplicateProjectIds.add(id);
      projectIds.add(id);
    });

    const entryIds = new Set();
    const duplicateEntryIds = new Set();
    let orphanEntries = 0;
    let invalidStoppedEntries = 0;
    let invalidRunningEntries = 0;
    let invalidFocusEntries = 0;
    let staleRunningEntries = 0;
    const todayStart = startOfLocalDay(now);

    data.entries.forEach((entry) => {
      const entryId = String(entry.id || '');
      if (!entryId) {
        duplicateEntryIds.add('(missing)');
      } else if (entryIds.has(entryId)) {
        duplicateEntryIds.add(entryId);
      } else {
        entryIds.add(entryId);
      }

      const projectId = String(entry.projectId || '');
      if (!projectId || !projectIds.has(projectId)) {
        orphanEntries += 1;
      }

      const startValid = isValidDateValue(entry.startTime);
      if (entry.isRunning) {
        if (!startValid) invalidRunningEntries += 1;
        else if (new Date(entry.startTime) < todayStart) {
          staleRunningEntries += 1;
        }
      } else {
        const duration = Number(entry.duration);
        const endValid = isValidDateValue(entry.endTime);
        const start = startValid ? new Date(entry.startTime) : null;
        const end = endValid ? new Date(entry.endTime) : null;
        if (
          !Number.isFinite(duration) ||
          duration < 0 ||
          !startValid ||
          !endValid ||
          (start && end && end <= start)
        ) {
          invalidStoppedEntries += 1;
        }
      }

      const factorCandidates = [entry.focusFactor, entry.manualFactor].filter(
        (candidate) => candidate !== undefined && candidate !== null
      );
      if (
        factorCandidates.some(
          (candidate) =>
            !Number.isFinite(Number(candidate)) || Number(candidate) <= 0
        )
      ) {
        invalidFocusEntries += 1;
      }
    });

    const duplicateProjectCount = duplicateProjectIds.size;
    const duplicateEntryCount = duplicateEntryIds.size;
    const repairableCount =
      duplicateProjectCount +
      duplicateEntryCount +
      orphanEntries +
      invalidStoppedEntries +
      invalidRunningEntries +
      invalidFocusEntries;
    const issueParts = [];
    if (duplicateProjectCount)
      issueParts.push(`${duplicateProjectCount} duplicate project IDs`);
    if (duplicateEntryCount)
      issueParts.push(`${duplicateEntryCount} duplicate entry IDs`);
    if (orphanEntries) issueParts.push(`${orphanEntries} orphan entries`);
    if (invalidStoppedEntries)
      issueParts.push(`${invalidStoppedEntries} invalid stopped entries`);
    if (invalidRunningEntries)
      issueParts.push(`${invalidRunningEntries} invalid running entries`);
    if (invalidFocusEntries)
      issueParts.push(`${invalidFocusEntries} invalid focus values`);
    if (staleRunningEntries)
      issueParts.push(`${staleRunningEntries} running timers need review`);

    return {
      duplicateProjectCount,
      duplicateEntryCount,
      orphanEntries,
      invalidStoppedEntries,
      invalidRunningEntries,
      invalidFocusEntries,
      staleRunningEntries,
      repairableCount,
      totalIssues: repairableCount + staleRunningEntries,
      issueParts
    };
  }

  function repairLocalDataNow() {
    let fixedCount = 0;
    const seenProjectIds = new Set();
    data.projects.forEach((project) => {
      if (!project.id || seenProjectIds.has(String(project.id))) {
        project.id = uuid();
        fixedCount += 1;
      }
      seenProjectIds.add(String(project.id));
    });
    const projectIds = new Set(
      data.projects.map((project) => String(project.id))
    );
    const seenEntryIds = new Set();
    const repairedEntries = [];
    data.entries.forEach((entry) => {
      let changed = false;
      if (!entry.id || seenEntryIds.has(String(entry.id))) {
        entry.id = uuid();
        changed = true;
      }
      seenEntryIds.add(String(entry.id));

      if (!projectIds.has(String(entry.projectId || ''))) {
        fixedCount += 1;
        return;
      }

      const focusFactor = getEntryFocusFactor(entry, 1);
      if (
        entry.focusFactor !== undefined &&
        entry.focusFactor !== null &&
        (!Number.isFinite(Number(entry.focusFactor)) ||
          Number(entry.focusFactor) <= 0)
      ) {
        entry.focusFactor = focusFactor;
        changed = true;
      }
      if (
        entry.manualFactor !== undefined &&
        (!Number.isFinite(Number(entry.manualFactor)) ||
          Number(entry.manualFactor) <= 0)
      ) {
        entry.manualFactor = focusFactor;
        changed = true;
      }

      const start = new Date(entry.startTime);
      const startValid = !Number.isNaN(start.getTime());
      if (entry.isRunning) {
        if (!startValid) {
          fixedCount += 1;
          return;
        }
        if (!entry.lastUpdateTime || !isValidDateValue(entry.lastUpdateTime)) {
          entry.lastUpdateTime = new Date().toISOString();
          changed = true;
        }
        repairedEntries.push(entry);
        if (changed) fixedCount += 1;
        return;
      }

      const duration = Number(entry.duration);
      const elapsedSeconds = Number(entry.elapsedSeconds);
      const end = new Date(entry.endTime);
      const endValid = !Number.isNaN(end.getTime());
      const durationValid = Number.isFinite(duration) && duration >= 0;
      const elapsedValid =
        Number.isFinite(elapsedSeconds) && elapsedSeconds >= 0;
      if (startValid && endValid && end > start) {
        const timestampSeconds = Math.floor(
          (end.getTime() - start.getTime()) / 1000
        );
        if (!elapsedValid) {
          entry.elapsedSeconds = timestampSeconds;
          changed = true;
        }
        if (!durationValid) {
          entry.duration = Math.floor(timestampSeconds * focusFactor);
          changed = true;
        }
      } else if (startValid && durationValid) {
        const recoveredElapsed = elapsedValid
          ? elapsedSeconds
          : duration / focusFactor;
        entry.elapsedSeconds = Math.max(0, Math.floor(recoveredElapsed));
        entry.endTime = new Date(
          start.getTime() + entry.elapsedSeconds * 1000
        ).toISOString();
        changed = true;
      } else {
        fixedCount += 1;
        return;
      }
      delete entry.effectiveSeconds;
      delete entry.lastUpdateTime;
      delete entry.factor;
      delete entry.pausedAt;
      repairedEntries.push(entry);
      if (changed) fixedCount += 1;
    });
    data.entries = repairedEntries;
    return fixedCount;
  }

  async function repairLocalData() {
    const audit = getLocalDataAudit();
    if (!audit.repairableCount) {
      showToast('No repairable local data issues found.');
      return;
    }
    const ok = await requestConfirm({
      title: 'Repair Local Data',
      message:
        `Repair ${audit.repairableCount} local data issue${audit.repairableCount === 1 ? '' : 's'}? ` +
        'This removes entries without a project, fixes duplicate IDs, normalizes invalid focus values, and recalculates broken stopped-entry durations. Running timers that merely look old are left for review.',
      confirmLabel: 'Repair Data',
      danger: true
    });
    if (!ok) return;
    const snapshot = cloneData();
    const fixedCount = repairLocalDataNow();
    saveData();
    refreshAllViews();
    offerUndo(
      `Repaired ${fixedCount} local data issue${fixedCount === 1 ? '' : 's'}.`,
      snapshot
    );
  }

  // Focus model:
  // - 100% means you are actively focused on a project.
  // - 50% means an agent is working while you are not actively focused there.
  // - 150% means you and one agent are working together.
  // - 200% means you and two or more agents are working together.
  // - 25% means an agent is working while you are only half-engaged or not monitoring it.
  const DEFAULT_FOCUS_FACTOR = 1;
  const FOCUS_FACTOR_OPTIONS = [
    { value: 1, label: '100% - you' },
    { value: 1.5, label: '150% - you + agent' },
    { value: 2, label: '200% - you + 2+ agents' },
    { value: 0.5, label: '50% - agent' },
    { value: 0.25, label: '25% - unmonitored agent' }
  ];
  function normalizeFocusFactor(value, fallback = DEFAULT_FOCUS_FACTOR) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
  function formatFocusPercent(factor) {
    const parsed = Number(factor);
    const safeFactor = Number.isFinite(parsed) ? parsed : DEFAULT_FOCUS_FACTOR;
    return Math.round(safeFactor * 100) + '%';
  }
  function getEntryFocusFactor(entry, _fallbackCount = 1) {
    const candidates = [
      entry && entry.focusFactor,
      entry && entry.manualFactor,
      entry && entry.factor,
      DEFAULT_FOCUS_FACTOR
    ];
    const value = candidates.find(
      (candidate) => Number.isFinite(Number(candidate)) && Number(candidate) > 0
    );
    return normalizeFocusFactor(value, DEFAULT_FOCUS_FACTOR);
  }

  function getEntryActiveFactor(entry, _fallbackCount = 1) {
    if (!entry) return DEFAULT_FOCUS_FACTOR;
    const candidates = [entry.manualFactor, entry.focusFactor, entry.factor];
    const value = candidates.find(
      (candidate) => Number.isFinite(Number(candidate)) && Number(candidate) > 0
    );
    if (value !== undefined) return Number(value);
    return DEFAULT_FOCUS_FACTOR;
  }

  function isTimerPaused(entry) {
    return !!(entry && entry.pausedAt);
  }

  function getActiveRunningEntries() {
    return getRunningEntries().filter((entry) => !isTimerPaused(entry));
  }

  function accumulateRunningEntry(entry, now = new Date(), runningCount = 1) {
    if (!entry || !entry.isRunning || isTimerPaused(entry)) {
      return getEntryActiveFactor(entry, runningCount);
    }
    const last = entry.lastUpdateTime
      ? new Date(entry.lastUpdateTime)
      : new Date(entry.startTime);
    const elapsedSec = Math.max(0, (now - last) / 1000);
    const factor = getEntryActiveFactor(entry, runningCount);
    entry.effectiveSeconds =
      (entry.effectiveSeconds || 0) + elapsedSec * factor;
    entry.elapsedSeconds =
      Math.max(0, Number(entry.elapsedSeconds) || 0) + elapsedSec;
    entry.lastUpdateTime = now.toISOString();
    return factor;
  }

  function rebalanceActiveRunningFactors(now = new Date()) {
    const active = getActiveRunningEntries();
    active.forEach((entry) => {
      const factor = getEntryActiveFactor(entry, active.length);
      entry.factor = factor;
      entry.focusFactor = factor;
      entry.lastUpdateTime = now.toISOString();
    });
  }

  function getPaidFocusTotal() {
    const running = getActiveRunningEntries();
    let total = 0;
    running.forEach((entry) => {
      const project = data.projects.find(
        (p) => String(p.id) === String(entry.projectId)
      );
      const hourlyRate = project ? Number(project.hourlyRate) : NaN;
      const isUnpaid = Number.isFinite(hourlyRate) && hourlyRate <= 0;
      if (isUnpaid) return;
      total += getEntryFocusFactor(entry, running.length);
    });
    return total;
  }

  function toDateTimeInputValue(value) {
    const dt = new Date(value);
    if (Number.isNaN(dt.getTime())) return '';
    const year = dt.getFullYear();
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    const hours = String(dt.getHours()).padStart(2, '0');
    const minutes = String(dt.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}`;
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => {
      switch (char) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        case "'":
          return '&#39;';
        default:
          return char;
      }
    });
  }
  function safeExternalUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ''), window.location.href);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch {}
    return '';
  }
  function safeStatusColor(value) {
    return ['green', 'amber', 'red'].includes(value) ? value : 'green';
  }
  function appendLabeledText(container, label, value) {
    const strong = document.createElement('strong');
    strong.textContent = label;
    container.appendChild(strong);
    container.appendChild(document.createTextNode(' ' + String(value ?? '')));
  }
  const BACKUP_LATEST_FILENAME = 'timekeeper-data.json';
  const BACKUP_MANIFEST_FILENAME = 'timekeeper-manifest.json';
  const BACKUP_SNAPSHOT_DIR = 'timekeeper-snapshots';
  const BACKUP_SNAPSHOT_KEEP = 30;
  const AUTO_BACKUP_INTERVAL_MS = 60000;
  const BACKUP_DEBOUNCE_MS = 12000;
  // Initialize backup and sync flags before they are referenced in saveData().
  // needsBackup tracks whether the data has changed and needs to be exported.
  // autoSyncEnabled indicates whether automatic export is enabled.
  // backupDirHandle holds the selected directory for backups via the File System Access API.
  let needsBackup = false;
  let autoSyncEnabled = false;
  let backupDirHandle = null;
  let backupInFlight = null;
  let backupFlushTimer = null;
  let backupSnapshotItems = [];
  let backupSnapshotState = 'idle';
  let backupSnapshotMessage = '';
  let backupConflict = null;
  // backupPermissionState tracks the permission status for writing backups using the File System Access API.
  // Possible states:
  //   'missing' - No backup directory has been selected yet.
  //   'prompt'  - A backup directory is selected, but permission to write has not been granted.
  //   'granted' - Permission to write to the backup directory has been granted.
  //   'denied'  - Permission to write to the backup directory has been denied.
  let backupPermissionState = 'missing';
  let backupWarningMessage = '';
  const autoSyncToggle = document.getElementById('autoSyncToggle');
  const autoSyncStatusElem = document.getElementById('autoSyncStatus');
  const autoSyncWarningElem = document.getElementById('autoSyncWarning');
  const lastBackupStatusElem = document.getElementById('lastBackupStatus');
  const chooseBtn = document.getElementById('chooseBackupDirBtn');
  const backupNowBtn = document.getElementById('backupNowBtn');
  const verifyBackupBtn = document.getElementById('verifyBackupBtn');
  const mobileSyncSetupBtn = document.getElementById('mobileSyncSetupBtn');
  const restoreBackupBtn = document.getElementById('restoreBackupBtn');
  let codexRemoteContextTimer = null;
  let codexRemoteContextPublishPromise = null;
  let codexRemoteContextQueued = false;
  let codexRemoteContextLastDataKey = '';
  let codexRemoteContextStatus = {
    checkedAt: null,
    pending: false,
    publishedAt: null,
    error: '',
    apiUrl: ''
  };
  const openedProfile = await openProfileSession(
    normalizeProfile,
    showToast,
    (edits, clear) =>
      showToast(
        'Two tabs changed the same field. A copy of the conflicting edits is available.',
        {
          actionLabel: 'Download and clear copy',
          onAction: () => {
            downloadData(edits, 'timekeeper-conflicting-edits.json');
            clear();
          }
        }
      )
  ).catch((error) => {
    console.error('TimeKeeper could not open browser storage:', error?.name);
    showToast('TimeKeeper could not open its saved data. Reload to try again.');
  });
  if (!openedProfile) return;
  let { initial: data, session: profileSession } = openedProfile;
  async function reloadSharedProfile(force = false) {
    // Dialogs may hold a reference to the record being edited. Rebase those
    // changes at save time, allowing the user to finish the open form.
    if (
      !force &&
      (document.querySelector('[role="dialog"], dialog[open]') ||
        document.activeElement?.matches('input, select, textarea'))
    )
      return;
    try {
      const current = await profileSession.refresh(force);
      if (current) replaceSharedProfile(current);
    } catch (error) {
      showToast(
        error?.message || 'TimeKeeper could not read the saved profile.'
      );
    }
  }

  function replaceSharedProfile(current) {
    data = current;
    renderStatsCache = localAuditCache = timerShortcutGroupsCache = null;
    mobileActionHistory.length = 0;
    refreshAllViews();
  }
  profileSession.onChange(reloadSharedProfile);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) reloadSharedProfile();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) reloadSharedProfile();
  });
  ensureFitnessDefaults();
  ensureWorkoutData();
  ensureMonthlyRecurringPayments();
  ensureWealthData();
  runCodexPolicyMigration();
  if (applyCodexEntryReconciliation() > 0) saveData();
  // Flag to track whether to show all entries or only recent ones. If false,
  // entries older than approximately one month are hidden by default to keep
  // the list manageable. This can be toggled via a button in the Entries section.
  let showAllEntries = false;
  let showArchivedProjects = false;
  let entryProjectFilter = '';
  let entrySearchQuery = '';
  let entryDateFrom = '';
  let entryDateTo = '';
  const selectedEntryIds = new Set();
  const expandedEntryGroupIds = new Set();
  const ENTRY_PAGE_SIZE = 100;
  let entryPageIndex = 0;
  let entryPageViewKey = '';
  let pendingInstallPrompt = null;
  let pendingServiceWorkerRegistration = null;
  let reloadAfterServiceWorkerUpdate = false;
  let offlineShellStatus =
    'serviceWorker' in navigator && window.location.protocol.startsWith('http')
      ? 'pending'
      : 'unsupported';
  let offlineShellError = '';
  let lastReminderKey = '';
  let lastReminderAt = 0;

  // -------------------------------------------------------------------------
  //  Haptic feedback and simple audio cues
  //
  //  provideHaptic() triggers vibration on devices that support the
  //  Vibration API. If a 'beep' type is requested, it plays a short tone via
  //  the Web Audio API. These feedback cues enhance the feeling of
  //  interaction when starting/stopping timers or adjusting entry durations.
  function provideHaptic(type) {
    // Trigger a short vibration where supported
    if (navigator && 'vibrate' in navigator) {
      if (type === 'long') navigator.vibrate([50, 50, 50]);
      else navigator.vibrate(40);
    }
    // Play a simple beep for auditory feedback
    if (type === 'beep') {
      try {
        if (!window._beepAudioCtx) {
          window._beepAudioCtx = new (
            window.AudioContext || window.webkitAudioContext
          )();
        }
        const ctx = window._beepAudioCtx;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = 440;
        osc.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.05);
      } catch (err) {
        // Audio may fail if the page is not interacted with yet
      }
    }
  }

  // -------------------------------------------------------------------------
  //  IndexedDB persistence for backup directory handle
  //
  //  Persisting the selected backup folder across sessions requires storing
  //  the FileSystemDirectoryHandle in IndexedDB. Handles are structured
  //  cloneable and can be retrieved on subsequent page loads. These
  //  functions abstract opening the database, saving the handle, and
  //  retrieving it when the page initializes.
  function openHandleDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('timekeeper-db', 1);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('handles')) {
          db.createObjectStore('handles');
        }
      };
      request.onsuccess = (e) => resolve(e.target.result);
      request.onerror = (e) => reject(e.target.error);
    });
  }
  async function saveDirectoryHandle(key, handle) {
    try {
      const db = await openHandleDB();
      const tx = db.transaction('handles', 'readwrite');
      tx.objectStore('handles').put(handle, key);
      return await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch (err) {
      console.error(`Error saving directory handle "${key}":`, err);
      return false;
    }
  }

  async function loadDirectoryHandle(key) {
    try {
      const db = await openHandleDB();
      return await new Promise((resolve) => {
        const tx = db.transaction('handles', 'readonly');
        const getReq = tx.objectStore('handles').get(key);
        getReq.onsuccess = () => resolve(getReq.result || null);
        getReq.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  function saveBackupDirHandle(handle) {
    return saveDirectoryHandle('backupDir', handle);
  }

  function loadBackupDirHandle() {
    return loadDirectoryHandle('backupDir');
  }
  async function getBackupPermissionState(handle) {
    if (!handle) return 'missing';
    if (!handle.queryPermission) return 'granted';
    try {
      return await handle.queryPermission({ mode: 'readwrite' });
    } catch (err) {
      return 'denied';
    }
  }
  async function ensureBackupPermissionWithPrompt(handle) {
    if (!handle) {
      backupPermissionState = 'missing';
      return false;
    }
    if (!handle.queryPermission) {
      backupPermissionState = 'granted';
      return true;
    }
    try {
      let status = await handle.queryPermission({ mode: 'readwrite' });
      if (status === 'granted') {
        backupPermissionState = 'granted';
        return true;
      }
      if (status === 'prompt' && handle.requestPermission) {
        status = await handle.requestPermission({ mode: 'readwrite' });
        backupPermissionState = status;
        return status === 'granted';
      }
      backupPermissionState = status || 'denied';
      return false;
    } catch (err) {
      backupPermissionState = 'denied';
      return false;
    }
  }
  function disableAutoSyncWithWarning(message) {
    autoSyncEnabled = false;
    localStorage.setItem('autoSyncEnabledPro', 'false');
    const toggle = document.getElementById('autoSyncToggle');
    if (toggle) {
      toggle.checked = false;
    }
    if (message) {
      backupWarningMessage = message;
    }
    updateAutoSyncStatus();
  }
  function processWorkoutWeekIfNeeded() {
    const today = new Date();
    const currentMonday = getWeekStart(today);
    const currentMondayKey = getWeekKey(currentMonday);
    const fitness = ensureFitnessDefaults();
    const normalizedLastKey = normalizeWeekKey(fitness.lastProcessedMonday);
    if (
      normalizedLastKey &&
      normalizedLastKey !== fitness.lastProcessedMonday
    ) {
      fitness.lastProcessedMonday = normalizedLastKey;
    }
    if (normalizedLastKey === currentMondayKey) {
      return;
    }
    let lastMonday = normalizedLastKey
      ? weekKeyToDate(normalizedLastKey)
      : null;
    if (!lastMonday || lastMonday >= currentMonday) {
      lastMonday = new Date(currentMonday);
      lastMonday.setDate(lastMonday.getDate() - 7);
    }
    lastMonday.setHours(0, 0, 0, 0);
    const maxIterations = 12; // guard against extremely stale data
    let iterations = 0;
    while (lastMonday < currentMonday && iterations < maxIterations) {
      const nextMonday = new Date(lastMonday);
      nextMonday.setDate(nextMonday.getDate() + 7);
      finalizeFitnessWeek(lastMonday, nextMonday);
      lastMonday = nextMonday;
      iterations += 1;
    }
    saveData();
  }
  // Process any outstanding weeks immediately on load
  processWorkoutWeekIfNeeded();
  const todoForm = document.getElementById('todoForm');
  if (todoForm) {
    const intensityInput = document.getElementById('todoIntensity');
    const customIntensityInput = document.getElementById('todoCustomIntensity');
    const updateCustomIntensityVisibility = () => {
      if (!intensityInput || !customIntensityInput) return;
      if (intensityInput.value === 'custom') {
        customIntensityInput.style.display = '';
      } else {
        customIntensityInput.style.display = 'none';
        customIntensityInput.value = '';
      }
    };
    if (intensityInput && customIntensityInput) {
      intensityInput.addEventListener(
        'change',
        updateCustomIntensityVisibility
      );
      updateCustomIntensityVisibility();
    }
    todoForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('todoName');
      const whenInput = document.getElementById('todoWhen');
      const name = nameInput ? nameInput.value : '';
      const whenValue = whenInput && whenInput.value ? whenInput.value : '';
      const whenDate = whenValue ? new Date(whenValue) : new Date();
      if (!name.trim()) {
        showToast('Workout name is required.');
        return;
      }
      if (isNaN(whenDate)) {
        showToast('Please provide a valid date and time.');
        return;
      }
      let intensityValue = intensityInput ? intensityInput.value : 'medium';
      let intensityToSave = intensityValue;
      if (intensityValue === 'custom') {
        const raw = customIntensityInput ? customIntensityInput.value : '';
        const customPoints = sanitizeCustomPoints(raw);
        if (customPoints === null) {
          showToast(
            'Please enter a valid custom intensity (positive number of points).'
          );
          return;
        }
        intensityToSave = makeCustomIntensity(customPoints);
      }
      logWorkoutEntry({
        name,
        intensity: intensityToSave,
        timestamp: whenDate
      });
      if (nameInput) nameInput.value = '';
      if (whenInput) whenInput.value = '';
      if (intensityInput) {
        intensityInput.value = 'medium';
      }
      if (customIntensityInput) {
        customIntensityInput.value = '';
      }
      updateCustomIntensityVisibility();
    });
  }
  // Ensure every project has a color and that colors are unique when possible.
  (function assignProjectColors() {
    const used = new Set();
    let assigned = false;
    data.projects.forEach((p) => {
      // If project has a color but it has already been used by a previous project, treat as missing
      if (!p.color || used.has(p.color)) {
        p.color = getUniqueColor();
        assigned = true;
      }
      used.add(p.color);
    });
    if (assigned) {
      saveData();
    }
  })();
  // Global variables to track recommended projects (by id)
  let _currentRecommendedWeeklyId = null;
  let currentRecommendedMonthlyId = null;
  // Load persisted auto sync preference
  const autoSyncPref = localStorage.getItem('autoSyncEnabledPro');
  if (autoSyncPref !== null) {
    autoSyncEnabled = autoSyncPref === 'true';
  }

  // Attempt to restore the backup directory handle from IndexedDB on load. If
  // a handle exists, assign it to the global backupDirHandle so that auto
  // sync can operate without requiring the user to pick a folder each
  // time the page loads.
  loadBackupDirHandle().then(async (handle) => {
    if (handle) {
      backupDirHandle = handle;
      const permissionState = await getBackupPermissionState(handle);
      backupPermissionState = permissionState;
      if (permissionState === 'granted') {
        backupWarningMessage = '';
        if (handle.name && data.backupDirName !== handle.name) {
          data.backupDirName = handle.name;
          try {
            await persistProfileData();
          } catch (err) {
            // Ignore storage write errors; UI will still reflect the folder name.
          }
        }
      } else if (permissionState === 'prompt') {
        if (autoSyncEnabled) {
          disableAutoSyncWithWarning(
            'Auto sync paused: confirm access to your backup folder to resume syncing.'
          );
        } else {
          backupWarningMessage =
            'Confirm access to your backup folder to resume auto sync.';
        }
      } else {
        if (autoSyncEnabled) {
          disableAutoSyncWithWarning(
            'Auto sync disabled: permission to the backup folder was denied.'
          );
        } else {
          backupWarningMessage =
            'Permission to the backup folder was denied. Select it again to restore auto sync.';
        }
      }
    } else {
      backupDirHandle = null;
      backupPermissionState = 'missing';
      if (autoSyncEnabled) {
        disableAutoSyncWithWarning(
          'Auto sync disabled: no backup folder configured.'
        );
      }
    }
    updateAutoSyncStatus();
    if (backupDirHandle && backupPermissionState === 'granted') {
      refreshBackupSnapshots({ quiet: true });
    }
    updateFocusBlocker();
  });

  // -------------------------------------------------------------------------
  //  Webhook support and Todo functionality
  //
  //  These constants define the webhook endpoints that should be called when
  //  timers start and stop. They are used to toggle focus modes on the user's
  //  Android and Windows devices. When the first timer starts, the start
  //  webhooks are invoked; when all timers stop, the stop webhooks are invoked.
  const START_WEBHOOKS = ['http://127.0.0.1:8766/focus/start'];
  const STOP_WEBHOOKS = ['http://127.0.0.1:8766/focus/stop'];
  const FOCUS_STATUS_URL = 'http://127.0.0.1:8766/focus/status';
  const FOCUS_SELF_TEST_URL = 'http://127.0.0.1:8766/focus/self-test';
  const FOCUS_BLOCK_THRESHOLD = 0.5;
  const FOCUS_BLOCKER_HEARTBEAT_MS = 60000;
  const FOCUS_STATUS_TIMEOUT_MS = 3000;
  const FOCUS_BRIDGE_CONFIG_KEY = 'timekeeperFocusBridgeConfig';
  const FOCUS_BRIDGE_PUBLISH_MS = 5 * 60 * 1000;
  const FOCUS_BRIDGE_EXPIRES_MS = 15 * 60 * 1000;
  const focusWebhookImages = new Set();
  let focusBridgeLastPublishAt = 0;
  let focusBridgeLastPayloadKey = '';
  let focusBridgePublishPromise = null;
  let focusBridgeQueuedPublish = null;
  let focusBridgeStatus = {
    checkedAt: null,
    pending: false,
    publishedAt: null,
    error: '',
    apiUrl: ''
  };
  let codexImportPromise = null;
  let codexImportTimer = null;
  const agentInboxBridges = [
    {
      source: 'claude',
      label: 'Claude',
      configKey: 'claudeIntegration',
      focusPolicy: DEFAULT_CLAUDE_POLICY,
      normalize: normalizeClaudeIntegration,
      importRecords: importClaudeInboxRecords
    },
    {
      source: 'antigravity',
      label: 'Antigravity',
      configKey: 'antigravityIntegration',
      focusPolicy: ANTIGRAVITY_FOCUS_POLICY,
      normalize: normalizeAntigravityIntegration,
      importRecords: importAntigravityInboxRecords
    }
  ].map((bridge) => ({ ...bridge, promise: null, timer: null, error: '' }));
  let codexUsageHistoryAssetPromise = null;
  let codexPageRenderToken = 0;
  let aiActivityFilter = 'all';
  let codexAnalyticsCache = {
    signature: '',
    status: 'idle',
    row: null,
    topRows: { 7: [], 30: [] },
    promise: null,
    ranges: {}
  };
  let codexImportRuntimeStatus = {
    pending: false,
    checkedAt: null,
    error: '',
    warning: '',
    imported: 0,
    skipped: 0,
    updated: 0
  };

  function normalizeGitHubPath(value) {
    const path = String(value || 'assets/timekeeper-focus-state.json')
      .trim()
      .replace(/^\/+/, '')
      .replace(/\/+/g, '/');
    return path || 'assets/timekeeper-focus-state.json';
  }

  function normalizeFocusBridgeConfig(value = {}) {
    const config = value && typeof value === 'object' ? value : {};
    const repository = String(config.repository || '')
      .trim()
      .replace(/^https:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');
    const [owner = '', repo = ''] = repository.split('/');
    return {
      enabled: config.enabled === true || config.enabled === 'github',
      repository: owner && repo ? `${owner}/${repo}` : repository,
      branch: String(config.branch || 'main').trim() || 'main',
      path: normalizeGitHubPath(config.path),
      token: String(config.token || '').trim()
    };
  }

  function getFocusBridgeConfig() {
    try {
      return normalizeFocusBridgeConfig(
        JSON.parse(localStorage.getItem(FOCUS_BRIDGE_CONFIG_KEY) || '{}')
      );
    } catch {
      return normalizeFocusBridgeConfig();
    }
  }

  function saveFocusBridgeConfig(config) {
    localStorage.setItem(
      FOCUS_BRIDGE_CONFIG_KEY,
      JSON.stringify(normalizeFocusBridgeConfig(config))
    );
  }

  function getGitHubApiPath(pathValue) {
    return normalizeGitHubPath(pathValue)
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
  }

  function getFocusBridgeApiUrl(config = getFocusBridgeConfig()) {
    const normalized = normalizeFocusBridgeConfig(config);
    if (!normalized.repository || !normalized.repository.includes('/')) {
      return '';
    }
    return `https://api.github.com/repos/${normalized.repository}/contents/${getGitHubApiPath(normalized.path)}?ref=${encodeURIComponent(normalized.branch)}`;
  }

  function encodeUtf8Base64(value) {
    return btoa(unescape(encodeURIComponent(String(value))));
  }

  function buildFocusBridgeState(paidFocus) {
    const now = new Date();
    return {
      version: 1,
      source: 'timekeeper',
      active: paidFocus > FOCUS_BLOCK_THRESHOLD,
      paidFocusPercent: Math.round(paidFocus * 100),
      thresholdPercent: Math.round(FOCUS_BLOCK_THRESHOLD * 100),
      updatedAt: now.toISOString(),
      expiresAt: new Date(
        now.getTime() + FOCUS_BRIDGE_EXPIRES_MS
      ).toISOString(),
      blockedSites: getFocusBlockedWebsites()
    };
  }

  function getFocusBridgePayloadKey(state) {
    return JSON.stringify({
      active: state.active,
      paidFocusPercent: state.paidFocusPercent,
      thresholdPercent: state.thresholdPercent,
      blockedSites: state.blockedSites
    });
  }

  function getGitHubErrorMessage(payload, status) {
    const base =
      payload && payload.message
        ? payload.message
        : `GitHub returned ${status}.`;
    const details = Array.isArray(payload?.errors)
      ? payload.errors
          .map((item) =>
            String(
              item?.message ||
                [item?.resource, item?.field, item?.code]
                  .filter(Boolean)
                  .join(' ')
            ).trim()
          )
          .filter(Boolean)
      : [];
    return [base, ...details].join(' ');
  }

  function isGitHubShaMismatchError(error) {
    return (
      error &&
      (error.status === 409 ||
        (error.status === 422 &&
          /sha|does not match|not match/i.test(error.message || '')))
    );
  }

  async function githubJson(url, options = {}) {
    const { headers = {}, ...requestOptions } = options;
    const response = await fetch(url, {
      cache: 'no-store',
      ...requestOptions,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...headers
      }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(getGitHubErrorMessage(payload, response.status));
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  async function publishGitHubFocusState(config, state) {
    const apiUrl = getFocusBridgeApiUrl(config);
    if (!apiUrl) {
      throw new Error('Enter a GitHub repository as owner/repo.');
    }
    if (!config.token) {
      throw new Error('Enter a GitHub token with contents write access.');
    }
    const putUrl = apiUrl.replace(/\?.*$/, '');
    const content = `${JSON.stringify(state, null, 2)}\n`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let sha = null;
      try {
        const existing = await githubJson(apiUrl, {
          headers: { Authorization: `Bearer ${config.token}` }
        });
        sha = existing && existing.sha ? existing.sha : null;
      } catch (error) {
        if (error.status !== 404) throw error;
      }
      const body = {
        message: 'Update TimeKeeper focus state [skip ci]',
        content: encodeUtf8Base64(content),
        branch: config.branch
      };
      if (sha) body.sha = sha;
      try {
        await githubJson(putUrl, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${config.token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body)
        });
        return apiUrl;
      } catch (error) {
        if (attempt === 0 && isGitHubShaMismatchError(error)) continue;
        throw error;
      }
    }
    return apiUrl;
  }

  async function publishFocusBridgeState(paidFocus, { force = false } = {}) {
    const config = getFocusBridgeConfig();
    if (!config.enabled) return null;
    const state = buildFocusBridgeState(paidFocus);
    const payloadKey = getFocusBridgePayloadKey(state);
    const now = Date.now();
    if (
      !force &&
      payloadKey === focusBridgeLastPayloadKey &&
      now - focusBridgeLastPublishAt < FOCUS_BRIDGE_PUBLISH_MS
    ) {
      return null;
    }
    if (focusBridgePublishPromise) {
      focusBridgeQueuedPublish = { paidFocus, force };
      return focusBridgePublishPromise;
    }
    focusBridgeStatus = {
      ...focusBridgeStatus,
      pending: true,
      error: '',
      checkedAt: new Date().toISOString()
    };
    updateFocusStatusPanel(paidFocus);
    focusBridgePublishPromise = publishGitHubFocusState(config, state)
      .then((apiUrl) => {
        focusBridgeLastPublishAt = Date.now();
        focusBridgeLastPayloadKey = payloadKey;
        focusBridgeStatus = {
          checkedAt: new Date().toISOString(),
          pending: false,
          publishedAt: new Date().toISOString(),
          error: '',
          apiUrl
        };
        updateFocusStatusPanel(paidFocus);
        updateAppHealthPanel();
        return apiUrl;
      })
      .catch((error) => {
        focusBridgeStatus = {
          checkedAt: new Date().toISOString(),
          pending: false,
          publishedAt: focusBridgeStatus.publishedAt,
          error: error && error.message ? error.message : String(error),
          apiUrl: getFocusBridgeApiUrl(config)
        };
        updateFocusStatusPanel(paidFocus);
        updateAppHealthPanel();
        return null;
      })
      .finally(() => {
        focusBridgePublishPromise = null;
        const queued = focusBridgeQueuedPublish;
        focusBridgeQueuedPublish = null;
        if (queued) {
          publishFocusBridgeState(queued.paidFocus, {
            force: queued.force
          });
        }
      });
    return focusBridgePublishPromise;
  }

  async function editFocusBridgeSettings() {
    const config = getFocusBridgeConfig();
    const values = await openFormDialog({
      title: 'Focus Bridge',
      fields: [
        {
          name: 'enabled',
          label: 'Bridge',
          type: 'select',
          value: config.enabled ? 'github' : 'off',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'github', label: 'GitHub focus-state file' }
          ]
        },
        {
          name: 'repository',
          label: 'Repository (owner/repo)',
          value: config.repository,
          placeholder: 'nrik-km/nrik-km.github.io'
        },
        {
          name: 'branch',
          label: 'Branch',
          value: config.branch || 'main'
        },
        {
          name: 'path',
          label: 'State file path',
          value: config.path || 'assets/timekeeper-focus-state.json'
        },
        {
          name: 'token',
          label: 'GitHub token',
          type: 'password',
          value: config.token,
          placeholder: 'Fine-grained token with Contents read/write'
        }
      ],
      submitLabel: 'Save Bridge'
    });
    if (!values) return;
    const next = normalizeFocusBridgeConfig({
      enabled: values.enabled,
      repository: values.repository,
      branch: values.branch,
      path: values.path,
      token: values.token
    });
    if (next.enabled && (!next.repository.includes('/') || !next.token)) {
      showToast('Bridge needs an owner/repo and a GitHub token.');
      return;
    }
    saveFocusBridgeConfig(next);
    focusBridgeStatus = {
      checkedAt: new Date().toISOString(),
      pending: false,
      publishedAt: null,
      error: '',
      apiUrl: getFocusBridgeApiUrl(next)
    };
    if (next.enabled) {
      publishFocusBridgeState(getPaidFocusTotal(), { force: true });
    }
    updateFocusStatusPanel();
    updateAppHealthPanel();
    showToast(
      next.enabled ? 'Focus bridge enabled.' : 'Focus bridge disabled.'
    );
  }

  function getCodexIntegrationConfig() {
    data.codexIntegration = normalizeCodexIntegration(data.codexIntegration);
    return data.codexIntegration;
  }

  function hasEnabledAgentInbox() {
    return agentInboxBridges.some((bridge) => data[bridge.configKey]?.enabled);
  }

  function getCodexIntegrationToken() {
    return String(localStorage.getItem(CODEX_INTEGRATION_TOKEN_KEY) || '');
  }

  function saveCodexIntegrationToken(token) {
    const normalized = String(token || '').trim();
    if (normalized) {
      localStorage.setItem(CODEX_INTEGRATION_TOKEN_KEY, normalized);
    } else {
      localStorage.removeItem(CODEX_INTEGRATION_TOKEN_KEY);
    }
  }

  function getCodexTrackedProjects() {
    const seen = new Set();
    const projects = [];
    data.projects.forEach((project) => {
      const name = String(project?.name || '').trim();
      const projectId = String(project?.id || '').trim();
      if (!name || !projectId || isProjectArchived(project)) return;
      const key = name.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      projects.push({ name, projectId });
    });
    return projects;
  }

  function getCodexLegacyPathMappings(projects = getCodexTrackedProjects()) {
    const mappings = projects.flatMap((project) => [
      {
        matchType: 'pathIncludes',
        match: `GitHub\\${project.name}`,
        projectId: project.projectId
      },
      {
        matchType: 'pathIncludes',
        match: `GitHub\\${project.name}\\`,
        projectId: project.projectId
      },
      {
        matchType: 'pathIncludes',
        match: `GitHub/${project.name}`,
        projectId: project.projectId
      },
      {
        matchType: 'pathIncludes',
        match: `GitHub/${project.name}/`,
        projectId: project.projectId
      }
    ]);
    const iflaiProject = projects.find(
      (project) =>
        String(project.name || '')
          .trim()
          .toLowerCase() === 'iflai'
    );
    if (iflaiProject) {
      mappings.push(
        {
          matchType: 'pathIncludes',
          match: 'C:\\Users\\ccx55\\Documents\\RiskNav',
          projectId: iflaiProject.projectId
        },
        {
          matchType: 'pathIncludes',
          match: 'C:/Users/ccx55/Documents/RiskNav',
          projectId: iflaiProject.projectId
        }
      );
    }
    return mappings;
  }

  function getCodexPublishedMappings(projects = getCodexTrackedProjects()) {
    const config = getCodexIntegrationConfig();
    const mappings = [];
    const seen = new Set();
    [
      ...normalizeCodexMappings(config.mappings),
      ...getCodexLegacyPathMappings(projects)
    ].forEach((mapping) => {
      const key = `${mapping.matchType}::${mapping.match.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      mappings.push(mapping);
    });
    return mappings;
  }

  function getCodexPublishedSessionMappings(
    projects = getCodexTrackedProjects()
  ) {
    const config = getCodexIntegrationConfig();
    const mappings = normalizeCodexSessionMappings(config.sessionMappings);
    const seen = new Set();
    return mappings
      .map((mapping) => {
        const project = projects.find(
          (candidate) =>
            (mapping.projectId && candidate.projectId === mapping.projectId) ||
            (mapping.projectName &&
              candidate.name.toLowerCase() ===
                mapping.projectName.toLowerCase())
        );
        return {
          ...mapping,
          projectId: mapping.projectId || project?.projectId || null,
          projectName: mapping.projectName || project?.name || ''
        };
      })
      .filter((mapping) => {
        const key = mapping.sessionId.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return Boolean(mapping.projectId || mapping.projectName);
      });
  }

  function findCodexProjectByName(name) {
    const value = String(name || '')
      .trim()
      .toLowerCase();
    if (!value) return null;
    return data.projects.find(
      (project) =>
        !isProjectArchived(project) &&
        String(project.name || '')
          .trim()
          .toLowerCase() === value
    );
  }

  function getCodexGitHubPathApiUrl(
    pathValue,
    config = getCodexIntegrationConfig()
  ) {
    const repository = normalizeGitHubRepository(config.repository);
    if (!repository || !repository.includes('/')) return '';
    const apiPath = normalizeCodexPath(pathValue, '')
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
    return `https://api.github.com/repos/${repository}/contents/${apiPath}?ref=${encodeURIComponent(config.branch || CODEX_DEFAULT_BRANCH)}`;
  }

  function getCodexAuthHeaders() {
    const token = getCodexIntegrationToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  function decodeUtf8Base64(value) {
    const binary = atob(String(value || '').replace(/\s+/g, ''));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  function buildCodexPublishedConfig() {
    const config = getCodexIntegrationConfig();
    const trackedProjects = getCodexTrackedProjects();
    return {
      version: CODEX_FOCUS_POLICY.version,
      schemaVersion: 2,
      source: 'timekeeper',
      enabled: config.enabled,
      updatedAt: new Date().toISOString(),
      matchMode: 'github-parent-folder',
      focusFactor: CODEX_FOCUS_FACTOR,
      focusPolicy: CODEX_FOCUS_POLICY,
      claude: {
        enabled: data.claudeIntegration?.enabled === true,
        inboxPath: CLAUDE_INBOX_PATH,
        focusPolicy: DEFAULT_CLAUDE_POLICY
      },
      antigravity: {
        enabled: data.antigravityIntegration?.enabled === true,
        inboxPath: ANTIGRAVITY_INBOX_PATH,
        focusPolicy: ANTIGRAVITY_FOCUS_POLICY
      },
      trackedProjects,
      mappings: getCodexPublishedMappings(trackedProjects),
      sessionMappings: getCodexPublishedSessionMappings(trackedProjects)
    };
  }

  async function putGitHubJsonFile(pathValue, payload, message, options = {}) {
    const config = getCodexIntegrationConfig();
    const targetConfig = {
      repository: options.repository || config.repository,
      branch: options.branch || config.branch
    };
    const token =
      options.token === undefined
        ? getCodexIntegrationToken()
        : String(options.token || '');
    const apiUrl = getCodexGitHubPathApiUrl(pathValue, targetConfig);
    if (!apiUrl) throw new Error('Enter a GitHub repository as owner/repo.');
    if (!token) {
      throw new Error('Enter a GitHub token with Contents read/write access.');
    }
    const putUrl = apiUrl.replace(/\?.*$/, '');
    const content = encodeUtf8Base64(`${JSON.stringify(payload, null, 2)}\n`);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let sha = null;
      try {
        const existing = await githubJson(apiUrl, {
          headers: { Authorization: `Bearer ${token}` }
        });
        sha = existing && existing.sha ? existing.sha : null;
      } catch (error) {
        if (error.status !== 404) throw error;
      }
      const body = {
        message,
        content,
        branch: targetConfig.branch
      };
      if (sha) body.sha = sha;
      try {
        await githubJson(putUrl, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body)
        });
        return apiUrl;
      } catch (error) {
        if (attempt === 0 && isGitHubShaMismatchError(error)) continue;
        throw error;
      }
    }
    return apiUrl;
  }

  async function publishCodexIntegrationConfig({ quiet = false } = {}) {
    const config = getCodexIntegrationConfig();
    const payload = buildCodexPublishedConfig();
    if (!payload.trackedProjects.length) {
      showToast('Add at least one active TimeKeeper project.');
      return null;
    }
    try {
      const apiUrl = await putGitHubJsonFile(
        config.configPath,
        payload,
        'Update TimeKeeper Codex config [skip ci]'
      );
      codexImportRuntimeStatus = {
        ...codexImportRuntimeStatus,
        checkedAt: new Date().toISOString(),
        error: ''
      };
      updateCodexIntegrationPanel();
      if (!quiet) showToast('AI logging config published.');
      return apiUrl;
    } catch (error) {
      codexImportRuntimeStatus = {
        ...codexImportRuntimeStatus,
        checkedAt: new Date().toISOString(),
        error: error && error.message ? error.message : String(error)
      };
      updateCodexIntegrationPanel();
      if (!quiet) {
        showToast(
          `AI logging config publish failed: ${codexImportRuntimeStatus.error}`
        );
      }
      return null;
    }
  }

  async function editCodexIntegrationSettings() {
    const config = getCodexIntegrationConfig();
    const values = await openFormDialog({
      title: 'Codex Integration',
      fields: [
        {
          name: 'enabled',
          label: 'Codex import',
          type: 'select',
          value: config.enabled ? 'on' : 'off',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'on', label: 'On' }
          ]
        },
        {
          name: 'repository',
          label: 'Repository (owner/repo)',
          value: config.repository || CODEX_DEFAULT_REPOSITORY
        },
        {
          name: 'branch',
          label: 'Branch',
          value: config.branch || CODEX_DEFAULT_BRANCH
        },
        {
          name: 'configPath',
          label: 'Config file path',
          value: config.configPath || CODEX_DEFAULT_CONFIG_PATH
        },
        {
          name: 'inboxPath',
          label: 'Inbox folder path',
          value: config.inboxPath || CODEX_DEFAULT_INBOX_PATH
        },
        {
          name: 'contextSyncEnabled',
          label: 'Private context sync',
          type: 'select',
          value: config.contextSyncEnabled ? 'on' : 'off',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'on', label: 'On' }
          ]
        },
        {
          name: 'contextRepository',
          label: 'Private context repository',
          value: config.contextRepository || CODEX_CONTEXT_DEFAULT_REPOSITORY
        },
        {
          name: 'contextBranch',
          label: 'Private context branch',
          value: config.contextBranch || CODEX_CONTEXT_DEFAULT_BRANCH
        },
        {
          name: 'contextPath',
          label: 'Private context file',
          value: config.contextPath || CODEX_CONTEXT_DEFAULT_PATH
        },
        {
          name: 'token',
          label: 'GitHub token',
          type: 'password',
          value: getCodexIntegrationToken(),
          placeholder: 'Fine-grained token with Contents read/write'
        }
      ],
      submitLabel: 'Save Codex'
    });
    if (!values) return;
    const next = normalizeCodexIntegration({
      ...config,
      enabled: values.enabled === 'on',
      repository: values.repository,
      branch: values.branch,
      configPath: values.configPath,
      inboxPath: values.inboxPath,
      contextSyncEnabled: values.contextSyncEnabled === 'on',
      contextRepository: values.contextRepository,
      contextBranch: values.contextBranch,
      contextPath: values.contextPath
    });
    if (next.enabled && !next.repository.includes('/')) {
      showToast('Codex integration needs a GitHub repository as owner/repo.');
      return;
    }
    if (next.contextSyncEnabled && !next.contextRepository.includes('/')) {
      showToast(
        'Private context sync needs a GitHub repository as owner/repo.'
      );
      return;
    }
    data.codexIntegration = next;
    saveCodexIntegrationToken(values.token);
    saveData();
    updateCodexIntegrationPanel();
    scheduleCodexAutoImport();
    scheduleCodexRemoteContextPublish({ delay: 0, force: true });
    showToast(
      next.enabled ? 'Codex import enabled.' : 'Codex import disabled.'
    );
  }

  async function editAgentInboxSettings(bridge) {
    const config = data[bridge.configKey];
    const values = await openFormDialog({
      title: `${bridge.label} Integration`,
      fields: [
        {
          name: 'enabled',
          label: `${bridge.label} import`,
          type: 'select',
          value: config.enabled ? 'on' : 'off',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'on', label: 'On' }
          ]
        }
      ],
      submitLabel: `Save ${bridge.label}`
    });
    if (!values) return;
    data[bridge.configKey] = bridge.normalize({
      ...config,
      enabled: values.enabled === 'on'
    });
    saveData();
    scheduleAgentInboxImports([bridge]);
    updateCodexIntegrationPanel();
    updateCodexPage();
    showToast(
      values.enabled === 'on'
        ? `${bridge.label} import enabled. Publish the AI logging config.`
        : `${bridge.label} import disabled.`
    );
  }

  function getCodexExistingExternalIds(config = getCodexIntegrationConfig()) {
    const ids = new Set(config.importedCodexRecordIds);
    data.entries.forEach((entry) => {
      if (entry && entry.externalId) ids.add(String(entry.externalId));
    });
    return ids;
  }

  function getCodexImportWindowStart(referenceDate = new Date()) {
    return addLocalDays(
      startOfLocalDay(referenceDate),
      -(CODEX_IMPORT_LOOKBACK_DAYS - 1)
    );
  }

  function isCodexRecordInImportWindow(
    record,
    windowStart = getCodexImportWindowStart()
  ) {
    if (record?.codexBackfill === true) return true;
    const start = new Date(record?.startTime || '');
    return !Number.isNaN(start.getTime()) && start >= windowStart;
  }

  function getActiveCodexProject(projectId) {
    return data.projects.find(
      (project) =>
        String(project.id) === String(projectId) && !isProjectArchived(project)
    );
  }

  function getCodexSupersededRecordIds(record, recordId) {
    if (!Array.isArray(record?.supersedesExternalIds)) return [];
    return [
      ...new Set(
        record.supersedesExternalIds
          .map((id) => String(id || '').trim())
          .filter((id) => id && id !== recordId)
      )
    ];
  }

  function applyCodexEntryReconciliation(retractedIds = [], corrections = []) {
    const config = data.codexIntegration;
    config.codexEntryCorrections = [
      ...new Map(
        normalizeCodexCorrections([
          ...(config.codexEntryCorrections || []),
          ...corrections
        ]).map((correction) => [correction.entryId, correction])
      ).values()
    ];
    const result = reconcileCodexEntries(data.entries, {
      retractedExternalIds: [
        ...(config.retractedCodexRecordIds || []),
        ...retractedIds
      ],
      corrections: config.codexEntryCorrections
    });
    config.retractedCodexRecordIds = result.retractedExternalIds;
    if (result.removed.length) {
      // Store complete removed entries in the same atomic profile write as the
      // correction, including any user fields needed to recover them.
      data.codexReconciliationHistory = [
        ...(Array.isArray(data.codexReconciliationHistory)
          ? data.codexReconciliationHistory
          : []),
        { appliedAt: new Date().toISOString(), removed: result.removed }
      ];
      data.entries = result.entries;
    }
    return result.removed.length;
  }

  async function importCodexInboxPayloads(payloads = []) {
    const config = getCodexIntegrationConfig();
    const importedIds = getCodexExistingExternalIds(config);
    const chatRules = collectChatFocusRules([], config.chatFocusRules);
    const windowStart = getCodexImportWindowStart();
    let imported = 0;
    let skipped = 0;
    let reconciled = 0;
    let updated = 0;
    const nowIso = new Date().toISOString();
    let outdatedActivityRecords = 0;
    const retractedExternalIds = new Set(
      normalizeCodexRecordIds([
        ...config.retractedCodexRecordIds,
        ...payloads.flatMap((payload) => payload?.retractedExternalIds || [])
      ])
    );
    reconciled += applyCodexEntryReconciliation(
      [...retractedExternalIds],
      payloads.flatMap((payload) =>
        normalizeCodexCorrections(payload?.entryCorrections)
      )
    );
    config.retractedCodexRecordIds.forEach((id) =>
      retractedExternalIds.add(id)
    );
    const mappingAuditRows = payloads.flatMap((payload) =>
      Array.isArray(payload?.mappingAudit) ? payload.mappingAudit : []
    );
    if (mappingAuditRows.length) {
      config.mappingAudit = normalizeCodexMappingAudit(mappingAuditRows);
    }
    const sessionMappingAuditRows = payloads.flatMap((payload) =>
      Array.isArray(payload?.sessionMappingAudit)
        ? payload.sessionMappingAudit
        : []
    );
    if (sessionMappingAuditRows.length) {
      config.sessionMappingAudit = normalizeCodexSessionMappingAudit(
        sessionMappingAuditRows
      );
    }
    config.usageLimits =
      payloads
        .map((payload) => normalizeCodexUsageLimits(payload?.usageLimits))
        .filter(Boolean)
        .sort(
          (a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt)
        )[0] || config.usageLimits;
    [...payloads]
      .sort(
        (left, right) =>
          (Date.parse(left?.updatedAt || '') || 0) -
          (Date.parse(right?.updatedAt || '') || 0)
      )
      .forEach((payload) => {
        const records = Array.isArray(payload?.records) ? payload.records : [];
        const retractedIds = Array.isArray(payload?.retractedExternalIds)
          ? [
              ...new Set(
                payload.retractedExternalIds
                  .map((id) => String(id || '').trim())
                  .filter(Boolean)
              )
            ]
          : [];
        reconciled += applyCodexEntryReconciliation(retractedIds);
        retractedIds.forEach((id) => importedIds.add(id));
        records.forEach((record) => {
          const recordId = String(record?.id || '').trim();
          let projectId = String(record?.timekeeperProjectId || '').trim();
          const namedProject = findCodexProjectByName(
            record?.timekeeperProjectName
          );
          if (projectId && !getActiveCodexProject(projectId)) {
            projectId = '';
          }
          if (!projectId && namedProject) projectId = String(namedProject.id);
          const effectiveSeconds = Math.floor(Number(record?.effectiveSeconds));
          const recordFocusFactor = normalizeFocusFactor(
            record?.focusFactor,
            CODEX_FOCUS_FACTOR
          );
          const start = new Date(record?.startTime || '');
          const end = new Date(record?.endTime || '');
          const recordElapsedSeconds =
            record?.wallSeconds === null || record?.wallSeconds === undefined
              ? NaN
              : Math.floor(Number(record.wallSeconds));
          const existingEntry = data.entries.find(
            (entry) =>
              isCodexTimeEntry(entry) &&
              (String(entry?.externalId || '') === recordId ||
                (Number(record.activityPolicyVersion) >= 1 &&
                  Number(entry.codexActivityPolicyVersion) >= 1 &&
                  record.threadId &&
                  entry.codexThreadId === String(record.threadId) &&
                  String(entry.projectId) === projectId &&
                  entry.startTime === record.startTime))
          );
          // The cached ID list is only a hint. A restored or partially imported
          // dataset can retain an ID without retaining its actual entry, so the
          // entry itself is the source of truth for reconciliation.
          const alreadyImported = Boolean(existingEntry);
          if (existingEntry) importedIds.add(recordId);
          if (!acceptsCodexActivityRecord(record)) {
            outdatedActivityRecords += 1;
            skipped += 1;
            return;
          }
          if (
            !recordId ||
            (record.repairOnly && !existingEntry) ||
            retractedExternalIds.has(recordId) ||
            (!existingEntry &&
              !isCodexRecordInImportWindow(record, windowStart)) ||
            !projectId ||
            !getActiveCodexProject(projectId) ||
            !Number.isFinite(effectiveSeconds) ||
            effectiveSeconds <= 0 ||
            Number.isNaN(start.getTime()) ||
            Number.isNaN(end.getTime()) ||
            end <= start
          ) {
            skipped += 1;
            return;
          }
          if (
            existingEntry &&
            ((Number(record.activityPolicyVersion) || 0) <
              (Number(existingEntry.codexActivityPolicyVersion) || 0) ||
              ((Number(record.activityPolicyVersion) || 0) ===
                (Number(existingEntry.codexActivityPolicyVersion) || 0) &&
                ((Number(record.focusPolicyVersion) > 0 &&
                  Number(record.focusPolicyVersion) <
                    (Number(existingEntry.codexSourcePolicyVersion) || 0)) ||
                  Date.parse(existingEntry.codexRecordUpdatedAt || '') >
                    Date.parse(payload.updatedAt || '1970-01-01'))))
          ) {
            skipped += 1;
            return;
          }
          const previousExternalId = String(existingEntry?.externalId || '');
          const supersededIds = normalizeCodexRecordIds([
            ...getCodexSupersededRecordIds(record, recordId),
            ...(existingEntry?.codexSupersedesExternalIds || []),
            ...(previousExternalId && previousExternalId !== recordId
              ? [previousExternalId]
              : [])
          ]).filter((id) => id !== recordId);
          if (existingEntry) existingEntry.externalId = recordId;
          if (supersededIds.length) {
            reconciled += applyCodexEntryReconciliation(supersededIds);
          }
          supersededIds.forEach((id) => importedIds.add(id));
          supersededIds.forEach((id) => retractedExternalIds.add(id));
          const focusPolicyVersion = Number(record?.focusPolicyVersion) || null;
          const codexRepoName = String(
            record?.repoName ||
              record?.codexRepoName ||
              record?.projectKey ||
              ''
          ).trim();
          const codexMetadata = {
            startTime: start.toISOString(),
            endTime: end.toISOString(),
            duration: effectiveSeconds,
            elapsedSeconds:
              Number.isFinite(recordElapsedSeconds) && recordElapsedSeconds >= 0
                ? recordElapsedSeconds
                : Math.floor((end.getTime() - start.getTime()) / 1000),
            focusFactor: recordFocusFactor,
            manualFactor: recordFocusFactor,
            codexFocusPolicyVersion: focusPolicyVersion,
            codexSourcePolicyVersion: focusPolicyVersion,
            codexActivityPolicyVersion:
              Number(record.activityPolicyVersion) || 0,
            codexModelBreakdown: Array.isArray(record?.modelBreakdown)
              ? record.modelBreakdown
              : [],
            codexDelegatedSessionCount:
              Math.max(0, Math.floor(Number(record?.delegatedSessionCount))) ||
              0,
            codexDelegationCredit:
              Number(record?.delegationCredit) >= 0
                ? Number(record.delegationCredit)
                : null,
            codexSupersedesExternalIds: supersededIds,
            codexIsAggregate: Array.isArray(record.supersedesExternalIds),
            ...(record.threadId
              ? { codexThreadId: String(record.threadId) }
              : {}),
            ...(Number.isFinite(Date.parse(payload.updatedAt))
              ? {
                  codexRecordUpdatedAt: new Date(
                    payload.updatedAt
                  ).toISOString()
                }
              : {}),
            ...(codexRepoName ? { codexRepoName } : {})
          };
          // A replay can carry today's title for an older, unrelated interval.
          const valuation = resolveCodexEntryFocus(
            {
              source: 'codex',
              description: existingEntry?.description || record.description,
              codexThreadId: existingEntry?.codexThreadId,
              ...codexMetadata
            },
            CODEX_FOCUS_POLICY,
            chatRules
          );
          if (valuation.patch) Object.assign(codexMetadata, valuation.patch);
          if (
            existingEntry?.codexChatFocusMultiplier &&
            !codexMetadata.codexChatFocusMultiplier
          ) {
            codexMetadata.codexChatFocusMultiplier = 1;
          }
          if (alreadyImported) {
            const existingPolicyVersion =
              Number(existingEntry?.codexFocusPolicyVersion) || 0;
            const codexMetadataChanged =
              existingEntry &&
              Object.entries(codexMetadata).some(
                ([key, value]) =>
                  key !== 'codexRecordUpdatedAt' &&
                  JSON.stringify(existingEntry[key] ?? null) !==
                    JSON.stringify(value ?? null)
              );
            if (
              existingEntry &&
              Number(codexMetadata.codexFocusPolicyVersion) >=
                existingPolicyVersion &&
              codexMetadataChanged
            ) {
              Object.assign(existingEntry, codexMetadata);
              updated += 1;
            } else {
              if (codexMetadata.codexRecordUpdatedAt) {
                existingEntry.codexRecordUpdatedAt =
                  codexMetadata.codexRecordUpdatedAt;
              }
              skipped += 1;
            }
            return;
          }
          data.entries.push({
            id: uuid(),
            projectId,
            description: String(record.description || 'Codex work').trim(),
            startTime: start.toISOString(),
            endTime: end.toISOString(),
            isRunning: false,
            createdAt: nowIso,
            source: 'codex',
            externalId: recordId,
            ...codexMetadata
          });
          importedIds.add(recordId);
          imported += 1;
        });
      });
    reconciled += applyCodexEntryReconciliation([...retractedExternalIds]);
    config.importedCodexRecordIds = [...importedIds].slice(-1000);
    config.lastImportAt = nowIso;
    config.lastImportSummary = {
      imported,
      skipped,
      reconciled,
      updated,
      outdatedActivityRecords
    };
    if (imported > 0 || updated > 0)
      runCodexPolicyMigration({ persist: false });
    codexImportRuntimeStatus = {
      pending: false,
      checkedAt: nowIso,
      error: '',
      warning: outdatedActivityRecords
        ? 'Update the Codex helper: entries from the old activity counter were skipped.'
        : '',
      imported,
      skipped,
      reconciled,
      updated
    };
    if (imported > 0 || reconciled > 0 || updated > 0) {
      await saveData({ wait: true });
      refreshAllViews();
    } else {
      await persistProfileData();
      updateDashboard();
      updateCodexIntegrationPanel();
      updateCodexPage();
    }
    return { imported, skipped, reconciled, updated };
  }

  async function fetchCodexInboxPayloads(
    inboxPath = getCodexIntegrationConfig().inboxPath
  ) {
    const config = getCodexIntegrationConfig();
    const directoryUrl = getCodexGitHubPathApiUrl(inboxPath, config);
    if (!directoryUrl)
      throw new Error('Enter a GitHub repository as owner/repo.');
    const directoryPayload = await githubJson(directoryUrl, {
      headers: getCodexAuthHeaders()
    }).catch((error) => {
      if (error.status === 404) return [];
      throw error;
    });
    const items = Array.isArray(directoryPayload) ? directoryPayload : [];
    const jsonItems = items.filter(
      (item) =>
        item &&
        item.type === 'file' &&
        String(item.name || '')
          .toLowerCase()
          .endsWith('.json')
    );
    const payloads = [];
    const errors = [];
    await Promise.all(
      jsonItems.map(async (item) => {
        try {
          // Keep large inbox reads on the GitHub API host. Some mobile networks
          // block raw.githubusercontent.com even though the API endpoint works.
          const itemUrl = item.url || item.download_url;
          const itemPayload = await githubJson(itemUrl, {
            headers: {
              ...getCodexAuthHeaders(),
              Accept: 'application/vnd.github.raw+json'
            }
          });
          const payload = Array.isArray(itemPayload?.records)
            ? itemPayload
            : JSON.parse(decodeUtf8Base64(itemPayload?.content));
          if (
            !payload ||
            typeof payload !== 'object' ||
            Array.isArray(payload) ||
            !Array.isArray(payload.records)
          ) {
            throw new Error('Inbox file did not contain a records array.');
          }
          payloads.push(payload);
        } catch (error) {
          const name = String(item.name || 'inbox file');
          const message =
            error && error.message ? error.message : String(error);
          errors.push(`${name}: ${message}`);
        }
      })
    );
    if (!payloads.length && errors.length) {
      throw new Error(errors[0]);
    }
    return { payloads, errors };
  }

  async function importCodexUsage({ quiet = false } = {}) {
    const config = getCodexIntegrationConfig();
    if (!config.enabled) {
      updateCodexIntegrationPanel();
      updateCodexPage();
      return { imported: 0, skipped: 0, reconciled: 0, updated: 0 };
    }
    if (codexImportPromise) return codexImportPromise;
    codexImportRuntimeStatus = {
      ...codexImportRuntimeStatus,
      pending: true,
      checkedAt: new Date().toISOString(),
      error: '',
      warning: ''
    };
    updateCodexIntegrationPanel();
    updateCodexPage();
    codexImportPromise = fetchCodexInboxPayloads()
      .then(async ({ payloads, errors }) => {
        const result = await importCodexInboxPayloads(payloads);
        if (errors.length) {
          codexImportRuntimeStatus.warning = `Skipped ${errors.length} inbox file${errors.length === 1 ? '' : 's'}: ${errors.join('; ')}`;
        }
        if (
          !quiet &&
          (result.imported > 0 || result.reconciled > 0 || result.updated > 0)
        ) {
          showToast(
            `Codex import: ${result.imported} new, ${result.updated} recalibrated, ${result.reconciled} reconciled.`
          );
          if (errors.length) {
            showToast(codexImportRuntimeStatus.warning);
          }
        } else if (!quiet) {
          showToast('No new Codex entries.');
          if (errors.length) {
            showToast(codexImportRuntimeStatus.warning);
          }
        }
        return result;
      })
      .catch((error) => {
        codexImportRuntimeStatus = {
          ...codexImportRuntimeStatus,
          pending: false,
          checkedAt: new Date().toISOString(),
          error: error && error.message ? error.message : String(error)
        };
        updateCodexIntegrationPanel();
        if (!quiet)
          showToast(`Codex import failed: ${codexImportRuntimeStatus.error}`);
        return { imported: 0, skipped: 0, reconciled: 0, updated: 0 };
      })
      .finally(() => {
        codexImportPromise = null;
        updateCodexIntegrationPanel();
        updateCodexPage();
      });
    return codexImportPromise;
  }

  function scheduleCodexAutoImport() {
    if (codexImportTimer) {
      clearInterval(codexImportTimer);
      codexImportTimer = null;
    }
    const config = getCodexIntegrationConfig();
    if (!config.enabled) {
      updateCodexIntegrationPanel();
      return;
    }
    importCodexUsage({ quiet: true });
    codexImportTimer = setInterval(() => {
      importCodexUsage({ quiet: true });
    }, CODEX_IMPORT_INTERVAL_MS);
    updateCodexIntegrationPanel();
  }

  async function applyAgentInboxPayloads(bridge, config, payloads) {
    const now = new Date();
    const activeProjectIds = new Set(
      getCodexTrackedProjects().map((project) => project.projectId)
    );
    const result = bridge.importRecords({
      entries: data.entries,
      payloads,
      retractedExternalIds: config.retractedRecordIds,
      minimumPolicyVersion: bridge.focusPolicy.version,
      activeProjectIds,
      windowStart: getRollingWindowBounds(now).start,
      now,
      createId: uuid
    });
    data.entries = result.entries;
    config.retractedRecordIds = result.retractedExternalIds;
    if (result.removed.length) {
      const historyKey = bridge.source + 'ReconciliationHistory';
      data[historyKey] = [
        ...(Array.isArray(data[historyKey]) ? data[historyKey] : []),
        { appliedAt: now.toISOString(), removed: result.removed }
      ];
    }
    config.lastImportAt = now.toISOString();
    config.lastImportSummary = {
      imported: result.imported,
      updated: result.updated,
      reconciled: result.reconciled,
      unchanged: result.unchanged,
      skipped: result.skipped
    };
    if (result.imported || result.updated || result.reconciled) {
      await saveData({ wait: true });
      refreshAllViews();
    } else {
      await persistProfileData();
    }
    return result;
  }

  async function importAgentInbox(bridge, { quiet = false } = {}) {
    const profile = data;
    const config = profile[bridge.configKey];
    if (!config?.enabled) return;
    if (bridge.promise) return bridge.promise;
    const { repository, branch } = getCodexIntegrationConfig();
    const isCurrentTarget = () =>
      data === profile &&
      data[bridge.configKey]?.enabled &&
      data.codexIntegration.repository === repository &&
      data.codexIntegration.branch === branch;
    bridge.error = '';
    bridge.promise = fetchCodexInboxPayloads(config.inboxPath)
      .then(async ({ payloads, errors }) => {
        if (!isCurrentTarget()) return;
        const result = await applyAgentInboxPayloads(
          bridge,
          data[bridge.configKey],
          payloads
        );
        if (!quiet) {
          const summary = [
            result.imported && `${result.imported} new`,
            result.updated && `${result.updated} updated`,
            result.reconciled && `${result.reconciled} reconciled`,
            result.unchanged && `${result.unchanged} already imported`,
            result.skipped && `${result.skipped} excluded`
          ]
            .filter(Boolean)
            .join(', ');
          showToast(
            `${bridge.label} import: ${summary || 'no records found'}.`
          );
          if (errors.length)
            showToast(
              `Skipped ${errors.length} ${bridge.label} inbox file(s).`
            );
        }
        return result;
      })
      .catch((error) => {
        if (!isCurrentTarget()) return;
        bridge.error = error?.message || String(error);
        if (!quiet) showToast(`${bridge.label} import failed: ${bridge.error}`);
      })
      .finally(() => {
        bridge.promise = null;
        updateCodexIntegrationPanel();
        updateCodexPage();
      });
    updateAgentInboxPanels();
    return bridge.promise;
  }

  function scheduleAgentInboxImports(bridges = agentInboxBridges) {
    for (const bridge of bridges) {
      clearInterval(bridge.timer);
      bridge.timer = null;
      if (!data[bridge.configKey]?.enabled) continue;
      importAgentInbox(bridge, { quiet: true });
      bridge.timer = setInterval(
        () => importAgentInbox(bridge, { quiet: true }),
        CODEX_IMPORT_INTERVAL_MS
      );
    }
    updateAgentInboxPanels();
  }

  function updateAgentInboxPanels() {
    for (const bridge of agentInboxBridges) {
      const { source, label, promise, error } = bridge;
      const config = data[bridge.configKey] ?? bridge.normalize();
      const status = document.getElementById(source + 'IntegrationStatus');
      const importBtn = document.getElementById(source + 'ImportNowBtn');
      if (importBtn) importBtn.disabled = !config.enabled || Boolean(promise);
      if (!status) continue;
      status.textContent = !config.enabled
        ? `${label} import is OFF.`
        : promise
          ? `${label} import is checking GitHub...`
          : error
            ? `${label} import error: ${error}`
            : config.lastImportAt
              ? `${label} import ON - last checked ${formatRelativeTime(config.lastImportAt)}.`
              : `${label} import ON - waiting for desktop inbox data.`;
    }
  }

  function updateCodexIntegrationPanel() {
    updateAgentInboxPanels();
    const status = document.getElementById('codexIntegrationStatus');
    const summary = document.getElementById('codexIntegrationSummary');
    const publishBtn = document.getElementById('codexPublishConfigBtn');
    const importBtn = document.getElementById('codexImportNowBtn');
    const config = getCodexIntegrationConfig();
    if (publishBtn)
      publishBtn.disabled =
        !config.enabled &&
        !hasEnabledAgentInbox() &&
        !getCodexIntegrationToken();
    if (importBtn)
      importBtn.disabled = !config.enabled || codexImportRuntimeStatus.pending;
    if (status) {
      if (!config.enabled) {
        status.textContent = 'Codex import is OFF.';
      } else if (codexImportRuntimeStatus.pending) {
        status.textContent = 'Codex import is checking GitHub...';
      } else if (codexImportRuntimeStatus.error) {
        status.textContent = `Codex import error: ${codexImportRuntimeStatus.error}`;
      } else if (codexImportRuntimeStatus.warning) {
        status.textContent = `Codex import warning: ${codexImportRuntimeStatus.warning}`;
      } else if (config.lastImportAt) {
        status.textContent = `Codex import ON - last checked ${formatRelativeTime(config.lastImportAt)}.`;
      } else {
        status.textContent =
          'Codex import ON - waiting for desktop inbox data.';
      }
    }
    if (!summary) return;
    summary.innerHTML = '';
    const trackedProjects = getCodexTrackedProjects();
    if (!trackedProjects.length) {
      const pill = document.createElement('span');
      pill.className = 'health-pill warn';
      pill.textContent = 'No active TimeKeeper projects';
      summary.appendChild(pill);
    }
    trackedProjects.slice(0, 6).forEach((project) => {
      const pill = document.createElement('span');
      pill.className = 'health-pill';
      pill.textContent = `GitHub/${project.name}/...`;
      summary.appendChild(pill);
    });
    if (trackedProjects.length > 6) {
      const pill = document.createElement('span');
      pill.className = 'health-pill';
      pill.textContent = `+${trackedProjects.length - 6} more projects`;
      summary.appendChild(pill);
    }
    if (config.lastImportSummary) {
      const pill = document.createElement('span');
      pill.className = 'health-pill';
      pill.textContent = `Last import: ${config.lastImportSummary.imported || 0} new, ${config.lastImportSummary.updated || 0} recalibrated, ${config.lastImportSummary.skipped || 0} skipped`;
      summary.appendChild(pill);
    }
    if (config.codexPolicyMigration) {
      const migration = config.codexPolicyMigration;
      const pill = document.createElement('span');
      pill.className = `health-pill${migration.unable > 0 ? ' warn' : ''}`;
      pill.textContent = `Policy v${migration.version || 6}: ${migration.updated || 0} historical entries updated, ${migration.unable || 0} unable to revalue`;
      summary.appendChild(pill);
    }
  }

  function getFocusBlockedWebsites() {
    data.focusBlockerSites = normalizeFocusBlockedSites(
      data.focusBlockerSites,
      DEFAULT_FOCUS_BLOCKED_WEBSITES
    );
    return data.focusBlockerSites;
  }

  async function editFocusBlockedWebsites() {
    const currentSites = getFocusBlockedWebsites();
    const values = await openFormDialog({
      title: 'Blocked Websites',
      fields: [
        {
          name: 'blockedSites',
          label: 'Domains or URLs, one per line or comma-separated',
          type: 'textarea',
          rows: 9,
          value: currentSites.join('\n'),
          required: true
        }
      ],
      submitLabel: 'Save Sites'
    });
    if (!values) return;
    const normalized = normalizeFocusBlockedSites(values.blockedSites, []);
    if (!normalized.length) {
      showToast('Add at least one valid domain.');
      return;
    }
    data.focusBlockerSites = normalized;
    saveData();
    const paidFocus = getPaidFocusTotal();
    if (paidFocus > FOCUS_BLOCK_THRESHOLD) {
      focusBlockerActive = true;
      focusBlockerLastStartAt = Date.now();
      triggerFocusStart(paidFocus);
      publishFocusBridgeState(paidFocus, { force: true });
      queueFocusBlockerStatusCheck();
    }
    updateFocusStatusPanel(paidFocus);
    updateAppHealthPanel();
    showToast(`Blocked sites updated (${normalized.length}).`);
  }

  function buildFocusWebhookUrl(rawUrl, payload) {
    if (!payload) return rawUrl;
    try {
      const url = new URL(rawUrl, window.location.href);
      url.searchParams.set('action', payload.action);
      url.searchParams.set(
        'paidFocus',
        String(Math.round(payload.paidFocus * 100))
      );
      url.searchParams.set(
        'threshold',
        String(Math.round(FOCUS_BLOCK_THRESHOLD * 100))
      );
      url.searchParams.set('blockedSites', getFocusBlockedWebsites().join(','));
      url.searchParams.set('replaceDefaultSites', '1');
      return url.toString();
    } catch (err) {
      return rawUrl;
    }
  }

  function triggerImageWebhookGet(url) {
    try {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      focusWebhookImages.add(img);
      img.src = url;
      setTimeout(() => {
        img.src = '';
        focusWebhookImages.delete(img);
      }, 5000);
    } catch (err) {
      // Hidden GET is best-effort; fetch/sendBeacon may already have worked.
    }
  }

  // Send a ping to each URL in the list. Uses navigator.sendBeacon where
  // available to avoid blocking the page; falls back to fetch otherwise.
  function triggerWebhooks(urls, payload = null) {
    urls.forEach((u) => {
      const url = buildFocusWebhookUrl(u, payload);
      try {
        fetch(url, { method: 'GET', mode: 'no-cors', keepalive: true }).catch(
          () => {
            if (navigator.sendBeacon) navigator.sendBeacon(url);
            triggerImageWebhookGet(url);
          }
        );
      } catch (err) {
        if (navigator.sendBeacon) navigator.sendBeacon(url);
        triggerImageWebhookGet(url);
      }
    });
  }

  // Convenience wrappers to trigger start/stop webhooks.
  function triggerFocusStart(paidFocus) {
    triggerWebhooks(START_WEBHOOKS, { action: 'start', paidFocus });
  }
  function triggerFocusStop(paidFocus) {
    triggerWebhooks(STOP_WEBHOOKS, { action: 'stop', paidFocus });
  }

  // Track whether the focus blocker (external MacroDroid/Windows scripts) is currently active.
  // The blocker should only be enabled when the sum of all running timer factors exceeds 0.5.
  let focusBlockerActive = null;
  let focusBlockerLastStartAt = 0;
  let focusBlockerStatusRequest = null;
  let focusBlockerDesktopStatus = {
    checkedAt: null,
    reachable: null,
    active: null,
    blockedSites: [],
    error: ''
  };
  function updateFocusStatusPanel(paidFocus = getPaidFocusTotal()) {
    const focusStatus = document.getElementById('runningFocusStatus');
    if (!focusStatus) return;
    focusStatus.innerHTML = '';
    const desiredActive = paidFocus > FOCUS_BLOCK_THRESHOLD;
    const desiredLabel = desiredActive
      ? focusBlockerActive === false
        ? 'start pending'
        : 'start requested'
      : 'off';
    const helperLabel =
      focusBlockerDesktopStatus.reachable === null
        ? 'not checked'
        : focusBlockerDesktopStatus.reachable
          ? focusBlockerDesktopStatus.active
            ? `active (${focusBlockerDesktopStatus.blockedSites.length} sites)`
            : 'reachable, not blocking'
          : 'not reachable';
    const details = document.createElement('details');
    details.className = 'focus-status-details';
    const summary = document.createElement('summary');
    summary.className = 'focus-status-summary';
    const title = document.createElement('span');
    title.className = 'focus-status-title';
    title.textContent = `Desktop blocker: ${helperLabel}`;
    const meta = document.createElement('span');
    meta.className = desiredActive ? 'status-warning' : 'status-muted';
    meta.textContent = `Paid focus: ${formatFocusPercent(paidFocus)} - request: ${desiredLabel}`;
    summary.appendChild(title);
    summary.appendChild(meta);
    details.appendChild(summary);
    const body = document.createElement('div');
    body.className = 'focus-status-body';
    const configuredSites = getFocusBlockedWebsites();
    const sitesSummary = document.createElement('span');
    sitesSummary.className = 'status-muted';
    sitesSummary.textContent = `Configured blocked sites: ${configuredSites.length}`;
    sitesSummary.title = configuredSites.join(', ');
    body.appendChild(sitesSummary);
    const bridgeConfig = getFocusBridgeConfig();
    const bridgeSummary = document.createElement('span');
    bridgeSummary.className = focusBridgeStatus.error
      ? 'status-warning'
      : 'status-muted';
    const bridgeLabel = !bridgeConfig.enabled
      ? 'off'
      : focusBridgeStatus.pending
        ? 'publishing'
        : focusBridgeStatus.error
          ? `error: ${focusBridgeStatus.error}`
          : focusBridgeStatus.publishedAt
            ? `published ${formatRelativeTime(focusBridgeStatus.publishedAt)}`
            : 'enabled';
    bridgeSummary.textContent = `Focus bridge: ${bridgeLabel}`;
    bridgeSummary.title =
      focusBridgeStatus.apiUrl || getFocusBridgeApiUrl(bridgeConfig) || '';
    body.appendChild(bridgeSummary);
    if (focusBlockerDesktopStatus.error) {
      const error = document.createElement('span');
      error.className = 'status-warning';
      error.textContent = focusBlockerDesktopStatus.error;
      body.appendChild(error);
    }
    const actions = document.createElement('div');
    actions.className = 'focus-status-actions';
    const checkButton = document.createElement('button');
    checkButton.type = 'button';
    checkButton.className = 'btn secondary';
    checkButton.textContent = 'Check Desktop Blocker';
    checkButton.addEventListener('click', () => {
      checkFocusBlockerStatus({ quiet: false });
    });
    actions.appendChild(checkButton);
    const editSitesButton = document.createElement('button');
    editSitesButton.type = 'button';
    editSitesButton.className = 'btn secondary';
    editSitesButton.textContent = 'Edit Blocked Sites';
    editSitesButton.addEventListener('click', () => {
      editFocusBlockedWebsites();
    });
    actions.appendChild(editSitesButton);
    const bridgeButton = document.createElement('button');
    bridgeButton.type = 'button';
    bridgeButton.className = 'btn secondary';
    bridgeButton.textContent = 'Focus Bridge';
    bridgeButton.title =
      'Publish focus state to GitHub so the Windows helper can poll it from this desktop.';
    bridgeButton.addEventListener('click', () => {
      editFocusBridgeSettings();
    });
    actions.appendChild(bridgeButton);
    const publishBridgeButton = document.createElement('button');
    publishBridgeButton.type = 'button';
    publishBridgeButton.className = 'btn secondary';
    publishBridgeButton.textContent = 'Publish Bridge';
    publishBridgeButton.disabled =
      !bridgeConfig.enabled || focusBridgeStatus.pending;
    publishBridgeButton.addEventListener('click', () => {
      publishFocusBridgeState(getPaidFocusTotal(), { force: true });
    });
    actions.appendChild(publishBridgeButton);
    const selfTestButton = document.createElement('button');
    selfTestButton.type = 'button';
    selfTestButton.className = 'btn secondary';
    selfTestButton.textContent = 'Self-Test Blocker';
    selfTestButton.title =
      'Temporarily writes and removes a harmless managed hosts-file block to verify desktop permissions.';
    selfTestButton.addEventListener('click', () => {
      runDesktopBlockerSelfTest({ quiet: false });
    });
    actions.appendChild(selfTestButton);
    const testButton = document.createElement('button');
    testButton.type = 'button';
    testButton.className = 'btn secondary';
    testButton.textContent = 'Test Blocker';
    testButton.disabled = !desiredActive;
    testButton.title = desiredActive
      ? 'Send a focus start request, then verify the desktop helper status.'
      : 'Start paid focus above 50% to test desktop blocking.';
    testButton.addEventListener('click', () => {
      const currentPaidFocus = getPaidFocusTotal();
      if (currentPaidFocus <= FOCUS_BLOCK_THRESHOLD) {
        showToast('Start paid focus above 50% before testing the blocker.');
        return;
      }
      triggerFocusStart(currentPaidFocus);
      publishFocusBridgeState(currentPaidFocus, { force: true });
      window.setTimeout(() => {
        checkFocusBlockerStatus({ quiet: false });
      }, 800);
    });
    actions.appendChild(testButton);
    body.appendChild(actions);
    details.appendChild(body);
    focusStatus.appendChild(details);
  }

  async function checkFocusBlockerStatus({ quiet = true } = {}) {
    if (focusBlockerStatusRequest) return focusBlockerStatusRequest;
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), FOCUS_STATUS_TIMEOUT_MS)
      : null;
    focusBlockerDesktopStatus = {
      ...focusBlockerDesktopStatus,
      error: '',
      pending: true
    };
    updateFocusStatusPanel();
    focusBlockerStatusRequest = fetch(FOCUS_STATUS_URL, {
      method: 'GET',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Desktop helper returned ${response.status}.`);
        }
        const payload = await response.json();
        focusBlockerDesktopStatus = {
          checkedAt: new Date().toISOString(),
          reachable: true,
          active: payload && payload.active === true,
          blockedSites: Array.isArray(payload?.blockedSites)
            ? payload.blockedSites
            : [],
          error: ''
        };
        if (!quiet) {
          showToast(
            focusBlockerDesktopStatus.active
              ? 'Desktop blocker is active.'
              : 'Desktop helper is reachable but not currently blocking.'
          );
        }
        return focusBlockerDesktopStatus;
      })
      .catch(() => {
        focusBlockerDesktopStatus = {
          checkedAt: new Date().toISOString(),
          reachable: false,
          active: false,
          blockedSites: [],
          error:
            'Desktop helper not reachable. Start the focus blocker scheduled task or run npm run focus:blocker as Administrator.'
        };
        if (!quiet) {
          showToast(focusBlockerDesktopStatus.error);
        }
        return focusBlockerDesktopStatus;
      })
      .finally(() => {
        if (timeoutId) window.clearTimeout(timeoutId);
        focusBlockerStatusRequest = null;
        updateFocusStatusPanel();
        updateAppHealthPanel();
      });
    return focusBlockerStatusRequest;
  }

  async function runDesktopBlockerSelfTest({ quiet = false } = {}) {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), FOCUS_STATUS_TIMEOUT_MS)
      : null;
    try {
      const response = await fetch(FOCUS_SELF_TEST_URL, {
        method: 'GET',
        cache: 'no-store',
        signal: controller ? controller.signal : undefined
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.ok === false) {
        throw new Error(
          payload?.error || `Desktop helper returned ${response.status}.`
        );
      }
      focusBlockerDesktopStatus = {
        checkedAt: new Date().toISOString(),
        reachable: true,
        active: payload.restoredActive === true,
        blockedSites: Array.isArray(payload.restoredBlockedSites)
          ? payload.restoredBlockedSites
          : [],
        error: ''
      };
      if (!quiet) {
        showToast('Desktop blocker self-test passed.');
      }
      updateFocusStatusPanel();
      updateAppHealthPanel();
      return payload;
    } catch (error) {
      focusBlockerDesktopStatus = {
        checkedAt: new Date().toISOString(),
        reachable: false,
        active: false,
        blockedSites: [],
        error:
          error && error.message
            ? error.message
            : 'Desktop blocker self-test failed.'
      };
      if (!quiet) {
        showToast(
          `Desktop blocker self-test failed: ${focusBlockerDesktopStatus.error}`
        );
      }
      updateFocusStatusPanel();
      updateAppHealthPanel();
      return null;
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId);
    }
  }

  function makeHealthBadge(label, tone = 'amber') {
    const badge = document.createElement('span');
    badge.className = `status-badge ${tone}`;
    badge.textContent = label;
    return badge;
  }

  function getStoredDataSizeLabel() {
    const bytes = profileSession.savedBytes;
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return bytes + ' B';
  }

  function getAppHealthItems() {
    const localAudit = getLocalDataAudit();
    const localDataHasRepairableIssues = localAudit.repairableCount > 0;
    const localDataNeedsReview =
      !localDataHasRepairableIssues && localAudit.staleRunningEntries > 0;
    const localDataStatus = localDataHasRepairableIssues
      ? 'Issues'
      : localDataNeedsReview
        ? 'Review'
        : 'Saved';
    const localDataTone = localDataHasRepairableIssues
      ? 'red'
      : localDataNeedsReview
        ? 'amber'
        : 'green';
    const localDataDetail =
      `${data.projects.length} projects, ${data.entries.length} entries, revision ${Number(data.backupRevision) || 0}, ${getStoredDataSizeLabel()}.` +
      (localAudit.totalIssues ? ` ${localAudit.issueParts.join('; ')}.` : '');
    const localDataActions = [];
    if (localDataHasRepairableIssues) {
      localDataActions.push({
        label: 'Repair Data',
        onClick: () => repairLocalData()
      });
    }
    if (localAudit.staleRunningEntries > 0) {
      localDataActions.push({
        label: 'Review Timers',
        onClick: () => activateSection('timer')
      });
    }
    const backupName = backupDirHandle
      ? backupDirHandle.name || data.backupDirName || ''
      : data.backupDirName || '';
    const updatedAt = data.updatedAt ? new Date(data.updatedAt) : null;
    const backupAt = data.lastBackupAt ? new Date(data.lastBackupAt) : null;
    const verifiedAt = data.lastBackupVerifiedAt
      ? new Date(data.lastBackupVerifiedAt)
      : null;
    const hasVerifiedBackup = verifiedAt && !Number.isNaN(verifiedAt.getTime());
    const backupIsStale =
      needsBackup ||
      (updatedAt &&
        !Number.isNaN(updatedAt.getTime()) &&
        (!backupAt ||
          Number.isNaN(backupAt.getTime()) ||
          updatedAt.getTime() > backupAt.getTime()));
    const folderAccessSupported = !!window.showDirectoryPicker;
    let backupLabel = 'Off';
    let backupTone = 'amber';
    let backupDetail = 'Choose a cloud-synced folder for automatic backups.';
    if (backupConflict) {
      backupLabel = 'Conflict';
      backupTone = 'red';
      backupDetail = formatBackupConflictWarning(backupConflict);
    } else if (!folderAccessSupported) {
      backupLabel = 'Manual';
      backupDetail = 'Folder auto-sync is unavailable in this browser.';
    } else if (autoSyncEnabled && backupDirHandle) {
      if (backupPermissionState === 'granted') {
        backupLabel = backupIsStale ? 'Pending' : 'Synced';
        backupTone = backupIsStale ? 'amber' : 'green';
        backupDetail = data.lastBackupAt
          ? `Last backup ${formatRelativeTime(data.lastBackupAt)}${backupName ? ` to ${backupName}` : ''}.`
          : 'Backup is enabled; first write is pending.';
        if (hasVerifiedBackup) {
          backupDetail += ` Verified ${formatRelativeTime(data.lastBackupVerifiedAt)}.`;
        }
      } else {
        backupLabel = 'Needs access';
        backupTone = 'red';
        backupDetail = backupName
          ? `Re-authorize ${backupName} to resume backups.`
          : 'Re-authorize the backup folder to resume backups.';
      }
    } else if (backupDirHandle && backupPermissionState === 'granted') {
      backupLabel = 'Ready';
      backupTone = 'amber';
      backupDetail = backupName
        ? `${backupName} is selected, but auto-sync is off.`
        : 'A backup folder is selected, but auto-sync is off.';
    } else if (autoSyncEnabled) {
      backupLabel = 'Broken';
      backupTone = 'red';
      backupDetail = 'Auto-sync is on, but no writable backup folder is ready.';
    }

    const snapshotLabel = data.lastBackupSnapshotAt ? 'Current' : 'Missing';
    const snapshotTone = data.lastBackupSnapshotAt ? 'green' : 'amber';
    const snapshotDetail = data.lastBackupSnapshotAt
      ? `Latest snapshot ${formatRelativeTime(data.lastBackupSnapshotAt)}.`
      : 'No timestamped snapshot has been written yet.';

    const cachedPayload = getCachedStravaFeedPayload();
    const stravaCount = cachedStravaActivities.length;
    const stravaUpdated =
      cachedPayload && cachedPayload.updated_utc
        ? formatRelativeTime(cachedPayload.updated_utc)
        : '';
    const stravaError =
      cachedPayload && typeof cachedPayload.error === 'string'
        ? cachedPayload.error.trim()
        : '';
    const stravaLabel =
      stravaCount > 0 ? (stravaError ? 'Stale' : 'Loaded') : 'Empty';
    const stravaTone =
      stravaCount > 0 ? (stravaError ? 'amber' : 'green') : 'red';
    const stravaDetail =
      stravaCount > 0
        ? `${stravaCount} activities${stravaUpdated ? `, updated ${stravaUpdated}` : ''}${stravaError ? `; latest refresh failed: ${stravaError}` : ''}.`
        : 'Import a Strava export or publish assets/strava.json.';

    const paidFocus = getPaidFocusTotal();
    const desiredFocusBlock = paidFocus > FOCUS_BLOCK_THRESHOLD;
    const helperChecked = !!focusBlockerDesktopStatus.checkedAt;
    let blockerLabel = 'Idle';
    let blockerTone = 'green';
    let blockerDetail = `Paid focus ${formatFocusPercent(paidFocus)}.`;
    if (desiredFocusBlock) {
      if (
        focusBlockerDesktopStatus.reachable &&
        focusBlockerDesktopStatus.active
      ) {
        blockerLabel = 'Active';
        blockerTone = 'green';
        blockerDetail = `Blocking ${focusBlockerDesktopStatus.blockedSites.length} sites at ${formatFocusPercent(paidFocus)} paid focus.`;
      } else if (focusBlockerDesktopStatus.reachable === false) {
        blockerLabel = 'Offline';
        blockerTone = 'red';
        blockerDetail = focusBlockerDesktopStatus.error;
      } else if (
        focusBlockerDesktopStatus.reachable &&
        !focusBlockerDesktopStatus.active
      ) {
        blockerLabel = 'Not blocking';
        blockerTone = 'red';
        blockerDetail = `Helper is reachable but not active at ${formatFocusPercent(paidFocus)} paid focus.`;
      } else {
        blockerLabel = 'Check';
        blockerTone = 'amber';
        blockerDetail = `Paid focus ${formatFocusPercent(paidFocus)} should activate the desktop blocker.`;
      }
    } else if (focusBlockerDesktopStatus.active) {
      blockerLabel = 'Unexpected';
      blockerTone = 'red';
      blockerDetail = `Desktop helper still reports active while paid focus is ${formatFocusPercent(paidFocus)}.`;
    } else if (helperChecked) {
      blockerDetail = focusBlockerDesktopStatus.reachable
        ? `Helper checked ${formatRelativeTime(focusBlockerDesktopStatus.checkedAt)}.`
        : focusBlockerDesktopStatus.error;
      blockerTone = focusBlockerDesktopStatus.reachable ? 'green' : 'amber';
    }

    const bridgeConfig = getFocusBridgeConfig();
    let bridgeLabel = 'Off';
    let bridgeTone = 'amber';
    let bridgeDetail =
      'Enable the GitHub focus bridge when Android/GitHub Pages should control this desktop.';
    if (bridgeConfig.enabled) {
      bridgeLabel = 'Ready';
      bridgeDetail =
        focusBridgeStatus.apiUrl || getFocusBridgeApiUrl(bridgeConfig);
      if (focusBridgeStatus.pending) {
        bridgeLabel = 'Publishing';
        bridgeTone = 'amber';
      } else if (focusBridgeStatus.error) {
        bridgeLabel = 'Error';
        bridgeTone = 'red';
        bridgeDetail = focusBridgeStatus.error;
      } else if (focusBridgeStatus.publishedAt) {
        bridgeLabel = 'Published';
        bridgeTone = 'green';
        bridgeDetail = `Last published ${formatRelativeTime(focusBridgeStatus.publishedAt)}. Desktop helper should poll ${focusBridgeStatus.apiUrl || getFocusBridgeApiUrl(bridgeConfig)}.`;
      }
    }

    let offlineLabel = 'Pending';
    let offlineTone = 'amber';
    let offlineDetail = 'Offline app cache is not ready yet.';
    if (offlineShellStatus === 'active') {
      offlineLabel = 'Ready';
      offlineTone = 'green';
      offlineDetail =
        'Installed app shell is controlled by the service worker.';
    } else if (offlineShellStatus === 'ready-after-reload') {
      offlineLabel = 'Ready';
      offlineTone = 'amber';
      offlineDetail =
        'Offline cache is installed and will control the next reload.';
    } else if (offlineShellStatus === 'unsupported') {
      offlineLabel = 'Unavailable';
      offlineDetail =
        'Open the app over HTTP(S) in a service-worker capable browser.';
    } else if (offlineShellStatus === 'failed') {
      offlineLabel = 'Failed';
      offlineTone = 'red';
      offlineDetail =
        offlineShellError || 'Service worker registration failed.';
    } else if (offlineShellStatus === 'registering') {
      offlineLabel = 'Installing';
      offlineDetail = 'Offline app cache registration is in progress.';
    }

    return [
      {
        label: 'Local Data',
        status: localDataStatus,
        tone: localDataTone,
        detail: localDataDetail,
        actions: localDataActions
      },
      {
        label: 'Backup Sync',
        status: backupLabel,
        tone: backupTone,
        detail: backupDetail,
        actions: [
          {
            label: 'Verify',
            onClick: () => verifyBackupRoundTrip()
          }
        ]
      },
      {
        label: 'Snapshots',
        status: snapshotLabel,
        tone: snapshotTone,
        detail: snapshotDetail
      },
      {
        label: 'Strava Feed',
        status: stravaLabel,
        tone: stravaTone,
        detail: stravaDetail
      },
      {
        label: 'Desktop Blocker',
        status: blockerLabel,
        tone: blockerTone,
        detail: blockerDetail,
        actions: [
          {
            label: 'Check Blocker',
            onClick: () => checkFocusBlockerStatus({ quiet: false })
          },
          {
            label: 'Self-Test',
            onClick: () => runDesktopBlockerSelfTest({ quiet: false })
          }
        ]
      },
      {
        label: 'Focus Bridge',
        status: bridgeLabel,
        tone: bridgeTone,
        detail: bridgeDetail,
        actions: [
          {
            label: 'Configure',
            onClick: () => editFocusBridgeSettings()
          },
          {
            label: 'Publish',
            onClick: () =>
              publishFocusBridgeState(getPaidFocusTotal(), { force: true })
          }
        ]
      },
      {
        label: 'Offline App',
        status: offlineLabel,
        tone: offlineTone,
        detail: offlineDetail
      }
    ];
  }

  function updateAppHealthPanel() {
    if (appHealthRefreshQueued) return;
    appHealthRefreshQueued = true;
    const render = () => {
      appHealthRefreshQueued = false;
      renderAppHealthPanel();
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(render, { timeout: 1000 });
    } else {
      requestAnimationFrame(() => window.setTimeout(render, 0));
    }
  }

  function renderAppHealthPanel() {
    const panel = document.getElementById('appHealthPanel');
    if (!panel) return;
    panel.innerHTML = '';
    const items = getAppHealthItems();
    const needsAttention = items.filter((item) => item.tone !== 'green');
    const details = document.createElement('details');
    details.className = 'app-health-details';
    const summary = document.createElement('summary');
    summary.className = 'app-health-summary';
    const heading = document.createElement('span');
    heading.className = 'app-health-summary-title';
    heading.textContent = 'App Health';
    const summaryText = document.createElement('span');
    summaryText.className = 'app-health-summary-text';
    summaryText.textContent = needsAttention.length
      ? `${needsAttention.length} check${needsAttention.length === 1 ? '' : 's'} need attention`
      : 'All checks OK';
    summary.appendChild(heading);
    summary.appendChild(summaryText);
    details.appendChild(summary);

    const grid = document.createElement('div');
    grid.className = 'app-health-grid';
    items.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'app-health-item';
      const copy = document.createElement('div');
      copy.className = 'app-health-copy';
      const label = document.createElement('div');
      label.className = 'app-health-label';
      label.textContent = item.label;
      const detail = document.createElement('div');
      detail.className = 'app-health-detail';
      detail.textContent = item.detail;
      copy.appendChild(label);
      copy.appendChild(detail);
      row.appendChild(copy);
      row.appendChild(makeHealthBadge(item.status, item.tone));
      if (Array.isArray(item.actions) && item.actions.length) {
        const actions = document.createElement('div');
        actions.className = 'app-health-actions';
        item.actions.forEach((actionDef) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn secondary';
          button.textContent = actionDef.label;
          button.addEventListener('click', actionDef.onClick);
          actions.appendChild(button);
        });
        row.appendChild(actions);
      }
      grid.appendChild(row);
    });
    details.appendChild(grid);
    panel.appendChild(details);
  }

  function queueFocusBlockerStatusCheck() {
    window.setTimeout(() => {
      checkFocusBlockerStatus({ quiet: true });
    }, 800);
  }

  function updateFocusBlocker() {
    const total = getPaidFocusTotal();
    // Activate blocker if we cross the 50% threshold, deactivate if we drop below or equal.
    // The webhook receives the paid focus total and the website block list so the local
    // blocker can deny distracting domains while focused paid work is active.
    const shouldHeartbeat =
      focusBlockerActive === true &&
      total > FOCUS_BLOCK_THRESHOLD &&
      Date.now() - focusBlockerLastStartAt >= FOCUS_BLOCKER_HEARTBEAT_MS;
    const shouldStopHeartbeat =
      focusBlockerActive === false &&
      total <= FOCUS_BLOCK_THRESHOLD &&
      Date.now() - focusBlockerLastStartAt >= FOCUS_BLOCKER_HEARTBEAT_MS;
    if (
      (focusBlockerActive !== true && total > FOCUS_BLOCK_THRESHOLD) ||
      shouldHeartbeat
    ) {
      const forceBridgePublish = focusBlockerActive !== true;
      focusBlockerActive = true;
      focusBlockerLastStartAt = Date.now();
      triggerFocusStart(total);
      publishFocusBridgeState(total, { force: forceBridgePublish });
      queueFocusBlockerStatusCheck();
    } else if (
      (focusBlockerActive !== false && total <= FOCUS_BLOCK_THRESHOLD) ||
      shouldStopHeartbeat
    ) {
      const forceBridgePublish = focusBlockerActive !== false;
      focusBlockerActive = false;
      focusBlockerLastStartAt = Date.now();
      triggerFocusStop(total);
      publishFocusBridgeState(total, { force: forceBridgePublish });
      queueFocusBlockerStatusCheck();
    }
    updateFocusStatusPanel(total);
    updateAppHealthPanel();
  }
  setInterval(updateFocusBlocker, FOCUS_BLOCKER_HEARTBEAT_MS);

  // Update the Workout section UI based on saved presets and weekly entries.
  // Presets capture frequently logged workouts, while the entries list shows
  // everything recorded for the current week with options to edit or remove.
  function commitFitnessMutation(mutator) {
    const fitness = ensureFitnessDefaults();
    mutator(fitness);
    saveData();
    updateTodoSection();
    updateGrocerySection();
  }

  function updateFitnessCards(force = false) {
    if (!force) {
      if (fitnessRenderQueued) return;
      fitnessRenderQueued = true;
      scheduleRender(() => {
        fitnessRenderQueued = false;
        updateFitnessCards(true);
      });
      return;
    }
    const summaryEl = document.getElementById('fitnessSummaryContent');
    const settingsEl = document.getElementById('fitnessSettingsContent');
    const fitness = ensureFitnessDefaults();
    const pointsInfo = collectWorkoutPoints();
    const workoutPlan = computeWorkoutWeekPlan({ fitness, pointsInfo });
    const settings = fitness.pointSettings || {};
    const multiplierPerPoint = Number(settings.multiplierPerPoint);
    const effectiveMultiplierPerPoint = Number.isFinite(multiplierPerPoint)
      ? multiplierPerPoint
      : 0;
    const improvementPoints = Math.max(0, workoutPlan.baselineDelta);
    const currentMultiplier = clampMultiplier(fitness.currentMultiplier || 1);
    const nextMultiplier = clampMultiplier(
      typeof fitness.nextMultiplier === 'number'
        ? fitness.nextMultiplier
        : currentMultiplier
    );
    const projectedMultiplier = clampMultiplier(
      1 + effectiveMultiplierPerPoint * workoutPlan.planScheduleDelta
    );
    const projectedScoreDelta = projectedMultiplier - currentMultiplier;
    const pausedThisWeek = isWeekPaused(getWeekKey(new Date()));
    const boostEnabled = fitness.weekendBoostEnabled;
    const boostActive = isWeekendBoostActive();
    const boostUnlocked =
      fitness.weekendBoostUnlockedWeek === getWeekKey(new Date());
    const lastWeek = fitness.lastWeekSummary || null;
    if (summaryEl) {
      const grid = document.createElement('div');
      grid.className = 'fitness-summary-grid';
      function createRow(label, value, subText) {
        const row = document.createElement('div');
        row.className = 'fitness-summary-row';
        const labelEl = document.createElement('div');
        labelEl.className = 'fitness-summary-label';
        labelEl.textContent = label;
        const valueEl = document.createElement('div');
        valueEl.className = 'fitness-summary-value';
        valueEl.textContent = value;
        row.appendChild(labelEl);
        row.appendChild(valueEl);
        if (subText) {
          const sub = document.createElement('div');
          sub.className = 'fitness-summary-sub';
          sub.textContent = subText;
          row.appendChild(sub);
        }
        grid.appendChild(row);
      }
      createRow(
        'Current fitness score',
        currentMultiplier.toFixed(2) + 'x',
        'Based on completed workout weeks'
      );
      createRow(
        'Projected score',
        projectedMultiplier.toFixed(2) + 'x',
        'If the current workout week ended today'
      );
      let nextSub = 'Locked from the last processed workout week';
      if (lastWeek) {
        if (lastWeek.paused) {
          nextSub += ' | Last week paused';
        } else {
          const lastPoints = Number.isFinite(lastWeek.totalPoints)
            ? lastWeek.totalPoints
            : 0;
          const lastRequired = Number.isFinite(lastWeek.requiredPoints)
            ? lastWeek.requiredPoints
            : 0;
          const lastExpected = Number.isFinite(lastWeek.expectedWeekPoints)
            ? lastWeek.expectedWeekPoints
            : null;
          const scheduledLabel =
            lastRequired > 0
              ? `${formatPoints(lastPoints)} / ${formatPoints(lastRequired)} pts`
              : `${formatPoints(lastPoints)} pts`;
          nextSub += ` | Last week ${scheduledLabel} scheduled`;
          if (lastExpected !== null) {
            nextSub += ` (baseline ${formatPoints(lastExpected)} pts)`;
          }
          if (
            Number.isFinite(lastWeek.scheduleDeltaEnd) &&
            Math.abs(lastWeek.scheduleDeltaEnd) >= 1
          ) {
            nextSub +=
              lastWeek.scheduleDeltaEnd >= 0
                ? ` | Ahead by ${formatPoints(lastWeek.scheduleDeltaEnd)} pts overall`
                : ` | Behind by ${formatPoints(Math.abs(lastWeek.scheduleDeltaEnd))} pts overall`;
          }
        }
      }
      if (pausedThisWeek) {
        nextSub += ' | This week paused';
      }
      createRow('Next week (locked)', nextMultiplier.toFixed(2) + 'x', nextSub);

      const planValue =
        workoutPlan.planTotalPoints > 0
          ? `${formatPoints(workoutPlan.planActualPoints)} / ${formatPoints(workoutPlan.planTotalPoints)} pts`
          : `${formatPoints(workoutPlan.planActualPoints)} pts`;
      const planSubParts = [];
      const planStartLabel = formatDateKey(workoutPlan.planStart);
      const planEndLabel = formatDateKey(workoutPlan.planEndInclusive);
      if (planStartLabel && planEndLabel) {
        planSubParts.push(`${planStartLabel} -> ${planEndLabel}`);
      }
      if (workoutPlan.planTotalPoints > 0) {
        planSubParts.push(
          `Expected ${formatPoints(workoutPlan.planExpectedPoints)} pts (${workoutPlan.planTimeProgress.toFixed(0)}% elapsed)`
        );
        if (workoutPlan.planScheduleDelta >= 1) {
          planSubParts.push(
            `Ahead by ${formatPoints(workoutPlan.planScheduleDelta)} pts`
          );
        } else if (workoutPlan.planScheduleDelta <= -1) {
          planSubParts.push(
            `Behind by ${formatPoints(Math.abs(workoutPlan.planScheduleDelta))} pts`
          );
        } else {
          planSubParts.push('On track');
        }
      }
      createRow('Workout plan', planValue, planSubParts.join(' | '));

      const scheduledPoints = workoutPlan.requiredPoints;
      const pointsValue =
        scheduledPoints > 0
          ? `${formatPoints(workoutPlan.actualPoints)} / ${formatPoints(scheduledPoints)} pts`
          : `${formatPoints(workoutPlan.actualPoints)} pts`;
      const pointsSubParts = [];
      if (pausedThisWeek) {
        pointsSubParts.push('Paused');
      } else {
        pointsSubParts.push(
          `Scheduled ${formatPoints(scheduledPoints)} pts (baseline ${formatPoints(workoutPlan.expectedWeekPoints)} pts)`
        );
        pointsSubParts.push(
          `Expected ${formatPoints(workoutPlan.expectedPoints)} pts (${workoutPlan.timeProgress.toFixed(0)}% of week)`
        );
        if (workoutPlan.scheduleDelta >= 1) {
          pointsSubParts.push(
            `Ahead by ${formatPoints(workoutPlan.scheduleDelta)} pts`
          );
        } else if (workoutPlan.scheduleDelta <= -1) {
          pointsSubParts.push(
            `Behind by ${formatPoints(Math.abs(workoutPlan.scheduleDelta))} pts`
          );
        } else {
          pointsSubParts.push('On track');
        }
      }
      if (Math.abs(projectedScoreDelta) >= 0.01 || improvementPoints > 0) {
        pointsSubParts.push('Can improve the next locked score');
      }
      const pointsSub = pointsSubParts.join(' | ');
      createRow('Points this week', pointsValue, pointsSub);
      const intensityParts = [];
      [
        {
          key: 'strava',
          label: 'Strava',
          formatter: (pts) => formatPoints(pts)
        },
        {
          key: 'intense',
          label: 'Intense',
          formatter: (pts) => formatPoints(pts)
        },
        {
          key: 'medium',
          label: 'Medium',
          formatter: (pts) => formatPoints(pts)
        },
        { key: 'light', label: 'Light', formatter: (pts) => formatPoints(pts) },
        {
          key: 'custom',
          label: 'Custom',
          formatter: (pts) =>
            formatCustomIntensityValue(pts) || formatPoints(pts, 2)
        }
      ].forEach(({ key, label, formatter }) => {
        const count = pointsInfo.counts[key] || 0;
        if (count > 0) {
          const pts = pointsInfo.pointsByIntensity[key] || 0;
          intensityParts.push(`${label}: ${count} (${formatter(pts)} pts)`);
        }
      });
      createRow(
        'Activity mix',
        intensityParts.length
          ? intensityParts.join(' | ')
          : 'No activities logged yet',
        null
      );
      const creditsRow = document.createElement('div');
      creditsRow.className = 'fitness-pill-row';
      const creditsPill = document.createElement('span');
      creditsPill.className = 'fitness-pill';
      creditsPill.textContent =
        'Current score ' + currentMultiplier.toFixed(2) + 'x';
      creditsRow.appendChild(creditsPill);
      if (fitness.creditsCap) {
        const capPill = document.createElement('span');
        capPill.className = 'fitness-pill muted';
        capPill.textContent =
          'Cap ' +
          formatCurrency(fitness.creditsCap, -1).replace(' kr', ' SEK');
        creditsRow.appendChild(capPill);
      }
      if (fitness.streakCount && fitness.streakCount > 0) {
        const streakPill = document.createElement('span');
        streakPill.className = 'fitness-pill warm';
        streakPill.textContent =
          'Streak ' +
          fitness.streakCount +
          ' week' +
          (fitness.streakCount === 1 ? '' : 's');
        creditsRow.appendChild(streakPill);
      }
      if (improvementPoints > 0) {
        const potentialPill = document.createElement('span');
        potentialPill.className = 'fitness-pill accent';
        potentialPill.textContent =
          'Projected score ' + projectedMultiplier.toFixed(2) + 'x';
        creditsRow.appendChild(potentialPill);
      }
      const fragment = document.createDocumentFragment();
      const nextAction = document.createElement('div');
      nextAction.className = `mobile-next-action${pausedThisWeek ? ' muted' : workoutPlan.scheduleDelta <= -1 ? ' risk' : ''}`;
      if (pausedThisWeek) {
        nextAction.textContent =
          'Next: week paused, no workout points required.';
      } else if (workoutPlan.requiredPoints > workoutPlan.actualPoints) {
        nextAction.textContent = `Next: log ${formatPoints(
          Math.max(0, workoutPlan.requiredPoints - workoutPlan.actualPoints)
        )} pts to hit this week's scheduled target.`;
      } else {
        nextAction.textContent =
          'Next: target covered; optional workouts improve the next locked score.';
      }
      fragment.appendChild(nextAction);
      fragment.appendChild(grid);
      fragment.appendChild(creditsRow);
      const boostRow = document.createElement('div');
      boostRow.className = 'fitness-summary-row';
      const boostLabel = document.createElement('div');
      boostLabel.className = 'fitness-summary-label';
      boostLabel.textContent = 'Weekend status';
      const boostValue = document.createElement('div');
      boostValue.className = 'fitness-summary-value';
      if (!boostEnabled) {
        boostValue.textContent = 'Disabled';
      } else if (boostActive) {
        boostValue.textContent = 'Unlocked';
      } else if (boostUnlocked) {
        boostValue.textContent = 'Unlocked - waiting for weekend';
      } else if (pausedThisWeek) {
        boostValue.textContent = 'Paused this week';
      } else {
        boostValue.textContent =
          'Reach the weekly point target by Friday to unlock';
      }
      boostRow.appendChild(boostLabel);
      boostRow.appendChild(boostValue);
      fragment.appendChild(boostRow);
      summaryEl.replaceChildren(...fragment.childNodes);
    }
    if (settingsEl) {
      if (!settingsEl.dataset.initialized) {
        settingsEl.dataset.initialized = 'true';
        const settingsGrid = document.createElement('div');
        settingsGrid.className = 'fitness-settings-grid';
        const controls = {};
        function appendSetting(labelText, control) {
          const row = document.createElement('div');
          row.className = 'fitness-setting-row';
          const label = document.createElement('label');
          label.textContent = labelText;
          row.appendChild(label);
          row.appendChild(control);
          settingsGrid.appendChild(row);
        }
        function registerControl(key, control) {
          controls[key] = control;
          return control;
        }
        function createPointInput(key, labelText) {
          const input = registerControl(key, document.createElement('input'));
          input.type = 'number';
          input.step = '0.5';
          input.min = '0';
          input.addEventListener('change', () => {
            const val = parseFloat(input.value);
            const defaults = makeDefaultFitness().pointSettings;
            commitFitnessMutation((fit) => {
              if (!fit.pointSettings) fit.pointSettings = {};
              fit.pointSettings[key] = isNaN(val)
                ? defaults[key]
                : Math.max(0, val);
            });
          });
          appendSetting(labelText, input);
        }
        createPointInput('intense', 'Intense workout points');
        createPointInput('medium', 'Medium workout points');
        createPointInput('light', 'Light workout points');
        const planStartInput = registerControl(
          'planStartDate',
          document.createElement('input')
        );
        planStartInput.type = 'date';
        planStartInput.addEventListener('change', () => {
          const defaults = makeDefaultFitness().pointPlan;
          const parsed = parseLocalDateString(planStartInput.value);
          commitFitnessMutation((fit) => {
            if (!fit.pointPlan) fit.pointPlan = {};
            fit.pointPlan.startDate = parsed
              ? formatDateKey(parsed)
              : defaults.startDate;
          });
        });
        appendSetting('Workout plan start', planStartInput);
        const planEndInput = registerControl(
          'planEndDate',
          document.createElement('input')
        );
        planEndInput.type = 'date';
        planEndInput.addEventListener('change', () => {
          const defaults = makeDefaultFitness().pointPlan;
          const parsed = parseLocalDateString(planEndInput.value);
          commitFitnessMutation((fit) => {
            if (!fit.pointPlan) fit.pointPlan = {};
            fit.pointPlan.endDate = parsed
              ? formatDateKey(parsed)
              : defaults.endDate;
          });
        });
        appendSetting('Workout plan end', planEndInput);
        const planTotalInput = registerControl(
          'planTotalPoints',
          document.createElement('input')
        );
        planTotalInput.type = 'number';
        planTotalInput.step = '1';
        planTotalInput.min = '0';
        planTotalInput.addEventListener('change', () => {
          const val = parseFloat(planTotalInput.value);
          const defaults = makeDefaultFitness().pointPlan;
          commitFitnessMutation((fit) => {
            if (!fit.pointPlan) fit.pointPlan = {};
            fit.pointPlan.totalPoints = isNaN(val)
              ? defaults.totalPoints
              : Math.max(0, val);
          });
        });
        appendSetting('Workout plan target (points)', planTotalInput);
        const multiplierInput = registerControl(
          'multiplierPerPoint',
          document.createElement('input')
        );
        multiplierInput.type = 'number';
        multiplierInput.step = '0.1';
        multiplierInput.min = '0';
        multiplierInput.addEventListener('change', () => {
          const val = parseFloat(multiplierInput.value);
          const defaults = makeDefaultFitness().pointSettings;
          commitFitnessMutation((fit) => {
            if (!fit.pointSettings) fit.pointSettings = {};
            const fallback = defaults.multiplierPerPoint || 0;
            fit.pointSettings.multiplierPerPoint = isNaN(val)
              ? fallback
              : Math.max(0, val) / 100;
          });
        });
        appendSetting('Score change per point (%)', multiplierInput);
        const creditsPerPointInput = registerControl(
          'creditsPerPoint',
          document.createElement('input')
        );
        creditsPerPointInput.type = 'number';
        creditsPerPointInput.step = '1';
        creditsPerPointInput.min = '0';
        creditsPerPointInput.addEventListener('change', () => {
          const val = parseFloat(creditsPerPointInput.value);
          const defaults = makeDefaultFitness().pointSettings;
          commitFitnessMutation((fit) => {
            if (!fit.pointSettings) fit.pointSettings = {};
            fit.pointSettings.creditsPerPoint = isNaN(val)
              ? defaults.creditsPerPoint
              : Math.max(0, val);
          });
        });
        appendSetting('Legacy credits per point', creditsPerPointInput);
        const creditsCapInput = registerControl(
          'creditsCap',
          document.createElement('input')
        );
        creditsCapInput.type = 'number';
        creditsCapInput.step = '1';
        creditsCapInput.min = '0';
        creditsCapInput.addEventListener('change', () => {
          const val = parseFloat(creditsCapInput.value);
          commitFitnessMutation((fit) => {
            fit.creditsCap = isNaN(val)
              ? makeDefaultFitness().creditsCap
              : Math.max(0, val);
          });
        });
        appendSetting('Legacy credits cap', creditsCapInput);
        const boostToggle = registerControl(
          'boostToggle',
          document.createElement('input')
        );
        boostToggle.type = 'checkbox';
        boostToggle.addEventListener('change', () => {
          commitFitnessMutation((fit) => {
            fit.weekendBoostEnabled = boostToggle.checked;
          });
        });
        appendSetting('Enable weekend status', boostToggle);
        const boostPercentInput = registerControl(
          'boostPercent',
          document.createElement('input')
        );
        boostPercentInput.type = 'number';
        boostPercentInput.step = '1';
        boostPercentInput.min = '0';
        boostPercentInput.addEventListener('change', () => {
          const val = parseFloat(boostPercentInput.value);
          commitFitnessMutation((fit) => {
            fit.weekendBoostPercent = isNaN(val)
              ? makeDefaultFitness().weekendBoostPercent
              : Math.max(0, val) / 100;
          });
        });
        appendSetting('Legacy boost percent', boostPercentInput);
        settingsEl.innerHTML = '';
        settingsEl.appendChild(settingsGrid);
        settingsEl._fitnessControls = controls;
      }
      const controls = settingsEl._fitnessControls || {};
      const liveFitness = ensureFitnessDefaults();
      const livePoints = liveFitness.pointSettings || {};
      if (controls.intense) {
        controls.intense.value = (Number(livePoints.intense) || 0).toString();
      }
      if (controls.medium) {
        controls.medium.value = (Number(livePoints.medium) || 0).toString();
      }
      if (controls.light) {
        controls.light.value = (Number(livePoints.light) || 0).toString();
      }
      const livePlan = liveFitness.pointPlan || {};
      if (controls.planStartDate) {
        controls.planStartDate.value =
          typeof livePlan.startDate === 'string' ? livePlan.startDate : '';
      }
      if (controls.planEndDate) {
        controls.planEndDate.value =
          typeof livePlan.endDate === 'string' ? livePlan.endDate : '';
      }
      if (controls.planTotalPoints) {
        controls.planTotalPoints.value = String(
          Math.max(0, Number(livePlan.totalPoints) || 0)
        );
      }
      if (controls.multiplierPerPoint) {
        const pct = Number(livePoints.multiplierPerPoint) || 0;
        controls.multiplierPerPoint.value = (pct * 100).toFixed(2);
      }
      if (controls.creditsPerPoint) {
        controls.creditsPerPoint.value = (
          Number(livePoints.creditsPerPoint) || 0
        ).toString();
      }
      if (controls.creditsCap) {
        const capVal =
          typeof liveFitness.creditsCap === 'number' &&
          isFinite(liveFitness.creditsCap)
            ? liveFitness.creditsCap
            : 0;
        controls.creditsCap.value = String(Math.max(0, capVal));
      }
      if (controls.boostToggle) {
        controls.boostToggle.checked = !!liveFitness.weekendBoostEnabled;
      }
      if (controls.boostPercent) {
        controls.boostPercent.value = (
          (liveFitness.weekendBoostPercent || 0) * 100
        ).toFixed(0);
      }
    }
  }

  function updateTodoSection() {
    if (activeSectionId !== 'todo') return;
    const workouts = ensureWorkoutData();
    const fitnessData = ensureFitnessDefaults();
    const presetsContent = document.getElementById('workoutPresetsContent');
    const entriesContent = document.getElementById('workoutEntriesContent');
    const weekKey = getWeekKey(new Date());
    const pausedThisWeek = isWeekPaused(weekKey);
    const monday = getWeekStart(new Date());
    const nextMonday = new Date(monday);
    nextMonday.setDate(nextMonday.getDate() + 7);
    const weeklyPointsInfo = collectWorkoutPoints({
      start: monday,
      end: nextMonday
    });
    const weeklyEntries = workouts.entries
      .filter((entry) => {
        if (!entry || !entry.timestamp) return false;
        const dt = new Date(entry.timestamp);
        return !isNaN(dt) && dt >= monday && dt < nextMonday;
      })
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    const weeklyStravaEntries = applyStravaExertionOverrides(
      Array.isArray(window.stravaActivitiesCache)
        ? window.stravaActivitiesCache
        : []
    )
      .filter((activity) => {
        if (!activity || !activity.start_date) return false;
        const dt = new Date(activity.start_date);
        return !isNaN(dt) && dt >= monday && dt < nextMonday;
      })
      .sort((a, b) => new Date(b.start_date) - new Date(a.start_date));
    const weeklyActivityRows = [
      ...weeklyEntries.map((entry) => ({
        source: 'manual',
        timestamp: entry.timestamp,
        entry
      })),
      ...weeklyStravaEntries.map((activity) => ({
        source: 'strava',
        timestamp: activity.start_date,
        activity
      }))
    ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    const weeklyPlan = computeWorkoutWeekPlan({
      fitness: fitnessData,
      pointsInfo: weeklyPointsInfo,
      weekStart: monday,
      weekEnd: nextMonday
    });
    if (presetsContent) {
      presetsContent.innerHTML = '';
      const presets = workouts.presets
        .slice()
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
        );
      if (presets.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent =
          'Log a workout to create your first preset. Each unique name/intensity combination is saved automatically.';
        presetsContent.appendChild(empty);
      } else {
        presets.forEach((preset) => {
          const row = document.createElement('div');
          row.className = 'workout-preset-row';
          row.style.display = 'flex';
          row.style.justifyContent = 'space-between';
          row.style.alignItems = 'center';
          row.style.padding = '0.4rem 0';
          row.style.borderBottom = '1px solid #e2e8f0';
          const info = document.createElement('div');
          const name = document.createElement('strong');
          name.textContent = preset.name;
          info.appendChild(name);
          info.appendChild(
            document.createTextNode(
              ` - ${getIntensitySummary(preset.intensity)}`
            )
          );
          row.appendChild(info);
          const actions = document.createElement('div');
          actions.style.display = 'flex';
          actions.style.gap = '0.4rem';
          const logBtn = document.createElement('button');
          logBtn.className = 'btn primary';
          logBtn.textContent = 'Log';
          logBtn.style.fontSize = '0.75rem';
          logBtn.addEventListener('click', () => {
            logWorkoutEntry({
              name: preset.name,
              intensity: preset.intensity,
              presetId: preset.id
            });
          });
          actions.appendChild(logBtn);
          const editBtn = document.createElement('button');
          editBtn.className = 'btn secondary';
          editBtn.textContent = 'Edit';
          editBtn.style.fontSize = '0.75rem';
          editBtn.addEventListener('click', async () => {
            const values = await openFormDialog({
              title: 'Edit Workout Preset',
              fields: [
                {
                  name: 'name',
                  label: 'Preset Name',
                  value: preset.name || '',
                  required: true
                },
                {
                  name: 'intensity',
                  label: 'Intensity',
                  type: 'select',
                  value: normalizeIntensity(preset.intensity),
                  options: getWorkoutIntensityOptions(preset.intensity)
                }
              ],
              submitLabel: 'Save Preset'
            });
            if (!values) return;
            const trimmed = values.name.trim();
            if (!trimmed) {
              showToast('Preset name cannot be empty.');
              return;
            }
            const normalized = parseWorkoutIntensityInput(values.intensity);
            if (!normalized) {
              showToast('Choose a valid workout intensity.');
              return;
            }
            const snapshot = cloneData();
            const existing = workouts.presets.find(
              (p) =>
                p.id !== preset.id &&
                p.name === trimmed &&
                normalizeIntensity(p.intensity) === normalized
            );
            if (existing) {
              workouts.entries.forEach((entry) => {
                if (entry.presetId === preset.id) {
                  entry.presetId = existing.id;
                  entry.name = existing.name;
                  entry.intensity = existing.intensity;
                }
              });
              deleteWorkoutPreset(preset.id);
            } else {
              preset.name = trimmed;
              preset.intensity = normalized;
              updateEntriesForPreset(preset);
            }
            saveData();
            updateFitnessCards();
            updateTodoSection();
            offerUndo('Workout preset updated.', snapshot);
          });
          actions.appendChild(editBtn);
          const deleteBtn = document.createElement('button');
          deleteBtn.className = 'btn danger';
          deleteBtn.textContent = 'Delete';
          deleteBtn.style.fontSize = '0.75rem';
          deleteBtn.addEventListener('click', async () => {
            const ok = await requestConfirm({
              title: 'Delete Preset',
              message: 'Delete this preset? Existing entries stay recorded.',
              confirmLabel: 'Delete',
              danger: true
            });
            if (!ok) return;
            const snapshot = cloneData();
            deleteWorkoutPreset(preset.id);
            saveData();
            updateFitnessCards();
            updateTodoSection();
            offerUndo('Workout preset deleted.', snapshot);
          });
          actions.appendChild(deleteBtn);
          row.appendChild(actions);
          presetsContent.appendChild(row);
        });
      }
    }
    if (entriesContent) {
      entriesContent.innerHTML = '';
      const header = document.createElement('div');
      header.style.display = 'flex';
      header.style.justifyContent = 'space-between';
      header.style.alignItems = 'center';
      header.style.marginBottom = '0.5rem';
      const headerInfo = document.createElement('div');
      const totalWorkoutCount = weeklyActivityRows.length;
      if (weeklyPlan.paused) {
        headerInfo.textContent = `This week: ${totalWorkoutCount} workout${totalWorkoutCount === 1 ? '' : 's'} | Week paused`;
      } else {
        headerInfo.textContent = `This week: ${totalWorkoutCount} workout${totalWorkoutCount === 1 ? '' : 's'} | ${formatPoints(weeklyPlan.actualPoints)} / ${formatPoints(weeklyPlan.requiredPoints)} pts scheduled`;
      }
      header.appendChild(headerInfo);
      const pauseLabel = document.createElement('label');
      pauseLabel.style.display = 'flex';
      pauseLabel.style.alignItems = 'center';
      pauseLabel.style.gap = '0.4rem';
      const pauseCheckbox = document.createElement('input');
      pauseCheckbox.type = 'checkbox';
      pauseCheckbox.checked = pausedThisWeek;
      pauseCheckbox.addEventListener('change', () => {
        setWeekPaused(weekKey, pauseCheckbox.checked);
        updateFitnessCards();
        updateTodoSection();
      });
      pauseLabel.appendChild(pauseCheckbox);
      const pauseText = document.createElement('span');
      pauseText.textContent = 'Pause this week';
      pauseLabel.appendChild(pauseText);
      header.appendChild(pauseLabel);
      entriesContent.appendChild(header);
      if (weeklyActivityRows.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = pausedThisWeek
          ? 'Week paused - no workouts required.'
          : 'No workouts logged yet this week.';
        entriesContent.appendChild(empty);
      } else {
        weeklyActivityRows.forEach((activityRow) => {
          if (activityRow.source === 'strava') {
            const activity = activityRow.activity;
            const row = document.createElement('div');
            row.className = 'workout-entry-row';
            row.style.display = 'flex';
            row.style.justifyContent = 'space-between';
            row.style.alignItems = 'center';
            row.style.borderBottom = '1px solid #e2e8f0';
            row.style.padding = '0.5rem 0';
            const info = document.createElement('div');
            const name = document.createElement('strong');
            name.textContent = activity.name || 'Strava activity';
            info.appendChild(name);
            const score = resolveStravaExertion(
              activity,
              cachedStravaScoreScale
            );
            const details = [
              'Strava',
              activity.type || 'Activity',
              score === null ? 'Unscored' : `${formatExertion(score)} pts`,
              formatWorkoutTimestamp(activity.start_date)
            ].filter(Boolean);
            info.appendChild(
              document.createTextNode(` - ${details.join(' - ')}`)
            );
            row.appendChild(info);
            const actions = document.createElement('div');
            actions.style.display = 'flex';
            actions.style.gap = '0.4rem';
            const activityUrl = safeExternalUrl(activity.url);
            if (activityUrl) {
              const openLink = document.createElement('a');
              openLink.className = 'btn secondary';
              openLink.textContent = 'Open';
              openLink.href = activityUrl;
              openLink.target = '_blank';
              openLink.rel = 'noopener noreferrer';
              openLink.style.fontSize = '0.75rem';
              actions.appendChild(openLink);
            }
            row.appendChild(actions);
            entriesContent.appendChild(row);
            return;
          }
          const entry = activityRow.entry;
          const row = document.createElement('div');
          row.className = 'workout-entry-row';
          row.style.display = 'flex';
          row.style.justifyContent = 'space-between';
          row.style.alignItems = 'center';
          row.style.borderBottom = '1px solid #e2e8f0';
          row.style.padding = '0.5rem 0';
          const info = document.createElement('div');
          const name = document.createElement('strong');
          name.textContent = entry.name;
          info.appendChild(name);
          info.appendChild(
            document.createTextNode(
              ` - ${getIntensitySummary(entry.intensity)} - ${formatWorkoutTimestamp(entry.timestamp)}`
            )
          );
          row.appendChild(info);
          const actions = document.createElement('div');
          actions.style.display = 'flex';
          actions.style.gap = '0.4rem';
          const editBtn = document.createElement('button');
          editBtn.className = 'btn secondary';
          editBtn.textContent = 'Edit';
          editBtn.style.fontSize = '0.75rem';
          editBtn.addEventListener('click', async () => {
            const normalizedIntensity = normalizeIntensity(entry.intensity);
            const customPoints = parseCustomIntensity(normalizedIntensity);
            const values = await openFormDialog({
              title: 'Edit Workout',
              fields: [
                {
                  name: 'name',
                  label: 'Workout Name',
                  value: entry.name || '',
                  required: true
                },
                {
                  name: 'intensity',
                  label: 'Intensity',
                  type: 'select',
                  value: customPoints === null ? normalizedIntensity : 'custom',
                  options: [
                    { value: 'intense', label: 'Intense' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'light', label: 'Light' },
                    { value: 'custom', label: 'Custom points' }
                  ]
                },
                {
                  name: 'customPoints',
                  label: 'Custom Points',
                  type: 'number',
                  min: 0.01,
                  step: 0.01,
                  value:
                    customPoints === null
                      ? ''
                      : formatCustomIntensityValue(customPoints),
                  visibleWhen: (controls) =>
                    controls.intensity && controls.intensity.value === 'custom'
                },
                {
                  name: 'timestamp',
                  label: 'When',
                  type: 'datetime-local',
                  value: formatTimestampForInput(entry.timestamp),
                  required: true
                }
              ],
              submitLabel: 'Save Workout'
            });
            if (!values) return;
            const trimmed = values.name.trim();
            if (!trimmed) {
              showToast('Workout name cannot be empty.');
              return;
            }
            let newIntensity = values.intensity;
            if (newIntensity === 'custom') {
              const customValue = sanitizeCustomPoints(values.customPoints);
              if (customValue === null) {
                showToast('Enter valid custom workout points.');
                return;
              }
              newIntensity = makeCustomIntensity(customValue);
            }
            const parsed = parseDateTimeInput(values.timestamp);
            if (!parsed) {
              showToast('Invalid date or time.');
              return;
            }
            const snapshot = cloneData();
            updateWorkoutEntry(entry.id, {
              name: trimmed,
              intensity: newIntensity,
              timestamp: parsed.toISOString()
            });
            offerUndo('Workout updated.', snapshot);
          });
          actions.appendChild(editBtn);
          const deleteBtn = document.createElement('button');
          deleteBtn.className = 'btn danger';
          deleteBtn.textContent = 'Delete';
          deleteBtn.style.fontSize = '0.75rem';
          deleteBtn.addEventListener('click', async () => {
            const ok = await requestConfirm({
              title: 'Delete Workout',
              message: 'Delete this workout entry?',
              confirmLabel: 'Delete',
              danger: true
            });
            if (!ok) return;
            const snapshot = cloneData();
            deleteWorkoutEntry(entry.id);
            offerUndo('Workout deleted.', snapshot);
          });
          actions.appendChild(deleteBtn);
          row.appendChild(actions);
          entriesContent.appendChild(row);
        });
      }
    }
  }
  function _updateLegacyGrocerySection(force = false) {
    if (!force) {
      if (groceryRenderQueued) return;
      groceryRenderQueued = true;
      scheduleRender(() => {
        groceryRenderQueued = false;
        updateGrocerySection(true);
      });
      return;
    }
    const weeklyListEl = document.getElementById('weeklyGroceryList');
    const monthlyListEl = document.getElementById('monthlyGroceryList');
    const recurringListEl = document.getElementById('recurringGroceryList');
    const biannualListEl = document.getElementById('biannualGroceryList');
    const archivedListEl = document.getElementById('archivedGroceryList');
    if (
      !weeklyListEl ||
      !monthlyListEl ||
      !recurringListEl ||
      !biannualListEl ||
      !archivedListEl
    )
      return;
    renderWealthHistoryTable();
    updateWealthDashboard();
    const groceries = Array.isArray(data.groceries) ? data.groceries : [];
    let normalizedAny = false;
    const fragments = {
      soon: document.createDocumentFragment(),
      later: document.createDocumentFragment(),
      recurring: document.createDocumentFragment(),
      someday: document.createDocumentFragment()
    };
    const listElements = {
      soon: weeklyListEl,
      later: monthlyListEl,
      recurring: recurringListEl,
      someday: biannualListEl
    };
    const groupOrder = new Map(
      SHOPPING_GROUPS.map((group, index) => [group, index])
    );
    const appendEmpty = (fragment, text) => {
      const empty = document.createElement('li');
      empty.style.fontSize = '0.8rem';
      empty.style.color = '#64748b';
      empty.textContent = text;
      fragment.appendChild(empty);
    };

    groceries
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item && !item.archived)
      .sort((a, b) => {
        const groupDiff =
          groupOrder.get(normalizeShoppingGroup(a.item)) -
          groupOrder.get(normalizeShoppingGroup(b.item));
        if (groupDiff !== 0) return groupDiff;
        return String(a.item.name || '').localeCompare(
          String(b.item.name || ''),
          undefined,
          { sensitivity: 'base' }
        );
      })
      .forEach(({ item, index }) => {
        const group = normalizeShoppingGroup(item);
        if (item.shoppingGroup !== group) {
          item.shoppingGroup = group;
          normalizedAny = true;
        }
        const estimate = getShoppingEstimate(item);
        const li = document.createElement('li');
        li.style.display = 'flex';
        li.style.flexDirection = 'column';
        li.style.gap = '0.3rem';
        li.style.padding = '0.5rem 0';
        li.style.borderBottom = '1px solid #f1f5f9';

        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.justifyContent = 'space-between';
        row.style.alignItems = 'center';
        row.style.gap = '0.5rem';
        const info = document.createElement('span');
        info.style.fontWeight = '600';
        info.textContent =
          item.name +
          (estimate !== null ? ` - est. ${formatSek(estimate)}` : '');
        row.appendChild(info);

        const actions = document.createElement('div');
        actions.style.display = 'flex';
        actions.style.gap = '0.4rem';
        actions.style.flexWrap = 'wrap';

        const boughtBtn = document.createElement('button');
        boughtBtn.className = 'btn';
        boughtBtn.textContent = 'Bought';
        boughtBtn.style.fontSize = '0.7rem';
        boughtBtn.addEventListener('click', async () => {
          const values = await openFormDialog({
            title: 'Mark Bought',
            fields: [
              {
                name: 'cost',
                label: 'Cost (SEK, optional)',
                type: 'number',
                min: 0,
                step: 0.01,
                value: estimate !== null ? estimate : ''
              }
            ],
            submitLabel: 'Save Purchase'
          });
          if (!values) return;
          logGroceryPurchase(item, values.cost);
        });
        actions.appendChild(boughtBtn);

        const editBtn = document.createElement('button');
        editBtn.className = 'btn secondary';
        editBtn.textContent = 'Edit';
        editBtn.style.fontSize = '0.7rem';
        editBtn.addEventListener('click', async () => {
          const values = await openFormDialog({
            title: 'Edit Shopping Item',
            fields: [
              {
                name: 'name',
                label: 'Item Name',
                value: item.name || '',
                required: true
              },
              {
                name: 'shoppingGroup',
                label: 'Group',
                type: 'select',
                value: group,
                options: SHOPPING_GROUPS.map((value) => ({
                  value,
                  label: formatShoppingGroup(value)
                }))
              },
              {
                name: 'estimate',
                label: 'Estimate (SEK, optional)',
                type: 'number',
                min: 0,
                step: 1,
                value: estimate !== null ? estimate : ''
              }
            ],
            submitLabel: 'Save Item'
          });
          if (!values) return;
          const trimmedName = values.name.trim();
          if (!trimmedName) {
            showToast('Item name is required.');
            return;
          }
          const nextEstimate = parseOptionalMoney(values.estimate);
          if (Number.isNaN(nextEstimate)) {
            showToast('Enter a valid estimate.');
            return;
          }
          const snapshot = cloneData();
          item.name = trimmedName;
          item.shoppingGroup = SHOPPING_GROUPS.includes(values.shoppingGroup)
            ? values.shoppingGroup
            : 'soon';
          item.estimate = nextEstimate;
          saveData();
          updateGrocerySection();
          offerUndo('Shopping item updated.', snapshot);
        });
        actions.appendChild(editBtn);

        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'btn danger';
        deleteBtn.textContent = 'Delete';
        deleteBtn.style.fontSize = '0.7rem';
        deleteBtn.addEventListener('click', async () => {
          const ok = await requestConfirm({
            title: 'Delete Shopping Item',
            message: 'Delete this shopping item?',
            confirmLabel: 'Delete',
            danger: true
          });
          if (!ok) return;
          const snapshot = cloneData();
          data.groceries.splice(index, 1);
          saveData();
          updateGrocerySection();
          offerUndo('Shopping item deleted.', snapshot);
        });
        actions.appendChild(deleteBtn);

        row.appendChild(actions);
        li.appendChild(row);
        fragments[group].appendChild(li);
      });

    SHOPPING_GROUPS.forEach((group) => {
      const fragment = fragments[group];
      if (!fragment.childNodes.length) appendEmpty(fragment, 'No items.');
      listElements[group].replaceChildren(...fragment.childNodes);
    });

    const archivedFragment = document.createDocumentFragment();
    const archivedItems = groceries
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item && item.archived)
      .sort((a, b) => {
        const aTime = new Date(a.item.purchasedDate || 0).getTime();
        const bTime = new Date(b.item.purchasedDate || 0).getTime();
        return bTime - aTime;
      });
    if (!archivedItems.length) {
      appendEmpty(archivedFragment, 'No purchases logged yet.');
    }
    archivedItems.forEach(({ item, index }) => {
      const li = document.createElement('li');
      li.style.display = 'flex';
      li.style.flexDirection = 'column';
      li.style.gap = '0.3rem';
      li.style.padding = '0.5rem 0';
      li.style.borderBottom = '1px solid #f1f5f9';
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'space-between';
      row.style.alignItems = 'center';
      row.style.gap = '0.5rem';
      const purchasedDate = item.purchasedDate
        ? new Date(item.purchasedDate)
        : null;
      const dateLabel =
        purchasedDate && !Number.isNaN(purchasedDate.getTime())
          ? purchasedDate.toLocaleDateString()
          : '';
      const details = document.createElement('span');
      const parts = [
        item.name || 'Purchase',
        formatOptionalSek(item.cost),
        formatShoppingGroup(normalizeShoppingGroup(item))
      ];
      if (dateLabel) parts.push(dateLabel);
      details.textContent = parts.join(' - ');
      row.appendChild(details);

      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '0.4rem';
      actions.style.flexWrap = 'wrap';
      const editBtn = document.createElement('button');
      editBtn.className = 'btn secondary';
      editBtn.style.fontSize = '0.7rem';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', async () => {
        const values = await openFormDialog({
          title: 'Edit Purchase',
          fields: [
            {
              name: 'name',
              label: 'Item Name',
              value: item.name || '',
              required: true
            },
            {
              name: 'cost',
              label: 'Cost (SEK, optional)',
              type: 'number',
              min: 0,
              step: 0.01,
              value:
                item.cost === null || item.cost === undefined ? '' : item.cost
            },
            {
              name: 'purchasedDate',
              label: 'Purchase Date',
              type: 'date',
              value:
                purchasedDate && !Number.isNaN(purchasedDate.getTime())
                  ? formatLocalDateString(purchasedDate)
                  : ''
            }
          ],
          submitLabel: 'Save Purchase'
        });
        if (!values) return;
        const trimmedName = values.name.trim();
        if (!trimmedName) {
          showToast('Item name is required.');
          return;
        }
        const nextCost = parseOptionalMoney(values.cost);
        if (Number.isNaN(nextCost)) {
          showToast('Enter a valid cost.');
          return;
        }
        const parsedDate = values.purchasedDate
          ? parseLocalDateString(values.purchasedDate)
          : null;
        if (values.purchasedDate && !parsedDate) {
          showToast('Enter a valid purchase date.');
          return;
        }
        const snapshot = cloneData();
        item.name = trimmedName;
        item.cost = nextCost;
        item.originalCost = nextCost;
        item.appliedCredits = 0;
        item.boostApplied = false;
        item.boostPercentApplied = 0;
        if (parsedDate) parsedDate.setHours(12, 0, 0, 0);
        item.purchasedDate = parsedDate ? parsedDate.toISOString() : null;
        saveData();
        updateGrocerySection();
        offerUndo('Purchase updated.', snapshot);
      });
      actions.appendChild(editBtn);

      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'btn danger';
      deleteBtn.style.fontSize = '0.7rem';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', async () => {
        const ok = await requestConfirm({
          title: 'Delete Purchase',
          message: 'Delete this purchase?',
          confirmLabel: 'Delete',
          danger: true
        });
        if (!ok) return;
        const snapshot = cloneData();
        data.groceries.splice(index, 1);
        saveData();
        updateGrocerySection();
        offerUndo('Purchase deleted.', snapshot);
      });
      actions.appendChild(deleteBtn);

      row.appendChild(actions);
      li.appendChild(row);
      archivedFragment.appendChild(li);
    });
    archivedListEl.replaceChildren(...archivedFragment.childNodes);
    updateFitnessCards();
    if (normalizedAny) saveData();
  }

  function formatFinanceAmount(value) {
    const amount = Number(value);
    return formatSek(Number.isFinite(amount) ? amount : 0);
  }

  function formatFinanceSignedAmount(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount === 0) return '0 SEK';
    return `${amount >= 0 ? '+' : '-'}${formatSek(Math.abs(amount))}`;
  }

  function getFinanceDateInputValue(value, fallback = '') {
    const date = value ? toLocalDate(value) : null;
    if (!date) return fallback;
    return formatLocalDateString(date);
  }

  function getFinancePurchaseById(id) {
    return (Array.isArray(data.groceries) ? data.groceries : []).find(
      (item) => String(item?.id) === String(id)
    );
  }

  function createFinanceActionButton(label, className, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn ${className || 'secondary'}`;
    button.textContent = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', handler);
    return button;
  }

  function createFinanceMetric(label, value, detail = '') {
    const item = document.createElement('div');
    item.className = 'finance-metric';
    const labelEl = document.createElement('span');
    labelEl.className = 'finance-metric-label';
    labelEl.textContent = label;
    const valueEl = document.createElement('strong');
    valueEl.className = 'finance-metric-value';
    valueEl.textContent = value;
    item.appendChild(labelEl);
    item.appendChild(valueEl);
    if (detail) {
      const detailEl = document.createElement('span');
      detailEl.className = 'finance-metric-detail';
      detailEl.textContent = detail;
      item.appendChild(detailEl);
    }
    return item;
  }

  function setFinanceView(view, targetId = '') {
    const nextView = ['overview', 'spending', 'wealth'].includes(view)
      ? view
      : 'overview';
    financeActiveView = nextView;
    updateGrocerySection(true);
    if (targetId) {
      const target = document.getElementById(targetId);
      if (target && target.tagName === 'DETAILS') target.open = true;
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    }
  }

  function getFinancePlanningOptions(includeRecurring = true) {
    return FINANCE_PLANNING_GROUPS.filter(
      (group) => includeRecurring || group !== 'recurring'
    ).map((group) => ({
      value: group,
      label: FINANCE_PLANNING_GROUP_LABELS[group]
    }));
  }

  function getFinanceBucketOptions() {
    return FINANCE_BUCKETS.map((bucket) => ({
      value: bucket,
      label: FINANCE_BUCKET_LABELS[bucket]
    }));
  }

  async function editFinancePlannedPurchase(item) {
    const values = await openFormDialog({
      title: 'Edit planned purchase',
      fields: [
        {
          name: 'name',
          label: 'Purchase name',
          value: item.name || '',
          required: true
        },
        {
          name: 'planningGroup',
          label: 'Planning horizon',
          type: 'select',
          value: normalizeShoppingGroup(item),
          options: getFinancePlanningOptions()
        },
        {
          name: 'budgetBucket',
          label: 'Budget envelope',
          type: 'select',
          value: normalizeBudgetBucket(
            item.budgetBucket,
            mapPurchaseBudgetBucket(item)
          ),
          options: getFinanceBucketOptions()
        },
        {
          name: 'estimate',
          label: 'Estimate (SEK, optional)',
          type: 'number',
          min: 0,
          step: 0.01,
          value: item.estimate ?? ''
        }
      ],
      submitLabel: 'Save planned purchase'
    });
    if (!values) return;
    const name = values.name.trim();
    const estimate = parseOptionalMoney(values.estimate);
    if (!name) {
      showToast('Enter a purchase name.');
      return;
    }
    if (Number.isNaN(estimate)) {
      showToast('Enter a valid estimate.');
      return;
    }
    const snapshot = cloneData();
    item.name = name;
    item.planningGroup = normalizePlanningGroup(values.planningGroup, 'soon');
    item.shoppingGroup = item.planningGroup;
    item.budgetBucket = normalizeBudgetBucket(values.budgetBucket, 'weekly');
    item.estimate = estimate;
    saveData();
    updateGrocerySection();
    offerUndo('Planned purchase updated.', snapshot);
  }

  async function moveFinancePlannedPurchase(item) {
    const values = await openFormDialog({
      title: 'Move planned purchase',
      fields: [
        {
          name: 'planningGroup',
          label: 'Planning horizon',
          type: 'select',
          value: normalizeShoppingGroup(item),
          options: getFinancePlanningOptions()
        },
        {
          name: 'budgetBucket',
          label: 'Budget envelope',
          type: 'select',
          value: normalizeBudgetBucket(
            item.budgetBucket,
            mapPurchaseBudgetBucket(item)
          ),
          options: getFinanceBucketOptions()
        }
      ],
      submitLabel: 'Move purchase'
    });
    if (!values) return;
    const snapshot = cloneData();
    item.planningGroup = normalizePlanningGroup(values.planningGroup, 'soon');
    item.shoppingGroup = item.planningGroup;
    item.budgetBucket = normalizeBudgetBucket(values.budgetBucket, 'weekly');
    saveData();
    updateGrocerySection();
    offerUndo('Planned purchase moved.', snapshot);
  }

  async function buyFinancePlannedPurchase(item) {
    const estimate = parseOptionalMoney(item.estimate);
    const values = await openFormDialog({
      title: 'Log planned purchase',
      fields: [
        {
          name: 'cost',
          label: 'Actual cost (SEK)',
          type: 'number',
          min: 0,
          step: 0.01,
          value: estimate === null ? '' : estimate,
          required: true
        },
        {
          name: 'purchasedDate',
          label: 'Purchase date',
          type: 'date',
          value: formatLocalDateString(new Date()),
          required: true
        },
        {
          name: 'budgetBucket',
          label: 'Budget envelope',
          type: 'select',
          value: normalizeBudgetBucket(
            item.budgetBucket,
            mapPurchaseBudgetBucket(item)
          ),
          options: getFinanceBucketOptions()
        }
      ],
      submitLabel: 'Log purchase'
    });
    if (!values) return;
    const cost = parseOptionalMoney(values.cost);
    const date = parseLocalDateString(values.purchasedDate);
    if (cost === null || Number.isNaN(cost)) {
      showToast('Enter a valid cost.');
      return;
    }
    if (!date) {
      showToast('Enter a valid purchase date.');
      return;
    }
    const snapshot = cloneData();
    item.budgetBucket = normalizeBudgetBucket(values.budgetBucket, 'weekly');
    logGroceryPurchase(item, cost, {
      snapshot,
      purchasedDate: date,
      budgetBucket: item.budgetBucket
    });
  }

  async function deleteFinancePurchase(item) {
    const ok = await requestConfirm({
      title: item.archived ? 'Delete purchase' : 'Delete planned purchase',
      message: item.archived
        ? 'Delete this purchase from local history? This can be undone immediately.'
        : 'Delete this planned purchase? This can be undone immediately.',
      confirmLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    const snapshot = cloneData();
    const index = data.groceries.findIndex(
      (candidate) => String(candidate?.id) === String(item.id)
    );
    if (index < 0) return;
    data.groceries.splice(index, 1);
    saveData();
    updateGrocerySection();
    offerUndo(
      item.archived ? 'Purchase deleted.' : 'Planned purchase deleted.',
      snapshot
    );
  }

  async function editFinancePurchaseHistory(item) {
    const values = await openFormDialog({
      title: 'Edit purchase history',
      fields: [
        {
          name: 'name',
          label: 'Purchase name',
          value: item.name || '',
          required: true
        },
        {
          name: 'cost',
          label: 'Cost (SEK)',
          type: 'number',
          min: 0,
          step: 0.01,
          value: item.cost ?? item.originalCost ?? '',
          required: true
        },
        {
          name: 'purchasedDate',
          label: 'Purchase date (optional)',
          type: 'date',
          value: getFinanceDateInputValue(item.purchasedDate)
        },
        {
          name: 'budgetBucket',
          label: 'Budget envelope',
          type: 'select',
          value: normalizeBudgetBucket(
            item.budgetBucket,
            mapPurchaseBudgetBucket(item)
          ),
          options: getFinanceBucketOptions()
        }
      ],
      submitLabel: 'Save purchase'
    });
    if (!values) return;
    const name = values.name.trim();
    const cost = parseOptionalMoney(values.cost);
    const purchaseDate = values.purchasedDate
      ? parseLocalDateString(values.purchasedDate)
      : null;
    if (!name) {
      showToast('Enter a purchase name.');
      return;
    }
    if (cost === null || Number.isNaN(cost)) {
      showToast('Enter a valid cost.');
      return;
    }
    if (values.purchasedDate && !purchaseDate) {
      showToast('Enter a valid purchase date.');
      return;
    }
    const snapshot = cloneData();
    item.name = name;
    item.cost = cost;
    item.originalCost = cost;
    item.budgetBucket = normalizeBudgetBucket(values.budgetBucket, 'weekly');
    if (purchaseDate) purchaseDate.setHours(12, 0, 0, 0);
    item.purchasedDate = purchaseDate ? purchaseDate.toISOString() : null;
    saveData();
    updateGrocerySection();
    offerUndo('Purchase updated.', snapshot);
  }

  function createFinancePurchaseRow(item, { history = false } = {}) {
    const row = document.createElement(history ? 'div' : 'li');
    row.className = history ? 'finance-history-row' : 'finance-planned-row';
    const copy = document.createElement('div');
    copy.className = 'finance-row-copy';
    const title = document.createElement('strong');
    title.textContent =
      item.name || (history ? 'Purchase' : 'Unnamed purchase');
    copy.appendChild(title);
    const meta = document.createElement('span');
    const bucket = normalizeBudgetBucket(
      item.budgetBucket,
      mapPurchaseBudgetBucket(item)
    );
    const group = normalizeShoppingGroup(item);
    const cost = history ? (item.cost ?? item.originalCost) : item.estimate;
    const metaParts = [
      history
        ? formatOptionalSek(cost)
        : cost === null
          ? 'No estimate'
          : `Est. ${formatFinanceAmount(cost)}`,
      FINANCE_BUCKET_LABELS[bucket]
    ];
    if (!history) metaParts.push(FINANCE_PLANNING_GROUP_LABELS[group]);
    if (history) {
      const date = item.purchasedDate ? toLocalDate(item.purchasedDate) : null;
      metaParts.push(date ? formatLocalDateString(date) : 'Date missing');
    }
    meta.textContent = metaParts.join(' · ');
    copy.appendChild(meta);
    row.appendChild(copy);

    const actions = document.createElement('div');
    actions.className = 'finance-row-actions';
    if (history) {
      actions.appendChild(
        createFinanceActionButton('Edit', 'secondary', () =>
          editFinancePurchaseHistory(item)
        )
      );
    } else {
      actions.appendChild(
        createFinanceActionButton('Buy', 'primary', () =>
          buyFinancePlannedPurchase(item)
        )
      );
      actions.appendChild(
        createFinanceActionButton('Edit', 'secondary', () =>
          editFinancePlannedPurchase(item)
        )
      );
      actions.appendChild(
        createFinanceActionButton('Move', 'secondary', () =>
          moveFinancePlannedPurchase(item)
        )
      );
    }
    actions.appendChild(
      createFinanceActionButton('Delete', 'danger', () =>
        deleteFinancePurchase(item)
      )
    );
    row.appendChild(actions);
    return row;
  }

  function renderFinanceEnvelopes(snapshot) {
    const grid = document.getElementById('financeEnvelopeGrid');
    if (!grid) return;
    grid.replaceChildren();
    FINANCE_BUCKETS.forEach((bucket) => {
      const period = snapshot.periods[bucket];
      const card = document.createElement('article');
      card.className = `finance-envelope-card ${period.status}`;
      const heading = document.createElement('div');
      heading.className = 'finance-envelope-heading';
      const title = document.createElement('h3');
      title.textContent = FINANCE_BUCKET_LABELS[bucket];
      const periodLabel = document.createElement('span');
      periodLabel.textContent = period.periodLabel;
      heading.appendChild(title);
      heading.appendChild(periodLabel);
      card.appendChild(heading);
      const metrics = document.createElement('div');
      metrics.className = 'finance-envelope-metrics';
      metrics.appendChild(
        createFinanceMetric(
          'Base budget',
          formatFinanceAmount(period.baseBudget)
        )
      );
      metrics.appendChild(
        createFinanceMetric(
          'Carry-over',
          formatFinanceSignedAmount(period.openingCarry),
          'Signed opening balance'
        )
      );
      metrics.appendChild(
        createFinanceMetric('Spent', formatFinanceAmount(period.spending))
      );
      metrics.appendChild(
        createFinanceMetric(
          'Remaining',
          formatFinanceSignedAmount(period.remaining),
          period.paceRemaining >= 0
            ? `${formatFinanceAmount(period.paceRemaining)} per day available`
            : `${formatFinanceAmount(Math.abs(period.paceRemaining))} per day over pace`
        )
      );
      card.appendChild(metrics);
      const progress = document.createElement('div');
      progress.className = 'finance-envelope-progress';
      progress.setAttribute('role', 'progressbar');
      progress.setAttribute(
        'aria-label',
        `${FINANCE_BUCKET_LABELS[bucket]} spending`
      );
      progress.setAttribute('aria-valuemin', '0');
      progress.setAttribute(
        'aria-valuemax',
        String(Math.max(0, period.envelope))
      );
      progress.setAttribute(
        'aria-valuenow',
        String(Math.max(0, period.spending))
      );
      const fill = document.createElement('span');
      const ratio =
        period.envelope > 0
          ? Math.max(0, Math.min(1, period.spending / period.envelope))
          : period.spending > 0
            ? 1
            : 0;
      fill.style.width = `${ratio * 100}%`;
      progress.appendChild(fill);
      card.appendChild(progress);
      grid.appendChild(card);
    });
  }

  function renderFinanceOverview(snapshot) {
    const status = document.getElementById('financeOverviewStatus');
    if (status) {
      status.className = `finance-status-banner ${snapshot.overallStatus}`;
      status.textContent = `${snapshot.overallStatusLabel} · ${snapshot.monthly.periodLabel}`;
    }
    renderFinanceEnvelopes(snapshot);
    const planContainer = document.getElementById('financeOverviewPlans');
    if (planContainer) {
      planContainer.replaceChildren();
      const planned = (Array.isArray(data.groceries) ? data.groceries : [])
        .filter((item) => item && !item.archived)
        .sort((left, right) => {
          const leftGroup = FINANCE_PLANNING_GROUPS.indexOf(
            normalizeShoppingGroup(left)
          );
          const rightGroup = FINANCE_PLANNING_GROUPS.indexOf(
            normalizeShoppingGroup(right)
          );
          return (
            leftGroup - rightGroup ||
            String(left.name || '').localeCompare(String(right.name || ''))
          );
        });
      if (!planned.length) {
        const empty = document.createElement('p');
        empty.className = 'finance-empty-state';
        empty.textContent =
          'Nothing planned yet. Use Purchase planning when you want to think ahead.';
        planContainer.appendChild(empty);
      } else {
        planned.slice(0, 5).forEach((item) => {
          const row = document.createElement('div');
          row.className = 'finance-overview-plan-row';
          const copy = document.createElement('span');
          copy.textContent = item.name || 'Unnamed purchase';
          row.appendChild(copy);
          const detail = document.createElement('span');
          const bucket = normalizeBudgetBucket(
            item.budgetBucket,
            mapPurchaseBudgetBucket(item)
          );
          detail.textContent = `${item.estimate === null ? 'No estimate' : `Est. ${formatFinanceAmount(item.estimate)}`} · ${FINANCE_BUCKET_LABELS[bucket]}`;
          row.appendChild(detail);
          planContainer.appendChild(row);
        });
      }
    }
    const recurringContainer = document.getElementById(
      'financeOverviewRecurring'
    );
    if (recurringContainer) {
      recurringContainer.replaceChildren();
      const period = getPeriodBounds('monthly', new Date());
      const payments = ensureMonthlyRecurringPayments()
        .filter((payment) => payment.active && payment.amount >= 0)
        .sort((left, right) => {
          const leftDue = getRecurringDueDate(
            left,
            period.start.getFullYear(),
            period.start.getMonth()
          );
          const rightDue = getRecurringDueDate(
            right,
            period.start.getFullYear(),
            period.start.getMonth()
          );
          return (
            leftDue - rightDue ||
            String(left.name).localeCompare(String(right.name))
          );
        });
      if (!payments.length) {
        const empty = document.createElement('p');
        empty.className = 'finance-empty-state';
        empty.textContent = 'No active recurring payments.';
        recurringContainer.appendChild(empty);
      } else {
        payments.slice(0, 6).forEach((payment) => {
          const row = document.createElement('div');
          row.className = 'finance-overview-plan-row';
          const name = document.createElement('span');
          name.textContent = payment.name || 'Unnamed payment';
          row.appendChild(name);
          const due = getRecurringDueDate(
            payment,
            period.start.getFullYear(),
            period.start.getMonth()
          );
          const detail = document.createElement('span');
          detail.textContent = `${formatFinanceAmount(payment.amount)} · Due ${formatLocalDateString(due)}`;
          row.appendChild(detail);
          recurringContainer.appendChild(row);
        });
      }
    }
  }

  function renderFinancePlanning() {
    const groups = new Map([
      ['soon', document.getElementById('weeklyGroceryList')],
      ['later', document.getElementById('monthlyGroceryList')],
      ['someday', document.getElementById('biannualGroceryList')],
      ['recurring', document.getElementById('recurringGroceryList')]
    ]);
    const counts = new Map(FINANCE_PLANNING_GROUPS.map((group) => [group, 0]));
    groups.forEach((list, group) => {
      if (!list) return;
      list.replaceChildren();
      const items = (Array.isArray(data.groceries) ? data.groceries : [])
        .filter(
          (item) =>
            item && !item.archived && normalizeShoppingGroup(item) === group
        )
        .sort((left, right) =>
          String(left.name || '').localeCompare(String(right.name || ''))
        );
      counts.set(group, items.length);
      const section = list.closest('[data-planning-group]');
      if (section) section.hidden = items.length === 0;
      if (!items.length) return;
      items.forEach((item) => list.appendChild(createFinancePurchaseRow(item)));
    });
    const groupsContainer = document.getElementById('financePlanningGroups');
    if (groupsContainer) {
      let empty = document.getElementById('financePlanningEmpty');
      if (!empty) {
        empty = document.createElement('p');
        empty.id = 'financePlanningEmpty';
        empty.className = 'finance-empty-state';
        groupsContainer.appendChild(empty);
      }
      empty.hidden = Array.from(counts.values()).some((count) => count > 0);
      empty.textContent =
        'No planned purchases yet. Add one above or use Quick purchase for an expense already made.';
    }
    renderFinanceMigrationReview();
  }

  function renderFinanceMigrationReview() {
    const container = document.getElementById('financeMigrationReview');
    if (!container) return;
    container.replaceChildren();
    const review = getFinanceMigrationReview(data.groceries);
    container.hidden = review.length === 0;
    if (!review.length) return;
    const heading = document.createElement('h4');
    heading.textContent = 'Migration review needed';
    container.appendChild(heading);
    const explanation = document.createElement('p');
    explanation.textContent =
      'Older planned items marked Recurring were not silently converted. Choose whether each is a fixed payment or another planning horizon.';
    container.appendChild(explanation);
    review.forEach((candidate) => {
      const item = getFinancePurchaseById(candidate.purchaseId);
      if (!item) return;
      const row = document.createElement('div');
      row.className = 'finance-migration-row';
      const copy = document.createElement('span');
      copy.textContent = `${candidate.name || 'Unnamed purchase'} · ${candidate.estimate === null ? 'No estimate' : formatFinanceAmount(candidate.estimate)}`;
      row.appendChild(copy);
      const actions = document.createElement('div');
      actions.className = 'finance-row-actions';
      const convert = createFinanceActionButton(
        'Convert to fixed payment',
        'secondary',
        async () => {
          const values = await openFormDialog({
            title: 'Convert to fixed payment',
            fields: [
              {
                name: 'amount',
                label: 'Monthly amount (SEK)',
                type: 'number',
                min: 0,
                step: 0.01,
                value: candidate.estimate ?? '',
                required: true
              },
              {
                name: 'dueDay',
                label: 'Due day (optional)',
                type: 'number',
                min: 1,
                max: 31,
                step: 1
              },
              {
                name: 'effectiveDate',
                label: 'Effective date',
                type: 'date',
                value: formatLocalDateString(new Date()),
                required: true
              }
            ],
            submitLabel: 'Convert'
          });
          if (!values) return;
          const amount = parseOptionalMoney(values.amount);
          const effectiveDate = parseLocalDateString(values.effectiveDate);
          if (amount === null || Number.isNaN(amount) || !effectiveDate) {
            showToast('Enter a valid amount and effective date.');
            return;
          }
          const snapshot = cloneData();
          const payment = normalizeRecurringPayment({
            id: uuid(),
            name: item.name,
            amount,
            dueDay: values.dueDay,
            effectiveDate: formatLocalDateString(effectiveDate),
            active: true
          });
          ensureMonthlyRecurringPayments().push(payment);
          item.migrationResolution = 'fixed-payment';
          item.migrationResolvedAt = new Date().toISOString();
          item.archived = true;
          saveData();
          updateGrocerySection();
          offerUndo('Recurring item converted to a fixed payment.', snapshot);
        }
      );
      actions.appendChild(convert);
      actions.appendChild(
        createFinanceActionButton('Reassign horizon', 'secondary', async () => {
          const values = await openFormDialog({
            title: 'Reassign planned purchase',
            fields: [
              {
                name: 'planningGroup',
                label: 'Planning horizon',
                type: 'select',
                value: 'later',
                options: getFinancePlanningOptions(false)
              }
            ],
            submitLabel: 'Reassign'
          });
          if (!values) return;
          const snapshot = cloneData();
          item.migrationResolution = 'planning-horizon';
          item.planningGroup = normalizePlanningGroup(
            values.planningGroup,
            'later'
          );
          item.shoppingGroup = item.planningGroup;
          item.budgetBucket = mapPurchaseBudgetBucket({
            planningGroup: item.planningGroup
          });
          saveData();
          updateGrocerySection();
          offerUndo('Recurring item reassigned.', snapshot);
        })
      );
      row.appendChild(actions);
      container.appendChild(row);
    });
  }

  function renderFinanceRecurringPayments() {
    const container = document.getElementById('financeRecurringList');
    if (!container) return;
    container.replaceChildren();
    const payments = ensureMonthlyRecurringPayments()
      .slice()
      .sort((left, right) => {
        if (left.active !== right.active) return left.active ? -1 : 1;
        return String(left.name || '').localeCompare(String(right.name || ''));
      });
    if (!payments.length) {
      const empty = document.createElement('p');
      empty.className = 'finance-empty-state';
      empty.textContent = 'No fixed costs yet.';
      container.appendChild(empty);
      return;
    }
    const period = getPeriodBounds('monthly', new Date());
    payments.forEach((payment) => {
      const row = document.createElement('div');
      row.className = `finance-recurring-row${payment.active ? '' : ' paused'}`;
      const copy = document.createElement('div');
      copy.className = 'finance-row-copy';
      const title = document.createElement('strong');
      title.textContent = payment.name || 'Unnamed payment';
      copy.appendChild(title);
      const detail = document.createElement('span');
      const due = getRecurringDueDate(
        payment,
        period.start.getFullYear(),
        period.start.getMonth()
      );
      const dueLabel = payment.dueDay
        ? `Due ${formatLocalDateString(due)}`
        : 'No due day';
      detail.textContent = `${formatFinanceAmount(payment.amount)} · ${dueLabel} · ${payment.active ? 'Active' : 'Paused'}`;
      copy.appendChild(detail);
      row.appendChild(copy);
      const actions = document.createElement('div');
      actions.className = 'finance-row-actions';
      actions.appendChild(
        createFinanceActionButton('Edit', 'secondary', () =>
          editFinanceRecurringPayment(payment)
        )
      );
      actions.appendChild(
        createFinanceActionButton(
          payment.active ? 'Pause' : 'Resume',
          'secondary',
          () => {
            const snapshot = cloneData();
            payment.active = !payment.active;
            payment.paused = !payment.active;
            saveData();
            updateGrocerySection();
            offerUndo(
              payment.active
                ? 'Recurring payment resumed.'
                : 'Recurring payment paused.',
              snapshot
            );
          }
        )
      );
      actions.appendChild(
        createFinanceActionButton('Delete', 'danger', () =>
          deleteFinanceRecurringPayment(payment)
        )
      );
      row.appendChild(actions);
      container.appendChild(row);
    });
  }

  async function editFinanceRecurringPayment(payment) {
    const values = await openFormDialog({
      title: 'Edit recurring payment',
      fields: [
        {
          name: 'name',
          label: 'Payment name',
          value: payment.name || '',
          required: true
        },
        {
          name: 'amount',
          label: 'Amount (SEK)',
          type: 'number',
          min: 0,
          step: 0.01,
          value: payment.amount,
          required: true
        },
        {
          name: 'dueDay',
          label: 'Due day (optional)',
          type: 'number',
          min: 1,
          max: 31,
          step: 1,
          value: payment.dueDay ?? ''
        },
        {
          name: 'effectiveDate',
          label: 'Effective date',
          type: 'date',
          value: payment.effectiveDate || formatLocalDateString(new Date()),
          required: true
        },
        {
          name: 'endDate',
          label: 'End date (optional)',
          type: 'date',
          value: payment.endDate || ''
        },
        {
          name: 'active',
          label: 'Active',
          type: 'select',
          value: payment.active ? 'true' : 'false',
          options: [
            { value: 'true', label: 'Active' },
            { value: 'false', label: 'Paused' }
          ]
        }
      ],
      submitLabel: 'Save payment'
    });
    if (!values) return;
    const name = values.name.trim();
    const amount = parseOptionalMoney(values.amount);
    const effectiveDate = parseLocalDateString(values.effectiveDate);
    const endDate = values.endDate
      ? parseLocalDateString(values.endDate)
      : null;
    if (
      !name ||
      amount === null ||
      Number.isNaN(amount) ||
      !effectiveDate ||
      (values.endDate && !endDate)
    ) {
      showToast('Enter a valid name, amount, and date range.');
      return;
    }
    if (endDate && endDate < effectiveDate) {
      showToast('End date must be on or after the effective date.');
      return;
    }
    const snapshot = cloneData();
    payment.name = name;
    payment.amount = amount;
    payment.dueDay = values.dueDay
      ? Math.min(31, Math.max(1, Math.round(Number(values.dueDay))))
      : null;
    payment.effectiveDate = formatLocalDateString(effectiveDate);
    payment.endDate = endDate ? formatLocalDateString(endDate) : '';
    payment.active = values.active === 'true';
    payment.paused = !payment.active;
    saveData();
    updateGrocerySection();
    offerUndo('Recurring payment updated.', snapshot);
  }

  async function deleteFinanceRecurringPayment(payment) {
    const ok = await requestConfirm({
      title: 'Delete recurring payment',
      message: 'Delete this fixed cost? Past purchase history is not affected.',
      confirmLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    const snapshot = cloneData();
    const index = data.monthlyRecurringPayments.findIndex(
      (candidate) => String(candidate?.id) === String(payment.id)
    );
    if (index < 0) return;
    data.monthlyRecurringPayments.splice(index, 1);
    saveData();
    updateGrocerySection();
    offerUndo('Recurring payment deleted.', snapshot);
  }

  function renderFinanceHistory() {
    const list = document.getElementById('financeHistoryList');
    const legacyList = document.getElementById('archivedGroceryList');
    if (!list) return;
    const now = new Date();
    const periods = {
      'current-week': getPeriodBounds('weekly', now),
      'current-month': getPeriodBounds('monthly', now),
      'current-six-month': getPeriodBounds('biannual', now)
    };
    const period = periods[financeHistoryPeriod];
    const purchases = (Array.isArray(data.groceries) ? data.groceries : [])
      .filter((item) => {
        if (!item || !item.archived) return false;
        const bucket = normalizeBudgetBucket(
          item.budgetBucket,
          mapPurchaseBudgetBucket(item)
        );
        if (financeHistoryBucket !== 'all' && bucket !== financeHistoryBucket)
          return false;
        if (!period) return true;
        const date = item.purchasedDate
          ? toLocalDate(item.purchasedDate)
          : null;
        return (
          date &&
          !Number.isNaN(date.getTime()) &&
          date >= period.start &&
          date < period.end
        );
      })
      .sort(
        (left, right) =>
          (toLocalDate(right.purchasedDate)?.getTime() || 0) -
          (toLocalDate(left.purchasedDate)?.getTime() || 0)
      );
    const total = purchases.reduce((sum, item) => {
      const cost = parseOptionalMoney(item.cost ?? item.originalCost);
      return sum + (cost === null || Number.isNaN(cost) ? 0 : cost);
    }, 0);
    const totals = document.getElementById('financeHistoryTotals');
    if (totals)
      totals.textContent = `${purchases.length} purchase${purchases.length === 1 ? '' : 's'} · ${formatFinanceAmount(total)}`;
    list.replaceChildren();
    if (!purchases.length) {
      const empty = document.createElement('p');
      empty.className = 'finance-empty-state';
      empty.textContent = 'No purchases match these filters.';
      list.appendChild(empty);
    } else {
      purchases.forEach((item) =>
        list.appendChild(createFinancePurchaseRow(item, { history: true }))
      );
    }
    if (legacyList) {
      legacyList.replaceChildren();
      purchases.forEach((item) => {
        const row = document.createElement('li');
        row.textContent = `${item.name || 'Purchase'} - ${formatOptionalSek(item.cost ?? item.originalCost)}`;
        legacyList.appendChild(row);
      });
    }
  }

  function renderFinanceSettings(snapshot) {
    const fields = {
      weekly: ['financeBudgetWeekly', 'financeCarryWeekly'],
      monthly: ['financeBudgetMonthly', 'financeCarryMonthly'],
      biannual: ['financeBudgetBiannual', 'financeCarryBiannual']
    };
    FINANCE_BUCKETS.forEach((bucket) => {
      const period = snapshot.periods[bucket];
      const [budgetId, carryId] = fields[bucket];
      const budgetInput = document.getElementById(budgetId);
      const carryInput = document.getElementById(carryId);
      if (budgetInput && document.activeElement !== budgetInput)
        budgetInput.value = period.baseBudget;
      if (carryInput && document.activeElement !== carryInput)
        carryInput.value = period.openingCarry;
    });
  }

  function openMobileFinanceQuickPurchaseSheet() {
    const sheet = createMobileSheet('Quick purchase', {
      className: 'mobile-finance-quick-sheet',
      description: 'Log a direct expense against one budget envelope.'
    });
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Purchase name';
    const costInput = document.createElement('input');
    costInput.type = 'number';
    costInput.min = '0';
    costInput.step = '0.01';
    costInput.inputMode = 'decimal';
    costInput.placeholder = 'Cost (SEK)';
    const bucketSelect = createMobileSelect(
      getFinanceBucketOptions(),
      'weekly'
    );
    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.value = formatLocalDateString(new Date());
    sheet.body.appendChild(createMobileField('Purchase name', nameInput));
    sheet.body.appendChild(createMobileField('Cost (SEK)', costInput));
    sheet.body.appendChild(createMobileField('Budget envelope', bucketSelect));
    sheet.body.appendChild(createMobileField('Purchase date', dateInput));
    sheet.addAction('Log purchase', 'primary', () => {
      const date = parseLocalDateString(dateInput.value);
      const cost = parseOptionalMoney(costInput.value);
      if (
        !nameInput.value.trim() ||
        cost === null ||
        Number.isNaN(cost) ||
        !date
      ) {
        showToast('Enter a name, valid cost, and date.');
        return;
      }
      createAndLogGroceryPurchase({
        name: nameInput.value.trim(),
        budgetBucket: bucketSelect.value,
        cost,
        purchasedDate: date
      });
      sheet.close();
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function openMobileFinanceBudgetSheet() {
    const sheet = createMobileSheet('Budget adjustment', {
      className: 'mobile-finance-budget-sheet',
      description: 'Adjust current base budgets and signed opening carry.'
    });
    const inputs = {};
    const snapshot = getFinanceSnapshot(new Date(), { persist: false });
    FINANCE_BUCKETS.forEach((bucket) => {
      const title = document.createElement('h4');
      title.textContent = FINANCE_BUCKET_LABELS[bucket];
      sheet.body.appendChild(title);
      const budget = document.createElement('input');
      budget.type = 'number';
      budget.min = '0';
      budget.step = '0.01';
      budget.value = snapshot.periods[bucket].baseBudget;
      const carry = document.createElement('input');
      carry.type = 'number';
      carry.step = '0.01';
      carry.value = snapshot.periods[bucket].openingCarry;
      inputs[bucket] = { budget, carry };
      sheet.body.appendChild(
        createMobileField(
          `${FINANCE_BUCKET_LABELS[bucket]} base budget (SEK)`,
          budget
        )
      );
      sheet.body.appendChild(
        createMobileField(
          `${FINANCE_BUCKET_LABELS[bucket]} opening carry (SEK)`,
          carry
        )
      );
    });
    sheet.addAction('Save adjustments', 'primary', () => {
      const values = {};
      for (const bucket of FINANCE_BUCKETS) {
        const budget = parseOptionalMoney(inputs[bucket].budget.value);
        const carry = parseFinanceMoney(inputs[bucket].carry.value, {
          allowNegative: true
        });
        if (
          budget === null ||
          Number.isNaN(budget) ||
          carry === null ||
          Number.isNaN(carry)
        ) {
          showToast('Enter valid budget values.');
          return;
        }
        values[bucket] = { budget, carry };
      }
      const before = cloneData();
      const current = normalizeFinanceState(data.finance, data, new Date());
      FINANCE_BUCKETS.forEach((bucket) => {
        current.budgets[bucket].baseBudget = values[bucket].budget;
        current.budgets[bucket].amount = values[bucket].budget;
        current.budgets[bucket].openingCarry = values[bucket].carry;
        current.budgets[bucket].carry = values[bucket].carry;
      });
      data.finance = current;
      Object.assign(data, syncLegacyFinanceFields(data, current));
      saveData();
      updateGrocerySection();
      offerUndo('Budget adjustments saved.', before);
      sheet.close();
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function bindFinanceControls() {
    if (financeControlsBound) return;
    financeControlsBound = true;
    document.querySelectorAll('[data-finance-view]').forEach((button) => {
      button.addEventListener('click', () =>
        setFinanceView(button.dataset.financeView)
      );
    });
    document.querySelectorAll('[data-finance-action]').forEach((button) => {
      button.addEventListener('click', () => {
        const action = button.dataset.financeAction;
        if (action === 'wealth') return setFinanceView('wealth');
        if (action === 'history')
          return setFinanceView('spending', 'financeHistoryCard');
        if (action === 'recurring')
          return setFinanceView('spending', 'financeRecurringCard');
        if (action === 'budget-settings')
          return setFinanceView('spending', 'financeBudgetSettings');
        setFinanceView('spending');
      });
    });
    const quickForm = document.getElementById('financeQuickPurchaseForm');
    if (quickForm) {
      quickForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const name = document
          .getElementById('financeQuickPurchaseName')
          ?.value.trim();
        const cost = parseOptionalMoney(
          document.getElementById('financeQuickPurchaseCost')?.value
        );
        const bucket = document.getElementById(
          'financeQuickPurchaseBucket'
        )?.value;
        const dateInput = document.getElementById('financeQuickPurchaseDate');
        const date = parseLocalDateString(dateInput?.value);
        if (!name || cost === null || Number.isNaN(cost) || !date) {
          showToast('Enter a purchase name, valid cost, and date.');
          return;
        }
        createAndLogGroceryPurchase({
          name,
          budgetBucket: bucket,
          cost,
          purchasedDate: date
        });
        quickForm.reset();
        if (dateInput) dateInput.value = formatLocalDateString(new Date());
      });
    }
    const planningForm = document.getElementById('groceryForm');
    if (planningForm) {
      planningForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const name = document.getElementById('groceryName')?.value.trim();
        const group = normalizePlanningGroup(
          document.getElementById('groceryGroup')?.value,
          'soon'
        );
        const bucket = normalizeBudgetBucket(
          document.getElementById('groceryBudgetBucket')?.value,
          mapPurchaseBudgetBucket({ shoppingGroup: group })
        );
        const estimate = parseOptionalMoney(
          document.getElementById('groceryEstimate')?.value
        );
        if (!name) {
          showToast('Enter an item name.');
          return;
        }
        if (Number.isNaN(estimate)) {
          showToast('Enter a valid estimate.');
          return;
        }
        data.groceries.push({
          id: uuid(),
          name,
          planningGroup: group,
          shoppingGroup: group,
          budgetBucket: bucket,
          estimate,
          archived: false,
          purchasedDate: null,
          createdAt: new Date().toISOString()
        });
        saveData();
        planningForm.reset();
        updateGrocerySection();
        showToast('Purchase added to the plan.');
      });
    }
    const recurringForm = document.getElementById('financeRecurringForm');
    if (recurringForm) {
      recurringForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const name = document
          .getElementById('financeRecurringName')
          ?.value.trim();
        const amount = parseOptionalMoney(
          document.getElementById('financeRecurringAmount')?.value
        );
        const dueDay = document.getElementById('financeRecurringDueDay')?.value;
        const effective = parseLocalDateString(
          document.getElementById('financeRecurringEffectiveDate')?.value
        );
        const endValue = document.getElementById(
          'financeRecurringEndDate'
        )?.value;
        const end = endValue ? parseLocalDateString(endValue) : null;
        if (
          !name ||
          amount === null ||
          Number.isNaN(amount) ||
          !effective ||
          (endValue && !end)
        ) {
          showToast('Enter a valid payment name, amount, and date range.');
          return;
        }
        if (end && end < effective) {
          showToast('End date must be on or after the effective date.');
          return;
        }
        const snapshot = cloneData();
        data.monthlyRecurringPayments.push(
          normalizeRecurringPayment({
            id: uuid(),
            name,
            amount,
            dueDay,
            effectiveDate: formatLocalDateString(effective),
            endDate: end ? formatLocalDateString(end) : '',
            active:
              document.getElementById('financeRecurringActive')?.checked !==
              false
          })
        );
        saveData();
        recurringForm.reset();
        const effectiveInput = document.getElementById(
          'financeRecurringEffectiveDate'
        );
        if (effectiveInput)
          effectiveInput.value = formatLocalDateString(new Date());
        updateGrocerySection();
        offerUndo('Recurring payment added.', snapshot);
      });
    }
    const budgetForm = document.getElementById('financeBudgetSettingsForm');
    if (budgetForm) {
      budgetForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const values = {};
        for (const bucket of FINANCE_BUCKETS) {
          const budgetId =
            bucket === 'weekly'
              ? 'financeBudgetWeekly'
              : bucket === 'monthly'
                ? 'financeBudgetMonthly'
                : 'financeBudgetBiannual';
          const carryId =
            bucket === 'weekly'
              ? 'financeCarryWeekly'
              : bucket === 'monthly'
                ? 'financeCarryMonthly'
                : 'financeCarryBiannual';
          const budget = parseOptionalMoney(
            document.getElementById(budgetId)?.value
          );
          const carry = parseFinanceMoney(
            document.getElementById(carryId)?.value,
            { allowNegative: true }
          );
          if (
            budget === null ||
            Number.isNaN(budget) ||
            carry === null ||
            Number.isNaN(carry)
          ) {
            showToast('Enter valid budget values.');
            return;
          }
          values[bucket] = { budget, carry };
        }
        const snapshot = cloneData();
        const current = normalizeFinanceState(data.finance, data, new Date());
        FINANCE_BUCKETS.forEach((bucket) => {
          current.budgets[bucket].baseBudget = values[bucket].budget;
          current.budgets[bucket].amount = values[bucket].budget;
          current.budgets[bucket].openingCarry = values[bucket].carry;
          current.budgets[bucket].carry = values[bucket].carry;
        });
        data.finance = current;
        Object.assign(data, syncLegacyFinanceFields(data, current));
        saveData();
        updateGrocerySection();
        offerUndo('Budget settings saved.', snapshot);
      });
    }
    const historyPeriod = document.getElementById('financeHistoryPeriod');
    const historyBucket = document.getElementById('financeHistoryBucket');
    historyPeriod?.addEventListener('change', () => {
      financeHistoryPeriod = historyPeriod.value;
      renderFinanceHistory();
    });
    historyBucket?.addEventListener('change', () => {
      financeHistoryBucket = historyBucket.value;
      renderFinanceHistory();
    });
    document
      .getElementById('financeHistoryClear')
      ?.addEventListener('click', () => {
        financeHistoryPeriod = 'all';
        financeHistoryBucket = 'all';
        if (historyPeriod) historyPeriod.value = 'all';
        if (historyBucket) historyBucket.value = 'all';
        renderFinanceHistory();
      });
    document.querySelectorAll('[data-wealth-range]').forEach((button) => {
      button.addEventListener('click', () => {
        financeWealthRange = button.dataset.wealthRange || 'all';
        document
          .querySelectorAll('[data-wealth-range]')
          .forEach((candidate) => {
            candidate.classList.toggle('active', candidate === button);
          });
        updateWealthDashboard();
      });
    });
    document
      .getElementById('financeQuickPurchaseMobileButton')
      ?.addEventListener('click', openMobileFinanceQuickPurchaseSheet);
    document
      .getElementById('financeRecurringMobileButton')
      ?.addEventListener('click', _openMobileRecurringPaymentSheet);
    document
      .getElementById('financeBudgetMobileButton')
      ?.addEventListener('click', openMobileFinanceBudgetSheet);
    document
      .getElementById('wealthSnapshotMobileButton')
      ?.addEventListener('click', openMobileWealthSnapshotSheet);
    document
      .getElementById('wealthUpdateButton')
      ?.addEventListener('click', openMobileWealthUpdateSheet);
    document
      .getElementById('wealthGoalOpenButton')
      ?.addEventListener('click', openMobileWealthGoalSheet);
    document
      .getElementById('wealthGoalEditButton')
      ?.addEventListener('click', openMobileWealthGoalSheet);
    document
      .getElementById('wealthAccountMobileButton')
      ?.addEventListener('click', openMobileWealthAccountSheet);
    document
      .getElementById('wealthHistoryToggle')
      ?.addEventListener('click', (event) => {
        wealthHistoryExpanded = !wealthHistoryExpanded;
        const button = event.currentTarget;
        const region = document.getElementById('wealthHistoryRegion');
        button.setAttribute(
          'aria-expanded',
          wealthHistoryExpanded ? 'true' : 'false'
        );
        button.textContent = wealthHistoryExpanded
          ? 'Hide history chart'
          : 'Show history chart';
        if (region) region.hidden = !wealthHistoryExpanded;
        if (wealthHistoryExpanded && wealthChartInstance) {
          window.requestAnimationFrame(() => wealthChartInstance?.resize());
        }
      });
    const wealthHistoryToggle = document.getElementById('wealthHistoryToggle');
    const wealthHistoryRegion = document.getElementById('wealthHistoryRegion');
    if (wealthHistoryToggle && wealthHistoryRegion) {
      wealthHistoryRegion.hidden = isMobileViewport();
      wealthHistoryToggle.setAttribute(
        'aria-expanded',
        isMobileViewport() ? 'false' : 'true'
      );
      wealthHistoryToggle.textContent = isMobileViewport()
        ? 'Show history chart'
        : 'Hide history chart';
    }
    const wealthAccountForm = document.getElementById('wealthAccountForm');
    wealthAccountForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const result = saveWealthAccountValues(
        {
          name: document.getElementById('wealthAccountName')?.value,
          kind: document.getElementById('wealthAccountKind')?.value,
          category: document.getElementById('wealthAccountCategory')?.value
        },
        editingWealthAccountId
      );
      if (!result.ok) {
        showToast(wealthSaveError(result.reason));
        return;
      }
      editingWealthAccountId = null;
      wealthAccountForm.reset();
      const categoryInput = document.getElementById('wealthAccountCategory');
      if (categoryInput) categoryInput.value = 'other';
      const submit = wealthAccountForm.querySelector('button[type="submit"]');
      if (submit) submit.textContent = 'Add account';
    });
    const wealthCsvFile = document.getElementById('wealthCsvFile');
    document
      .getElementById('wealthCsvPreviewButton')
      ?.addEventListener('click', async () => {
        const file = wealthCsvFile?.files?.[0];
        if (!file) {
          showToast('Choose a CSV file first.');
          return;
        }
        try {
          const text = await file.text();
          pendingWealthCsvPreview = previewWealthCsvImport(text, {
            accounts: data.wealthAccounts,
            history: data.wealthHistory
          });
          renderWealthCsvPreview(pendingWealthCsvPreview);
        } catch (error) {
          pendingWealthCsvPreview = null;
          renderWealthCsvPreview(null);
          showToast('Could not read that CSV file.');
        }
      });
    document
      .getElementById('wealthCsvApplyButton')
      ?.addEventListener('click', async () => {
        if (!pendingWealthCsvPreview?.ok) {
          showToast('Preview a valid CSV before importing.');
          return;
        }
        const before = cloneData();
        const projectionNow = new Date();
        const previousPlan = calculateWealthGoalTrajectory(
          data.wealthHistory,
          data.wealthGoal || makeDefaultWealthGoal(),
          { now: projectionNow }
        );
        const result = applyWealthCsvImport(data, pendingWealthCsvPreview, {
          replaceExistingDates:
            document.getElementById('wealthCsvReplace')?.checked === true
        });
        if (!result.ok) {
          showToast('The CSV preview is no longer valid. Preview it again.');
          return;
        }
        data = result.state;
        if (result.importedDates.length) {
          const nextPlan = calculateWealthGoalTrajectory(
            data.wealthHistory,
            data.wealthGoal || makeDefaultWealthGoal(),
            { now: projectionNow }
          );
          setWealthProjectionUpdateNotice({
            previousPlan,
            nextPlan,
            date:
              result.importedDates.length === 1 ? result.importedDates[0] : '',
            action:
              result.replacedDates.length === result.importedDates.length
                ? 'updated'
                : 'added',
            count: result.importedDates.length
          });
        }
        saveData();
        pendingWealthCsvPreview = null;
        renderWealthCsvPreview(null);
        if (wealthCsvFile) wealthCsvFile.value = '';
        refreshAllViews();
        offerUndo(
          `Imported ${result.importedDates.length} wealth date${result.importedDates.length === 1 ? '' : 's'}.`,
          before
        );
        if (isMobileViewport()) showToast('Wealth CSV imported.');
      });
  }

  function updateGrocerySection(force = false) {
    if (activeSectionId !== 'grocery') return;
    if (!force) {
      if (groceryRenderQueued) return;
      groceryRenderQueued = true;
      scheduleRender(() => {
        groceryRenderQueued = false;
        updateGrocerySection(true);
      });
      return;
    }
    bindFinanceControls();
    const snapshot = getFinanceSnapshot(new Date());
    document.querySelectorAll('[data-finance-view-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.financeViewPanel !== financeActiveView;
    });
    document.querySelectorAll('[data-finance-view]').forEach((tab) => {
      const active = tab.dataset.financeView === financeActiveView;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    renderFinanceOverview(snapshot);
    renderFinancePlanning();
    renderFinanceRecurringPayments();
    renderFinanceHistory();
    renderFinanceSettings(snapshot);
    renderWealthHistoryTable();
    renderWealthAccounts();
    updateWealthDashboard();
    renderWealthCsvPreview(pendingWealthCsvPreview);
  }

  // Render reports section including monthly heatmap and per-project burndown charts. This
  // function is called whenever navigating to the Reports section or when data is
  // updated (e.g., after modifying entries). It recomputes the heatmap for the
  // current month and builds burndown charts for each project using Chart.js.
  function updateAnalyticsSection() {
    const heatmapContainer = document.getElementById('heatmapContainer');
    const burndownContainer = document.getElementById('burndownContainer');
    if (!heatmapContainer || !burndownContainer) return;
    const isMobile =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 640px)').matches;
    const chartsAvailable = typeof Chart !== 'undefined';
    const truncateLabel = (label, maxLen = 18) => {
      const text = String(label ?? '');
      if (text.length <= maxLen) return text;
      if (maxLen <= 3) return text.slice(0, Math.max(0, maxLen));
      return text.slice(0, maxLen - 3) + '...';
    };
    // On mobile, give charts a minimum width and allow horizontal scrolling to avoid
    // squished/stretched plots when there are many labels.
    const wrapChartForMobile = (canvas, minWidth = 680) => {
      if (!isMobile) return canvas;
      const scroll = document.createElement('div');
      scroll.style.overflowX = 'auto';
      scroll.style.webkitOverflowScrolling = 'touch';
      const inner = document.createElement('div');
      inner.style.minWidth = minWidth + 'px';
      inner.appendChild(canvas);
      scroll.appendChild(inner);
      return scroll;
    };
    // Clear previous contents
    destroyChartsIn(heatmapContainer);
    destroyChartsIn(burndownContainer);
    heatmapContainer.innerHTML = '';
    burndownContainer.innerHTML = '';
    // ---------- Build monthly heatmap ----------
    // Determine the start and end of the current month
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const daysInMonth = lastDay.getDate();
    // Accumulate hours per day
    const hoursPerDay = {};
    // Initialize to zero for each day of month
    for (let d = 1; d <= daysInMonth; d++) {
      hoursPerDay[d] = 0;
    }
    data.entries.forEach((entry) => {
      if (entry.isRunning || !entry.duration) return;
      const start = new Date(entry.startTime);
      if (start.getFullYear() === year && start.getMonth() === month) {
        const day = start.getDate();
        hoursPerDay[day] = (hoursPerDay[day] || 0) + entry.duration / 3600;
      }
    });
    // Compute maximum hours for scaling colors
    let maxHours = 0;
    Object.values(hoursPerDay).forEach((h) => {
      if (h > maxHours) maxHours = h;
    });
    // Build a 7-column table starting on Monday (0=Monday). We will map JS getDay (0=Sunday) to Monday start.
    const heatmapTable = document.createElement('table');
    heatmapTable.style.width = '100%';
    heatmapTable.style.borderCollapse = 'collapse';
    const headerRow = document.createElement('tr');
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((dName) => {
      const th = document.createElement('th');
      th.textContent = dName;
      th.style.textAlign = 'center';
      th.style.padding = '0.25rem';
      th.style.fontSize = '0.75rem';
      headerRow.appendChild(th);
    });
    heatmapTable.appendChild(headerRow);
    // Determine the weekday index of the first day (0=Monday, 6=Sunday)
    const firstDow = (firstDay.getDay() + 6) % 7;
    let currentDay = 1;
    // We'll build up to 6 rows to cover all days
    for (let week = 0; week < 6; week++) {
      const tr = document.createElement('tr');
      for (let dow = 0; dow < 7; dow++) {
        const td = document.createElement('td');
        td.style.border = '1px solid #e2e8f0';
        td.style.height = '1.5rem';
        td.style.textAlign = 'center';
        td.style.fontSize = '0.7rem';
        // Determine if this cell corresponds to a valid day
        const cellIndex = week * 7 + dow;
        if (cellIndex >= firstDow && currentDay <= daysInMonth) {
          const dayNum = currentDay;
          const hours = hoursPerDay[dayNum] || 0;
          // Colour intensity based on hours
          let alpha;
          if (maxHours > 0) {
            alpha = 0.1 + 0.8 * (hours / maxHours);
          } else {
            alpha = 0;
          }
          td.style.backgroundColor = `rgba(59, 130, 246, ${alpha.toFixed(2)})`;
          // Display day number and hours (optional)
          const spanDay = document.createElement('div');
          spanDay.textContent = dayNum.toString();
          spanDay.style.fontWeight = '600';
          const spanHrs = document.createElement('div');
          spanHrs.textContent = hours > 0 ? hours.toFixed(1) + 'h' : '';
          spanHrs.style.fontSize = '0.6rem';
          td.appendChild(spanDay);
          td.appendChild(spanHrs);
          currentDay++;
        } else {
          td.textContent = '';
        }
        tr.appendChild(td);
      }
      heatmapTable.appendChild(tr);
      if (currentDay > daysInMonth) break;
    }
    heatmapContainer.appendChild(heatmapTable);
    // ---------- Build hours by project bar chart ----------
    // Compute total hours worked per project in the current month
    const monthByProject = data.projects
      .map((project) => {
        const sp = computeProjectStats(project);
        const worked = sp.monthlyHours || 0;
        const target = sp.monthlyTargetConst || 0;
        return {
          name: project.name,
          worked,
          target,
          deficit: target - worked
        };
      })
      .filter((row) => row.worked > 0 || row.target > 0);
    monthByProject.sort(
      (a, b) => b.deficit - a.deficit || a.name.localeCompare(b.name)
    );
    const barLabels = monthByProject.map((row) => row.name);
    const barHours = monthByProject.map((row) => row.worked);
    const barTargets = monthByProject.map((row) => row.target);
    if (barLabels.length > 0 && chartsAvailable) {
      const barCard = document.createElement('div');
      barCard.style.marginBottom = '1rem';
      const barTitle = document.createElement('h3');
      barTitle.style.margin = '0 0 0.5rem 0';
      barTitle.style.fontSize = '1.1rem';
      barTitle.style.fontWeight = '600';
      barTitle.textContent = 'Hours by Project (This Month)';
      barCard.appendChild(barTitle);
      const barCanvas = document.createElement('canvas');
      barCanvas.height = isMobile ? Math.max(220, barLabels.length * 28) : 200;
      barCard.appendChild(wrapChartForMobile(barCanvas));
      heatmapContainer.appendChild(barCard);
      const ctxBar = barCanvas.getContext('2d');
      const displayBarLabels = isMobile
        ? barLabels.map((label) => truncateLabel(label, 18))
        : barLabels;
      createChartIfAvailable(ctxBar, {
        type: 'bar',
        data: {
          labels: displayBarLabels,
          datasets: [
            {
              label: 'Hours Worked',
              data: barHours,
              backgroundColor: '#3b82f6',
              borderColor: '#3b82f6',
              borderWidth: 1
            },
            {
              label: 'Target Hours',
              data: barTargets,
              backgroundColor: '#94a3b8',
              borderColor: '#94a3b8',
              borderWidth: 1
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          indexAxis: isMobile ? 'y' : 'x',
          layout: { padding: { left: 0, right: 0, top: 0, bottom: 0 } },
          scales: isMobile
            ? {
                x: {
                  beginAtZero: true,
                  title: { display: true, text: 'Hours' }
                },
                y: {
                  title: { display: false },
                  ticks: { autoSkip: false, font: { size: 10 } }
                }
              }
            : {
                x: { title: { display: false }, ticks: { autoSkip: false } },
                y: {
                  beginAtZero: true,
                  title: { display: true, text: 'Hours' }
                }
              },
          plugins: {
            legend: {
              display: true,
              position: 'bottom',
              labels: isMobile
                ? { boxWidth: 10, font: { size: 10 } }
                : undefined
            }
          }
        }
      });
    }

    // ---------- Build daily hours line chart for the current month ----------
    // This chart shows how many hours were worked each day of the current month and compares to the
    // average daily target (monthlyTargetConst / daysInMonth) aggregated across all projects.
    // Compute daily hours across all projects
    const dailyLabels = [];
    const dailyHoursData = [];
    const dailyTargetData = [];
    const monthTargetTotal = monthByProject.reduce(
      (sum, row) => sum + (row.target || 0),
      0
    );
    const dayTarget = daysInMonth > 0 ? monthTargetTotal / daysInMonth : 0;
    for (let d = 1; d <= daysInMonth; d++) {
      dailyLabels.push(d.toString());
      dailyHoursData.push(hoursPerDay[d] || 0);
      dailyTargetData.push(dayTarget);
    }
    // Only render chart if there is at least one project
    if (dailyLabels.length > 0 && data.projects.length > 0 && chartsAvailable) {
      const lineCard = document.createElement('div');
      lineCard.style.marginBottom = '1rem';
      const lineTitle = document.createElement('h3');
      lineTitle.style.margin = '0 0 0.5rem 0';
      lineTitle.style.fontSize = '1.1rem';
      lineTitle.style.fontWeight = '600';
      lineTitle.textContent = 'Daily Hours Trend (This Month)';
      lineCard.appendChild(lineTitle);
      const lineCanvas = document.createElement('canvas');
      lineCanvas.height = isMobile ? 260 : 200;
      lineCard.appendChild(wrapChartForMobile(lineCanvas));
      heatmapContainer.appendChild(lineCard);
      const ctxLine = lineCanvas.getContext('2d');
      createChartIfAvailable(ctxLine, {
        type: 'line',
        data: {
          labels: dailyLabels,
          datasets: [
            {
              label: 'Hours Worked',
              data: dailyHoursData,
              borderColor: '#3b82f6',
              backgroundColor: 'rgba(59,130,246,0.3)',
              fill: false,
              tension: 0.1
            },
            {
              label: 'Daily Target (avg)',
              data: dailyTargetData,
              borderColor: '#999999',
              backgroundColor: 'rgba(153,153,153,0.3)',
              borderDash: [5, 5],
              fill: false,
              tension: 0.1
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: {
              title: { display: true, text: 'Day of Month' },
              ticks: isMobile
                ? {
                    autoSkip: true,
                    maxTicksLimit: 8,
                    maxRotation: 0,
                    minRotation: 0
                  }
                : { autoSkip: false }
            },
            y: { beginAtZero: true, title: { display: true, text: 'Hours' } }
          },
          plugins: {
            legend: {
              display: true,
              position: 'bottom',
              labels: isMobile
                ? { boxWidth: 10, font: { size: 10 } }
                : undefined
            },
            tooltip: { mode: 'index', intersect: false }
          }
        }
      });
    }
    // ---------- Build per-project burndown charts ----------
    // The old canvases and their charts were released before replacing the DOM.
    data.projects.forEach((project) => {
      if (!chartsAvailable) return;
      // Compute daily cumulative hours from project creation to now
      const createdAt = getProjectStartDate(project);
      const deadlineEndExclusive = getProjectDeadlineEndExclusive(project);
      if (!deadlineEndExclusive) return;
      const now = new Date();
      const todayEndExclusive = addLocalDays(
        new Date(now.getFullYear(), now.getMonth(), now.getDate()),
        1
      );
      // Show progress up to today. Expected values still respect the full schedule to the deadline.
      const totalDaysShown = diffCalendarDays(createdAt, todayEndExclusive);
      if (totalDaysShown <= 0) return;
      // Build date labels and cumulative actual hours and expected hours arrays
      const labels = [];
      const actualData = [];
      const expectedData = [];
      const totalProjectDays = Math.max(
        1,
        diffCalendarDays(createdAt, deadlineEndExclusive)
      );
      // Create a map of cumulative hours keyed by date string
      const dailyHoursMap = {};
      data.entries.forEach((entry) => {
        if (entry.isRunning || !entry.duration) return;
        if (entry.projectId !== project.id) return;
        const start = new Date(entry.startTime);
        const dateKey = formatLocalDateString(start);
        dailyHoursMap[dateKey] =
          (dailyHoursMap[dateKey] || 0) + entry.duration / 3600;
      });
      let cumulative = 0;
      for (let i = 0; i < totalDaysShown; i++) {
        const date = addLocalDays(createdAt, i);
        const dateKey = formatLocalDateString(date);
        labels.push(dateKey);
        cumulative += dailyHoursMap[dateKey] || 0;
        actualData.push(cumulative);
        // Expected cumulative: linear burn-up to the full budget by the deadline.
        const ratio =
          totalProjectDays > 0 ? Math.min((i + 1) / totalProjectDays, 1) : 0;
        expectedData.push(project.budgetHours * ratio);
      }
      // Build canvas
      const projectCard = document.createElement('div');
      projectCard.style.marginBottom = '1rem';
      const h4 = document.createElement('h4');
      h4.style.margin = '0 0 0.5rem 0';
      h4.style.fontSize = '1rem';
      h4.style.fontWeight = '600';
      h4.textContent = project.name;
      projectCard.appendChild(h4);

      const usedHoursNow = actualData.length
        ? actualData[actualData.length - 1]
        : 0;
      const expectedHoursNow = expectedData.length
        ? expectedData[expectedData.length - 1]
        : 0;
      const scheduleDelta = expectedHoursNow - usedHoursNow;
      const meta = document.createElement('div');
      meta.style.margin = '0 0 0.5rem 0';
      meta.style.fontSize = '0.85rem';
      meta.style.color = '#475569';
      meta.textContent = `Used ${usedHoursNow.toFixed(1)}h / ${project.budgetHours.toFixed(1)}h | Expected by now ${expectedHoursNow.toFixed(1)}h | ${scheduleDelta >= 0 ? 'Behind' : 'Ahead'} ${Math.abs(scheduleDelta).toFixed(1)}h`;
      projectCard.appendChild(meta);

      const canvas = document.createElement('canvas');
      canvas.height = isMobile ? 240 : 150;
      projectCard.appendChild(wrapChartForMobile(canvas));
      burndownContainer.appendChild(projectCard);
      // Create Chart.js line chart
      const ctx = canvas.getContext('2d');
      createChartIfAvailable(ctx, {
        type: 'line',
        data: {
          labels: labels,
          datasets: [
            {
              label: 'Cumulative Hours',
              data: actualData,
              borderColor: project.color || '#3b82f6',
              backgroundColor: 'rgba(59,130,246,0.3)',
              fill: false,
              tension: 0.1
            },
            {
              label: 'Expected Hours',
              data: expectedData,
              borderColor: '#999999',
              backgroundColor: 'rgba(153,153,153,0.3)',
              fill: false,
              borderDash: [5, 5],
              tension: 0.1
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          elements: { point: { radius: 0, hitRadius: 6, hoverRadius: 3 } },
          scales: {
            x: {
              title: { display: true, text: 'Date' },
              ticks: isMobile
                ? {
                    sampleSize: 30,
                    autoSkip: true,
                    maxTicksLimit: 6,
                    maxRotation: 0,
                    minRotation: 0
                  }
                : { sampleSize: 30, maxTicksLimit: 12, maxRotation: 45 }
            },
            y: {
              title: { display: true, text: 'Hours' },
              beginAtZero: true
            }
          },
          plugins: {
            legend: { display: true },
            tooltip: { enabled: true }
          }
        }
      });
    });

    // ---------- Build Hours by Project bar chart ----------
    const hoursCanvas = document.getElementById('hoursByProjectChart');
    if (hoursCanvas && chartsAvailable) {
      if (isMobile) {
        const parent = hoursCanvas.parentElement;
        const alreadyWrapped =
          parent &&
          parent.classList &&
          parent.classList.contains('chart-scroll-inner');
        if (parent && !alreadyWrapped) {
          const scroll = document.createElement('div');
          scroll.className = 'chart-scroll';
          scroll.style.overflowX = 'auto';
          scroll.style.webkitOverflowScrolling = 'touch';
          const inner = document.createElement('div');
          inner.className = 'chart-scroll-inner';
          inner.style.minWidth = '680px';
          // Replace the canvas in-place with the scroll wrapper, then move the canvas inside.
          parent.replaceChild(scroll, hoursCanvas);
          inner.appendChild(hoursCanvas);
          scroll.appendChild(inner);
        }
      }
      // Destroy existing chart if present
      if (window.hoursByProjectChart) {
        try {
          window.hoursByProjectChart.destroy();
        } catch (err) {}
      }
      const labels = monthByProject.map((row) => row.name);
      const workedData = monthByProject.map((row) => row.worked);
      const remainingData = monthByProject.map((row) =>
        Math.max(0, (row.target || 0) - (row.worked || 0))
      );
      hoursCanvas.height = isMobile ? Math.max(220, labels.length * 28) : 200;
      const displayLabels = isMobile
        ? labels.map((label) => truncateLabel(label, 18))
        : labels;
      const ctxHours = hoursCanvas.getContext('2d');
      window.hoursByProjectChart = createChartIfAvailable(ctxHours, {
        type: 'bar',
        data: {
          labels: displayLabels,
          datasets: [
            {
              label: 'Worked',
              data: workedData,
              backgroundColor: 'rgba(59,130,246,0.6)',
              borderColor: '#3b82f6',
              borderWidth: 1,
              stack: 'hours'
            },
            {
              label: 'Remaining (to target)',
              data: remainingData,
              backgroundColor: 'rgba(203,213,224,0.6)',
              borderColor: '#94a3b8',
              borderWidth: 1,
              stack: 'hours'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          indexAxis: isMobile ? 'y' : 'x',
          layout: { padding: { left: 0, right: 0, top: 0, bottom: 0 } },
          scales: isMobile
            ? {
                x: {
                  title: { display: true, text: 'Hours' },
                  beginAtZero: true,
                  stacked: true
                },
                y: {
                  title: { display: true, text: 'Project' },
                  ticks: { autoSkip: false, font: { size: 10 } },
                  stacked: true
                }
              }
            : {
                x: { title: { display: true, text: 'Project' }, stacked: true },
                y: {
                  title: { display: true, text: 'Hours' },
                  beginAtZero: true,
                  stacked: true
                }
              },
          plugins: {
            legend: {
              display: true,
              position: 'bottom',
              labels: isMobile
                ? { boxWidth: 10, font: { size: 10 } }
                : undefined
            },
            tooltip: { enabled: true }
          }
        }
      });
    }
  }

  function applyMobileChartCollapses() {
    const chartCards = Array.from(
      document.querySelectorAll(
        '#dashboard #weeklyScatterCard, #dashboard #monthlyScatterCard, #dashboard #heatmapCard, #dashboard #burndownCard, #analytics > .card'
      )
    );
    chartCards.forEach((card) => {
      card.classList.add('mobile-chart-card');
      const summaryText = getMobileChartSummary(card);
      let summary = card.querySelector(':scope > .mobile-chart-summary');
      if (!summary) {
        summary = document.createElement('p');
        summary.className = 'mobile-chart-summary';
        const heading = card.querySelector('h3, h4');
        if (heading && heading.nextSibling) {
          card.insertBefore(summary, heading.nextSibling);
        } else {
          card.insertBefore(summary, card.firstChild);
        }
      }
      summary.textContent = summaryText;
      let detail = card.querySelector(':scope > .mobile-chart-detail');
      if (!detail) {
        detail = document.createElement('button');
        detail.type = 'button';
        detail.className = 'btn secondary mobile-chart-detail';
        detail.textContent = 'Details';
        detail.addEventListener('click', () => {
          openMobileChartDetail(card);
        });
        summary.after(detail);
      }
      let toggle = card.querySelector(':scope > .mobile-chart-toggle');
      if (!toggle) {
        toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn secondary mobile-chart-toggle';
        toggle.addEventListener('click', () => {
          const open = !card.classList.contains('mobile-chart-open');
          card.classList.toggle('mobile-chart-open', open);
          toggle.textContent = open ? 'Close chart' : 'Open chart';
        });
        const heading = card.querySelector('h3, h4');
        if (heading && heading.nextSibling) {
          card.insertBefore(toggle, heading.nextSibling);
        } else {
          card.insertBefore(toggle, card.firstChild);
        }
      }
      if (!card.classList.contains('mobile-chart-open')) {
        toggle.textContent = 'Open chart';
      }
    });
  }

  function getMobileChartSummary(card) {
    const heading =
      card.querySelector('h3, h4')?.textContent?.trim() || 'Chart';
    const chartCanvas = card.querySelector('canvas');
    if (chartCanvas && window.Chart && typeof Chart.getChart === 'function') {
      const chart = Chart.getChart(chartCanvas);
      if (chart && chart.data) {
        const datasets = Array.isArray(chart.data.datasets)
          ? chart.data.datasets
          : [];
        const points = datasets.reduce((total, dataset) => {
          const rows = Array.isArray(dataset.data) ? dataset.data.length : 0;
          return total + rows;
        }, 0);
        if (datasets.length || points) {
          return `${heading}: ${datasets.length || 1} series, ${points} points.`;
        }
      }
    }
    const table = card.querySelector('table');
    if (table) {
      const rows = Math.max(
        0,
        table.querySelectorAll('tbody tr, tr').length - 1
      );
      return rows
        ? `${heading}: ${rows} rows available.`
        : `${heading}: table summary available.`;
    }
    const text = card.textContent.replace(/\s+/g, ' ').trim();
    return text && text !== heading
      ? `${heading}: tap for details.`
      : `${heading}: no chart data yet.`;
  }

  function openMobileChartDetail(card) {
    const heading =
      card.querySelector('h3, h4')?.textContent?.trim() || 'Chart details';
    const sheet = createMobileSheet(heading, {
      className: 'mobile-chart-detail-sheet',
      description: getMobileChartSummary(card)
    });
    const copy = document.createElement('p');
    copy.className = 'mobile-flow-description';
    copy.textContent =
      'Open the full chart when you need the desktop-style view.';
    sheet.body.appendChild(copy);
    sheet.addAction('Open full chart', 'primary', () => {
      card.classList.add('mobile-chart-open');
      const toggle = card.querySelector(':scope > .mobile-chart-toggle');
      if (toggle) toggle.textContent = 'Close chart';
      sheet.close();
      card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function downloadData(
    value = data,
    filename = 'timekeeper-offline-data.json'
  ) {
    const blob = new Blob([JSON.stringify(value, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function makeBackupSnapshotName(timestamp = new Date()) {
    return (
      'timekeeper-data-' +
      timestamp.toISOString().replace(/[:.]/g, '-') +
      '.json'
    );
  }

  async function writeTextFile(directoryHandle, fileName, text) {
    const fileHandle = await directoryHandle.getFileHandle(fileName, {
      create: true
    });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(text);
    } finally {
      await writable.close();
    }
  }

  function updateCodexContextStatus() {
    const status = document.getElementById('codexContextStatus');
    const enableButton = document.getElementById('connectCodexContextBtn');
    const refreshButton = document.getElementById('refreshCodexContextBtn');
    const pauseButton = document.getElementById('disconnectCodexContextBtn');
    const config = getCodexIntegrationConfig();
    const enabled = config.contextSyncEnabled;
    const hasToken = !!getCodexIntegrationToken();
    if (enableButton) {
      enableButton.disabled = enabled;
      enableButton.textContent = enabled
        ? 'Private Sync On'
        : 'Enable Private Sync';
    }
    if (refreshButton) {
      refreshButton.disabled =
        !enabled || !hasToken || codexRemoteContextStatus.pending;
      refreshButton.textContent = codexRemoteContextStatus.pending
        ? 'Syncing...'
        : 'Sync Context Now';
    }
    if (pauseButton) {
      pauseButton.disabled = !enabled;
      pauseButton.textContent = 'Pause Private Sync';
    }
    if (!status) return;
    if (!enabled) {
      status.textContent = 'Private Codex context sync is OFF.';
      return;
    }
    if (!hasToken) {
      status.textContent =
        'Private context sync needs the GitHub token from Configure Codex.';
      return;
    }
    if (codexRemoteContextStatus.pending) {
      status.textContent = 'Publishing private Codex context to GitHub...';
      return;
    }
    if (codexRemoteContextStatus.error) {
      status.textContent = `Private context sync error: ${codexRemoteContextStatus.error}`;
      return;
    }
    if (codexRemoteContextStatus.publishedAt) {
      const destination =
        codexRemoteContextStatus.storage === 'encrypted-fallback'
          ? 'with end-to-end encryption'
          : `to ${config.contextRepository}`;
      status.textContent = `Private context synced ${formatRelativeTime(codexRemoteContextStatus.publishedAt)} ${destination}.`;
      return;
    }
    status.textContent = `Private context sync is ON for ${config.contextRepository}.`;
  }

  function getCodexRemoteContextDataKey(context) {
    const runningBucket = context.usage.runningTimers
      ? Math.floor(Date.now() / CODEX_CONTEXT_RUNNING_REFRESH_MS)
      : 0;
    return [
      String(data.updatedAt || ''),
      String(data.backupRevision || 0),
      String(context.coverage.totalProjects || 0),
      String(context.coverage.totalEntries || 0),
      String(runningBucket)
    ].join(':');
  }

  async function putCodexContextSnapshot(context, config, token) {
    try {
      const apiUrl = await putGitHubJsonFile(
        config.contextPath,
        context,
        'Update private TimeKeeper context',
        {
          repository: config.contextRepository,
          branch: config.contextBranch,
          token
        }
      );
      return { apiUrl, storage: 'private-repository' };
    } catch (error) {
      if (error.status !== 403 && error.status !== 404) throw error;
    }
    const encryptedContext = await encryptCodexContext(context);
    const apiUrl = await putGitHubJsonFile(
      CODEX_CONTEXT_ENCRYPTED_PATH,
      encryptedContext,
      'Update encrypted TimeKeeper context [skip ci]',
      {
        repository: config.repository,
        branch: CODEX_CONTEXT_ENCRYPTED_BRANCH,
        token
      }
    );
    return { apiUrl, storage: 'encrypted-fallback' };
  }

  async function publishCodexRemoteContext({
    quiet = false,
    force = false
  } = {}) {
    const config = getCodexIntegrationConfig();
    if (!config.contextSyncEnabled) {
      updateCodexContextStatus();
      return false;
    }
    const token = getCodexIntegrationToken();
    if (!token) {
      codexRemoteContextStatus = {
        ...codexRemoteContextStatus,
        checkedAt: new Date().toISOString(),
        pending: false,
        error: 'Configure a GitHub token with access to the private repository.'
      };
      updateCodexContextStatus();
      return false;
    }
    if (codexRemoteContextPublishPromise) {
      codexRemoteContextQueued = true;
      return codexRemoteContextPublishPromise;
    }
    const context = buildCodexDevelopmentContext(data);
    const dataKey = getCodexRemoteContextDataKey(context);
    if (!force && dataKey === codexRemoteContextLastDataKey) {
      updateCodexContextStatus();
      return true;
    }
    codexRemoteContextStatus = {
      ...codexRemoteContextStatus,
      checkedAt: new Date().toISOString(),
      pending: true,
      error: ''
    };
    updateCodexContextStatus();
    codexRemoteContextPublishPromise = putCodexContextSnapshot(
      context,
      config,
      token
    )
      .then(({ apiUrl, storage }) => {
        codexRemoteContextLastDataKey = dataKey;
        codexRemoteContextStatus = {
          checkedAt: new Date().toISOString(),
          pending: true,
          publishedAt: new Date().toISOString(),
          error: '',
          apiUrl,
          storage
        };
        updateCodexContextStatus();
        if (!quiet) showToast('Private Codex context synced.');
        return true;
      })
      .catch((error) => {
        codexRemoteContextStatus = {
          ...codexRemoteContextStatus,
          checkedAt: new Date().toISOString(),
          pending: true,
          error: error && error.message ? error.message : String(error)
        };
        updateCodexContextStatus();
        if (!quiet) {
          showToast(
            `Private context sync failed: ${codexRemoteContextStatus.error}`
          );
        }
        scheduleCodexRemoteContextPublish({
          delay: CODEX_CONTEXT_RETRY_MS,
          force: true
        });
        return false;
      })
      .finally(() => {
        codexRemoteContextPublishPromise = null;
        codexRemoteContextStatus = {
          ...codexRemoteContextStatus,
          pending: false
        };
        updateCodexContextStatus();
        if (codexRemoteContextQueued) {
          codexRemoteContextQueued = false;
          scheduleCodexRemoteContextPublish({ delay: 0, force: true });
        }
      });
    return codexRemoteContextPublishPromise;
  }

  function scheduleCodexRemoteContextPublish({
    delay = CODEX_CONTEXT_PUBLISH_DEBOUNCE_MS,
    force = false
  } = {}) {
    const config = getCodexIntegrationConfig();
    if (!config.contextSyncEnabled) return;
    if (codexRemoteContextTimer) clearTimeout(codexRemoteContextTimer);
    codexRemoteContextTimer = setTimeout(
      () => {
        codexRemoteContextTimer = null;
        publishCodexRemoteContext({ quiet: true, force }).catch((error) => {
          console.error('Publishing private Codex context failed:', error);
        });
      },
      Math.max(0, Number(delay) || 0)
    );
  }

  function enableCodexRemoteContextSync() {
    const config = getCodexIntegrationConfig();
    config.contextSyncEnabled = true;
    data.codexIntegration = config;
    saveData();
    updateCodexContextStatus();
    scheduleCodexRemoteContextPublish({ delay: 0, force: true });
  }

  function pauseCodexRemoteContextSync() {
    const config = getCodexIntegrationConfig();
    config.contextSyncEnabled = false;
    data.codexIntegration = config;
    if (codexRemoteContextTimer) {
      clearTimeout(codexRemoteContextTimer);
      codexRemoteContextTimer = null;
    }
    saveData();
    updateCodexContextStatus();
    showToast('Private Codex context sync paused.');
  }

  async function readTextFile(directoryHandle, fileName) {
    const fileHandle = await directoryHandle.getFileHandle(fileName, {
      create: false
    });
    const file = await fileHandle.getFile();
    return file.text();
  }

  function parseBackupSnapshotTimestamp(fileName) {
    const match = String(fileName || '').match(
      /^timekeeper-data-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.json$/
    );
    if (!match) return null;
    const [, date, hours, minutes, seconds, millis] = match;
    const parsed = new Date(
      `${date}T${hours}:${minutes}:${seconds}.${millis}Z`
    );
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function getBackupDataSummary(payload) {
    const projects = Array.isArray(payload?.projects)
      ? payload.projects.length
      : 0;
    const entries = Array.isArray(payload?.entries)
      ? payload.entries.length
      : 0;
    const revision = Number(payload?.backupRevision) || 0;
    const updatedAt =
      typeof payload?.updatedAt === 'string' && payload.updatedAt
        ? payload.updatedAt
        : null;
    return { projects, entries, revision, updatedAt };
  }

  function normalizeBackupSummary(summary) {
    if (!summary || typeof summary !== 'object') return null;
    const revision = Number(summary.revision);
    const projects = Number(summary.projects);
    const entries = Number(summary.entries);
    const updatedAt =
      typeof summary.updatedAt === 'string' && summary.updatedAt
        ? summary.updatedAt
        : typeof summary.dataUpdatedAt === 'string' && summary.dataUpdatedAt
          ? summary.dataUpdatedAt
          : null;
    const writtenAt =
      typeof summary.writtenAt === 'string' && summary.writtenAt
        ? summary.writtenAt
        : null;
    return {
      source: summary.source || 'backup',
      revision: Number.isFinite(revision) ? revision : 0,
      projects: Number.isFinite(projects) ? projects : 0,
      entries: Number.isFinite(entries) ? entries : 0,
      updatedAt,
      writtenAt
    };
  }

  async function readLatestBackupSummary(directoryHandle = backupDirHandle) {
    if (!directoryHandle) return null;
    try {
      const manifest = JSON.parse(
        await readTextFile(directoryHandle, BACKUP_MANIFEST_FILENAME)
      );
      const summary = normalizeBackupSummary({
        source: BACKUP_MANIFEST_FILENAME,
        revision: manifest.backupRevision,
        projects: manifest.projects,
        entries: manifest.entries,
        updatedAt: manifest.dataUpdatedAt,
        writtenAt: manifest.writtenAt
      });
      if (summary) return summary;
    } catch {
      // Older backups may not have a manifest; fall back to the latest data file.
    }
    try {
      const latest = JSON.parse(
        await readTextFile(directoryHandle, BACKUP_LATEST_FILENAME)
      );
      return normalizeBackupSummary({
        source: BACKUP_LATEST_FILENAME,
        ...getBackupDataSummary(latest),
        writtenAt: latest.lastBackupAt || null
      });
    } catch {
      return null;
    }
  }

  function getNewerBackupConflict(summary, localData = data) {
    const backupSummary = normalizeBackupSummary(summary);
    if (!backupSummary) return null;
    const localRevision = Number(localData?.backupRevision) || 0;
    const localProjects = Array.isArray(localData?.projects)
      ? localData.projects.length
      : 0;
    const localEntries = Array.isArray(localData?.entries)
      ? localData.entries.length
      : 0;
    const localUpdatedAt =
      typeof localData?.updatedAt === 'string' && localData.updatedAt
        ? localData.updatedAt
        : null;
    const remoteUpdatedTime = backupSummary.updatedAt
      ? new Date(backupSummary.updatedAt).getTime()
      : NaN;
    const localUpdatedTime = localUpdatedAt
      ? new Date(localUpdatedAt).getTime()
      : NaN;
    let reason = '';
    if (backupSummary.revision > localRevision) {
      reason = 'revision';
    } else if (
      backupSummary.revision >= localRevision &&
      Number.isFinite(remoteUpdatedTime) &&
      (!Number.isFinite(localUpdatedTime) ||
        remoteUpdatedTime > localUpdatedTime + 1000)
    ) {
      reason = 'updatedAt';
    } else if (
      backupSummary.revision >= localRevision &&
      localProjects + localEntries === 0 &&
      backupSummary.projects + backupSummary.entries > 0
    ) {
      reason = 'non-empty-backup';
    }
    if (!reason) return null;
    return {
      ...backupSummary,
      reason,
      localRevision,
      localUpdatedAt,
      localProjects,
      localEntries
    };
  }

  async function detectBackupConflict(
    directoryHandle = backupDirHandle,
    profile = data
  ) {
    const summary = await readLatestBackupSummary(directoryHandle);
    return getNewerBackupConflict(summary, profile);
  }

  const BACKUP_CONFLICT_WARNING_PREFIX = 'Backup folder has newer data';

  function formatBackupConflictWarning(conflict = backupConflict) {
    if (!conflict) return '';
    const revisionText = `revision ${conflict.revision}`;
    const changedText = conflict.updatedAt
      ? `, changed ${formatRelativeTime(conflict.updatedAt)}`
      : '';
    return `${BACKUP_CONFLICT_WARNING_PREFIX} (${revisionText}${changedText}). Restore Latest Backup before syncing, or use Backup Now and confirm overwrite.`;
  }

  function setBackupConflict(conflict) {
    backupConflict = conflict || null;
    if (backupConflict) {
      backupWarningMessage = formatBackupConflictWarning(backupConflict);
    } else if (
      backupWarningMessage &&
      backupWarningMessage.startsWith(BACKUP_CONFLICT_WARNING_PREFIX)
    ) {
      backupWarningMessage = '';
    }
  }

  function formatBackupSnapshotLabel(item) {
    if (item.timestamp && !Number.isNaN(item.timestamp.getTime())) {
      return item.timestamp.toLocaleString();
    }
    return item.name;
  }

  async function getBackupSnapshotDirHandle({ create = false } = {}) {
    if (!backupDirHandle) return null;
    try {
      return await backupDirHandle.getDirectoryHandle(BACKUP_SNAPSHOT_DIR, {
        create
      });
    } catch (err) {
      return null;
    }
  }

  async function readBackupSnapshotSummaries() {
    const snapshotDirHandle = await getBackupSnapshotDirHandle();
    if (!snapshotDirHandle || !snapshotDirHandle.entries) return [];
    const items = [];
    for await (const [name, handle] of snapshotDirHandle.entries()) {
      if (
        handle.kind !== 'file' ||
        !/^timekeeper-data-\d{4}-\d{2}-\d{2}T.*\.json$/.test(name)
      ) {
        continue;
      }
      const timestamp = parseBackupSnapshotTimestamp(name);
      let summary = { projects: 0, entries: 0, revision: 0, updatedAt: null };
      try {
        const text = await readTextFile(snapshotDirHandle, name);
        summary = getBackupDataSummary(JSON.parse(text));
      } catch {
        // Keep the snapshot visible even if its summary cannot be read.
      }
      items.push({ name, timestamp, ...summary });
    }
    items.sort((a, b) => {
      const timeA = a.timestamp ? a.timestamp.getTime() : 0;
      const timeB = b.timestamp ? b.timestamp.getTime() : 0;
      if (timeA !== timeB) return timeB - timeA;
      return String(b.name).localeCompare(String(a.name));
    });
    return items;
  }

  function renderBackupSnapshotsPanel() {
    const panel = document.getElementById('backupSnapshotsPanel');
    if (!panel) return;
    panel.innerHTML = '';
    const header = document.createElement('div');
    header.className = 'backup-snapshots-header';
    const title = document.createElement('h4');
    title.textContent = 'Snapshot History';
    header.appendChild(title);
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'btn secondary';
    refreshBtn.textContent =
      backupSnapshotState === 'loading' ? 'Refreshing...' : 'Refresh Snapshots';
    refreshBtn.disabled =
      backupSnapshotState === 'loading' ||
      !backupDirHandle ||
      backupPermissionState !== 'granted';
    refreshBtn.addEventListener('click', () => {
      refreshBackupSnapshots({ quiet: false });
    });
    header.appendChild(refreshBtn);
    panel.appendChild(header);

    const defaultMessage = !backupDirHandle
      ? 'Select a backup folder to view timestamped snapshots.'
      : backupPermissionState !== 'granted'
        ? 'Grant backup folder access to view snapshots.'
        : '';
    const visibleMessage = backupSnapshotMessage || defaultMessage;
    if (visibleMessage) {
      const message = document.createElement('p');
      message.className =
        backupSnapshotState === 'error' ? 'status-warning' : 'status-muted';
      message.textContent = visibleMessage;
      panel.appendChild(message);
    }

    if (backupSnapshotItems.length === 0) return;
    const list = document.createElement('ul');
    list.className = 'backup-snapshot-list';
    backupSnapshotItems.slice(0, BACKUP_SNAPSHOT_KEEP).forEach((item) => {
      const row = document.createElement('li');
      row.className = 'backup-snapshot-row';
      const meta = document.createElement('div');
      meta.className = 'backup-snapshot-meta';
      const name = document.createElement('strong');
      name.textContent = formatBackupSnapshotLabel(item);
      meta.appendChild(name);
      const detail = document.createElement('span');
      detail.className = 'status-muted';
      detail.textContent = `${item.projects} projects, ${item.entries} entries, revision ${item.revision || 0}`;
      meta.appendChild(detail);
      if (item.updatedAt) {
        const updated = document.createElement('span');
        updated.className = 'status-muted';
        updated.textContent = `Data changed ${formatRelativeTime(item.updatedAt)}`;
        meta.appendChild(updated);
      }
      row.appendChild(meta);
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'btn secondary';
      restoreBtn.textContent = 'Restore Snapshot';
      restoreBtn.addEventListener('click', () => {
        restoreBackupSnapshotFromDir(item.name);
      });
      row.appendChild(restoreBtn);
      list.appendChild(row);
    });
    panel.appendChild(list);
  }

  async function refreshBackupSnapshots({ quiet = true } = {}) {
    if (!backupDirHandle) {
      backupSnapshotItems = [];
      backupSnapshotState = 'idle';
      backupSnapshotMessage = 'Select a backup folder to view snapshots.';
      renderBackupSnapshotsPanel();
      return [];
    }
    const permissionGranted =
      await ensureBackupPermissionWithPrompt(backupDirHandle);
    if (!permissionGranted) {
      backupSnapshotItems = [];
      backupSnapshotState = 'error';
      backupSnapshotMessage =
        'Permission to access the backup folder was not granted.';
      renderBackupSnapshotsPanel();
      return [];
    }
    backupSnapshotState = 'loading';
    backupSnapshotMessage = 'Loading backup snapshots...';
    renderBackupSnapshotsPanel();
    try {
      const items = await readBackupSnapshotSummaries();
      backupSnapshotItems = items;
      backupSnapshotState = 'ready';
      backupSnapshotMessage = items.length
        ? `${items.length} snapshot${items.length === 1 ? '' : 's'} available.`
        : 'No timestamped snapshots found yet.';
      renderBackupSnapshotsPanel();
      if (!quiet && items.length === 0) {
        showToast('No backup snapshots found yet.');
      }
      return items;
    } catch (err) {
      console.error('Reading backup snapshots failed:', err);
      backupSnapshotItems = [];
      backupSnapshotState = 'error';
      backupSnapshotMessage =
        'Could not read backup snapshots from the selected folder.';
      renderBackupSnapshotsPanel();
      return [];
    }
  }

  async function pruneBackupSnapshots(snapshotDirHandle) {
    if (!snapshotDirHandle || !snapshotDirHandle.entries) return;
    const files = [];
    for await (const [name, handle] of snapshotDirHandle.entries()) {
      if (
        handle.kind === 'file' &&
        /^timekeeper-data-\d{4}-\d{2}-\d{2}T.*\.json$/.test(name)
      ) {
        files.push(name);
      }
    }
    files.sort().reverse();
    const staleFiles = files.slice(BACKUP_SNAPSHOT_KEEP);
    await Promise.all(
      staleFiles.map((name) =>
        snapshotDirHandle.removeEntry(name).catch(() => {})
      )
    );
  }

  function buildBackupManifest(snapshotFileName, timestampIso, profile) {
    return {
      app: 'TimeKeeper',
      schemaVersion: 2,
      latestFile: BACKUP_LATEST_FILENAME,
      snapshotDirectory: BACKUP_SNAPSHOT_DIR,
      latestSnapshotFile: snapshotFileName,
      writtenAt: timestampIso,
      dataUpdatedAt: profile.updatedAt || null,
      backupRevision: Number(profile.backupRevision) || 0,
      projects: profile.projects.length,
      entries: profile.entries.length
    };
  }

  function assertBackupPayloadMatchesCurrent(payload, sourceLabel) {
    if (!payload || typeof payload !== 'object') {
      throw new Error(`${sourceLabel} is not a JSON object.`);
    }
    if (!Array.isArray(payload.projects) || !Array.isArray(payload.entries)) {
      throw new Error(`${sourceLabel} is missing projects or entries.`);
    }
    const expectedRevision = Number(data.backupRevision) || 0;
    const actualRevision = Number(payload.backupRevision) || 0;
    if (actualRevision !== expectedRevision) {
      throw new Error(
        `${sourceLabel} revision ${actualRevision} does not match local revision ${expectedRevision}.`
      );
    }
    if (payload.projects.length !== data.projects.length) {
      throw new Error(
        `${sourceLabel} project count does not match local data.`
      );
    }
    if (payload.entries.length !== data.entries.length) {
      throw new Error(`${sourceLabel} entry count does not match local data.`);
    }
  }

  function assertBackupManifestMatchesCurrent(manifest) {
    if (!manifest || typeof manifest !== 'object') {
      throw new Error('Backup manifest is not a JSON object.');
    }
    if (manifest.latestFile !== BACKUP_LATEST_FILENAME) {
      throw new Error('Backup manifest points at the wrong latest file.');
    }
    if (manifest.snapshotDirectory !== BACKUP_SNAPSHOT_DIR) {
      throw new Error('Backup manifest points at the wrong snapshot folder.');
    }
    const expectedRevision = Number(data.backupRevision) || 0;
    const actualRevision = Number(manifest.backupRevision) || 0;
    if (actualRevision !== expectedRevision) {
      throw new Error(
        `Backup manifest revision ${actualRevision} does not match local revision ${expectedRevision}.`
      );
    }
    if (Number(manifest.projects) !== data.projects.length) {
      throw new Error(
        'Backup manifest project count does not match local data.'
      );
    }
    if (Number(manifest.entries) !== data.entries.length) {
      throw new Error('Backup manifest entry count does not match local data.');
    }
  }

  async function verifyBackupRoundTrip({ promptOnConflict = true } = {}) {
    try {
      if (!backupDirHandle) {
        backupPermissionState = 'missing';
        backupWarningMessage =
          'Choose a backup folder before verifying backup.';
        updateAutoSyncStatus();
        return false;
      }
      const permissionGranted =
        await ensureBackupPermissionWithPrompt(backupDirHandle);
      if (!permissionGranted) {
        backupWarningMessage =
          'Permission to access the backup folder was not granted.';
        updateAutoSyncStatus();
        return false;
      }
      const saved = await saveBackupToDir({ promptOnConflict });
      if (!saved) return false;

      const latest = JSON.parse(
        await readTextFile(backupDirHandle, BACKUP_LATEST_FILENAME)
      );
      assertBackupPayloadMatchesCurrent(latest, BACKUP_LATEST_FILENAME);

      const manifest = JSON.parse(
        await readTextFile(backupDirHandle, BACKUP_MANIFEST_FILENAME)
      );
      assertBackupManifestMatchesCurrent(manifest);

      if (!manifest.latestSnapshotFile) {
        throw new Error('Backup manifest does not list a latest snapshot.');
      }
      const snapshotDirHandle = await getBackupSnapshotDirHandle();
      if (!snapshotDirHandle) {
        throw new Error('Backup snapshot folder could not be opened.');
      }
      const snapshot = JSON.parse(
        await readTextFile(snapshotDirHandle, manifest.latestSnapshotFile)
      );
      assertBackupPayloadMatchesCurrent(snapshot, manifest.latestSnapshotFile);

      data.lastBackupVerifiedAt = new Date().toISOString();
      await persistProfileData();
      backupWarningMessage = '';
      updateAutoSyncStatus();
      showToast('Backup verified successfully.');
      return true;
    } catch (err) {
      console.error('Backup verification failed:', err);
      backupWarningMessage =
        err && err.message
          ? `Backup verification failed: ${err.message}`
          : 'Backup verification failed. Check the backup folder and try again.';
      updateAutoSyncStatus();
      showToast('Backup verification failed.');
      return false;
    }
  }

  function scheduleBackupSoon() {
    if (!autoSyncEnabled || !backupDirHandle) return;
    if (backupFlushTimer) clearTimeout(backupFlushTimer);
    backupFlushTimer = setTimeout(() => {
      backupFlushTimer = null;
      if (autoSyncEnabled && needsBackup) {
        saveBackupToDir().catch((err) => {
          console.error('Auto backup failed:', err);
        });
      }
    }, BACKUP_DEBOUNCE_MS);
  }

  async function flushBackupNow() {
    if (!autoSyncEnabled || !backupDirHandle || !needsBackup) return;
    if (backupFlushTimer) {
      clearTimeout(backupFlushTimer);
      backupFlushTimer = null;
    }
    await saveBackupToDir();
  }

  // Save the current data to the user-selected backup directory. Each backup writes:
  // - timekeeper-data.json for the latest state
  // - timekeeper-manifest.json for quick inspection
  // - a timestamped snapshot under timekeeper-snapshots/
  async function saveBackupToDir({
    force = false,
    promptOnConflict = false
  } = {}) {
    if (backupInFlight) return backupInFlight;
    backupInFlight = (async () => {
      try {
        if (!backupDirHandle) {
          backupPermissionState = 'missing';
          disableAutoSyncWithWarning(
            'Auto sync paused: select a backup folder to resume syncing.'
          );
          return false;
        }
        const permissionState = await getBackupPermissionState(backupDirHandle);
        backupPermissionState = permissionState;
        if (permissionState !== 'granted') {
          const message =
            permissionState === 'prompt'
              ? 'Auto sync paused: confirm access to your backup folder to resume syncing.'
              : 'Auto sync disabled: permission to the backup folder was revoked.';
          disableAutoSyncWithWarning(message);
          return false;
        }
        const savedProfile = await readSavedProfile();
        const conflict = force
          ? null
          : await detectBackupConflict(backupDirHandle, savedProfile);
        if (conflict) {
          if (promptOnConflict) {
            const ok = await requestConfirm({
              title: 'Overwrite Newer Backup',
              message:
                formatBackupConflictWarning(conflict) +
                ' Overwriting replaces the latest backup file in the selected folder.',
              confirmLabel: 'Overwrite Backup',
              danger: true
            });
            if (!ok) {
              setBackupConflict(conflict);
              updateAutoSyncStatus();
              return false;
            }
          } else {
            setBackupConflict(conflict);
            autoSyncEnabled = false;
            localStorage.setItem('autoSyncEnabledPro', 'false');
            needsBackup = true;
            updateAutoSyncStatus();
            return false;
          }
        }
        const backupTime = new Date();
        const backupTimeIso = backupTime.toISOString();
        const snapshotFileName = makeBackupSnapshotName(backupTime);
        const backupFields = {
          lastBackupAt: backupTimeIso,
          lastBackupFile: BACKUP_LATEST_FILENAME,
          lastBackupSnapshotAt: backupTimeIso
        };
        Object.assign(savedProfile, backupFields);
        const snapshotDirHandle = await backupDirHandle.getDirectoryHandle(
          BACKUP_SNAPSHOT_DIR,
          { create: true }
        );
        const backupJson = JSON.stringify(savedProfile, null, 2);
        await writeTextFile(
          backupDirHandle,
          BACKUP_LATEST_FILENAME,
          backupJson
        );
        await writeTextFile(snapshotDirHandle, snapshotFileName, backupJson);
        await writeTextFile(
          backupDirHandle,
          BACKUP_MANIFEST_FILENAME,
          JSON.stringify(
            buildBackupManifest(snapshotFileName, backupTimeIso, savedProfile),
            null,
            2
          )
        );
        await pruneBackupSnapshots(snapshotDirHandle);
        Object.assign(data, backupFields);
        await persistProfileData();
        needsBackup = data.backupRevision !== savedProfile.backupRevision;
        if (needsBackup) scheduleBackupSoon();
        setBackupConflict(null);
        backupWarningMessage = '';
        updateAutoSyncStatus();
        refreshBackupSnapshots({ quiet: true }).catch((err) => {
          console.error('Refreshing backup snapshots failed:', err);
        });
        return true;
      } catch (err) {
        console.error('Saving backup failed:', err);
        backupWarningMessage =
          'Auto backup failed. Check the backup folder and try again.';
        updateAutoSyncStatus();
        return false;
      } finally {
        backupInFlight = null;
      }
    })();
    return backupInFlight;
  }

  // Prompt the user to choose a backup directory using the File System Access API. When
  // the directory is selected, set it as the backupDirHandle and enable auto sync.
  async function chooseBackupDir(options = {}) {
    const { activateSync = false } = options;
    if (!window.showDirectoryPicker) {
      backupWarningMessage =
        'Auto sync unavailable: your browser does not support choosing folders.';
      updateAutoSyncStatus();
      return false;
    }
    try {
      const dirHandle = await window.showDirectoryPicker();
      const permissionGranted =
        await ensureBackupPermissionWithPrompt(dirHandle);
      if (!permissionGranted) {
        backupWarningMessage =
          'Permission to access the selected backup folder was not granted. Auto sync unchanged.';
        updateAutoSyncStatus();
        return false;
      }
      backupDirHandle = dirHandle;
      backupPermissionState = 'granted';
      await saveBackupDirHandle(dirHandle);
      data.backupDirName = dirHandle.name || null;
      const conflict = await detectBackupConflict(dirHandle);
      if (conflict) {
        await persistProfileData();
        setBackupConflict(conflict);
        if (activateSync) {
          autoSyncEnabled = false;
          localStorage.setItem('autoSyncEnabledPro', 'false');
          const toggle = document.getElementById('autoSyncToggle');
          if (toggle) toggle.checked = false;
        }
        updateAutoSyncStatus();
        await refreshBackupSnapshots({ quiet: true });
        return false;
      }
      setBackupConflict(null);
      await saveData({ wait: true });
      if (activateSync) {
        autoSyncEnabled = true;
        localStorage.setItem('autoSyncEnabledPro', 'true');
        const toggle = document.getElementById('autoSyncToggle');
        if (toggle) toggle.checked = true;
      }
      backupWarningMessage = '';
      updateAutoSyncStatus();
      if (autoSyncEnabled || activateSync) {
        await saveBackupToDir();
      }
      await refreshBackupSnapshots({ quiet: true });
      return true;
    } catch (err) {
      console.error('Backup folder not selected:', err);
      backupWarningMessage = 'Backup folder not selected. Auto sync unchanged.';
      updateAutoSyncStatus();
      return false;
    }
  }

  // Periodically export data if there have been changes. saveData() also
  // schedules a short debounce, and pagehide/visibilitychange flush before exit.
  setInterval(() => {
    // Only perform automatic backups when auto sync is enabled. When a backup directory
    // is selected, data will be written to the file; otherwise, nothing happens.
    if (autoSyncEnabled && needsBackup) {
      saveBackupToDir().catch((err) => {
        console.error('Auto backup failed:', err);
      });
    }
  }, AUTO_BACKUP_INTERVAL_MS);
  window.addEventListener('pagehide', () => {
    flushBackupNow().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushBackupNow().catch(() => {});
    } else {
      importCodexUsage({ quiet: true });
    }
  });

  function isMobileViewport() {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 640px)').matches
    );
  }

  // Navigation
  const navList = document.getElementById('navList');
  const projectCreateToggle = document.getElementById('toggleProjectCreateBtn');
  const projectCreateCard = document.getElementById('projectCreateCard');
  if (projectCreateToggle && projectCreateCard) {
    let expanded = getActiveProjects().length === 0;
    const syncProjectCreate = () => {
      projectCreateToggle.setAttribute('aria-expanded', String(expanded));
      projectCreateToggle.textContent = expanded
        ? 'Hide project form'
        : 'New project';
      projectCreateCard.classList.toggle('mobile-collapsed', !expanded);
    };
    projectCreateToggle.addEventListener('click', () => {
      expanded = !expanded;
      syncProjectCreate();
    });
    syncProjectCreate();
  }
  const companyOperatorController = createCompanyOperatorController({
    root: document.getElementById('companyPageContent'),
    connectButton: document.getElementById('companyPageConnectBtn'),
    refreshButton: document.getElementById('companyPageRefreshBtn')
  });
  const defaultSectionId = 'dashboard';
  const sectionIds = new Set(
    Array.from(document.querySelectorAll('.section')).map(
      (section) => section.id
    )
  );
  function updateSectionHash(sectionId) {
    if (!sectionIds.has(sectionId) || !window.history) return;
    const nextHash = `#${encodeURIComponent(sectionId)}`;
    if (window.location.hash === nextHash) return;
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${nextHash}`
    );
  }

  function shouldShowTodayCommandPanel(sectionId = activeSectionId) {
    return sectionId === 'dashboard';
  }

  function syncTodayCommandPanelVisibility(sectionId = activeSectionId) {
    const panel = document.getElementById('todayCommandPanel');
    if (!panel) return;
    panel.classList.toggle('hidden', !shouldShowTodayCommandPanel(sectionId));
  }

  function updateMobileMoreActiveState(sectionId) {
    const moreItem = navList.querySelector('.mobile-more-nav-item');
    if (!moreItem) return;
    const primarySections = new Set([
      'dashboard',
      'timer',
      'entries',
      'company'
    ]);
    moreItem.classList.toggle('active', !primarySections.has(sectionId));
  }

  function showSection(sectionId, navItem = null, options = {}) {
    if (!sectionId || !sectionIds.has(sectionId)) return;
    const {
      updateHash = true,
      resetScroll = true,
      quickTimer = false
    } = options;
    activeSectionId = sectionId;
    companyOperatorController.setActive(sectionId === 'company');
    navList.querySelectorAll('li').forEach((item) => {
      item.classList.remove('active');
      item.removeAttribute('aria-current');
    });
    const item =
      navItem || navList.querySelector(`li[data-section="${sectionId}"]`);
    if (item) {
      item.classList.add('active');
      item.setAttribute('aria-current', 'page');
    }
    updateMobileMoreActiveState(sectionId);
    const appDate = document.getElementById('appDate');
    if (appDate) {
      appDate.textContent = new Date().toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric'
      });
    }
    document.querySelectorAll('.section').forEach((sec) => {
      sec.style.display = 'none';
    });
    document.getElementById(sectionId).style.display = 'block';
    if (sectionId !== 'entries') {
      closeManualEntryForm({ reset: false, updateNowBar: false });
    }
    syncTodayCommandPanelVisibility(sectionId);
    // update content if needed
    if (sectionId === 'dashboard') {
      updateDashboard();
    } else if (sectionId === 'projects') {
      updateProjectsPage();
    } else if (sectionId === 'entries') {
      updateProjectSelects();
      updateEntriesTable();
    } else if (sectionId === 'timer') {
      if (
        quickTimer &&
        !document.getElementById('timerProjectPro').options.length
      )
        updateProjectSelects();
      updateTimerSection({ quick: quickTimer });
    } else if (sectionId === 'todo') {
      updateTodoSection();
    } else if (sectionId === 'grocery') {
      updateGrocerySection();
    } else if (sectionId === 'analytics') {
      updateAnalyticsSection();
    } else if (sectionId === 'codex') {
      updateCodexPage();
    } else if (sectionId === 'company') {
      companyOperatorController.render();
    }
    applyMobileChartCollapses();
    renderMobileSyncStatus();
    renderMobileNowBar();
    if (updateHash) updateSectionHash(sectionId);
    if (resetScroll && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }

  navList.querySelectorAll('li[data-section]').forEach((li) => {
    li.setAttribute('role', 'button');
    li.setAttribute('tabindex', '0');
    li.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        showSection(li.getAttribute('data-section'), li);
      }
    });
    li.addEventListener('click', () => {
      showSection(li.getAttribute('data-section'), li);
    });
  });

  function activateSection(sectionId) {
    showSection(sectionId);
  }

  function openMobileMoreMenu() {
    const options = [
      ['projects', 'Projects'],
      ['codex', 'AI Activity'],
      ['analytics', 'Reports'],
      ['importExport', 'Backup / Sync'],
      ['todo', 'Workouts'],
      ['grocery', 'Finances']
    ];
    const sheet = createMobileSheet('More', { className: 'mobile-more-panel' });
    const { body, close } = sheet;
    body.classList.add('mobile-more-list');
    options.forEach(([sectionId, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mobile-more-button';
      button.dataset.section = sectionId;
      if (sectionId === activeSectionId)
        button.setAttribute('aria-current', 'page');
      button.textContent = label;
      button.addEventListener('click', () => {
        close();
        activateSection(sectionId);
      });
      body.appendChild(button);
    });
    const first = body.querySelector('button');
    if (first) first.focus();
  }

  function createMobileSheet(
    titleText,
    { className = '', description = '' } = {}
  ) {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop mobile-flow-backdrop';
    const panel = document.createElement('div');
    panel.className = `modal-panel mobile-flow-panel${className ? ` ${className}` : ''}`;
    panel.role = 'dialog';
    panel.tabIndex = -1;
    panel.setAttribute('aria-modal', 'true');
    const titleId = `mobile-flow-title-${uuid()}`;
    panel.setAttribute('aria-labelledby', titleId);
    const header = document.createElement('div');
    header.className = 'modal-header';
    const title = document.createElement('h3');
    title.id = titleId;
    title.className = 'modal-title';
    title.textContent = titleText;
    header.appendChild(title);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn secondary';
    closeBtn.textContent = 'Close';
    header.appendChild(closeBtn);
    const body = document.createElement('div');
    body.className = 'modal-body mobile-flow-body';
    if (description) {
      const paragraph = document.createElement('p');
      paragraph.className = 'mobile-flow-description';
      paragraph.textContent = description;
      body.appendChild(paragraph);
    }
    const actions = document.createElement('div');
    actions.className = 'modal-actions mobile-flow-actions';
    let closed = false;
    const getFocusable = () =>
      Array.from(
        panel.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((element) => {
        if (!(element instanceof HTMLElement) || element.hidden) return false;
        const style = window.getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
    const close = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
      if (previousFocus && document.contains(previousFocus)) {
        previousFocus.focus();
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusable();
      if (!focusable.length) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });
    panel.appendChild(header);
    panel.appendChild(body);
    panel.appendChild(actions);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    document.addEventListener('keydown', onKeyDown);
    const addAction = (label, variant = 'secondary', onClick = close) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn ${variant}`;
      button.textContent = label;
      button.addEventListener('click', onClick);
      actions.appendChild(button);
      return button;
    };
    const firstFocus = body.querySelector(
      'button, input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    if (firstFocus instanceof HTMLElement) firstFocus.focus();
    else panel.focus();
    setTimeout(() => {
      if (closed) return;
      const firstAvailable = getFocusable()[0];
      if (firstAvailable) firstAvailable.focus();
    }, 0);
    return { backdrop, panel, body, actions, close, addAction };
  }

  function createMobileField(labelText, control) {
    const label = document.createElement('label');
    label.className = 'mobile-sheet-field';
    const span = document.createElement('span');
    span.textContent = labelText;
    label.appendChild(span);
    label.appendChild(control);
    return label;
  }

  function createMobileSelect(options, selectedValue = '') {
    const select = document.createElement('select');
    options.forEach((option) => {
      const opt = document.createElement('option');
      opt.value = option.value;
      opt.textContent = option.label;
      select.appendChild(opt);
    });
    if (selectedValue) select.value = selectedValue;
    return select;
  }

  function getWorkoutQuickTimestamp(dateKey) {
    const when = new Date();
    if (dateKey === 'yesterday') {
      when.setDate(when.getDate() - 1);
      when.setHours(18, 0, 0, 0);
    }
    return when;
  }

  function openMobileWorkoutSheet(seedPreset = null) {
    const summary = getWorkoutMobileSummary();
    const sheet = createMobileSheet('Log workout', {
      className: 'mobile-workout-sheet',
      description: `${summary.label} - ${summary.state}`
    });
    const summaryBox = document.createElement('div');
    summaryBox.className = `mobile-next-action${summary.tone ? ` ${summary.tone}` : ''}`;
    summaryBox.textContent = `${summary.detail}. Next: ${summary.label}.`;
    sheet.body.appendChild(summaryBox);

    const presets = ensureWorkoutData()
      .presets.slice()
      .sort((a, b) => {
        const recent = getRecentManualWorkoutEntry();
        if (recent) {
          if (a.id === recent.presetId) return -1;
          if (b.id === recent.presetId) return 1;
        }
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      })
      .slice(0, 4);
    if (presets.length) {
      const quickSection = document.createElement('div');
      quickSection.className = 'mobile-today-section';
      const title = document.createElement('div');
      title.className = 'mobile-today-section-title';
      title.textContent = 'One-tap presets';
      quickSection.appendChild(title);
      const grid = document.createElement('div');
      grid.className = 'mobile-domain-action-grid';
      presets.forEach((preset) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'mobile-domain-action';
        const label = document.createElement('strong');
        label.textContent = preset.name;
        const detail = document.createElement('span');
        detail.textContent = getIntensitySummary(preset.intensity);
        button.appendChild(label);
        button.appendChild(detail);
        button.addEventListener('click', () => {
          logWorkoutShortcut(preset);
          sheet.close();
        });
        grid.appendChild(button);
      });
      quickSection.appendChild(grid);
      sheet.body.appendChild(quickSection);
    }

    const structured = document.createElement('div');
    structured.className = 'mobile-quick-log-structured';
    const nameInput = document.createElement('input');
    nameInput.placeholder = 'Workout name';
    nameInput.value = seedPreset ? seedPreset.name || '' : '';
    structured.appendChild(createMobileField('Workout', nameInput));

    const seedIntensity = seedPreset
      ? normalizeIntensity(seedPreset.intensity)
      : 'medium';
    const seedCustomPoints = parseCustomIntensity(seedIntensity);
    const intensitySelect = createMobileSelect(
      [
        { value: 'intense', label: 'Intense' },
        { value: 'medium', label: 'Medium' },
        { value: 'light', label: 'Light' },
        { value: 'custom', label: 'Custom points' }
      ],
      seedCustomPoints === null ? seedIntensity : 'custom'
    );
    structured.appendChild(createMobileField('Intensity', intensitySelect));

    const customInput = document.createElement('input');
    customInput.type = 'number';
    customInput.min = '0.01';
    customInput.step = '0.01';
    customInput.placeholder = 'Points';
    if (seedCustomPoints !== null) {
      customInput.value = formatCustomIntensityValue(seedCustomPoints);
    }
    const customField = createMobileField('Custom points', customInput);
    structured.appendChild(customField);

    let dateKey = 'today';
    const chips = document.createElement('div');
    chips.className = 'mobile-date-chip-row';
    [
      ['today', 'Today'],
      ['yesterday', 'Yesterday']
    ].forEach(([value, label]) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `btn secondary mobile-date-chip${value === dateKey ? ' active' : ''}`;
      chip.textContent = label;
      chip.addEventListener('click', () => {
        dateKey = value;
        chips.querySelectorAll('.mobile-date-chip').forEach((button) => {
          button.classList.toggle('active', button === chip);
        });
        renderWorkoutPreview();
      });
      chips.appendChild(chip);
    });
    structured.appendChild(chips);

    const preview = document.createElement('div');
    preview.className = 'mobile-quick-log-preview';
    preview.setAttribute('aria-live', 'polite');

    function getWorkoutPayload() {
      const trimmed = nameInput.value.trim();
      if (!trimmed) return { ok: false, reason: 'Enter a workout name.' };
      let intensity = intensitySelect.value;
      if (intensity === 'custom') {
        const customPoints = sanitizeCustomPoints(customInput.value);
        if (customPoints === null) {
          return { ok: false, reason: 'Enter valid custom points.' };
        }
        intensity = makeCustomIntensity(customPoints);
      }
      return {
        ok: true,
        name: trimmed,
        intensity,
        timestamp: getWorkoutQuickTimestamp(dateKey)
      };
    }

    function renderWorkoutPreview() {
      customField.classList.toggle(
        'hidden',
        intensitySelect.value !== 'custom'
      );
      const payload = getWorkoutPayload();
      if (!payload.ok) {
        preview.className = 'mobile-quick-log-preview risk';
        preview.textContent = payload.reason;
        return;
      }
      preview.className = 'mobile-quick-log-preview';
      preview.textContent = `${payload.name} - ${getIntensitySummary(
        payload.intensity
      )} - ${formatWorkoutTimestamp(payload.timestamp)}`;
    }

    [nameInput, intensitySelect, customInput].forEach((input) => {
      input.addEventListener('input', renderWorkoutPreview);
      input.addEventListener('change', renderWorkoutPreview);
    });
    sheet.body.appendChild(structured);
    sheet.body.appendChild(preview);
    renderWorkoutPreview();

    sheet.addAction('Log workout', 'primary', () => {
      const payload = getWorkoutPayload();
      if (!payload.ok) {
        showToast(payload.reason);
        renderWorkoutPreview();
        return;
      }
      const snapshot = cloneData();
      const entry = logWorkoutEntry(payload);
      if (!entry) {
        showToast('Could not log workout.');
        return;
      }
      offerUndo('Workout logged.', snapshot);
      provideHaptic('beep');
      renderTodayCommandPanel();
      sheet.close();
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function persistWealthGoal(values = null) {
    ensureWealthData();
    const source = values || {
      amount: document.getElementById('wealthGoalAmount')?.value || '',
      date: document.getElementById('wealthGoalDate')?.value || ''
    };
    const validation = validateWealthGoal({
      amount: source.amount,
      date: source.date || '',
      now: new Date()
    });
    if (!validation.ok) {
      showToast(
        validation.reason === 'amount'
          ? 'Enter a goal amount greater than zero.'
          : validation.reason === 'date-past'
            ? 'Choose a goal date after today.'
            : wealthSaveError(validation.reason)
      );
      return false;
    }
    const before = cloneData();
    const existing = data.wealthGoal || {};
    data.wealthGoal = {
      ...existing,
      ...validation.goal
    };
    saveData();
    updateWealthDashboard();
    renderTodayCommandPanel();
    offerUndo('Wealth goal saved.', before);
    if (isMobileViewport()) showToast('Wealth goal saved.');
    return true;
  }

  function openMobileWealthUpdateSheet() {
    ensureWealthData();
    const latest = getLatestWealthSnapshot(data.wealthHistory);
    const freshness = calculateWealthFreshness(
      data.wealthHistory,
      new Date(),
      data.wealthSettings
    );
    const sheet = createMobileSheet('Update wealth', {
      className: 'mobile-wealth-update-sheet mobile-wealth-sheet',
      description: latest
        ? `${freshness.label}. Latest total ${formatFinanceAmount(latest.amount)} as of ${latest.date}. Choose a quick total or a complete account breakdown.`
        : 'No snapshot yet. Record today’s total, or add a complete account breakdown.'
    });
    const modeGroup = document.createElement('div');
    modeGroup.className = 'wealth-mobile-mode-group';
    modeGroup.setAttribute('role', 'group');
    modeGroup.setAttribute('aria-label', 'Wealth update method');
    const quickMode = document.createElement('button');
    quickMode.type = 'button';
    quickMode.className = 'btn secondary active';
    quickMode.textContent = 'Quick total';
    quickMode.setAttribute('aria-pressed', 'true');
    const accountMode = document.createElement('button');
    accountMode.type = 'button';
    accountMode.className = 'btn secondary';
    accountMode.textContent = 'By account';
    accountMode.setAttribute('aria-pressed', 'false');
    modeGroup.appendChild(quickMode);
    modeGroup.appendChild(accountMode);
    sheet.body.appendChild(modeGroup);

    const quickSection = document.createElement('div');
    quickSection.className = 'wealth-mobile-update-section';
    const quickDate = document.createElement('input');
    quickDate.type = 'date';
    quickDate.value = formatLocalDateString(new Date());
    const quickAmount = document.createElement('input');
    quickAmount.type = 'number';
    quickAmount.step = '0.01';
    quickAmount.inputMode = 'decimal';
    quickAmount.value = latest ? String(latest.amount) : '';
    quickAmount.placeholder = 'Amount (SEK)';
    const quickNote = document.createElement('input');
    quickNote.type = 'text';
    quickNote.placeholder = 'Note (optional)';
    quickSection.appendChild(createMobileField('Snapshot date', quickDate));
    quickSection.appendChild(createMobileField('Net worth (SEK)', quickAmount));
    quickSection.appendChild(createMobileField('Note (optional)', quickNote));

    const detailSection = document.createElement('div');
    detailSection.className = 'wealth-mobile-update-section';
    detailSection.hidden = true;
    const detailIntro = document.createElement('p');
    detailIntro.className = 'mobile-flow-description';
    detailIntro.textContent =
      'Enter liabilities as positive balances. The net worth total subtracts them automatically.';
    detailSection.appendChild(detailIntro);
    const accountInputs = new Map();
    const previousBreakdown = new Map(
      (Array.isArray(latest?.breakdown) ? latest.breakdown : []).map((row) => [
        String(row.accountId),
        row.balance
      ])
    );
    const updateAccounts = getWealthAccountsForUpdate();
    if (!updateAccounts.length) {
      const empty = document.createElement('p');
      empty.className = 'finance-empty-state';
      empty.textContent =
        'Add an account first to use the detailed update route.';
      detailSection.appendChild(empty);
    } else {
      updateAccounts.forEach((account) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.step = '0.01';
        input.inputMode = 'decimal';
        input.placeholder = 'Balance (SEK)';
        if (previousBreakdown.has(String(account.id))) {
          input.value = String(previousBreakdown.get(String(account.id)));
        }
        const label = `${account.name} · ${account.kind === 'liability' ? 'liability' : 'asset'} (${account.category})`;
        detailSection.appendChild(createMobileField(label, input));
        accountInputs.set(account.id, input);
      });
    }
    sheet.body.appendChild(quickSection);
    sheet.body.appendChild(detailSection);

    let mode = 'quick';
    const renderMode = () => {
      const quick = mode === 'quick';
      quickSection.hidden = !quick;
      detailSection.hidden = quick;
      quickMode.classList.toggle('active', quick);
      accountMode.classList.toggle('active', !quick);
      quickMode.setAttribute('aria-pressed', quick ? 'true' : 'false');
      accountMode.setAttribute('aria-pressed', quick ? 'false' : 'true');
    };
    quickMode.addEventListener('click', () => {
      mode = 'quick';
      renderMode();
    });
    accountMode.addEventListener('click', () => {
      mode = 'account';
      renderMode();
    });
    renderMode();

    sheet.addAction('Update wealth', 'primary', async () => {
      const before = cloneData();
      const result =
        mode === 'quick'
          ? await saveWealthSnapshot({
              date: quickDate.value,
              amountRaw: quickAmount.value,
              noteRaw: quickNote.value
            })
          : await saveWealthSnapshot({
              date: quickDate.value,
              amountRaw: '0',
              noteRaw: quickNote.value,
              breakdown: Array.from(accountInputs, ([accountId, input]) => ({
                accountId,
                balance: input.value
              }))
            });
      if (!result.ok) {
        if (result.reason !== 'cancelled')
          showToast(wealthSaveError(result.reason));
        return;
      }
      offerUndo('Wealth updated.', before);
      if (isMobileViewport()) showToast('Wealth updated.');
      sheet.close();
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function openMobileWealthGoalSheet() {
    ensureWealthData();
    const goal = data.wealthGoal;
    const sheet = createMobileSheet('Edit goal plan', {
      className: 'mobile-wealth-goal-sheet',
      description: 'Set the amount and date used for the goal trajectory.'
    });
    const amount = document.createElement('input');
    amount.type = 'number';
    amount.min = '0.01';
    amount.step = '0.01';
    amount.inputMode = 'decimal';
    amount.value = goal.amount ?? '';
    const date = document.createElement('input');
    date.type = 'date';
    date.value = goal.date || '';
    sheet.body.appendChild(createMobileField('Goal amount (SEK)', amount));
    sheet.body.appendChild(createMobileField('Goal date', date));
    sheet.addAction('Save goal', 'primary', () => {
      const saved = persistWealthGoal({
        amount: amount.value,
        date: date.value
      });
      if (saved) sheet.close();
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function openMobileWealthAccountSheet(account = null) {
    const editing = Boolean(account);
    const sheet = createMobileSheet(
      editing ? 'Edit wealth account' : 'Add wealth account',
      {
        className: 'mobile-wealth-account-sheet',
        description:
          'Accounts are optional. Archived accounts remain in referenced history.'
      }
    );
    const name = document.createElement('input');
    name.type = 'text';
    name.value = account?.name || '';
    const kind = createMobileSelect(
      [
        { value: 'asset', label: 'Asset' },
        { value: 'liability', label: 'Liability' }
      ],
      account?.kind || 'asset'
    );
    const category = document.createElement('input');
    category.type = 'text';
    category.value = account?.category || 'other';
    sheet.body.appendChild(createMobileField('Account name', name));
    sheet.body.appendChild(createMobileField('Kind', kind));
    sheet.body.appendChild(createMobileField('Category', category));
    sheet.addAction(editing ? 'Save account' : 'Add account', 'primary', () => {
      const result = saveWealthAccountValues(
        {
          name: name.value,
          kind: kind.value,
          category: category.value
        },
        account?.id || null
      );
      if (result.ok) sheet.close();
      else showToast(wealthSaveError(result.reason));
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function openMobileWealthSnapshotSheet() {
    openMobileWealthUpdateSheet();
  }

  function _openMobileRecurringPaymentSheet() {
    const sheet = createMobileSheet('Recurring payment', {
      className: 'mobile-recurring-sheet',
      description: 'Add a fixed monthly payment with an optional due date.'
    });
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Name';
    const amountInput = document.createElement('input');
    amountInput.type = 'number';
    amountInput.min = '0';
    amountInput.step = '0.01';
    amountInput.inputMode = 'decimal';
    amountInput.placeholder = 'Amount (SEK)';
    const dueDayInput = document.createElement('input');
    dueDayInput.type = 'number';
    dueDayInput.min = '1';
    dueDayInput.max = '31';
    dueDayInput.step = '1';
    dueDayInput.placeholder = '1–31 (optional)';
    const effectiveDateInput = document.createElement('input');
    effectiveDateInput.type = 'date';
    effectiveDateInput.value = formatLocalDateString(new Date());
    const endDateInput = document.createElement('input');
    endDateInput.type = 'date';
    sheet.body.appendChild(createMobileField('Payment name', nameInput));
    sheet.body.appendChild(createMobileField('Amount (SEK)', amountInput));
    sheet.body.appendChild(
      createMobileField('Due day (optional)', dueDayInput)
    );
    sheet.body.appendChild(
      createMobileField('Effective date', effectiveDateInput)
    );
    sheet.body.appendChild(
      createMobileField('End date (optional)', endDateInput)
    );
    sheet.addAction('Add payment', 'primary', () => {
      const name = nameInput.value.trim();
      const amount = parseOptionalMoney(amountInput.value);
      const effectiveDate = parseLocalDateString(effectiveDateInput.value);
      const endDate = endDateInput.value
        ? parseLocalDateString(endDateInput.value)
        : null;
      if (!name) {
        showToast('Please enter a payment name.');
        return;
      }
      if (
        amount === null ||
        Number.isNaN(amount) ||
        !effectiveDate ||
        (endDateInput.value && !endDate)
      ) {
        showToast('Enter a valid amount and date range.');
        return;
      }
      if (endDate && endDate < effectiveDate) {
        showToast('End date must be on or after the effective date.');
        return;
      }
      const snapshot = cloneData();
      ensureMonthlyRecurringPayments().push(
        normalizeRecurringPayment({
          id: uuid(),
          name,
          amount,
          dueDay: dueDayInput.value,
          effectiveDate: formatLocalDateString(effectiveDate),
          endDate: endDate ? formatLocalDateString(endDate) : '',
          active: true
        })
      );
      saveData();
      updateGrocerySection();
      renderTodayCommandPanel();
      offerUndo('Recurring payment added.', snapshot);
      sheet.close();
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function openMobileFinanceSheet() {
    const recent = getRecentArchivedPurchase();
    const sheet = createMobileSheet('Shopping list', {
      className: 'mobile-finance-sheet',
      description: 'Log a purchase or add a new shopping-list item.'
    });

    if (recent) {
      const repeatButton = document.createElement('button');
      repeatButton.type = 'button';
      repeatButton.className = 'mobile-domain-action';
      const repeatLabel = document.createElement('strong');
      repeatLabel.textContent = 'Repeat recent';
      const repeatDetail = document.createElement('span');
      repeatDetail.textContent = `${recent.name} - ${formatSek(
        Number.isFinite(Number(recent.originalCost))
          ? Number(recent.originalCost)
          : Number(recent.cost) || 0
      )}`;
      repeatButton.appendChild(repeatLabel);
      repeatButton.appendChild(repeatDetail);
      repeatButton.addEventListener('click', () => {
        repeatRecentPurchase();
        sheet.close();
      });
      sheet.body.appendChild(repeatButton);
    }

    const activeItems = (Array.isArray(data.groceries) ? data.groceries : [])
      .filter((item) => item && !item.archived)
      .sort((a, b) => {
        const groupOrder = new Map(
          SHOPPING_GROUPS.map((group, index) => [group, index])
        );
        const groupDiff =
          groupOrder.get(normalizeShoppingGroup(a)) -
          groupOrder.get(normalizeShoppingGroup(b));
        if (groupDiff !== 0) return groupDiff;
        return String(a.name || '').localeCompare(
          String(b.name || ''),
          undefined,
          {
            sensitivity: 'base'
          }
        );
      });
    const itemSelect = createMobileSelect([
      { value: 'custom', label: 'New expense' },
      ...activeItems.map((item) => ({ value: item.id, label: item.name }))
    ]);
    const customNameInput = document.createElement('input');
    customNameInput.placeholder = 'Expense name';
    const groupSelect = createMobileSelect(
      SHOPPING_GROUPS.map((value) => ({
        value,
        label: formatShoppingGroup(value)
      })),
      'soon'
    );
    const costInput = document.createElement('input');
    costInput.type = 'number';
    costInput.min = '0';
    costInput.step = '0.01';
    costInput.placeholder = 'Cost (SEK)';
    const customNameField = createMobileField('New expense', customNameInput);
    const groupField = createMobileField('Group', groupSelect);
    sheet.body.appendChild(createMobileField('Purchase', itemSelect));
    sheet.body.appendChild(customNameField);
    sheet.body.appendChild(groupField);
    sheet.body.appendChild(createMobileField('Cost', costInput));

    const preview = document.createElement('div');
    preview.className = 'mobile-quick-log-preview';
    preview.setAttribute('aria-live', 'polite');
    sheet.body.appendChild(preview);

    function getSelectedPurchaseItem() {
      if (itemSelect.value === 'custom') {
        return {
          id: null,
          name: customNameInput.value.trim(),
          shoppingGroup: groupSelect.value
        };
      }
      return activeItems.find((item) => String(item.id) === itemSelect.value);
    }

    function renderPurchasePreview() {
      const custom = itemSelect.value === 'custom';
      [customNameField, groupField].forEach((field) => {
        field.classList.toggle('hidden', !custom);
      });
      const item = getSelectedPurchaseItem();
      const cost = Number(costInput.value);
      if (!item || !String(item.name || '').trim()) {
        preview.className = 'mobile-quick-log-preview risk';
        preview.textContent = 'Choose an item or enter a new expense.';
        return;
      }
      if (!Number.isFinite(cost) || cost < 0) {
        preview.className = 'mobile-quick-log-preview risk';
        preview.textContent = 'Enter a valid cost.';
        return;
      }
      preview.className = 'mobile-quick-log-preview';
      preview.textContent = `${item.name} - ${formatSek(cost)} logged.`;
    }

    [itemSelect, customNameInput, groupSelect, costInput].forEach((input) => {
      input.addEventListener('input', renderPurchasePreview);
      input.addEventListener('change', renderPurchasePreview);
    });
    renderPurchasePreview();

    sheet.addAction('Log purchase', 'primary', () => {
      const selected = getSelectedPurchaseItem();
      const cost = Number(costInput.value);
      if (!selected || !String(selected.name || '').trim()) {
        showToast('Choose an item or enter a new expense.');
        return;
      }
      if (!Number.isFinite(cost) || cost < 0) {
        showToast('Enter a valid cost.');
        return;
      }
      if (itemSelect.value === 'custom') {
        createAndLogGroceryPurchase({
          name: selected.name,
          shoppingGroup: selected.shoppingGroup,
          cost
        });
      } else {
        logGroceryPurchase(selected, cost);
      }
      sheet.close();
    });
    sheet.addAction('Wealth snapshot', 'secondary', () => {
      sheet.close();
      openMobileWealthSnapshotSheet();
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function openMobileRunningTimerSheet(entryId) {
    const entry = data.entries.find(
      (candidate) =>
        String(candidate.id) === String(entryId) && candidate.isRunning
    );
    if (!entry) return;
    const project = getEntryProject(entry);
    const sheet = createMobileSheet('Running timer', {
      className: 'mobile-running-timer-sheet',
      description: `${project ? project.name : 'Unknown project'} - ${formatDuration(
        Math.floor(getRunningEntryEffectiveSeconds(entry))
      )} effective / ${formatDuration(
        Math.floor(getRunningEntryElapsedSeconds(entry))
      )} active`
    });
    const projectSelect = createMobileSelect(
      getActiveProjects().map((candidate) => ({
        value: candidate.id,
        label: candidate.name
      })),
      entry.projectId
    );
    const descriptionInput = document.createElement('input');
    descriptionInput.value = entry.description || '';
    descriptionInput.placeholder = 'Description';
    const startInput = document.createElement('input');
    startInput.type = 'datetime-local';
    startInput.value = toDateTimeInputValue(entry.startTime);
    const factorSelect = document.createElement('select');
    factorSelect.setAttribute('aria-label', 'Timer focus');
    appendCompactFocusFactorOptions(factorSelect);
    factorSelect.value = ensureCurrentCompactFocusOption(
      factorSelect,
      getEntryActiveFactor(entry, getRunningEntries().length)
    );
    sheet.body.appendChild(createMobileField('Project', projectSelect));
    sheet.body.appendChild(createMobileField('Description', descriptionInput));
    sheet.body.appendChild(createMobileField('Start time', startInput));
    sheet.body.appendChild(createMobileField('Focus', factorSelect));

    const quickGrid = document.createElement('div');
    quickGrid.className = 'mobile-domain-action-grid';
    [
      ['-5m', () => adjustRunningTimerElapsed(entry.id, -300)],
      ['+5m', () => adjustRunningTimerElapsed(entry.id, 300)],
      [
        isTimerPaused(entry) ? 'Resume' : 'Pause',
        () => {
          if (isTimerPaused(entry)) resumeTimer(entry.id);
          else pauseTimer(entry.id);
          sheet.close();
        }
      ]
    ].forEach(([label, action]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn secondary';
      button.textContent = label;
      button.addEventListener('click', action);
      quickGrid.appendChild(button);
    });
    sheet.body.appendChild(quickGrid);

    sheet.addAction('Save changes', 'primary', async () => {
      const parsedStart = parseDateTimeInput(startInput.value);
      if (!parsedStart) {
        showToast('Enter a valid start time.');
        return;
      }
      const selectedProject = data.projects.find(
        (candidate) => String(candidate.id) === String(projectSelect.value)
      );
      if (!selectedProject) {
        showToast('Choose a valid project.');
        return;
      }
      const duplicateProject = getRunningEntries().some(
        (candidate) =>
          candidate.id !== entry.id &&
          String(candidate.projectId) === String(selectedProject.id)
      );
      if (duplicateProject) {
        showToast('A timer is already running for that project.');
        return;
      }
      const snapshot = cloneData();
      const now = new Date();
      accumulateRunningEntry(entry, now, getRunningEntries().length);
      entry.projectId = selectedProject.id;
      entry.description = descriptionInput.value.trim();
      entry.startTime = parsedStart.toISOString();
      entry.lastUpdateTime = now.toISOString();
      const selectedFactor = normalizeFocusFactor(factorSelect.value);
      entry.factor = selectedFactor;
      entry.focusFactor = selectedFactor;
      entry.manualFactor = selectedFactor;
      rebalanceActiveRunningFactors(now);
      if (!(await saveTimerChange())) return;
      refreshAllViews();
      offerUndo('Timer updated.', snapshot);
      sheet.close();
    });
    sheet.addAction('Stop', 'danger', () => {
      sheet.close();
      stopSingleTimer(entry.id);
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function ensureMobileMoreNav() {
    if (!navList || navList.querySelector('.mobile-more-nav-item')) return;
    const item = document.createElement('li');
    item.className = 'mobile-more-nav-item';
    item.textContent = 'More';
    item.setAttribute('role', 'button');
    item.setAttribute('tabindex', '0');
    item.setAttribute('aria-haspopup', 'dialog');
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openMobileMoreMenu();
      }
    });
    item.addEventListener('click', openMobileMoreMenu);
    navList.appendChild(item);
  }

  ensureMobileMoreNav();

  function buildCommandResults(query) {
    const normalized = query.trim().toLowerCase();
    const sectionCommands = [
      ['timer', 'Open Timer'],
      ['dashboard', 'Open Dashboard'],
      ['projects', 'Open Projects'],
      ['entries', 'Open Entries'],
      ['importExport', 'Open Backup / Import'],
      ['todo', 'Open Workouts'],
      ['grocery', 'Open Finances'],
      ['analytics', 'Open Reports'],
      ['company', 'Open Outreach'],
      ['codex', 'Open AI Activity']
    ].map(([sectionId, label]) => ({
      label,
      meta: 'Navigate',
      action: () => activateSection(sectionId)
    }));
    const projectCommands = getActiveProjects().flatMap((project) => [
      {
        label: `Start timer: ${project.name}`,
        meta: 'Timer',
        action: () => {
          showSection('timer', null, { quickTimer: true });
          startProjectTimer(project.id, { overrideFactor: null });
        }
      },
      {
        label: `Show project: ${project.name}`,
        meta: project.client || 'Project',
        action: () => activateSection('projects')
      }
    ]);
    const pinnedTimerCommands = ensureTimerPresets()
      .map((preset) => {
        const project = data.projects.find(
          (candidate) => String(candidate.id) === String(preset.projectId)
        );
        if (!project || isProjectArchived(project)) return null;
        return {
          label: `Start pinned timer: ${formatTimerPresetLabel(
            project,
            preset.description,
            preset.focusFactor
          )}`,
          meta: 'Pinned Timer',
          action: () => {
            showSection('timer', null, { quickTimer: true });
            startProjectTimer(project.id, {
              description: preset.description,
              overrideFactor: preset.focusFactor
            });
          }
        };
      })
      .filter(Boolean);
    const utilityCommands = [
      {
        label: 'Backup now',
        meta: 'Backup',
        action: () => {
          activateSection('importExport');
          const button = document.getElementById('backupNowBtn');
          if (button && !button.disabled) button.click();
        }
      },
      {
        label: 'Verify backup',
        meta: 'Backup',
        action: () => {
          activateSection('importExport');
          const button = document.getElementById('verifyBackupBtn');
          if (button && !button.disabled) button.click();
        }
      },
      {
        label: 'Export data',
        meta: 'Backup',
        action: () => downloadData()
      },
      {
        label: 'Sync setup',
        meta: 'Backup',
        action: () => {
          activateSection('importExport');
          openMobileSyncWizard();
        }
      },
      {
        label: 'Review yesterday',
        meta: 'Entries',
        action: () => openEntryReviewSheet('yesterday')
      },
      {
        label: 'Review this week',
        meta: 'Entries',
        action: () => openEntryReviewSheet('week')
      }
    ];
    return [
      ...sectionCommands,
      ...pinnedTimerCommands,
      ...projectCommands,
      ...utilityCommands
    ]
      .filter((command) =>
        [command.label, command.meta]
          .join(' ')
          .toLowerCase()
          .includes(normalized)
      )
      .slice(0, 12);
  }

  function openCommandPalette() {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const panel = document.createElement('div');
    panel.className = 'modal-panel command-palette';
    const body = document.createElement('div');
    body.className = 'modal-body';
    const input = document.createElement('input');
    input.className = 'command-input';
    input.type = 'search';
    input.placeholder = 'Search commands, projects, or sections';
    const list = document.createElement('div');
    list.className = 'command-list';
    const close = () => backdrop.remove();
    const render = () => {
      list.innerHTML = '';
      const results = buildCommandResults(input.value);
      if (!results.length) {
        const empty = document.createElement('p');
        empty.className = 'status-muted';
        empty.textContent = 'No commands found.';
        list.appendChild(empty);
        return;
      }
      results.forEach((result) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'command-result';
        const label = document.createElement('span');
        label.textContent = result.label;
        const meta = document.createElement('span');
        meta.className = 'status-muted';
        meta.textContent = result.meta;
        button.appendChild(label);
        button.appendChild(meta);
        button.addEventListener('click', () => {
          close();
          result.action();
        });
        list.appendChild(button);
      });
    };
    input.addEventListener('input', render);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
      if (event.key === 'Enter') {
        const first = buildCommandResults(input.value)[0];
        if (first) {
          close();
          first.action();
        }
      }
    });
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });
    body.appendChild(input);
    body.appendChild(list);
    panel.appendChild(body);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    render();
    input.focus();
  }

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openCommandPalette();
    }
  });

  // Shared runtime helpers imported from ./shared/runtime-helpers.mjs.
  const STRAVA_FEED_CACHE_KEY = 'timekeeperStravaFeedCache';
  const STRAVA_FEED_REFRESH_MS = 5 * 60 * 1000;
  let stravaFeedRefreshInFlight = false;
  let stravaFeedLastAttempt = 0;
  let cachedStravaActivities = [];
  let cachedStravaScoreScale = STRAVA_SCORE_DEFAULT_SCALE;

  function getCachedStravaFeedPayload() {
    try {
      const raw = localStorage.getItem(STRAVA_FEED_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || typeof parsed !== 'object') return null;
      if (!Array.isArray(parsed.activities) || parsed.activities.length === 0) {
        return null;
      }
      return parsed;
    } catch (error) {
      return null;
    }
  }

  function saveCachedStravaFeedPayload(data) {
    if (!data || typeof data !== 'object') return;
    const activities = Array.isArray(data.activities) ? data.activities : [];
    if (activities.length === 0) return;
    try {
      localStorage.setItem(
        STRAVA_FEED_CACHE_KEY,
        JSON.stringify({
          updated_utc: data.updated_utc || null,
          cached_utc: new Date().toISOString(),
          activities
        })
      );
    } catch (error) {
      // Cache failures should not break workout rendering.
    }
  }

  function setActiveStravaActivities(activities) {
    const normalizedActivities = Array.isArray(activities) ? activities : [];
    cachedStravaActivities = normalizedActivities;
    window.stravaActivitiesCache = normalizedActivities;
    const updatedActivities =
      applyStravaExertionOverrides(normalizedActivities);
    refreshStravaScoreScale(updatedActivities);
    return updatedActivities;
  }

  function primeStravaCacheFromBrowserStorage() {
    const cached = getCachedStravaFeedPayload();
    if (!cached) return false;
    const activities = Array.isArray(cached.activities)
      ? cached.activities
      : [];
    if (!activities.length) return false;
    setActiveStravaActivities(activities);
    return true;
  }

  function getStravaExertionOverrides() {
    try {
      const raw = localStorage.getItem('stravaExertionOverrides');
      const parsed = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== 'object') return {};
      const normalized = {};
      Object.keys(parsed).forEach((key) => {
        const record = normalizeStravaOverrideRecord(parsed[key]);
        if (record) {
          normalized[key] = record;
        }
      });
      return normalized;
    } catch (error) {
      return {};
    }
  }

  function normalizeStravaOverrideRecord(value) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const record = {};
      const exertion = parseExertionValue(value.exertion);
      if (exertion !== null) {
        record.exertion = exertion;
      }
      if (value.faulty === true) {
        record.faulty = true;
      }
      return Object.keys(record).length ? record : null;
    }
    const exertion = parseExertionValue(value);
    return exertion === null ? null : { exertion };
  }

  function saveStravaActivityOverride(activityId, updates = {}) {
    const overrides = getStravaExertionOverrides();
    const key = String(activityId);
    const next = Object.assign({}, overrides[key] || {});
    if (Object.prototype.hasOwnProperty.call(updates, 'exertion')) {
      const exertion = updates.exertion;
      if (exertion === null || exertion === undefined) {
        delete next.exertion;
      } else {
        const parsed = parseExertionValue(exertion);
        if (parsed === null) {
          delete next.exertion;
        } else {
          next.exertion = parsed;
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'faulty')) {
      if (updates.faulty) {
        next.faulty = true;
      } else {
        delete next.faulty;
      }
    }
    if (!Object.keys(next).length) {
      delete overrides[key];
    } else {
      overrides[key] = next;
    }
    localStorage.setItem('stravaExertionOverrides', JSON.stringify(overrides));
  }

  function saveStravaExertionOverride(activityId, value) {
    saveStravaActivityOverride(activityId, { exertion: value });
  }

  function setStravaActivityFaulty(activityId, faulty) {
    saveStravaActivityOverride(activityId, { faulty });
  }

  function applyStravaExertionOverrides(activities) {
    const overrides = getStravaExertionOverrides();
    return activities.map((activity) => {
      const override = overrides[String(activity.id)];
      if (override === undefined) {
        return activity;
      }
      const result = { ...activity };
      if (Object.prototype.hasOwnProperty.call(override, 'exertion')) {
        result.local_exertion = override.exertion;
      }
      if (override.faulty === true) {
        result.local_faulty = true;
      }
      return result;
    });
  }

  function refreshStravaScoreScale(activities) {
    const result = computeStravaScoreScale(activities);
    cachedStravaScoreScale = result.scale;
    return result;
  }

  function renderStravaActivities(activities) {
    const list = document.getElementById('stravaFeedList');
    if (!list) return;
    list.innerHTML = '';
    activities.forEach((activity) => {
      const item = document.createElement('li');
      const header = document.createElement('div');
      const activityUrl = safeExternalUrl(activity.url);
      const title = document.createElement(activityUrl ? 'a' : 'span');
      title.className = 'strava-title';
      title.textContent = activity.name || 'Untitled activity';
      if (activityUrl) {
        title.href = activityUrl;
        title.target = '_blank';
        title.rel = 'noopener noreferrer';
      }
      header.appendChild(title);
      const dateLine = document.createElement('div');
      dateLine.className = 'strava-date';
      const startDate = activity.start_date
        ? new Date(activity.start_date)
        : null;
      if (startDate && !isNaN(startDate)) {
        dateLine.textContent = startDate.toLocaleString();
      }
      item.appendChild(header);
      if (dateLine.textContent) {
        item.appendChild(dateLine);
      }
      const meta = document.createElement('div');
      meta.className = 'strava-meta';
      const metaParts = [];
      if (
        activity.elapsed_time_min !== null &&
        activity.elapsed_time_min !== undefined
      ) {
        const elapsed = Number(activity.elapsed_time_min);
        if (Number.isFinite(elapsed)) {
          metaParts.push(`Elapsed ${Math.round(elapsed * 10) / 10} min`);
        }
      }
      if (activity.avg_hr !== null && activity.avg_hr !== undefined) {
        const avgHr = Number(activity.avg_hr);
        if (Number.isFinite(avgHr)) {
          metaParts.push(`Avg HR ${Math.round(avgHr)}`);
        }
      }
      if (activity.max_hr !== null && activity.max_hr !== undefined) {
        const maxHr = Number(activity.max_hr);
        if (Number.isFinite(maxHr)) {
          metaParts.push(`Max HR ${Math.round(maxHr)}`);
        }
      }
      if (
        activity.reported_exertion !== null &&
        activity.reported_exertion !== undefined
      ) {
        metaParts.push(
          `Reported Score ${formatExertion(activity.reported_exertion)}`
        );
      }
      const estimatedExertion = estimateStravaExertion(
        activity,
        cachedStravaScoreScale
      );
      const displayEstimate = estimatedExertion ?? activity.estimated_exertion;
      if (displayEstimate !== null && displayEstimate !== undefined) {
        metaParts.push(`Estimated Score ${formatExertion(displayEstimate)}`);
      }
      const actualExertion =
        activity.local_exertion !== undefined
          ? activity.local_exertion
          : activity.exertion;
      if (actualExertion !== null && actualExertion !== undefined) {
        metaParts.push(`Actual Score ${formatExertion(actualExertion)}`);
      }
      if (isStravaActivityFaulty(activity)) {
        metaParts.push('Faulty HR excluded from fit');
      }
      if (metaParts.length > 0) {
        metaParts.forEach((part) => {
          const pill = document.createElement('span');
          pill.className = 'strava-pill';
          pill.textContent = part;
          meta.appendChild(pill);
        });
        item.appendChild(meta);
      }
      const exertionRow = document.createElement('div');
      exertionRow.className = 'strava-exertion';
      const exertionLabel = document.createElement('span');
      exertionLabel.className = 'strava-exertion-label';
      exertionLabel.textContent = 'Workout score';
      const exertionValue = document.createElement('input');
      exertionValue.type = 'number';
      exertionValue.min = '0';
      exertionValue.step = '0.1';
      exertionValue.inputMode = 'decimal';
      exertionValue.className = 'strava-exertion-value';
      const exertionRange = document.createElement('input');
      exertionRange.type = 'range';
      exertionRange.min = '0';
      exertionRange.step = '0.1';
      exertionRange.className = 'strava-exertion-range';
      const ensureRangeUpperBound = (value) => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return;
        const currentMax = Number.parseFloat(exertionRange.max);
        const baseline =
          Number.isFinite(currentMax) && currentMax > 0 ? currentMax : 10;
        const nextMax = Math.max(baseline, Math.ceil(numeric + 1));
        exertionRange.max = String(nextMax);
      };
      const fallbackExertion =
        actualExertion ?? activity.reported_exertion ?? displayEstimate;
      const startingValue = Number.isFinite(Number(fallbackExertion))
        ? Number(fallbackExertion)
        : 0;
      ensureRangeUpperBound(startingValue);
      exertionValue.value = formatExertion(startingValue);
      exertionRange.value = String(startingValue);
      const saveButton = document.createElement('button');
      saveButton.type = 'button';
      saveButton.className = 'btn secondary';
      saveButton.textContent = 'Save';
      const clearButton = document.createElement('button');
      clearButton.type = 'button';
      clearButton.className = 'btn secondary';
      clearButton.textContent = 'Clear';
      const faultyButton = document.createElement('button');
      faultyButton.type = 'button';
      faultyButton.textContent = 'Faulty';
      const syncFaultyButton = (faulty) => {
        faultyButton.className = faulty ? 'btn danger' : 'btn secondary';
        faultyButton.setAttribute('aria-pressed', faulty ? 'true' : 'false');
        faultyButton.title = faulty
          ? 'This workout is excluded from the HR-to-score fit.'
          : 'Exclude this workout from the HR-to-score fit.';
      };
      syncFaultyButton(isStravaActivityFaulty(activity));

      const syncFromValue = () => {
        const parsed = parseExertionValue(exertionValue.value);
        if (parsed === null) return null;
        exertionValue.value = formatExertion(parsed);
        ensureRangeUpperBound(parsed);
        exertionRange.value = String(parsed);
        return parsed;
      };

      const syncFromRange = () => {
        const parsed = parseExertionValue(exertionRange.value);
        if (parsed === null) return null;
        exertionValue.value = formatExertion(parsed);
        return parsed;
      };

      exertionValue.addEventListener('input', () => {
        syncFromValue();
      });
      exertionRange.addEventListener('input', () => {
        syncFromRange();
      });
      saveButton.addEventListener('click', () => {
        const parsed = syncFromValue();
        if (parsed === null) {
          showToast('Enter a value of 0 or higher.');
          return;
        }
        saveStravaExertionOverride(activity.id, parsed);
        const updatedActivities = applyStravaExertionOverrides(
          cachedStravaActivities
        );
        refreshStravaScoreScale(updatedActivities);
        renderStravaActivities(updatedActivities);
        updateFitnessCards();
        updateTodoSection();
      });
      clearButton.addEventListener('click', () => {
        saveStravaExertionOverride(activity.id, null);
        const updatedActivities = applyStravaExertionOverrides(
          cachedStravaActivities
        );
        refreshStravaScoreScale(updatedActivities);
        renderStravaActivities(updatedActivities);
        updateFitnessCards();
        updateTodoSection();
      });
      faultyButton.addEventListener('click', () => {
        setStravaActivityFaulty(activity.id, !isStravaActivityFaulty(activity));
        const updatedActivities = applyStravaExertionOverrides(
          cachedStravaActivities
        );
        refreshStravaScoreScale(updatedActivities);
        renderStravaActivities(updatedActivities);
        updateFitnessCards();
        updateTodoSection();
      });

      exertionRow.appendChild(exertionLabel);
      exertionRow.appendChild(exertionRange);
      exertionRow.appendChild(exertionValue);
      exertionRow.appendChild(saveButton);
      exertionRow.appendChild(clearButton);
      exertionRow.appendChild(faultyButton);
      item.appendChild(exertionRow);
      list.appendChild(item);
    });
  }

  async function loadStravaFeed() {
    const status = document.getElementById('stravaFeedStatus');
    const list = document.getElementById('stravaFeedList');
    if (!status || !list) return;
    if (stravaFeedRefreshInFlight) return;
    stravaFeedRefreshInFlight = true;
    stravaFeedLastAttempt = Date.now();
    const renderPayload = (data, options = {}) => {
      const activities = Array.isArray(data?.activities) ? data.activities : [];
      const error =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : '';
      if (activities.length === 0) {
        status.textContent =
          error ||
          (options.fromCache
            ? 'No cached Strava activities available yet.'
            : 'No activities available yet.');
        list.innerHTML = '';
        return false;
      }
      const updatedText = data.updated_utc
        ? `${options.fromCache ? 'Cached' : 'Updated'} ${formatRelativeTime(data.updated_utc)}`
        : options.fromCache
          ? 'Using cached activities'
          : 'Latest activities';
      status.textContent = error
        ? `${updatedText} - latest refresh failed: ${error}`
        : `${updatedText}${options.refreshing ? ' - refreshing latest...' : ''}`;
      const updatedActivities = setActiveStravaActivities(activities);
      renderStravaActivities(updatedActivities);
      updateFitnessCards();
      updateTodoSection();
      updateAppHealthPanel();
      if (!options.fromCache) {
        saveCachedStravaFeedPayload(data);
      }
      return true;
    };
    const cached = getCachedStravaFeedPayload();
    const renderedCache =
      cached && renderPayload(cached, { fromCache: true, refreshing: true });
    if (!renderedCache) {
      status.textContent = 'Loading latest activities...';
      list.innerHTML = '';
    }
    try {
      const response = await fetch('assets/strava.json', { cache: 'no-store' });
      if (!response.ok) {
        throw new Error('Unable to load Strava feed.');
      }
      const data = await response.json();
      if (!renderPayload(data)) {
        const fallback = getCachedStravaFeedPayload();
        if (fallback) {
          renderPayload(fallback, { fromCache: true });
        }
      }
    } catch (error) {
      const fallback = getCachedStravaFeedPayload();
      if (fallback && renderPayload(fallback, { fromCache: true })) {
        return;
      }
      status.textContent =
        'Strava feed not available yet. Run the GitHub Action or import a Strava export to publish activities.';
      updateAppHealthPanel();
    } finally {
      stravaFeedRefreshInFlight = false;
    }
  }

  function refreshStravaFeedIfDue() {
    if (
      document.visibilityState === 'visible' &&
      navigator.onLine &&
      Date.now() - stravaFeedLastAttempt >= STRAVA_FEED_REFRESH_MS
    ) {
      loadStravaFeed();
    }
  }

  function isCodexTimeEntry(entry) {
    const source = String(entry?.source || '')
      .trim()
      .toLowerCase();
    if (source.includes('codex')) return true;
    const externalId = String(entry?.externalId || '')
      .trim()
      .toLowerCase();
    if (externalId.startsWith('codex-') || externalId.startsWith('codex:')) {
      return true;
    }
    const description = String(entry?.description || '')
      .trim()
      .toLowerCase();
    return description.startsWith('codex:');
  }

  function isImportedAgentTimeEntry(entry) {
    if (isCodexTimeEntry(entry)) return true;
    const source = String(entry?.source || '')
      .trim()
      .toLowerCase();
    if (Object.hasOwn(AGENT_SOURCE_LABELS, source)) return true;
    return /^(claude|antigravity):/i.test(
      String(entry?.externalId || '').trim()
    );
  }

  function getCompletedProjectEntries(projectId, options = {}) {
    const includeCodexEntries = options.includeCodexEntries !== false;
    const cache = getRenderStatsCache();
    if (!cache.completedEntries) {
      cache.completedEntries = new Map();
      data.entries.forEach((entry) => {
        if (entry.isRunning) return;
        let entries = cache.completedEntries.get(entry.projectId);
        if (!entries) {
          entries = [];
          cache.completedEntries.set(entry.projectId, entries);
        }
        entries.push(entry);
      });
    }
    if (!cache.completedEntries.has(projectId))
      cache.completedEntries.set(projectId, []);
    const entries = cache.completedEntries.get(projectId);
    if (includeCodexEntries) return entries;
    if (!cache.nonCodexEntries.has(projectId)) {
      cache.nonCodexEntries.set(
        projectId,
        entries.filter((entry) => !isCodexTimeEntry(entry))
      );
    }
    return cache.nonCodexEntries.get(projectId);
  }

  function getEntryHoursIndex(entries) {
    const cache = getRenderStatsCache();
    if (!cache.entryHours.has(entries)) {
      cache.entryHours.set(entries, createEntryHoursIndex(entries));
    }
    return cache.entryHours.get(entries);
  }

  const ROLLING_TARGET_BUFFER_RECOVERY_WEEKS = 4;
  const ROLLING_TARGET_BUFFER_MAX_INCREASE = 0.2;
  const ROLLING_TARGET_BUFFER_MAX_DECREASE = 0.6;

  function clampNumber(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function getRollingTargetBuffer(
    project,
    entries,
    weeklyBaseline,
    weekStart,
    sumHours
  ) {
    const baseline = Math.max(0, Number(weeklyBaseline) || 0);
    const emptyBuffer = {
      adjustmentHours: 0,
      rollingActualHours: 0,
      rollingTargetHours: 0,
      rollingSurplusHours: 0
    };
    if (baseline <= 0 || !weekStart) {
      return emptyBuffer;
    }
    const created = getProjectStartDate(project);
    const rollingEndExclusive = startOfLocalDay(weekStart);
    const rollingStart = addLocalDays(rollingEndExclusive, -30);
    const rollingTargetStart = maxDate(rollingStart, created);
    const rollingTargetHours =
      rollingTargetStart && rollingTargetStart < rollingEndExclusive
        ? getProjectPlannedHoursForPeriod(
            project,
            entries,
            rollingTargetStart,
            rollingEndExclusive,
            sumHours
          )
        : 0;
    const rollingActualHours = sumHours(rollingStart, rollingEndExclusive);
    if (rollingTargetHours <= 0) {
      return {
        ...emptyBuffer,
        rollingActualHours,
        rollingTargetHours,
        rollingSurplusHours: rollingActualHours - rollingTargetHours
      };
    }
    const rollingDeficitHours = rollingTargetHours - rollingActualHours;
    const rawAdjustment =
      rollingDeficitHours / ROLLING_TARGET_BUFFER_RECOVERY_WEEKS;
    const adjustmentHours = clampNumber(
      rawAdjustment,
      -baseline * ROLLING_TARGET_BUFFER_MAX_DECREASE,
      baseline * ROLLING_TARGET_BUFFER_MAX_INCREASE
    );
    return {
      adjustmentHours,
      rollingActualHours,
      rollingTargetHours,
      rollingSurplusHours: rollingActualHours - rollingTargetHours
    };
  }

  function applyRollingTargetBuffer(
    project,
    entries,
    weeklyBaseline,
    weekStart,
    sumHours
  ) {
    const baseline = Math.max(0, Number(weeklyBaseline) || 0);
    const buffer = getRollingTargetBuffer(
      project,
      entries,
      baseline,
      weekStart,
      sumHours
    );
    return {
      ...buffer,
      weeklyTarget: Math.max(0, baseline + buffer.adjustmentHours),
      weeklyBaseline
    };
  }

  // Compute statistics per project
  function computeProjectStats(project, options = {}) {
    if (Object.keys(options).some((key) => key !== 'includeCodexEntries')) {
      return computeProjectStatsUncached(project, options);
    }
    const cache = getRenderStatsCache();
    let projectCache = cache.projects.get(project);
    if (!projectCache) {
      projectCache = new Map();
      cache.projects.set(project, projectCache);
    }
    const includeCodexEntries = options.includeCodexEntries !== false;
    if (!projectCache.has(includeCodexEntries)) {
      projectCache.set(
        includeCodexEntries,
        computeProjectStatsUncached(project, options)
      );
    }
    return projectCache.get(includeCodexEntries);
  }

  function computeProjectStatsUncached(project, options = {}) {
    const now = new Date();
    const entries = getCompletedProjectEntries(project.id, options);
    const sumHours = getEntryHoursIndex(entries);
    const totalHours = sumHours();
    const remainingHours = project.budgetHours - totalHours;
    const created = getProjectStartDate(project);
    const deadlineEndExclusive = getProjectDeadlineEndExclusive(project);
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    );
    const todayEndExclusive = addLocalDays(todayStart, 1);
    const planningSnapshot = getProjectPlanningSnapshot(
      project,
      entries,
      todayStart,
      sumHours
    );
    const requiredDailyPace = Math.max(
      0,
      Number(planningSnapshot.dailyRate) || 0
    );
    const paceRemainingWorkdays = Math.max(
      0,
      Number(planningSnapshot.remainingWorkdays) || 0
    );
    const paceRemainingHours = Math.max(
      0,
      Number(planningSnapshot.remainingHours) || 0
    );
    const projectNotStarted = now < created;
    const totalProjectDays = deadlineEndExclusive
      ? Math.max(1, diffCalendarDays(created, deadlineEndExclusive))
      : 1;
    let daysPassed = projectNotStarted
      ? 0
      : diffCalendarDays(created, todayEndExclusive);
    if (!Number.isFinite(daysPassed) || daysPassed < 0) daysPassed = 0;
    if (daysPassed > totalProjectDays) daysPassed = totalProjectDays;
    const daysLeft = Math.max(0, totalProjectDays - daysPassed);
    const avgDailyBurn = totalHours / Math.max(1, daysPassed);
    const daysToExhaust =
      avgDailyBurn > 0 ? remainingHours / avgDailyBurn : Infinity;
    // Determine a more descriptive status for the project based on budget consumption and schedule
    // Calculate expected used hours based on how far through the project we are
    const expectedUsed =
      totalProjectDays > 0
        ? project.budgetHours * (daysPassed / totalProjectDays)
        : totalHours;
    const totalExpectedToDate = projectNotStarted ? 0 : expectedUsed;
    const totalScheduleDeficit = totalExpectedToDate - totalHours;
    let status = 'on-track';
    let statusColor = 'green';
    let reason = '';
    // If total hours already exceed expected usage at this point in the schedule, mark as over budget
    if (totalHours > expectedUsed) {
      status = 'over-budget';
      statusColor = 'red';
      reason = 'Projected to exceed budget before deadline.';
      // If days to exhaust at current burn rate is less than days left, the project will finish late (behind schedule)
    } else if (daysToExhaust < daysLeft) {
      status = 'behind-schedule';
      statusColor = 'red';
      reason = 'Not enough days left at current pace.';
      // If days to exhaust and days left are very close (within three days), label as tight schedule
    } else if (Math.abs(daysToExhaust - daysLeft) <= 3) {
      status = 'tight';
      statusColor = 'amber';
      reason = 'On track but very little margin.';
    } else {
      status = 'on-track';
      statusColor = 'green';
      reason = 'On track.';
    }
    // Weekly and monthly expected hours
    let weeklyExpected = 0;
    let monthlyExpected = 0;
    // Calculate expected (target) hours to date for this week and this month.
    // We base the daily budget on the total calendar days between project creation and deadline.
    // This yields a more realistic expected-to-date value than strictly using working days, which can
    // produce very small denominators when projects span long periods.
    const totalDays = totalProjectDays || 1;
    const dailyBudget = project.budgetHours / totalDays;
    // Determine the start of the current week (Monday) and the start of the current month
    const startOfWeek = new Date(now);
    const dow = startOfWeek.getDay();
    const diffToMonday = (dow + 6) % 7;
    startOfWeek.setDate(startOfWeek.getDate() - diffToMonday);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    // Compute calendar day counts relative to project creation date
    const daysTillNow = Math.max(0, (now - created) / (1000 * 60 * 60 * 24));
    const daysTillStartOfWeekCal = Math.max(
      0,
      (startOfWeek - created) / (1000 * 60 * 60 * 24)
    );
    const daysTillStartOfMonthCal = Math.max(
      0,
      (startOfMonth - created) / (1000 * 60 * 60 * 24)
    );
    // Include fractional day for weekly expected by using floating point difference (time-of-day) rather than rounded days.
    weeklyExpected = Math.max(
      0,
      dailyBudget * (daysTillNow - daysTillStartOfWeekCal)
    );
    monthlyExpected = Math.max(
      0,
      dailyBudget * (daysTillNow - daysTillStartOfMonthCal)
    );
    if (projectNotStarted) {
      weeklyExpected = 0;
      monthlyExpected = 0;
    }
    // Clamp expected values so they do not exceed the project's total budget hours
    if (weeklyExpected > project.budgetHours)
      weeklyExpected = project.budgetHours;
    if (monthlyExpected > project.budgetHours)
      monthlyExpected = project.budgetHours;
    // Weekly and last week hours
    // Determine the start of the current week (Monday 00:00). We calculate how many
    // days have passed since Monday and subtract that from today's date. This ensures
    // weekly statistics reset at the beginning of each week.
    const dayOfWeek = now.getDay();
    const diffToMondayWeek = (dayOfWeek + 6) % 7;
    const weekStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - diffToMondayWeek
    );
    weekStart.setHours(0, 0, 0, 0);
    const startNextWeek = addLocalDays(weekStart, 7);
    // Last week spans the 7 days prior to weekStart
    const lastWeekStart = new Date(weekStart);
    lastWeekStart.setDate(weekStart.getDate() - 7);
    const lastWeekEnd = new Date(weekStart);
    const weeklyHours = sumHours(weekStart);
    const lastWeekHours = sumHours(lastWeekStart, lastWeekEnd);
    // Monthly hours and last month hours
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const startNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthEnd = monthStart;
    const monthlyHours = sumHours(monthStart);
    const lastMonthHours = sumHours(lastMonthStart, lastMonthEnd);
    const rollingBounds = getRollingWindowBounds(now);
    const rolling30Hours = sumHours(
      rollingBounds.start,
      rollingBounds.endExclusive
    );
    const rollingSources = computeRollingSourceTotals(entries, {
      start: rollingBounds.start,
      endExclusive: rollingBounds.endExclusive
    });
    const rolling30YouHours = rollingSources.you / 3600;
    const rolling30CodexHours = rollingSources.codex / 3600;
    const rolling30ClaudeHours = rollingSources.claude / 3600;
    const rolling30AntigravityHours = rollingSources.antigravity / 3600;
    const rolling90Bounds = getRollingWindowBounds(now, 90);
    const rolling90Hours = sumHours(
      rolling90Bounds.start,
      rolling90Bounds.endExclusive
    );
    const rolling90Sources = computeRollingSourceTotals(entries, {
      start: rolling90Bounds.start,
      endExclusive: rolling90Bounds.endExclusive
    });
    const rolling90YouHours = rolling90Sources.you / 3600;
    const rolling90CodexHours = rolling90Sources.codex / 3600;
    const rolling90ClaudeHours = rolling90Sources.claude / 3600;
    const rolling90AntigravityHours = rolling90Sources.antigravity / 3600;
    const rolling90TargetStart = maxDate(rolling90Bounds.start, created);
    const rolling90TargetConst = rolling90TargetStart
      ? getProjectPlannedHoursForPeriod(
          project,
          entries,
          rolling90TargetStart,
          rolling90Bounds.endExclusive,
          sumHours
        )
      : 0;
    // Revenue
    const revenue = totalHours * project.hourlyRate;
    const weeklyRevenue = weeklyHours * project.hourlyRate;
    const lastWeekRevenue = lastWeekHours * project.hourlyRate;
    const monthlyRevenue = monthlyHours * project.hourlyRate;
    const lastMonthRevenue = lastMonthHours * project.hourlyRate;
    if (isWeeklyPaceProject(project)) {
      const weeklyTargetBeforeRollingCredit = getProjectPlannedHoursForPeriod(
        project,
        entries,
        weekStart,
        startNextWeek,
        sumHours
      );
      const rollingTargetBuffer = applyRollingTargetBuffer(
        project,
        entries,
        weeklyTargetBeforeRollingCredit,
        weekStart,
        sumHours
      );
      const weeklyTargetConst = rollingTargetBuffer.weeklyTarget;
      const monthlyTargetConst = getProjectPlannedHoursForPeriod(
        project,
        entries,
        monthStart,
        startNextMonth,
        sumHours
      );
      const rollingTargetStart = maxDate(rollingBounds.start, created);
      const rollingWorkdays = rollingTargetStart
        ? countWorkdays(rollingTargetStart, rollingBounds.endExclusive)
        : 0;
      const rolling30TargetConst =
        (getProjectWeeklyExpectedHours(project) / 5) * rollingWorkdays;
      const weeklyRemaining = Math.max(0, weeklyTargetConst - weeklyHours);
      return {
        totalHours,
        totalExpectedToDate: weeklyTargetConst,
        totalScheduleDeficit: weeklyRemaining,
        remainingHours: weeklyRemaining,
        usedPct:
          weeklyTargetConst > 0 ? (weeklyHours / weeklyTargetConst) * 100 : 0,
        daysLeft: Infinity,
        daysPassed,
        status: weeklyRemaining > 0.01 ? 'behind-schedule' : 'on-track',
        statusColor: weeklyRemaining > 0.01 ? 'red' : 'green',
        reason:
          weeklyRemaining > 0.01
            ? 'Below the expected weekly pace.'
            : 'On weekly pace.',
        weeklyExpected: weeklyTargetConst,
        monthlyExpected: monthlyTargetConst,
        weeklyHours,
        lastWeekHours,
        monthlyHours,
        lastMonthHours,
        rolling30Hours,
        rolling30YouHours,
        rolling30CodexHours,
        rolling30ClaudeHours,
        rolling30AntigravityHours,
        rolling30TargetConst,
        rolling90Hours,
        rolling90YouHours,
        rolling90CodexHours,
        rolling90ClaudeHours,
        rolling90AntigravityHours,
        rolling90TargetConst,
        revenue,
        weeklyRevenue,
        lastWeekRevenue,
        monthlyRevenue,
        lastMonthRevenue,
        weeklyTargetConst,
        weeklyCommitmentHours: weeklyTargetConst,
        weeklyTargetBeforeRollingCredit,
        rolling30SurplusHours: rollingTargetBuffer.rollingSurplusHours,
        rollingTargetBufferAdjustmentHours: rollingTargetBuffer.adjustmentHours,
        rollingTargetBufferActualHours: rollingTargetBuffer.rollingActualHours,
        rollingTargetBufferTargetHours: rollingTargetBuffer.rollingTargetHours,
        monthlyTargetConst,
        requiredDailyPace,
        paceRemainingWorkdays,
        paceRemainingHours
      };
    }
    // Period targets are anchored to the period start. They should not move
    // during the week/month just because yesterday was over or under target.
    let weeklyTargetConst = getProjectPlannedHoursForPeriod(
      project,
      entries,
      weekStart,
      startNextWeek,
      sumHours
    );
    let monthlyTargetConst = getProjectPlannedHoursForPeriod(
      project,
      entries,
      monthStart,
      startNextMonth,
      sumHours
    );
    const rollingTargetStart = maxDate(rollingBounds.start, created);
    const rolling30TargetConst = rollingTargetStart
      ? getProjectPlannedHoursForPeriod(
          project,
          entries,
          rollingTargetStart,
          rollingBounds.endExclusive,
          sumHours
        )
      : 0;
    const weeklyTargetBeforeRollingCredit = weeklyTargetConst;
    const rollingTargetBuffer = applyRollingTargetBuffer(
      project,
      entries,
      weeklyTargetBeforeRollingCredit,
      weekStart,
      sumHours
    );
    weeklyTargetConst = rollingTargetBuffer.weeklyTarget;
    if (projectNotStarted) {
      monthlyTargetConst = 0;
      weeklyTargetConst = 0;
      return {
        totalHours,
        totalExpectedToDate,
        totalScheduleDeficit,
        remainingHours,
        usedPct:
          project.budgetHours > 0
            ? (totalHours / project.budgetHours) * 100
            : 0,
        daysLeft,
        daysPassed,
        status,
        statusColor,
        reason,
        weeklyExpected,
        monthlyExpected,
        weeklyHours,
        lastWeekHours,
        monthlyHours,
        lastMonthHours,
        rolling30Hours: 0,
        rolling30YouHours: 0,
        rolling30CodexHours: 0,
        rolling30ClaudeHours: 0,
        rolling30AntigravityHours: 0,
        rolling30TargetConst: 0,
        rolling90Hours: 0,
        rolling90YouHours: 0,
        rolling90CodexHours: 0,
        rolling90ClaudeHours: 0,
        rolling90AntigravityHours: 0,
        rolling90TargetConst: 0,
        revenue,
        weeklyRevenue,
        lastWeekRevenue,
        monthlyRevenue,
        lastMonthRevenue,
        weeklyTargetConst: 0,
        weeklyCommitmentHours: 0,
        weeklyTargetBeforeRollingCredit: 0,
        rolling30SurplusHours: 0,
        monthlyTargetConst: 0,
        requiredDailyPace,
        paceRemainingWorkdays,
        paceRemainingHours,
        rollingTargetBufferAdjustmentHours: 0,
        rollingTargetBufferActualHours: 0,
        rollingTargetBufferTargetHours: 0
      };
    }
    return {
      totalHours,
      totalExpectedToDate,
      totalScheduleDeficit,
      remainingHours,
      usedPct:
        project.budgetHours > 0 ? (totalHours / project.budgetHours) * 100 : 0,
      daysLeft,
      daysPassed,
      status,
      statusColor,
      reason,
      weeklyExpected,
      monthlyExpected,
      weeklyHours,
      lastWeekHours,
      monthlyHours,
      lastMonthHours,
      rolling30Hours,
      rolling30YouHours,
      rolling30CodexHours,
      rolling30ClaudeHours,
      rolling30AntigravityHours,
      rolling30TargetConst,
      rolling90Hours,
      rolling90YouHours,
      rolling90CodexHours,
      rolling90ClaudeHours,
      rolling90AntigravityHours,
      rolling90TargetConst,
      revenue,
      weeklyRevenue,
      lastWeekRevenue,
      monthlyRevenue,
      lastMonthRevenue,
      weeklyTargetConst,
      weeklyCommitmentHours: weeklyTargetConst,
      weeklyTargetBeforeRollingCredit,
      rolling30SurplusHours: rollingTargetBuffer.rollingSurplusHours,
      rollingTargetBufferAdjustmentHours: rollingTargetBuffer.adjustmentHours,
      rollingTargetBufferActualHours: rollingTargetBuffer.rollingActualHours,
      rollingTargetBufferTargetHours: rollingTargetBuffer.rollingTargetHours,
      monthlyTargetConst,
      requiredDailyPace,
      paceRemainingWorkdays,
      paceRemainingHours
    };
  }

  function getCurrentWeekPlanningContext(referenceDate = new Date()) {
    const now = referenceDate instanceof Date ? referenceDate : new Date();
    const todayStart = startOfLocalDay(now);
    const todayEnd = addLocalDays(todayStart, 1);
    const dayOfWeek = now.getDay();
    const diffToMonday = (dayOfWeek + 6) % 7;
    const startWeek = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - diffToMonday
    );
    startWeek.setHours(0, 0, 0, 0);
    const startNextWeek = addLocalDays(startWeek, 7);
    let weeklyTimeProgress;
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      weeklyTimeProgress = 100;
    } else {
      const diffMs = now - startWeek;
      const totalMs = 5 * 24 * 60 * 60 * 1000;
      weeklyTimeProgress = Math.min((diffMs / totalMs) * 100, 100);
    }
    return {
      now,
      todayStart,
      todayEnd,
      startWeek,
      startNextWeek,
      weeklyTimeProgress,
      workDaysLeftInWeek: countWorkdays(todayStart, startNextWeek)
    };
  }

  function getProjectCompletedHoursForPeriod(
    projectId,
    start,
    end,
    options = {}
  ) {
    const projectEntries = getCompletedProjectEntries(projectId, options);
    return getEntryHoursIndex(projectEntries)(start, end);
  }

  function getProjectDailyPlan(project, stats, context, options = {}) {
    const weekContext = context || getCurrentWeekPlanningContext();
    const projectStats = stats || computeProjectStats(project, options);
    const todayHours = getProjectCompletedHoursForPeriod(
      project.id,
      weekContext.todayStart,
      weekContext.todayEnd,
      options
    );
    const weekHoursBeforeToday = getProjectCompletedHoursForPeriod(
      project.id,
      weekContext.startWeek,
      weekContext.todayStart,
      options
    );
    const weeklyTarget = Math.max(
      0,
      Number(projectStats.weeklyTargetConst) || 0
    );
    const requiredDailyPace = Math.max(
      0,
      Number(projectStats.requiredDailyPace) || 0
    );
    const todayIsWorkday =
      countWorkdays(weekContext.todayStart, weekContext.todayEnd) > 0;
    const signedRemainingAtStartOfDay = weeklyTarget - weekHoursBeforeToday;
    const signedDailyTarget =
      todayIsWorkday && weekContext.workDaysLeftInWeek > 0
        ? signedRemainingAtStartOfDay / weekContext.workDaysLeftInWeek
        : 0;
    const dailyTarget = Math.max(0, signedDailyTarget);
    return {
      todayHours,
      requiredDailyPace,
      weeklyCommitmentHours: weeklyTarget,
      dailyTarget,
      signedDailyTarget,
      signedRemainingAtStartOfDay,
      recommendedToday: dailyTarget,
      remainingToday: Math.max(0, dailyTarget - todayHours),
      weeklyRemaining: Math.max(
        0,
        weeklyTarget - weekHoursBeforeToday - todayHours
      )
    };
  }

  function getDailyPlanRecommendedRemaining(dailyPlan) {
    const adjusted = Number(dailyPlan?.recommendedRemainingToday);
    if (Number.isFinite(adjusted)) return Math.max(0, adjusted);
    return Math.max(0, Number(dailyPlan?.remainingToday) || 0);
  }

  function getPortfolioDailyTarget(dailyPlans) {
    let signedDailyTarget = 0;
    dailyPlans.forEach((plan) => {
      const signed = Number(plan?.signedDailyTarget);
      signedDailyTarget += Number.isFinite(signed)
        ? signed
        : Math.max(0, Number(plan?.dailyTarget) || 0);
    });
    return Math.max(0, signedDailyTarget);
  }

  function applyPortfolioDailyCredit(dailyPlans) {
    if (!dailyPlans || !dailyPlans.size) return dailyPlans;
    const plans = Array.from(dailyPlans.values());
    const portfolioDailyTarget = getPortfolioDailyTarget(plans);
    let portfolioTodayHours = 0;
    plans.forEach((plan) => {
      portfolioTodayHours += Math.max(0, Number(plan.todayHours) || 0);
    });
    const portfolioRemainingToday = Math.max(
      0,
      portfolioDailyTarget - portfolioTodayHours
    );
    dailyPlans.forEach((plan) => {
      plan.portfolioRemainingToday = portfolioRemainingToday;
      plan.recommendedRemainingToday = Math.min(
        Math.max(0, Number(plan.remainingToday) || 0),
        portfolioRemainingToday
      );
    });
    return dailyPlans;
  }

  function getProjectRecommendationPressure(item, dailyPlan) {
    const remainingToday = getDailyPlanRecommendedRemaining(dailyPlan);
    if (remainingToday <= 0.01) return 0;
    const requiredDailyPace = Math.max(
      0,
      Number(dailyPlan?.requiredDailyPace ?? item.stats.requiredDailyPace) || 0
    );
    const remainingWorkdaysRaw = Number(item.stats.paceRemainingWorkdays);
    const remainingWorkdays =
      Number.isFinite(remainingWorkdaysRaw) && remainingWorkdaysRaw > 0
        ? remainingWorkdaysRaw
        : 1;
    const positiveScheduleDeficit = Math.max(
      0,
      Number(item.stats.totalScheduleDeficit) || 0
    );
    const deficitPerWorkday = positiveScheduleDeficit / remainingWorkdays;
    const urgencyLoad = requiredDailyPace / remainingWorkdays;
    return remainingToday + requiredDailyPace + deficitPerWorkday + urgencyLoad;
  }

  function getRecommendedProjectEntry(perProjectStats, dailyPlanByProjectId) {
    let recommendedProjectEntry = null;
    let bestPressure = -Infinity;
    let bestRemainingToday = 0;
    let bestWeeklyRemaining = 0;
    perProjectStats.forEach((item) => {
      const dailyPlan =
        dailyPlanByProjectId &&
        dailyPlanByProjectId.get(String(item.project.id));
      const plan = dailyPlan || getProjectDailyPlan(item.project, item.stats);
      const remainingToday = getDailyPlanRecommendedRemaining(plan);
      const weeklyRemaining = Math.max(0, Number(plan.weeklyRemaining) || 0);
      const pressure = getProjectRecommendationPressure(item, plan);
      if (
        remainingToday > 0.01 &&
        (pressure > bestPressure + 0.01 ||
          (Math.abs(pressure - bestPressure) <= 0.01 &&
            (remainingToday > bestRemainingToday + 0.01 ||
              (Math.abs(remainingToday - bestRemainingToday) <= 0.01 &&
                weeklyRemaining > bestWeeklyRemaining + 0.01))))
      ) {
        bestPressure = pressure;
        bestRemainingToday = remainingToday;
        bestWeeklyRemaining = weeklyRemaining;
        recommendedProjectEntry = item;
      }
    });
    return recommendedProjectEntry;
  }

  function formatRecommendationHours(hours) {
    return Math.max(0, Number(hours) || 0).toFixed(1);
  }

  // Compute global statistics
  function computeGlobalStats() {
    const cache = getRenderStatsCache();
    if (!cache.global) cache.global = computeGlobalStatsUncached();
    return cache.global;
  }

  function computeGlobalStatsUncached() {
    const now = new Date();
    const todayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    );
    const yesterdayStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1
    );
    // Start of this week (Monday 00:00) - the weekly period resets on Mondays. We calculate
    // the date of Monday in the current week and use it to accumulate weekly hours
    // and revenue. If today is Monday, weekStart will be today; if today is Tuesday,
    // weekStart will be yesterday, and so on.
    const day = now.getDay();
    const diffToMonday = (day + 6) % 7;
    const weekStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - diffToMonday
    );
    weekStart.setHours(0, 0, 0, 0);
    // Define last week's date range for revenue calculation (the week before the current week).
    // We subtract 7 days from weekStart to get the start of the previous week and use weekStart
    // itself as the end of last week.
    const lastWeekStart = new Date(weekStart);
    lastWeekStart.setDate(weekStart.getDate() - 7);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    let todaySeconds = 0;
    let yesterdaySeconds = 0;
    let weekSeconds = 0;
    let monthSeconds = 0;
    let rollingSeconds = 0;
    let rolling90Seconds = 0;
    let totalRevenue = 0;
    let monthlyRevenue = 0;
    let lastMonthRevenue = 0;
    let rollingRevenue = 0;
    let rolling90Revenue = 0;
    // Revenue totals for today and this week (across all projects)
    let todayRevenue = 0;
    let yesterdayRevenue = 0;
    let weekRevenue = 0;
    let lastWeekRevenue = 0;
    // Dynamic weekly and monthly targets for all projects. We recalculate each project's
    // weekly and monthly targets based on remaining hours and remaining time until
    // deadline. The sum of these per-project targets represents the number of hours
    // you should aim to work this week and this month across all projects.
    let weeklyTarget = 0;
    let monthTarget = 0;
    let rollingTarget = 0;
    let rolling90Target = 0;
    let dailyTarget = 0;
    const activeProjects = data.projects.filter((project) =>
      isProjectActive(project, now)
    );
    const weekContext = getCurrentWeekPlanningContext(now);
    const dailyPlans = [];
    activeProjects.forEach((project) => {
      const sp = computeProjectStats(project);
      weeklyTarget += sp.weeklyTargetConst || 0;
      monthTarget += sp.monthlyTargetConst || 0;
      rollingTarget += sp.rolling30TargetConst || 0;
      rolling90Target += sp.rolling90TargetConst || 0;
      dailyPlans.push(getProjectDailyPlan(project, sp, weekContext));
    });
    dailyTarget = getPortfolioDailyTarget(dailyPlans);
    const rollingBounds = getRollingWindowBounds(now);
    const rolling90Bounds = getRollingWindowBounds(now, 90);
    const periodTimes = {
      today: todayStart.getTime(),
      yesterday: yesterdayStart.getTime(),
      week: weekStart.getTime(),
      lastWeek: lastWeekStart.getTime(),
      month: monthStart.getTime(),
      lastMonth: lastMonthStart.getTime(),
      rolling: rollingBounds.start.getTime(),
      rollingEnd: rollingBounds.endExclusive.getTime(),
      rolling90: rolling90Bounds.start.getTime(),
      rolling90End: rolling90Bounds.endExclusive.getTime()
    };
    data.entries.forEach((entry) => {
      if (entry.isRunning || !entry.duration) return;
      const start = new Date(entry.startTime).getTime();
      const project = getEntryProject(entry);
      const hours = entry.duration / 3600;
      if (!project) return;
      if (start >= periodTimes.today) {
        todaySeconds += entry.duration;
        todayRevenue += hours * project.hourlyRate;
      }
      if (start >= periodTimes.yesterday && start < periodTimes.today) {
        yesterdaySeconds += entry.duration;
        yesterdayRevenue += hours * project.hourlyRate;
      }
      if (start >= periodTimes.week) {
        weekSeconds += entry.duration;
        weekRevenue += hours * project.hourlyRate;
      }
      if (start >= periodTimes.month) {
        monthSeconds += entry.duration;
        monthlyRevenue += hours * project.hourlyRate;
      } else if (start >= periodTimes.lastMonth && start < periodTimes.month) {
        lastMonthRevenue += hours * project.hourlyRate;
      }
      if (start >= periodTimes.rolling && start < periodTimes.rollingEnd) {
        rollingSeconds += entry.duration;
        rollingRevenue += hours * project.hourlyRate;
      }
      if (start >= periodTimes.rolling90 && start < periodTimes.rolling90End) {
        rolling90Seconds += entry.duration;
        rolling90Revenue += hours * project.hourlyRate;
      }
      totalRevenue += hours * project.hourlyRate;
      // Accumulate revenue for last week (previous 7 days before the current week)
      if (start >= periodTimes.lastWeek && start < periodTimes.week) {
        lastWeekRevenue += hours * project.hourlyRate;
      }
    });
    const todayHours = todaySeconds / 3600;
    const yesterdayHours = yesterdaySeconds / 3600;
    const weekHours = weekSeconds / 3600;
    const monthHours = monthSeconds / 3600;
    const rollingHours = rollingSeconds / 3600;
    const rolling90Hours = rolling90Seconds / 3600;
    const rollingSources = computeRollingSourceTotals(data.entries, {
      start: rollingBounds.start,
      endExclusive: rollingBounds.endExclusive,
      projectIds: new Set(data.projects.map((project) => String(project.id)))
    });
    const rollingPersonalRate = computeRollingPersonalHourlyRate(
      data.entries,
      data.projects,
      {
        start: rollingBounds.start,
        endExclusive: rollingBounds.endExclusive
      }
    );
    const rolling90Sources = computeRollingSourceTotals(data.entries, {
      start: rolling90Bounds.start,
      endExclusive: rolling90Bounds.endExclusive,
      projectIds: new Set(data.projects.map((project) => String(project.id)))
    });
    const rolling90PersonalRate = computeRollingPersonalHourlyRate(
      data.entries,
      data.projects,
      {
        start: rolling90Bounds.start,
        endExclusive: rolling90Bounds.endExclusive
      }
    );
    const weeklyProgress =
      weeklyTarget > 0
        ? (weekHours / weeklyTarget) * 100
        : weekHours > 0
          ? 100
          : 0;
    const rollingProgress =
      rollingTarget > 0
        ? (rollingHours / rollingTarget) * 100
        : rollingHours > 0
          ? 100
          : 0;
    const rolling90Progress =
      rolling90Target > 0
        ? (rolling90Hours / rolling90Target) * 100
        : rolling90Hours > 0
          ? 100
          : 0;
    const revenueChange =
      lastMonthRevenue > 0
        ? ((monthlyRevenue - lastMonthRevenue) / lastMonthRevenue) * 100
        : null;
    const todayChange =
      yesterdayHours > 0
        ? ((todayHours - yesterdayHours) / yesterdayHours) * 100
        : null;
    const activeProjectsCount = activeProjects.length;
    const dueThisWeek = activeProjects.filter((p) => {
      const deadlineDay = getProjectDeadlineDay(p);
      if (!deadlineDay) return false;
      const diffDays = diffCalendarDays(todayStart, deadlineDay);
      return diffDays >= 0 && diffDays <= 7;
    }).length;
    const monthProgress =
      monthTarget > 0
        ? (monthHours / monthTarget) * 100
        : monthHours > 0
          ? 100
          : 0;
    // Weekly revenue change relative to last week. lastWeekRevenue was
    // accumulated in the main entry loop above using the lastWeekStart
    // and lastWeekEnd constants defined earlier in this function.
    const weekRevenueChange =
      lastWeekRevenue > 0
        ? ((weekRevenue - lastWeekRevenue) / lastWeekRevenue) * 100
        : null;
    const todayRevenueChange =
      yesterdayRevenue > 0
        ? ((todayRevenue - yesterdayRevenue) / yesterdayRevenue) * 100
        : null;

    return {
      todayHours,
      yesterdayHours,
      weekHours,
      weekTarget: weeklyTarget,
      weeklyProgress,
      monthHours,
      monthTarget,
      monthProgress,
      monthRevenue: monthlyRevenue,
      rollingHours,
      rollingYouHours: rollingSources.you / 3600,
      rollingCodexHours: rollingSources.codex / 3600,
      rollingClaudeHours: rollingSources.claude / 3600,
      rollingAntigravityHours: rollingSources.antigravity / 3600,
      rollingPersonalRate: rollingPersonalRate.hourlyRate,
      rollingTarget,
      rollingProgress,
      rollingRevenue,
      rolling90Hours,
      rolling90YouHours: rolling90Sources.you / 3600,
      rolling90CodexHours: rolling90Sources.codex / 3600,
      rolling90ClaudeHours: rolling90Sources.claude / 3600,
      rolling90AntigravityHours: rolling90Sources.antigravity / 3600,
      rolling90PersonalRate: rolling90PersonalRate.hourlyRate,
      rolling90Target,
      rolling90Progress,
      rolling90Revenue,
      lastMonthRevenue,
      revenueChange,
      todayChange,
      // revenue today and this week
      todayRevenue,
      weekRevenue,
      todayRevenueChange,
      weekRevenueChange,
      activeProjects: activeProjectsCount,
      dueThisWeek,
      totalRevenue,
      dailyTarget
    };
  }

  // Dashboard rendering
  function formatCodexUsagePercent(value) {
    const percent = Number(value);
    if (!Number.isFinite(percent)) return '0';
    return Number.isInteger(percent) ? String(percent) : percent.toFixed(1);
  }

  function formatCodexUsageWindow(minutes) {
    const value = Math.max(1, Math.round(Number(minutes) || 0));
    if (value % 10080 === 0) return `${value / 10080}-week`;
    if (value % 1440 === 0) return `${value / 1440}-day`;
    if (value % 60 === 0) return `${value / 60}-hour`;
    return `${value}-minute`;
  }

  function formatCodexUsageReset(value) {
    const date = new Date(value || '');
    if (Number.isNaN(date.getTime())) return 'Reset time unavailable';
    const remainingMinutes = Math.ceil(
      (date.getTime() - Date.now()) / (60 * 1000)
    );
    if (remainingMinutes <= 0) return 'Reset due';
    const days = Math.floor(remainingMinutes / (24 * 60));
    const hours = Math.floor((remainingMinutes % (24 * 60)) / 60);
    const minutes = remainingMinutes % 60;
    if (days > 0) {
      return `Resets in ${days}d${hours ? ` ${hours}h` : ''}`;
    }
    if (hours > 0) {
      return `Resets in ${hours}h${minutes ? ` ${minutes}m` : ''}`;
    }
    return `Resets in ${Math.max(1, minutes)}m`;
  }

  function getCodexUsageSummary() {
    const config = getCodexIntegrationConfig();
    if (!config.enabled) return null;
    const usage = config.usageLimits;
    if (!usage?.primary) {
      return {
        remainingPercent: null,
        remainingLabel: '',
        value: 'Unavailable',
        todayValue: 'Waiting for desktop usage data',
        todayDetail: '',
        resetLabel: '',
        windowLabel: '',
        statusLabel: '',
        secondaryLabel: '',
        primaryWindow: null,
        isStale: true,
        tone: 'muted'
      };
    }
    const primary = usage.primary;
    const observedAt = Date.parse(usage.observedAt);
    const isStale =
      !Number.isFinite(observedAt) ||
      Date.now() - observedAt > CODEX_USAGE_STALE_MS;
    const remainingLabel = formatCodexUsagePercent(primary.remainingPercent);
    const resetLabel = formatCodexUsageReset(primary.resetsAt);
    const secondaryLabel = usage.secondary
      ? `${formatCodexUsageWindow(usage.secondary.windowMinutes)}: ${formatCodexUsagePercent(usage.secondary.remainingPercent)}% remaining`
      : '';
    return {
      remainingPercent: primary.remainingPercent,
      remainingLabel: `${remainingLabel}%`,
      value: `${remainingLabel}% remaining`,
      todayValue: `${remainingLabel}% left`,
      todayDetail: `${resetLabel}${isStale ? ` - measured ${formatRelativeTime(usage.observedAt)}` : ''}`,
      resetLabel,
      windowLabel: formatCodexUsageWindow(primary.windowMinutes),
      primaryWindow: primary,
      isStale,
      statusLabel: isStale
        ? `Usage measured ${formatRelativeTime(usage.observedAt)}`
        : `Measured ${formatRelativeTime(usage.observedAt)}`,
      secondaryLabel,
      tone: isStale
        ? 'muted'
        : primary.remainingPercent <= 10
          ? 'risk'
          : primary.remainingPercent <= 25
            ? 'warm'
            : ''
    };
  }

  function getCodexCurrentUsageSample() {
    const integration = data?.codexIntegration;
    const usageLimits =
      integration?.usageLimits ||
      integration?.lastUsageLimits ||
      data?.codexUsageLimits;
    if (!usageLimits?.primary) return null;
    return {
      observedAt:
        usageLimits.observedAt ||
        integration?.lastUsageAt ||
        integration?.lastImportAt ||
        new Date().toISOString(),
      primary: usageLimits.primary,
      secondary: usageLimits.secondary || null,
      sourceMachineId: 'browser-cache'
    };
  }

  function loadCodexUsageHistory() {
    if (!codexUsageHistoryAssetPromise) {
      codexUsageHistoryAssetPromise = fetch(
        'assets/timekeeper-codex-usage-history.json',
        { cache: 'no-store' }
      )
        .then((response) => (response.ok ? response.json() : []))
        .then((payload) => {
          if (Array.isArray(payload)) return payload;
          return Array.isArray(payload?.samples) ? payload.samples : [];
        })
        .catch(() => []);
    }
    return codexUsageHistoryAssetPromise.then((samples) => {
      const current = getCodexCurrentUsageSample();
      return current ? [...samples, current] : samples;
    });
  }

  function getCodexAnalyticsSignature() {
    return getCodexAnalyticsDataSignature(data);
  }

  function getCodexEntriesForPerformance(rangeDays, now) {
    const nowMs = now.getTime();
    const rangeStartMs = nowMs - rangeDays * 24 * 60 * 60 * 1000;
    return data.entries.filter((entry) => {
      if (!isCodexTimeEntry(entry)) return false;
      const startMs = Date.parse(
        entry.startTime || entry.timestamp || entry.createdAt || ''
      );
      if (!Number.isFinite(startMs) || startMs >= nowMs) return false;
      const endMs = Date.parse(entry.endTime || '');
      return Number.isFinite(endMs)
        ? endMs > rangeStartMs
        : startMs >= rangeStartMs;
    });
  }

  function runCodexAnalyticsWorker({
    entries,
    projects,
    usageHistory,
    rangeDays,
    now,
    windowKey
  }) {
    const requestId = `${Date.now()}-${Math.random()}`;
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = new Worker(
          new URL('./features/codex/performance-worker.mjs', import.meta.url),
          { type: 'module' }
        );
      } catch (error) {
        reject(error);
        return;
      }
      let timeoutId = null;
      const finish = (callback, value) => {
        if (timeoutId !== null) window.clearTimeout(timeoutId);
        worker.terminate();
        callback(value);
      };
      worker.onmessage = (event) => {
        const result = event.data || {};
        if (result.requestId !== requestId) return;
        if (result.error) {
          finish(reject, new Error(result.error));
          return;
        }
        if (!result.ranges?.['7'] || !result.ranges?.['30']) {
          finish(
            reject,
            new Error('Codex analytics worker returned incomplete ranges')
          );
          return;
        }
        finish(resolve, result);
      };
      worker.onerror = (error) => {
        finish(reject, error.error || error.message || error);
      };
      timeoutId = window.setTimeout(() => {
        finish(
          reject,
          new Error(
            'Codex analytics worker timed out; using main-thread fallback'
          )
        );
      }, CODEX_ANALYTICS_WORKER_TIMEOUT_MS);
      worker.postMessage({
        requestId,
        entries,
        projects,
        usageHistory,
        rangeDays: Array.isArray(rangeDays) ? rangeDays : [rangeDays],
        now: now.toISOString(),
        windowKey
      });
    });
  }

  function runCodexAnalyticsOnMainThread({
    entries,
    projects,
    usageHistory,
    rangeDays,
    now,
    windowKey
  }) {
    const ranges = {};
    const requestedRanges = Array.isArray(rangeDays) ? rangeDays : [rangeDays];
    requestedRanges.forEach((range) => {
      const analytics = buildCodexAnalytics({
        entries,
        projects,
        usageHistory,
        rangeDays: range,
        now,
        windowKey
      });
      const topRows = rankCodexModelPerformance(analytics.byModelEffort).slice(
        0,
        3
      );
      ranges[String(range)] = {
        analytics,
        row: topRows[0] || null,
        topRows
      };
    });
    return {
      ranges
    };
  }

  function getCodexAnalyticsCache() {
    const signature = getCodexAnalyticsSignature();
    if (codexAnalyticsCache.signature === signature) {
      return codexAnalyticsCache;
    }
    const previous = codexAnalyticsCache;
    const stored = readCodexTopPerformanceCache();
    const previousTopRows =
      previous.status !== 'idle' && previous.status !== 'error'
        ? {
            7:
              previous.topRows?.['7'] ||
              previous.ranges['7']?.topRows ||
              (previous.ranges['7']?.row ? [previous.ranges['7'].row] : []),
            30:
              previous.topRows?.['30'] ||
              previous.ranges['30']?.topRows ||
              (previous.ranges['30']?.row ? [previous.ranges['30'].row] : [])
          }
        : null;
    const storedTopRows = stored?.topRows || {
      7: stored?.rows?.['7'] ? [stored.rows['7']] : [],
      30: stored?.rows?.['30'] ? [stored.rows['30']] : []
    };
    const cachedTopRows = previousTopRows || storedTopRows;
    const cachedRow = cachedTopRows['30']?.[0] || null;
    const cachedRanges = previousTopRows
      ? previous.ranges
      : {
          7: {
            row: cachedTopRows['7']?.[0] || null,
            topRows: cachedTopRows['7'] || []
          },
          30: {
            row: cachedTopRows['30']?.[0] || null,
            topRows: cachedTopRows['30'] || []
          }
        };
    codexAnalyticsCache = {
      signature,
      status: cachedRow ? 'refreshing' : 'loading',
      row: cachedRow,
      topRows: cachedTopRows,
      promise: null,
      ranges: cachedRanges
    };
    const cache = codexAnalyticsCache;
    const rangeDays = [7, 30];
    const now = new Date();
    const workerInput = {
      entries: getCodexEntriesForPerformance(30, now),
      projects: data.projects,
      rangeDays,
      now,
      windowKey: 'primary'
    };
    cache.promise = new Promise((resolve, reject) => {
      const start = () => {
        loadCodexUsageHistory()
          .then((usageHistory) =>
            runCodexAnalyticsWorker({
              ...workerInput,
              usageHistory
            }).catch(() =>
              runCodexAnalyticsOnMainThread({
                ...workerInput,
                usageHistory
              })
            )
          )
          .then(resolve, reject);
      };
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(start, { timeout: 1500 });
      } else {
        window.setTimeout(start, 0);
      }
    })
      .then((result) => {
        if (codexAnalyticsCache.signature === signature) {
          cache.status = 'ready';
          cache.ranges = result.ranges || {};
          cache.topRows = {
            7:
              cache.ranges['7']?.topRows ||
              (cache.ranges['7']?.row ? [cache.ranges['7'].row] : []),
            30:
              cache.ranges['30']?.topRows ||
              (cache.ranges['30']?.row ? [cache.ranges['30'].row] : [])
          };
          cache.row = cache.topRows['30'][0] || null;
          writeCodexTopPerformanceCache({
            signature,
            topRows: cache.topRows
          });
          refreshCodexAnalyticsSurfaces();
        }
        return cache;
      })
      .catch(() => {
        if (codexAnalyticsCache.signature === signature) {
          cache.status = 'error';
          cache.row = null;
          cache.topRows = { 7: [], 30: [] };
          cache.ranges = {};
          refreshCodexAnalyticsSurfaces();
        }
        return cache;
      });
    return cache;
  }

  function loadCodexAnalyticsRanges() {
    const cache = getCodexAnalyticsCache();
    return (cache.promise || Promise.resolve(cache)).then(
      (resolvedCache) => resolvedCache.ranges
    );
  }

  function refreshCodexAnalyticsSurfaces() {
    const dashboard = document.getElementById('dashboard');
    if (dashboard && dashboard.style.display !== 'none') {
      renderTodayCommandPanel();
    }
    if (activeSectionId === 'codex') updateCodexPage();
  }

  function getCodexTopPerformanceState() {
    const cache = getCodexAnalyticsCache();
    const thirtyDay = cache.ranges['30'];
    const rows = Array.isArray(thirtyDay?.topRows)
      ? thirtyDay.topRows.slice(0, 3)
      : thirtyDay?.row
        ? [thirtyDay.row]
        : [];
    return {
      signature: cache.signature,
      status: cache.status,
      row: rows[0] || null,
      rows,
      promise: cache.promise,
      measurementState:
        thirtyDay?.analytics?.measurementState ||
        (cache.status === 'error' ? 'error' : 'collecting'),
      coverage: thirtyDay?.analytics?.coverage || null
    };
  }

  function formatCodexTopPerformanceLabel(row, state = null) {
    if (row) return `#1 ${row.model} · ${row.effort}`;
    if (state?.status === 'ready') return 'No qualifying sample';
    if (state?.status === 'error') return 'Unavailable';
    return 'Collecting';
  }

  function formatCodexTopPerformanceDetail(row, state = null) {
    if (!row) {
      if (state?.status === 'error') {
        return 'Quota history could not be read';
      }
      if (state?.status === 'ready') {
        const coverage = state.coverage || {};
        if (Number(coverage.sampleCount) < 2) {
          return 'Waiting for a second quota snapshot';
        }
        if (Number(coverage.intervalCount) <= 0) {
          return 'No overlapping quota interval in the last 30 days';
        }
        return 'No model + reasoning pair has 30 min measured effective time';
      }
      return 'Measuring the last 30 days';
    }
    const confidence = row.confidence === 'low' ? ' - directional sample' : '';
    const refreshLabel = state?.status === 'refreshing' ? ' - updating' : '';
    return `${row.usagePerEffectiveHour.toFixed(2)} pts/effective h - ${row.measuredEffectiveHours.toFixed(1)}h measured${confidence}${refreshLabel}`;
  }

  function formatCodexTopPerformanceRate(row) {
    return Number.isFinite(row?.usagePerEffectiveHour)
      ? `${row.usagePerEffectiveHour.toFixed(2)} pts/eff h`
      : 'No rate';
  }

  function appendCodexTopPerformanceRows(container, state) {
    const rows = Array.isArray(state?.rows)
      ? state.rows.slice(0, 3)
      : state?.row
        ? [state.row]
        : [];
    if (rows.length <= 1) return;
    const list = document.createElement('div');
    list.className = 'today-codex-top-list';
    rows.slice(1).forEach((row, index) => {
      const item = document.createElement('div');
      item.className = 'today-codex-top-row';
      const rank = document.createElement('span');
      rank.className = 'today-codex-top-rank';
      rank.textContent = `#${index + 2}`;
      const name = document.createElement('span');
      name.className = 'today-codex-top-name';
      name.textContent = `${row.model} · ${row.effort}`;
      const rate = document.createElement('span');
      rate.className = 'today-codex-top-rate';
      rate.textContent = formatCodexTopPerformanceRate(row);
      item.append(rank, name, rate);
      list.appendChild(item);
    });
    container.appendChild(list);
  }

  function hasCodexEntries() {
    return data.entries.some((entry) => isCodexTimeEntry(entry));
  }

  function formatCodexAnalyticsHours(value) {
    return Number.isFinite(value) ? `${value.toFixed(1)} h` : 'Collecting';
  }

  function formatCodexAnalyticsPoints(value, suffix = ' pts/day') {
    return Number.isFinite(value)
      ? `${value.toFixed(2)}${suffix}`
      : 'Collecting';
  }

  function formatCodexAnalyticsRatio(value, suffix) {
    return Number.isFinite(value)
      ? `${value.toFixed(2)}${suffix}`
      : 'Collecting';
  }

  function renderCodexKeyTakeaways(section, report, analytics = null) {
    section.replaceChildren();
    const title = document.createElement('h3');
    title.textContent = 'Key Takeaways - Last 7 Days';
    section.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'codex-metric-grid codex-takeaway-grid';
    const weightedFocus =
      report.week.wallSeconds > 0
        ? report.week.effectiveSeconds / report.week.wallSeconds
        : 0;
    appendCodexMetric(
      grid,
      'Effective time',
      formatDuration(report.week.effectiveSeconds),
      `${formatDuration(report.week.wallSeconds)} active`
    );
    appendCodexMetric(
      grid,
      'Focus conversion',
      formatFocusPercent(weightedFocus),
      'Effective time / active time'
    );

    const overall = analytics?.overall;
    appendCodexMetric(
      grid,
      'Quota burn',
      formatCodexAnalyticsPoints(overall?.burnPerDay),
      overall && Number.isFinite(overall.projectedUsedAtReset)
        ? `${overall.projectedUsedAtReset.toFixed(0)}% projected at reset`
        : analytics
          ? 'Needs a measured interval'
          : 'Loading measured quota history'
    );
    appendCodexMetric(
      grid,
      'Usage / effective hour',
      formatCodexAnalyticsRatio(overall?.usagePerEffectiveHour, ' pts/eff h'),
      overall
        ? `${formatCodexAnalyticsHours(overall.measuredEffectiveHours)} measured - ${Number.isFinite(overall.attributionRate) ? `${Math.round(overall.attributionRate * 100)}% attributed` : 'attribution collecting'} - ${analytics.measurementState} coverage`
        : 'Measured quota history only'
    );
    appendCodexMetric(
      grid,
      'Effective yield',
      formatCodexAnalyticsRatio(overall?.effectiveHoursPerUsagePoint, ' h/pt'),
      overall
        ? `${formatCodexAnalyticsHours(overall.measuredEffectiveHours)} measured`
        : 'Measured quota history only'
    );
    section.appendChild(grid);

    const note = document.createElement('small');
    note.className = 'codex-summary-note';
    note.textContent =
      'Usage efficiency uses measured quota history; total time includes all imported sessions.';
    section.appendChild(note);
  }

  function renderCodexModelList(modelList, models, analytics = null) {
    modelList.replaceChildren();
    if (!models.length) {
      const empty = document.createElement('p');
      empty.className = 'status-muted';
      empty.textContent =
        'Model details will appear after Codex sessions import.';
      modelList.appendChild(empty);
      return;
    }

    const getModelEffortFastKey = (model, effort, fastMode) => {
      const modelKey = String(model || '')
        .trim()
        .toLowerCase();
      const effortKey = String(effort || '')
        .trim()
        .toLowerCase();
      const fastModeKey = normalizeCodexFastModeLabel(fastMode);
      return `${modelKey === 'unknown model' ? 'unknown' : modelKey || 'unknown'}::${effortKey || 'unknown'}::${fastModeKey}`;
    };
    const usageByModelEffortFast = new Map(
      (analytics?.byModelEffortFast || []).map((row) => [
        getModelEffortFastKey(row.model, row.effort, row.fastMode),
        row
      ])
    );
    const heading = document.createElement('div');
    heading.className = 'codex-model-row codex-model-heading';
    [
      'Model',
      'Reasoning level',
      'Fast mode',
      'Effective',
      'Measured effective',
      'Usage / effective hour',
      'Effective / quota point'
    ].forEach((labelText) => {
      const label = document.createElement('span');
      label.textContent = labelText;
      heading.appendChild(label);
    });
    modelList.appendChild(heading);

    models.forEach((model) => {
      const row = document.createElement('div');
      row.className = 'codex-model-row';
      const focus =
        model.wallSeconds > 0 ? model.effectiveSeconds / model.wallSeconds : 0;
      const usage = usageByModelEffortFast.get(
        getModelEffortFastKey(model.model, model.effort, model.fastMode)
      );
      const hasMeasurement =
        analytics && analytics.measurementState !== 'collecting';
      const quotaDetail =
        hasMeasurement && usage
          ? `${usage.usagePoints.toFixed(2)} quota pts - ${usage.confidence} confidence`
          : 'Waiting for measured quota history';
      const cells = [
        ['Model', model.model, 'strong', ''],
        ['Reasoning level', model.effort || 'Unavailable', 'span', ''],
        [
          'Fast mode',
          model.fastMode === 'on'
            ? 'On'
            : model.fastMode === 'off'
              ? 'Off'
              : 'Unknown',
          'span',
          ''
        ],
        [
          'Effective',
          formatDuration(model.effectiveSeconds),
          'span',
          `${formatDuration(model.wallSeconds)} active - ${formatFocusPercent(focus)} focus`
        ],
        [
          'Measured effective',
          hasMeasurement && usage
            ? formatCodexAnalyticsHours(usage.measuredEffectiveHours)
            : 'Collecting',
          'span',
          'Time overlapping quota history'
        ],
        [
          'Usage / effective hour',
          Number.isFinite(usage?.usagePerEffectiveHour)
            ? `${usage.usagePerEffectiveHour.toFixed(2)} pts/eff h`
            : 'Collecting',
          'span',
          quotaDetail
        ],
        [
          'Effective / quota point',
          Number.isFinite(usage?.effectiveHoursPerUsagePoint)
            ? `${usage.effectiveHoursPerUsagePoint.toFixed(2)} eff h/pt`
            : 'Collecting',
          'span',
          quotaDetail
        ]
      ];
      cells.forEach(([labelText, valueText, valueTag, detailText]) => {
        const cell = document.createElement('div');
        cell.className = 'codex-model-cell';
        const label = document.createElement('span');
        label.className = 'codex-model-cell-label';
        label.textContent = labelText;
        const value = document.createElement(valueTag);
        value.textContent = valueText;
        cell.appendChild(label);
        cell.appendChild(value);
        if (detailText) {
          const detail = document.createElement('small');
          detail.textContent = detailText;
          cell.appendChild(detail);
        }
        row.appendChild(cell);
      });
      modelList.appendChild(row);
    });
  }

  function renderCodexSourceAverages(section, averages) {
    const list = document.createElement('div');
    list.className = 'codex-source-average-list';
    const heading = document.createElement('div');
    heading.className = 'codex-source-average-row codex-source-average-heading';
    ['Period', 'You', 'Codex'].forEach((labelText) => {
      const label = document.createElement('span');
      label.textContent = labelText;
      heading.appendChild(label);
    });
    list.appendChild(heading);

    ['week', 'month'].forEach((periodKey) => {
      const period = averages?.[periodKey];
      if (!period) return;
      const row = document.createElement('div');
      row.className = 'codex-source-average-row';
      const periodCell = document.createElement('div');
      periodCell.className =
        'codex-source-average-cell codex-source-average-period';
      const periodLabel = document.createElement('strong');
      periodLabel.textContent = period.label;
      const periodDetail = document.createElement('small');
      periodDetail.textContent = `${period.daysElapsed} elapsed day${period.daysElapsed === 1 ? '' : 's'}`;
      periodCell.appendChild(periodLabel);
      periodCell.appendChild(periodDetail);
      row.appendChild(periodCell);

      [
        [period.meAverageHoursPerDay, period.meEffectiveSeconds],
        [period.codexAverageHoursPerDay, period.codexEffectiveSeconds]
      ].forEach(([averageHours, totalSeconds]) => {
        const cell = document.createElement('div');
        cell.className = 'codex-source-average-cell';
        const label = document.createElement('span');
        label.className = 'codex-source-average-cell-label';
        label.textContent = 'Average effective';
        const value = document.createElement('strong');
        value.textContent = `${Number(averageHours || 0).toFixed(2)} h/day`;
        const detail = document.createElement('small');
        detail.textContent = `${formatDuration(totalSeconds)} total`;
        cell.appendChild(label);
        cell.appendChild(value);
        cell.appendChild(detail);
        row.appendChild(cell);
      });
      list.appendChild(row);
    });
    section.appendChild(list);

    const note = document.createElement('small');
    note.className = 'codex-summary-note';
    note.textContent =
      'Average is effective hours per elapsed calendar day in the current period; totals include completed entries only.';
    section.appendChild(note);
  }

  function renderCodexEfficiencyRankings(
    section,
    ranges,
    { titleText, emptyText, getRows, getLabel, noteText }
  ) {
    section.replaceChildren();
    const title = document.createElement('h3');
    title.textContent = titleText;
    section.appendChild(title);
    const grid = document.createElement('div');
    grid.className = 'codex-performance-grid';
    [7, 30].forEach((rangeDays) => {
      const card = document.createElement('div');
      card.className = 'codex-performance-card';
      const title = document.createElement('h4');
      title.textContent = `Last ${rangeDays} Days`;
      card.appendChild(title);

      const result = ranges?.[String(rangeDays)];
      if (!result?.analytics) {
        const loading = document.createElement('p');
        loading.className = 'status-muted';
        loading.textContent = 'Collecting measured quota history';
        card.appendChild(loading);
        grid.appendChild(card);
        return;
      }

      const ranked = getRows(result.analytics);
      if (!ranked.length) {
        const empty = document.createElement('p');
        empty.className = 'status-muted';
        empty.textContent = emptyText;
        card.appendChild(empty);
        grid.appendChild(card);
        return;
      }

      const list = document.createElement('div');
      list.className = 'codex-performance-list';
      ranked.slice(0, 5).forEach((row, index) => {
        const item = document.createElement('div');
        item.className = 'codex-performance-row';
        const rank = document.createElement('strong');
        rank.className = 'codex-performance-rank';
        rank.textContent = `#${index + 1}`;
        const name = document.createElement('div');
        name.className = 'codex-performance-name';
        const label = document.createElement('strong');
        label.textContent = getLabel(row);
        const detail = document.createElement('small');
        detail.textContent = `${row.measuredEffectiveHours.toFixed(1)}h measured · ${row.confidence} confidence`;
        name.append(label, detail);
        const efficiency = document.createElement('div');
        efficiency.className = 'codex-performance-efficiency';
        const usage = document.createElement('strong');
        usage.textContent = `${row.usagePerEffectiveHour.toFixed(2)} pts/eff h`;
        const yieldValue = document.createElement('small');
        yieldValue.textContent = Number.isFinite(
          row.effectiveHoursPerUsagePoint
        )
          ? `${row.effectiveHoursPerUsagePoint.toFixed(2)} eff h/pt`
          : 'Yield unavailable';
        efficiency.append(usage, yieldValue);
        item.append(rank, name, efficiency);
        list.appendChild(item);
      });
      card.appendChild(list);
      grid.appendChild(card);
    });
    section.appendChild(grid);

    const note = document.createElement('small');
    note.className = 'codex-summary-note';
    note.textContent = noteText;
    section.appendChild(note);
  }

  function renderCodexPerformanceRankings(section, ranges = null) {
    renderCodexEfficiencyRankings(section, ranges, {
      titleText: 'Model + Reasoning Performance',
      emptyText:
        'No model + reasoning pair has 30 min measured effective time.',
      getRows: (analytics) =>
        rankCodexModelPerformance(analytics.byModelEffort),
      getLabel: (row) => `${row.model} · ${row.effort}`,
      noteText:
        'Ranked by lowest measured quota points per effective hour. Only pairs with at least 30 minutes of measured effective time are included.'
    });
  }

  function renderCodexRepositoryPerformanceRankings(section, ranges = null) {
    renderCodexEfficiencyRankings(section, ranges, {
      titleText: 'Repository Performance',
      emptyText: 'No repository has 30 min measured effective time.',
      getRows: (analytics) =>
        rankCodexRepositoryPerformance(analytics.byRepository),
      getLabel: (row) => row.label,
      noteText:
        'Ranked by lowest measured quota points per effective hour. Repositories need at least 30 minutes of measured effective time to appear.'
    });
  }

  function getCodexUsageCard() {
    const usage = getCodexUsageSummary();
    if (!usage) return null;
    if (!Number.isFinite(usage.remainingPercent)) {
      return {
        title: 'Codex Usage',
        value: usage.value,
        icon: 'AI',
        changeLabel: usage.todayValue
      };
    }
    const usagePacing = getCodexUsagePacing(usage);
    const usedPercent = usagePacing.usedPercent;
    const expectedUsedPercent = usagePacing.expectedUsedPercent;
    if (Number.isFinite(expectedUsedPercent)) {
      const pacingDifference = usedPercent - expectedUsedPercent;
      const pacingLabel =
        Math.abs(pacingDifference) <= 5
          ? 'On expected pace'
          : pacingDifference > 0
            ? `Quota usage ${formatCodexUsagePercent(Math.abs(pacingDifference))} pts above expected`
            : `Quota usage ${formatCodexUsagePercent(Math.abs(pacingDifference))} pts below expected`;
      const pacingTone =
        pacingDifference > 5
          ? 'negative'
          : pacingDifference < -5
            ? 'positive'
            : 'neutral';
      return {
        title: 'Codex Usage',
        value: usage.value,
        progress: usedPercent,
        timeProgress: expectedUsedPercent,
        icon: 'AI',
        progressLabel: `${formatCodexUsagePercent(usedPercent)}% used / ${formatCodexUsagePercent(expectedUsedPercent)}% expected by now (all days)`,
        scheduleLabel: pacingLabel,
        scheduleTone: pacingTone,
        metaLabel: `${usage.windowLabel} limit - ${usage.resetLabel} - ${usage.statusLabel}`
      };
    }
    return {
      title: 'Codex Usage',
      value: usage.value,
      progress: usedPercent,
      icon: 'AI',
      progressLabel: `${formatCodexUsagePercent(usedPercent)}% used - weekly pacing unavailable`,
      scheduleLabel: usage.statusLabel,
      metaLabel: `${usage.windowLabel} limit - ${usage.resetLabel}${usage.secondaryLabel ? ` - ${usage.secondaryLabel}` : ''}`
    };
  }

  function getCodexUsagePacing(usage) {
    if (!usage || !Number.isFinite(usage.remainingPercent)) return null;
    const fallbackUsedPercent = Math.min(
      100,
      Math.max(0, 100 - usage.remainingPercent)
    );
    const quotaProgress =
      usage.isStale || !usage.primaryWindow
        ? null
        : computeCodexQuotaProgress(usage.primaryWindow, new Date());
    return {
      usedPercent: quotaProgress?.usedPercent ?? fallbackUsedPercent,
      expectedUsedPercent: quotaProgress?.expectedUsedPercent ?? null
    };
  }

  function appendCodexUsageProgress(container, usage, className = '') {
    const pacing = getCodexUsagePacing(usage);
    if (!pacing) return;
    const hasExpectedProgress = Number.isFinite(pacing.expectedUsedPercent);
    const usedLabel = formatCodexUsagePercent(pacing.usedPercent);
    const expectedLabel = hasExpectedProgress
      ? formatCodexUsagePercent(pacing.expectedUsedPercent)
      : '';
    const labelText = hasExpectedProgress
      ? `${usedLabel}% used / ${expectedLabel}% expected this week (all days)`
      : `${usedLabel}% used - weekly pacing unavailable`;
    const progress = document.createElement('span');
    progress.className = `codex-usage-progress${className ? ` ${className}` : ''}`;
    progress.setAttribute('role', 'img');
    progress.setAttribute('aria-label', labelText);
    const appendBar = (width, barClass = '') => {
      const bar = document.createElement('span');
      bar.className = `progress-bar${barClass ? ` ${barClass}` : ''}`;
      bar.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${Math.min(100, Math.max(0, width)).toFixed(1)}%`;
      bar.appendChild(fill);
      progress.appendChild(bar);
    };
    appendBar(pacing.usedPercent);
    if (hasExpectedProgress) {
      appendBar(pacing.expectedUsedPercent, 'codex-usage-expected');
    }
    const label = document.createElement('small');
    label.className = 'codex-usage-progress-label';
    label.textContent = labelText;
    progress.appendChild(label);
    container.appendChild(progress);
  }

  function getCodexEntryWallSeconds(entry) {
    return getEntryElapsedSeconds(entry);
  }

  function normalizeCodexFastModeLabel(value) {
    if (value === true || String(value || '').toLowerCase() === 'on') {
      return 'on';
    }
    if (
      value === false ||
      ['off', 'false'].includes(String(value || '').toLowerCase())
    ) {
      return 'off';
    }
    return 'unknown';
  }

  function getCodexPageData() {
    const now = new Date();
    const todayStart = startOfLocalDay(now);
    const rangeStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const entries = data.entries
      .filter(
        (entry) =>
          !entry.isRunning &&
          isCodexTimeEntry(entry) &&
          !Number.isNaN(new Date(entry.startTime || '').getTime())
      )
      .sort(
        (a, b) =>
          new Date(b.startTime || '').getTime() -
          new Date(a.startTime || '').getTime()
      );
    const recentEntries = entries.filter(
      (entry) => new Date(entry.startTime).getTime() >= rangeStart.getTime()
    );
    const todayEntries = recentEntries.filter(
      (entry) => new Date(entry.startTime).getTime() >= todayStart.getTime()
    );
    const summarize = (items) =>
      items.reduce(
        (summary, entry) => {
          summary.effectiveSeconds += Math.max(0, Number(entry.duration) || 0);
          summary.wallSeconds += getCodexEntryWallSeconds(entry);
          summary.delegatedSessions += Math.max(
            0,
            Number(entry.codexDelegatedSessionCount) || 0
          );
          return summary;
        },
        {
          sessions: items.length,
          effectiveSeconds: 0,
          wallSeconds: 0,
          delegatedSessions: 0
        }
      );
    const projects = new Map();
    recentEntries.forEach((entry) => {
      const project = getEntryProject(entry);
      const key = String(project?.id || entry.projectId || 'unknown');
      const current = projects.get(key) || {
        name: project?.name || 'Unknown project',
        sessions: 0,
        effectiveSeconds: 0,
        wallSeconds: 0
      };
      current.sessions += 1;
      current.effectiveSeconds += Math.max(0, Number(entry.duration) || 0);
      current.wallSeconds += getCodexEntryWallSeconds(entry);
      projects.set(key, current);
    });
    const models = new Map();
    recentEntries.forEach((entry) => {
      const breakdown = Array.isArray(entry.codexModelBreakdown)
        ? entry.codexModelBreakdown
        : [];
      const rows = breakdown.length
        ? breakdown
        : [
            {
              model: 'Unknown model',
              effort: '',
              fastMode: 'unknown',
              effectiveSeconds: Number(entry.duration) || 0,
              wallSeconds: getCodexEntryWallSeconds(entry)
            }
          ];
      rows.forEach((row) => {
        const model = String(row?.model || 'Unknown model').trim();
        const effort = String(row?.effort || '').trim();
        const fastMode = normalizeCodexFastModeLabel(
          row?.fastMode ?? row?.fast_mode ?? row?.mode
        );
        const key = `${model}::${effort}::${fastMode}`;
        const current = models.get(key) || {
          model,
          effort,
          fastMode,
          effectiveSeconds: 0,
          wallSeconds: 0
        };
        current.effectiveSeconds += Math.max(
          0,
          Number(row?.effectiveSeconds) || 0
        );
        current.wallSeconds += Math.max(0, Number(row?.wallSeconds) || 0);
        models.set(key, current);
      });
    });
    return {
      today: summarize(todayEntries),
      week: summarize(recentEntries),
      projectDays: groupTimeEntries(recentEntries).length,
      entries: recentEntries,
      projects: [...projects.values()].sort(
        (a, b) => b.effectiveSeconds - a.effectiveSeconds
      ),
      models: [...models.values()].sort(
        (a, b) => b.effectiveSeconds - a.effectiveSeconds
      ),
      rangeStart
    };
  }

  function appendCodexPageSection(content, titleText) {
    const section = document.createElement('section');
    section.className = 'codex-report-section';
    const title = document.createElement('h3');
    title.textContent = titleText;
    section.appendChild(title);
    content.appendChild(section);
    return section;
  }

  function appendCodexMetric(container, label, value, detail = '') {
    const metric = document.createElement('div');
    metric.className = 'codex-metric';
    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    const valueEl = document.createElement('strong');
    valueEl.textContent = value;
    metric.appendChild(labelEl);
    metric.appendChild(valueEl);
    if (detail) {
      const detailEl = document.createElement('small');
      detailEl.textContent = detail;
      metric.appendChild(detailEl);
    }
    container.appendChild(metric);
    return metric;
  }

  function getCodexMappingStatusLabel(status) {
    if (status === 'automatic') return 'Automatic project match';
    if (status === 'mapped') return 'Custom mapping';
    if (status === 'stale') return 'Mapped project unavailable';
    return 'Needs mapping';
  }

  async function editCodexSessionMapping(row) {
    const config = getCodexIntegrationConfig();
    const projects = getCodexTrackedProjects();
    if (!projects.length) {
      showToast('Add an active TimeKeeper project before mapping a session.');
      return;
    }
    const values = await openFormDialog({
      title: `Map ${row.title || row.sessionId}`,
      fields: [
        {
          name: 'projectId',
          label: 'TimeKeeper project',
          type: 'select',
          value: row.projectId || projects[0].projectId,
          options: projects.map((project) => ({
            value: project.projectId,
            label: project.name
          }))
        },
        {
          name: 'repoName',
          label: 'Repository name',
          value: row.repoName || '',
          required: true
        },
        {
          name: 'backfillDays',
          label: 'Historical days to include',
          type: 'number',
          value: row.backfillDays || 90,
          min: 7,
          max: 365,
          step: 1
        }
      ],
      submitLabel: 'Save Session Mapping'
    });
    if (!values) return;
    const projectId = String(values.projectId || '').trim();
    const repoName = String(values.repoName || '').trim();
    const backfillDays = Math.min(
      365,
      Math.max(7, Math.floor(Number(values.backfillDays) || 7))
    );
    if (!projectId || !repoName) {
      showToast('Choose a project and enter a repository name.');
      return;
    }
    const nextMappings = normalizeCodexSessionMappings(
      config.sessionMappings
    ).filter(
      (mapping) =>
        mapping.sessionId.toLowerCase() !== String(row.sessionId).toLowerCase()
    );
    nextMappings.push({
      sessionId: row.sessionId,
      projectId,
      repoName,
      backfillDays
    });
    data.codexIntegration = normalizeCodexIntegration({
      ...config,
      sessionMappings: nextMappings
    });
    saveData();
    updateCodexPage();
    if (config.enabled) {
      const published = await publishCodexIntegrationConfig({ quiet: true });
      showToast(
        published
          ? 'Session mapping saved and published to the Codex bridge.'
          : 'Session mapping saved locally. Publish Config when the bridge is connected.'
      );
    } else {
      showToast(
        'Session mapping saved locally. Enable Codex import to publish it.'
      );
    }
  }

  async function editCodexMapping(row) {
    const config = getCodexIntegrationConfig();
    const projects = getCodexTrackedProjects();
    if (!projects.length) {
      showToast('Add an active TimeKeeper project before mapping a path.');
      return;
    }
    const defaultMatchType =
      row.matchType === 'pathIncludes' ? 'pathIncludes' : 'repoName';
    const defaultMatch =
      row.match && row.matchType !== 'githubParentFolder'
        ? row.match
        : row.repoName || row.displayPath;
    const values = await openFormDialog({
      title: `Map ${row.displayPath}`,
      fields: [
        {
          name: 'projectId',
          label: 'TimeKeeper project',
          type: 'select',
          value: row.projectId || projects[0].projectId,
          options: projects.map((project) => ({
            value: project.projectId,
            label: project.name
          }))
        },
        {
          name: 'matchType',
          label: 'Match by',
          type: 'select',
          value: defaultMatchType,
          options: [
            { value: 'repoName', label: 'Repository name' },
            { value: 'pathIncludes', label: 'Path contains' }
          ]
        },
        {
          name: 'match',
          label: 'Repository or path match',
          value: defaultMatch,
          required: true
        }
      ],
      submitLabel: 'Save Mapping'
    });
    if (!values) return;
    const match = String(values.match || '').trim();
    const projectId = String(values.projectId || '').trim();
    if (!match || !projectId) {
      showToast('Choose a project and enter a match value.');
      return;
    }
    const matchType =
      values.matchType === 'pathIncludes' ? 'pathIncludes' : 'repoName';
    const nextMappings = normalizeCodexMappings(config.mappings).filter(
      (mapping) =>
        !(
          mapping.matchType === matchType &&
          mapping.match.toLowerCase() === match.toLowerCase()
        )
    );
    nextMappings.push({ matchType, match, projectId });
    data.codexIntegration = normalizeCodexIntegration({
      ...config,
      mappings: nextMappings
    });
    saveData();
    updateCodexPage();
    if (config.enabled) {
      const published = await publishCodexIntegrationConfig({ quiet: true });
      showToast(
        published
          ? 'Mapping saved and published to the Codex bridge.'
          : 'Mapping saved locally. Publish Config when the bridge is connected.'
      );
    } else {
      showToast('Mapping saved locally. Enable Codex import to publish it.');
    }
  }

  let selectedFocusChat = '';

  async function editChatFocus(chat) {
    const automatic = chat.rule?.automaticFrom ? 50 : 100;
    const values = await openFormDialog({
      title: `Chat focus · ${chat.title}`,
      fields: [
        {
          name: 'chatFocusMode',
          label: 'Share of normal credit',
          type: 'select',
          value: chat.rule?.percent ? 'custom' : 'auto',
          options: [
            { value: 'auto', label: `Automatic · ${automatic}%` },
            { value: 'custom', label: 'Custom' }
          ]
        },
        {
          name: 'chatFocusPercent',
          label: 'Custom credit (1–200%)',
          type: 'number',
          value: chat.rule?.percent ?? automatic,
          step: 1,
          visibleWhen: (fields) => fields.chatFocusMode.value === 'custom'
        }
      ],
      submitLabel: 'Save focus'
    });
    if (!values) return;
    const percent =
      values.chatFocusMode === 'custom'
        ? Number(values.chatFocusPercent)
        : null;
    if (
      percent !== null &&
      (!Number.isInteger(percent) || percent < 1 || percent > 200)
    ) {
      showToast('Choose a whole percentage from 1 to 200.');
      return;
    }
    const previousEntries = data.entries;
    const previousConfig = data.codexIntegration;
    const config = getCodexIntegrationConfig();
    const rules = collectChatFocusRules([], config.chatFocusRules);
    rules.set(chat.id, { ...rules.get(chat.id), threadId: chat.id, percent });
    config.chatFocusRules = normalizeChatFocusRules([...rules.values()]);
    const report = runCodexPolicyMigration({ persist: false });
    try {
      await saveData({ wait: true, requireCurrent: true });
    } catch {
      data.entries = previousEntries;
      data.codexIntegration = previousConfig;
      showToast(
        'Could not save chat focus. Your previous credit is unchanged.'
      );
      return;
    }
    refreshAllViews();
    showToast(
      `Chat focus saved · ${report.updated} ${report.updated === 1 ? 'entry' : 'entries'} updated`
    );
  }

  function renderChatFocus(section, config) {
    const chats = getChatFocusOptions(data.entries, config);
    if (!chats.length) return;
    const row = document.createElement('div');
    row.className = 'codex-mapping-audit-row';
    const copy = document.createElement('div');
    copy.className = 'codex-mapping-audit-copy';
    const label = document.createElement('label');
    label.textContent = 'Chat focus';
    label.htmlFor = 'codexChatFocus';
    const picker = document.createElement('select');
    picker.id = label.htmlFor;
    picker.className = 'command-input';
    picker.style.minWidth = '0';
    picker.style.textOverflow = 'ellipsis';
    picker.style.paddingRight = '1.75rem';
    const titleCounts = new Map();
    for (const { title } of chats) {
      titleCounts.set(title, (titleCounts.get(title) || 0) + 1);
    }
    for (const chat of chats) {
      const label =
        titleCounts.get(chat.title) > 1
          ? `${chat.title} · ${chat.last ? new Date(chat.last).toLocaleDateString() : chat.id.slice(-6)}`
          : chat.title;
      picker.add(new Option(label, chat.id));
      if (chat.id === selectedFocusChat) picker.value = chat.id;
    }
    const scope = document.createElement('span');
    const status = document.createElement('span');
    status.className = 'health-pill';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn secondary';
    edit.textContent = 'Edit focus';
    const sync = () => {
      const chat = chats[picker.selectedIndex];
      const rule = chat.rule;
      const from = rule?.automaticFrom;
      const percent = rule?.percent ?? (from ? 50 : 100);
      scope.textContent = from
        ? `Stanford logistics · From ${new Date(from).toLocaleString()}`
        : 'Entire chat';
      status.textContent = `${rule?.percent ? 'Custom' : 'Auto'} · ${percent}%`;
    };
    picker.addEventListener('change', () => {
      selectedFocusChat = picker.value;
      sync();
    });
    edit.addEventListener('click', () => {
      selectedFocusChat = picker.value;
      editChatFocus(chats[picker.selectedIndex]);
    });
    sync();
    copy.append(label, picker, scope);
    row.append(copy, status, edit);
    section.appendChild(row);
  }

  function renderCodexMappingAudit(section) {
    section.id = 'codexMappingAudit';
    const config = getCodexIntegrationConfig();
    renderChatFocus(section, config);
    const note = document.createElement('small');
    note.className = 'codex-summary-note';
    note.textContent =
      'Path and session diagnostics come from the desktop bridge. Session rules keep scratch-backed tasks mapped even when their temporary folder changes.';
    section.appendChild(note);
    const sessionRows = config.sessionMappingAudit || [];
    const pathRows = config.mappingAudit || [];
    const renderList = (rows, { session = false } = {}) => {
      const list = document.createElement('div');
      list.className = 'codex-mapping-audit-list';
      if (!rows.length) {
        const empty = document.createElement('p');
        empty.className = 'status-muted';
        empty.textContent = session
          ? 'No session diagnostics have been reported yet.'
          : 'No repository paths have been reported yet. Refresh Codex after the desktop bridge runs.';
        list.appendChild(empty);
      }
      rows.forEach((audit) => {
        const row = document.createElement('div');
        row.className = 'codex-mapping-audit-row';
        const copy = document.createElement('div');
        copy.className = 'codex-mapping-audit-copy';
        const path = document.createElement('strong');
        path.textContent = session
          ? audit.title || audit.sessionId
          : audit.displayPath;
        const details = document.createElement('span');
        const projectLabel = audit.projectName
          ? `Project: ${audit.projectName}`
          : 'No TimeKeeper project';
        const lastSeen = audit.lastSeenAt
          ? `Last seen ${formatRelativeTime(audit.lastSeenAt)}`
          : 'Last seen unavailable';
        details.textContent = session
          ? `${audit.displayPath || 'Scratch workspace'} - ${audit.activityCount} activity points - ${projectLabel} - ${lastSeen}`
          : `${audit.repoName || 'Repository unavailable'} - ${audit.sessionCount} session${audit.sessionCount === 1 ? '' : 's'} - ${projectLabel} - ${lastSeen}`;
        copy.append(path, details);
        const status = document.createElement('span');
        status.className =
          audit.status === 'unmapped' || audit.status === 'stale'
            ? 'health-pill warn'
            : 'health-pill';
        status.textContent = getCodexMappingStatusLabel(audit.status);
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'btn secondary';
        action.textContent = audit.status === 'automatic' ? 'Add rule' : 'Map';
        action.title = session
          ? `Map ${audit.title || audit.sessionId} to a TimeKeeper project`
          : `Map ${audit.displayPath} to a TimeKeeper project`;
        action.addEventListener('click', () =>
          session ? editCodexSessionMapping(audit) : editCodexMapping(audit)
        );
        row.append(copy, status, action);
        list.appendChild(row);
      });
      return list;
    };
    const sessionHeading = document.createElement('h4');
    sessionHeading.className = 'codex-subsection-title';
    sessionHeading.textContent = 'Session mappings';
    section.appendChild(sessionHeading);
    section.appendChild(renderList(sessionRows, { session: true }));
    const pathHeading = document.createElement('h4');
    pathHeading.className = 'codex-subsection-title';
    pathHeading.textContent = 'Repository paths';
    section.appendChild(pathHeading);
    section.appendChild(renderList(pathRows));
  }

  function updateCodexPage() {
    if (activeSectionId !== 'codex') return;
    const content = document.getElementById('codexPageContent');
    if (!content) return;
    const renderToken = ++codexPageRenderToken;
    content.replaceChildren();
    const config = getCodexIntegrationConfig();
    const usage = getCodexUsageSummary();
    const report = getCodexPageData();

    const now = new Date();
    const bounds = getRollingWindowBounds(now);
    const sourceTotals = computeRollingSourceTotals(data.entries, {
      start: bounds.start,
      endExclusive: bounds.endExclusive,
      projectIds: new Set(data.projects.map((project) => String(project.id)))
    });
    const overview = appendCodexPageSection(
      content,
      'Rolling 30 Days · Effective Hours'
    );
    const sourceGrid = document.createElement('div');
    sourceGrid.className = 'codex-metric-grid';
    appendCodexMetric(
      sourceGrid,
      'You',
      formatDuration(sourceTotals.you),
      'Timer and manual entries'
    );
    for (const [source, label] of Object.entries(AGENT_SOURCE_LABELS)) {
      appendCodexMetric(
        sourceGrid,
        label,
        formatDuration(sourceTotals[source]),
        `Imported ${label} sessions`
      );
    }
    overview.appendChild(sourceGrid);

    const recentActivity = appendCodexPageSection(content, 'Recent Activity');
    const filterLabel = document.createElement('label');
    filterLabel.className = 'ai-activity-filter';
    filterLabel.textContent = 'Show';
    const filter = document.createElement('select');
    filter.setAttribute('aria-label', 'Activity source');
    [
      ['all', 'All'],
      ['you', 'You'],
      ...Object.entries(AGENT_SOURCE_LABELS)
    ].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      filter.appendChild(option);
    });
    filter.value = aiActivityFilter;
    filter.addEventListener('change', () => {
      aiActivityFilter = filter.value;
      updateCodexPage();
    });
    filterLabel.appendChild(filter);
    recentActivity.appendChild(filterLabel);
    const activityList = document.createElement('div');
    activityList.className = 'codex-session-list';
    data.entries
      .filter((entry) => {
        const start = new Date(entry.startTime);
        const bucket = getActivitySource(entry);
        return (
          !entry.isRunning &&
          Number(entry.duration) > 0 &&
          getEntryProject(entry) &&
          start >= bounds.start &&
          start < bounds.endExclusive &&
          (aiActivityFilter === 'all' || aiActivityFilter === bucket)
        );
      })
      .sort(
        (left, right) => new Date(right.startTime) - new Date(left.startTime)
      )
      .slice(0, 15)
      .forEach((entry) => {
        const source = getActivitySource(entry);
        const provider = source === 'you' ? 'You' : AGENT_SOURCE_LABELS[source];
        const row = document.createElement('div');
        row.className = 'codex-session-row';
        const main = document.createElement('div');
        const name = document.createElement('strong');
        name.textContent = `${provider} · ${getEntryProject(entry)?.name || 'Unknown project'}`;
        const detail = document.createElement('span');
        const models =
          source === 'claude'
            ? [
                ...new Set(
                  (entry.claudeModelBreakdown || [])
                    .map((item) => item.model)
                    .filter(Boolean)
                )
              ].join(', ')
            : source === 'antigravity' &&
                Array.isArray(entry.antigravityModelBreakdown)
              ? entry.antigravityModelBreakdown
                  .filter((row) => row && Number.isFinite(row.factor))
                  .map(
                    (row) =>
                      `${getAntigravityModelLabel(row.model)} ${Math.round(row.factor * 100)}%`
                  )
                  .join(', ')
              : '';
        const delegates =
          source === 'claude' && Number(entry.claudeDelegatedSessionCount) > 0
            ? ` · ${entry.claudeDelegatedSessionCount} delegated`
            : '';
        detail.textContent = `${String(entry.description || provider)} · ${formatDateTime(entry.startTime)}${models ? ` · ${models}` : ''}${delegates}`;
        main.append(name, detail);
        const duration = document.createElement('div');
        duration.className = 'codex-session-duration';
        const effective = document.createElement('strong');
        effective.textContent = formatDuration(Number(entry.duration) || 0);
        const wall = document.createElement('span');
        wall.textContent = `${formatDuration(getEntryElapsedSeconds(entry))} active`;
        duration.append(effective, wall);
        row.append(main, duration);
        activityList.appendChild(row);
      });
    if (!activityList.childElementCount) {
      const empty = document.createElement('p');
      empty.className = 'status-muted';
      empty.textContent = 'No activity for this source in the last 30 days.';
      activityList.appendChild(empty);
    }
    recentActivity.appendChild(activityList);

    const codexDetails = document.createElement('div');
    codexDetails.className = 'codex-page-content';
    codexDetails.hidden = !['all', 'codex'].includes(aiActivityFilter);
    content.appendChild(codexDetails);

    const limits = appendCodexPageSection(codexDetails, 'Codex Usage Limits');
    const limitGrid = document.createElement('div');
    limitGrid.className = 'codex-limit-grid';
    if (usage && Number.isFinite(usage.remainingPercent)) {
      const primary = document.createElement('div');
      primary.className = `codex-limit-card primary${usage.tone ? ` ${usage.tone}` : ''}`;
      const label = document.createElement('span');
      label.textContent = `${usage.windowLabel} limit`;
      const value = document.createElement('strong');
      value.textContent = usage.remainingLabel;
      const remaining = document.createElement('b');
      remaining.textContent = 'remaining';
      const reset = document.createElement('small');
      reset.textContent = usage.resetLabel;
      const freshness = document.createElement('small');
      freshness.textContent = usage.statusLabel;
      primary.appendChild(label);
      primary.appendChild(value);
      primary.appendChild(remaining);
      primary.appendChild(reset);
      primary.appendChild(freshness);
      limitGrid.appendChild(primary);

      if (config.usageLimits?.secondary) {
        const secondaryWindow = config.usageLimits.secondary;
        const secondary = appendCodexMetric(
          limitGrid,
          `${formatCodexUsageWindow(secondaryWindow.windowMinutes)} limit`,
          `${formatCodexUsagePercent(secondaryWindow.remainingPercent)}%`,
          formatCodexUsageReset(secondaryWindow.resetsAt)
        );
        secondary.classList.add('codex-limit-card');
      }
    } else {
      appendCodexMetric(
        limitGrid,
        'Current limit',
        usage?.value || 'Unavailable',
        config.enabled
          ? 'Waiting for desktop usage data'
          : 'Codex integration is off'
      );
    }
    limits.appendChild(limitGrid);

    const takeaways = appendCodexPageSection(
      codexDetails,
      'Codex Key Takeaways'
    );
    renderCodexKeyTakeaways(takeaways, report);

    const sourceAverages = appendCodexPageSection(
      codexDetails,
      'Average Effective Hours - You vs Codex'
    );
    renderCodexSourceAverages(
      sourceAverages,
      buildCodexSourceAverages(data.entries, new Date())
    );

    const performance = appendCodexPageSection(
      codexDetails,
      'Model + Reasoning Performance'
    );
    renderCodexPerformanceRankings(performance);

    const repositories = appendCodexPageSection(
      codexDetails,
      'Repository Performance'
    );
    renderCodexRepositoryPerformanceRankings(repositories);

    const models = appendCodexPageSection(
      codexDetails,
      'Model + Reasoning - Last 7 Days'
    );
    const modelList = document.createElement('div');
    modelList.className = 'codex-model-list';
    renderCodexModelList(modelList, report.models);
    models.appendChild(modelList);

    const mappingAudit = appendCodexPageSection(
      codexDetails,
      'Repository Mapping Audit'
    );
    renderCodexMappingAudit(mappingAudit);

    const activity = appendCodexPageSection(codexDetails, 'Codex Activity');
    const activityGrid = document.createElement('div');
    activityGrid.className = 'codex-metric-grid';
    appendCodexMetric(
      activityGrid,
      'Today',
      formatDuration(report.today.effectiveSeconds),
      `${formatDuration(report.today.wallSeconds)} active time`
    );
    appendCodexMetric(
      activityGrid,
      'Last 7 Days',
      formatDuration(report.week.effectiveSeconds),
      `${formatDuration(report.week.wallSeconds)} active time`
    );
    appendCodexMetric(
      activityGrid,
      'Records',
      String(report.week.sessions),
      `${report.today.sessions} today`
    );
    appendCodexMetric(
      activityGrid,
      'Project-days',
      String(report.projectDays),
      'Expandable work summaries'
    );
    const weightedFocus =
      report.week.wallSeconds > 0
        ? report.week.effectiveSeconds / report.week.wallSeconds
        : 0;
    appendCodexMetric(
      activityGrid,
      'Credited Focus',
      formatFocusPercent(weightedFocus),
      `${report.week.delegatedSessions} delegated sessions`
    );
    activity.appendChild(activityGrid);

    const projects = appendCodexPageSection(
      codexDetails,
      'Codex Projects - Last 7 Days'
    );
    const projectList = document.createElement('div');
    projectList.className = 'codex-breakdown-list';
    if (!report.projects.length) {
      const empty = document.createElement('p');
      empty.className = 'status-muted';
      empty.textContent = 'No imported Codex sessions in the last 7 days.';
      projectList.appendChild(empty);
    }
    report.projects.forEach((project) => {
      const row = document.createElement('div');
      row.className = 'codex-breakdown-row';
      const copy = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = project.name;
      const detail = document.createElement('span');
      detail.textContent = `${project.sessions} records - ${formatDuration(project.effectiveSeconds)} effective - ${formatDuration(project.wallSeconds)} active`;
      copy.appendChild(name);
      copy.appendChild(detail);
      const share = document.createElement('div');
      share.className = 'codex-share-track';
      const fill = document.createElement('div');
      fill.style.width = `${Math.min(
        100,
        report.week.effectiveSeconds > 0
          ? (project.effectiveSeconds / report.week.effectiveSeconds) * 100
          : 0
      ).toFixed(1)}%`;
      share.appendChild(fill);
      row.appendChild(copy);
      row.appendChild(share);
      projectList.appendChild(row);
    });
    projects.appendChild(projectList);

    const recent = appendCodexPageSection(
      codexDetails,
      'Recent Codex Sessions'
    );
    const recentList = document.createElement('div');
    recentList.className = 'codex-session-list';
    report.entries.slice(0, 10).forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'codex-session-row';
      const main = document.createElement('div');
      const description = document.createElement('strong');
      description.textContent = String(entry.description || 'Codex work');
      const project = getEntryProject(entry);
      const detail = document.createElement('span');
      detail.textContent = `${project?.name || 'Unknown project'} - ${formatDateTime(entry.startTime)}`;
      main.appendChild(description);
      main.appendChild(detail);
      const duration = document.createElement('div');
      duration.className = 'codex-session-duration';
      const effective = document.createElement('strong');
      effective.textContent = formatDuration(Number(entry.duration) || 0);
      const wall = document.createElement('span');
      wall.textContent = `${formatDuration(getCodexEntryWallSeconds(entry))} wall`;
      duration.appendChild(effective);
      duration.appendChild(wall);
      row.appendChild(main);
      row.appendChild(duration);
      recentList.appendChild(row);
    });
    if (!recentList.childElementCount) {
      const empty = document.createElement('p');
      empty.className = 'status-muted';
      empty.textContent = 'No recent Codex sessions.';
      recentList.appendChild(empty);
    }
    recent.appendChild(recentList);

    const bridge = appendCodexPageSection(codexDetails, 'Codex Bridge');
    const bridgeGrid = document.createElement('div');
    bridgeGrid.className = 'codex-bridge-grid';
    appendCodexMetric(
      bridgeGrid,
      'Status',
      config.enabled ? 'Connected' : 'Off',
      config.lastImportAt
        ? `Checked ${formatRelativeTime(config.lastImportAt)}`
        : 'No import recorded'
    );
    appendCodexMetric(
      bridgeGrid,
      'Last Import',
      config.lastImportSummary
        ? `${config.lastImportSummary.imported || 0} new`
        : 'Waiting',
      config.lastImportSummary
        ? `${config.lastImportSummary.updated || 0} recalibrated - ${config.lastImportSummary.skipped || 0} skipped`
        : ''
    );
    const focusPolicyVersion = Math.max(
      0,
      ...report.entries.map(
        (entry) => Number(entry.codexFocusPolicyVersion) || 0
      )
    );
    appendCodexMetric(
      bridgeGrid,
      'Focus Policy',
      focusPolicyVersion > 0 ? `v${focusPolicyVersion}` : 'Unavailable',
      'Model-family weighted; effort retained for analysis'
    );
    bridge.appendChild(bridgeGrid);

    loadCodexAnalyticsRanges()
      .then((ranges) => {
        if (renderToken !== codexPageRenderToken) return;
        const analytics = ranges['7']?.analytics || null;
        renderCodexPerformanceRankings(performance, ranges);
        renderCodexRepositoryPerformanceRankings(repositories, ranges);
        renderCodexKeyTakeaways(takeaways, report, analytics);
        renderCodexModelList(modelList, report.models, analytics);
      })
      .catch(() => {
        // Local activity and focus summaries remain useful without quota history.
      });

    const refreshButton = document.getElementById('codexPageRefreshBtn');
    if (refreshButton) {
      const pending =
        codexImportRuntimeStatus.pending ||
        agentInboxBridges.some((bridge) => bridge.promise);
      refreshButton.disabled =
        (!config.enabled && !hasEnabledAgentInbox()) || pending;
      refreshButton.textContent = pending ? 'Refreshing...' : 'Refresh';
    }
  }

  function updateDashboard() {
    if (activeSectionId !== 'dashboard') return;
    const stats = computeGlobalStats();
    const nowTime = new Date();
    const activeProjects = data.projects.filter((project) =>
      isProjectActive(project, nowTime)
    );
    // Precompute per-project stats once for use in cards and recommendations. This avoids
    // recalculating computeProjectStats multiple times during rendering.
    const perProjectStats = activeProjects.map((p) => {
      return { project: p, stats: computeProjectStats(p) };
    });
    const weekContext = getCurrentWeekPlanningContext(nowTime);
    const dailyPlanByProjectId = new Map(
      perProjectStats.map((item) => [
        String(item.project.id),
        getProjectDailyPlan(item.project, item.stats, weekContext)
      ])
    );
    applyPortfolioDailyCredit(dailyPlanByProjectId);
    const recommendedProjectEntry = getRecommendedProjectEntry(
      perProjectStats,
      dailyPlanByProjectId
    );
    // Update global identifiers so other sections know which project is recommended
    _currentRecommendedWeeklyId = recommendedProjectEntry
      ? recommendedProjectEntry.project.id
      : null;
    currentRecommendedMonthlyId = recommendedProjectEntry
      ? recommendedProjectEntry.project.id
      : null;
    // Calculate time progress for the current week and month. Instead of using only
    // whole working days, include the fraction of the day that has elapsed. For
    // weekly progress, Monday 00:00 marks the start and Friday 23:59 marks the
    // end (5 days). For monthly progress, the first day of the month marks
    // the start and the first day of the following month marks the end.
    // Weekly time progress: compute fraction of the 5-day work week that has elapsed.
    const weeklyTimeProgress = weekContext.weeklyTimeProgress;
    // Monthly time progress: compute fraction of working days elapsed in the current month. We count
    // only Monday-Friday as working days. Use countWorkdays() to determine the total number of
    // working days in the month and how many have elapsed so far. Weekends contribute nothing.
    // Determine schedule status for weekly and monthly progress by comparing hours progress
    // to time progress. If the hours progress (worked/target) exceeds time progress, the user is ahead.
    const weekHoursProgress =
      stats.weekTarget > 0 ? (stats.weekHours / stats.weekTarget) * 100 : 0;
    const weekScheduleDiff = weekHoursProgress - weeklyTimeProgress;
    const weekScheduleLabel =
      weekScheduleDiff > 5
        ? 'Ahead of schedule'
        : weekScheduleDiff < -5
          ? 'Behind schedule'
          : 'On schedule';
    const workoutPlan = computeWorkoutWeekPlan();
    const workoutScheduled = workoutPlan.requiredPoints;
    const workoutValue =
      workoutScheduled > 0
        ? `${formatPoints(workoutPlan.actualPoints)} / ${formatPoints(workoutScheduled)} pts`
        : `${formatPoints(workoutPlan.actualPoints)} pts`;
    const workoutProgressPercent = workoutPlan.paused
      ? 0
      : Math.min(100, Math.max(0, workoutPlan.progressPercent));
    const workoutTimeProgress = workoutPlan.paused
      ? 0
      : Math.min(100, Math.max(0, workoutPlan.timeProgress));
    const workoutProgressLabel = workoutPlan.paused
      ? 'Week paused - no workouts required'
      : `${workoutProgressPercent.toFixed(1)}% of weekly schedule in ${workoutTimeProgress.toFixed(1)}% of the week`;
    let workoutScheduleLabel = workoutPlan.paused ? 'Week paused' : 'On track';
    if (!workoutPlan.paused) {
      if (workoutPlan.scheduleDelta >= 1) {
        workoutScheduleLabel = `Ahead by ${formatPoints(workoutPlan.scheduleDelta)} pts`;
      } else if (workoutPlan.scheduleDelta <= -1) {
        workoutScheduleLabel = `Behind by ${formatPoints(Math.abs(workoutPlan.scheduleDelta))} pts`;
      }
    }
    const workoutMetaLabel = workoutPlan.paused
      ? 'Week paused'
      : `Scheduled ${formatPoints(workoutScheduled)} pts (baseline ${formatPoints(workoutPlan.expectedWeekPoints)} pts)`;

    // Stats cards data; integrate recommendations and revenue into relevant cards. Cards with
    // progress also include timeProgress and scheduleLabel for additional context.
    // Build the dashboard cards. We merge revenue into the relevant cards rather than
    // using a separate Revenue card. A multi progress bar visualises both how far
    // through the period we are (expected progress) and how much of the target has
    // been worked. The expected progress (timeProgress) will be rendered as a dark
    // overlay and the actual hours progress as the blue overlay. No textual
    // schedule label is displayed; instead the bar visualises whether you are ahead
    // or behind schedule.
    // Build the dashboard cards. Each card includes a value, progress bar(s), and labels.
    // For the weekly and monthly cards we include both the percentage of target worked and the percentage of the period elapsed.
    const createRollingCard = (
      days,
      hours,
      target,
      progress,
      sourceBreakdown,
      averagePaidRate,
      revenue
    ) => ({
      title: `Rolling ${days} Days`,
      value: `${hours.toFixed(1)} / ${target ? target.toFixed(1) : '0'}h`,
      progress,
      icon: String(days),
      progressLabel: `${(progress || 0).toFixed(1)}% of required ${days}-day pace`,
      sourceBreakdown,
      averagePaidRate,
      revenue: revenue || 0,
      rollingWindowDays: days
    });
    const cards = [
      {
        title: "Today's Hours",
        // Show today's hours against the daily target
        value:
          stats.todayHours.toFixed(1) +
          ' / ' +
          (stats.dailyTarget ? stats.dailyTarget.toFixed(1) : '0') +
          'h',
        // Remove change label and comparison to yesterday per user request
        icon: 'Day',
        // Revenue for today shown on this card
        revenue: stats.todayRevenue || 0
      },
      {
        title: 'This Week',
        value:
          stats.weekHours.toFixed(1) +
          ' / ' +
          (stats.weekTarget ? stats.weekTarget.toFixed(1) : '0') +
          'h',
        progress: stats.weeklyProgress,
        // Expected progress based on working days in the week
        timeProgress: weeklyTimeProgress,
        icon: 'Week',
        // Progress label expresses hours progress relative to target and time progress relative to the week
        progressLabel:
          (stats.weeklyProgress || 0).toFixed(1) +
          '% of weekly commitment in ' +
          weeklyTimeProgress.toFixed(1) +
          '% of the week',
        // Schedule label indicates whether the user is ahead, behind, or on schedule this week
        scheduleLabel: weekScheduleLabel,
        // Show revenue earned this week on the same card
        revenue: stats.weekRevenue || 0
      },
      createRollingCard(
        30,
        stats.rollingHours,
        stats.rollingTarget,
        stats.rollingProgress,
        {
          you: stats.rollingYouHours,
          codex: stats.rollingCodexHours,
          claude: stats.rollingClaudeHours,
          antigravity: stats.rollingAntigravityHours
        },
        stats.rollingPersonalRate,
        stats.rollingRevenue
      ),
      createRollingCard(
        90,
        stats.rolling90Hours,
        stats.rolling90Target,
        stats.rolling90Progress,
        {
          you: stats.rolling90YouHours,
          codex: stats.rolling90CodexHours,
          claude: stats.rolling90ClaudeHours,
          antigravity: stats.rolling90AntigravityHours
        },
        stats.rolling90PersonalRate,
        stats.rolling90Revenue
      ),
      {
        title: 'Workout Progress',
        value: workoutValue,
        progress: workoutProgressPercent,
        timeProgress: workoutTimeProgress,
        icon: 'Fit',
        progressLabel: workoutProgressLabel,
        scheduleLabel: workoutScheduleLabel,
        metaLabel: workoutMetaLabel
      }
    ]; // Active Projects card removed per user request
    const codexUsageCard = getCodexUsageCard();
    if (codexUsageCard) cards.push(codexUsageCard);
    const statsGrid = document.getElementById('statsGrid');
    statsGrid.innerHTML = '';
    cards.forEach((card) => {
      const div = document.createElement('div');
      div.className = 'stat-card';
      // icon
      const iconDiv = document.createElement('div');
      iconDiv.className = 'stat-icon';
      iconDiv.textContent = card.icon;
      div.appendChild(iconDiv);
      // title
      const titleDiv = document.createElement('div');
      titleDiv.className = 'stat-title';
      titleDiv.textContent = card.title;
      div.appendChild(titleDiv);
      // value
      const valueDiv = document.createElement('div');
      valueDiv.className = 'stat-value';
      valueDiv.textContent = card.value;
      div.appendChild(valueDiv);
      // progress or change
      if (card.progress !== undefined) {
        // Use a multi progress bar if timeProgress is provided, otherwise fallback to a single bar.
        if (card.timeProgress !== undefined) {
          // Create a container for two stacked progress bars: one for expected progress (black) and one for actual hours (blue).
          const barContainer = document.createElement('div');
          barContainer.style.display = 'flex';
          barContainer.style.flexDirection = 'column';
          barContainer.style.gap = '0.2rem';
          // Actual hours worked bar (blue) shown on top
          const hoursBar = document.createElement('div');
          hoursBar.className = 'progress-bar';
          const hoursFill = document.createElement('div');
          hoursFill.className = 'fill';
          hoursFill.style.width = Math.min(100, card.progress).toFixed(1) + '%';
          hoursBar.appendChild(hoursFill);
          barContainer.appendChild(hoursBar);
          // Expected progress bar (black) shown beneath
          const expectedBar = document.createElement('div');
          expectedBar.className = 'progress-bar';
          const expectedFill = document.createElement('div');
          expectedFill.className = 'fill';
          // Override background color to black for expected progress
          expectedFill.style.backgroundColor = '#000000';
          expectedFill.style.width =
            Math.min(100, card.timeProgress).toFixed(1) + '%';
          expectedBar.appendChild(expectedFill);
          barContainer.appendChild(expectedBar);
          div.appendChild(barContainer);
        } else {
          const progressBar = document.createElement('div');
          progressBar.className = 'progress-bar';
          const fill = document.createElement('div');
          fill.className = 'fill';
          fill.style.width = Math.min(100, card.progress).toFixed(1) + '%';
          progressBar.appendChild(fill);
          div.appendChild(progressBar);
        }
        // Label describing work progress relative to target and time progress
        const pLabel = document.createElement('div');
        pLabel.className = 'stat-change';
        pLabel.textContent = card.progressLabel || '';
        pLabel.style.color = '#475569';
        div.appendChild(pLabel);
        // If the card contains a schedule label (ahead/behind/on), add a second line with colour coding
        if (card.scheduleLabel) {
          const sched = document.createElement('div');
          sched.className = 'stat-change';
          sched.textContent = card.scheduleLabel;
          if (card.scheduleTone === 'positive') {
            sched.style.color = '#15803d';
          } else if (card.scheduleTone === 'negative') {
            sched.style.color = '#b91c1c';
          } else if (card.scheduleTone === 'neutral') {
            sched.style.color = '#92400e';
          } else {
            // Colour code the schedule: green for ahead, red for behind, amber for on schedule
            const text = card.scheduleLabel.toLowerCase();
            if (text.includes('ahead')) sched.style.color = '#15803d';
            else if (text.includes('behind')) sched.style.color = '#b91c1c';
            else sched.style.color = '#92400e';
          }
          div.appendChild(sched);
        }
        if (card.metaLabel) {
          const meta = document.createElement('div');
          meta.className = 'stat-change';
          meta.textContent = card.metaLabel;
          meta.style.color = '#475569';
          div.appendChild(meta);
        }
        if (card.sourceBreakdown) {
          const breakdown = document.createElement('div');
          breakdown.className = 'rolling-source-breakdown';
          const heading = document.createElement('small');
          heading.className = 'rolling-source-heading';
          heading.textContent = 'Effective hours by source';
          breakdown.appendChild(heading);
          [
            ['You', card.sourceBreakdown.you],
            ['Codex', card.sourceBreakdown.codex],
            ['Claude', card.sourceBreakdown.claude],
            ['Antigravity', card.sourceBreakdown.antigravity]
          ].forEach(([name, hours]) => {
            const item = document.createElement('span');
            const label = document.createElement('span');
            label.textContent = name;
            const value = document.createElement('strong');
            value.textContent = `${hours.toFixed(1)}h`;
            item.append(label, value);
            breakdown.appendChild(item);
          });
          div.appendChild(breakdown);
        }
      } else {
        // Change or change label for cards without progress
        const changeDiv = document.createElement('div');
        changeDiv.className = 'stat-change';
        if (card.change === null || card.change === undefined) {
          changeDiv.textContent = card.changeLabel || '';
          changeDiv.style.color = '#475569';
        } else {
          const change = card.change;
          const prefix = change >= 0 ? '+' : '';
          changeDiv.textContent =
            prefix + change.toFixed(0) + '% ' + card.changeLabel;
          changeDiv.classList.add(change >= 0 ? 'positive' : 'negative');
        }
        div.appendChild(changeDiv);
      }
      // Append revenue information if provided on the card
      if (card.revenue !== undefined) {
        const revenueDiv = document.createElement('div');
        revenueDiv.className = 'stat-change';
        // Round revenue to the nearest 10 (use decimals = -1) for dashboard display
        revenueDiv.textContent = 'Revenue: ' + formatCurrency(card.revenue, -1);
        revenueDiv.style.color = '#475569';
        div.appendChild(revenueDiv);
      }
      if (card.averagePaidRate !== undefined) {
        const rateDiv = document.createElement('div');
        rateDiv.className = 'stat-change';
        rateDiv.textContent = `Avg. paid rate: ${Number.isFinite(card.averagePaidRate) ? `${formatCurrency(card.averagePaidRate, -1)}/h` : '—'}`;
        rateDiv.title =
          'Value of your hours and AI activity on positive-rate projects, divided by your hours on those projects.';
        rateDiv.style.color = '#475569';
        div.appendChild(rateDiv);
      }
      // Append per-project breakdowns underneath each card. For Today, display today's hours
      // against the recommended daily hours for each project. For Week and Month, display
      // actual versus target hours and colour code based on whether the project is ahead
      // (green) or behind (red) relative to the expected progress so far.
      if (
        card.title === "Today's Hours" ||
        card.title === 'This Week' ||
        card.rollingWindowDays
      ) {
        const list = document.createElement('div');
        list.style.marginTop = '0.5rem';
        perProjectStats.forEach((item) => {
          const row = document.createElement('div');
          row.style.fontSize = '0.75rem';
          const projectDailyPlan =
            dailyPlanByProjectId.get(String(item.project.id)) ||
            getProjectDailyPlan(item.project, item.stats, weekContext);
          const projectTodayHours = projectDailyPlan.todayHours;
          const projectDailyTarget = projectDailyPlan.dailyTarget;
          // For weekly expected to date, compute expected hours based on time progress
          const expectedWeekSoFar =
            item.stats.weeklyTargetConst * (weeklyTimeProgress / 100);
          if (card.title === "Today's Hours") {
            // For daily: show hours worked and daily target, colour green if on or ahead, else red
            row.textContent = `${item.project.name}: ${projectTodayHours.toFixed(1)} / ${projectDailyTarget.toFixed(1)}h`;
            row.style.color =
              projectTodayHours >= projectDailyTarget ? '#15803d' : '#b91c1c';
          } else if (card.title === 'This Week') {
            row.textContent = `${item.project.name}: ${item.stats.weeklyHours.toFixed(1)} / ${item.stats.weeklyTargetConst.toFixed(1)}h`;
            // Colour code: green if actual hours exceed expected progress so far, red otherwise
            const onTrack = item.stats.weeklyHours >= expectedWeekSoFar - 0.01; // small tolerance
            row.style.color = onTrack ? '#15803d' : '#b91c1c';
          } else {
            const rollingPrefix = `rolling${card.rollingWindowDays}`;
            const rollingHours = item.stats[`${rollingPrefix}Hours`];
            const rollingTarget = item.stats[`${rollingPrefix}TargetConst`];
            row.textContent = `${item.project.name}: ${rollingHours.toFixed(1)} / ${rollingTarget.toFixed(1)}h`;
            const onTrack = rollingHours >= rollingTarget - 0.01;
            row.style.color = onTrack ? '#15803d' : '#b91c1c';
            const sourceBreakdown = document.createElement('span');
            sourceBreakdown.className = 'rolling-project-sources';
            const sourceHours =
              item.stats[`${rollingPrefix}YouHours`] +
              item.stats[`${rollingPrefix}CodexHours`] +
              item.stats[`${rollingPrefix}ClaudeHours`] +
              item.stats[`${rollingPrefix}AntigravityHours`];
            const sourcePercent = (hours) =>
              sourceHours > 0 ? Math.round((hours / sourceHours) * 100) : 0;
            sourceBreakdown.textContent = `You: ${sourcePercent(item.stats[`${rollingPrefix}YouHours`])}% · Codex: ${sourcePercent(item.stats[`${rollingPrefix}CodexHours`])}% · Claude: ${sourcePercent(item.stats[`${rollingPrefix}ClaudeHours`])}% · Antigravity: ${sourcePercent(item.stats[`${rollingPrefix}AntigravityHours`])}%`;
            sourceBreakdown.title = `Share of this project’s rolling ${card.rollingWindowDays}-day hours.`;
            row.appendChild(sourceBreakdown);
          }
          list.appendChild(row);
        });
        div.appendChild(list);
      }
      statsGrid.appendChild(div);
    });
    // Project status overview and detailed breakdown
    updateAppHealthPanel();
    renderProjectOverview();
    renderDetailedBreakdown();
    // Render daily hours heatmap and update burndown chart
    renderHeatmap();
    updateBurndownSelect();
    // Previously there was a separate Recommendations card here. It has been removed in favor of integrating suggestions directly into other sections.
    renderTodayCommandPanel();

    // Prepare data for weekly and monthly scatter charts
    const weeklyDatasets = [];
    const monthlyDatasets = [];
    // Track the maximum expected/actual values to draw an ideal x=y line
    let maxWeeklyVal = 0;
    let maxMonthlyVal = 0;
    activeProjects.forEach((project) => {
      const statsP = computeProjectStats(project);
      const color = project.color || '#3b82f6';
      weeklyDatasets.push({
        label: project.name,
        data: [{ x: statsP.weeklyExpected, y: statsP.weeklyHours }],
        // Use project color for point appearance
        pointBackgroundColor: color,
        pointBorderColor: color,
        backgroundColor: color,
        borderColor: color,
        pointRadius: 5,
        pointHoverRadius: 7,
        showLine: false
      });
      monthlyDatasets.push({
        label: project.name,
        data: [{ x: statsP.monthlyExpected, y: statsP.monthlyHours }],
        // Use project color for point appearance
        pointBackgroundColor: color,
        pointBorderColor: color,
        backgroundColor: color,
        borderColor: color,
        pointRadius: 5,
        pointHoverRadius: 7,
        showLine: false
      });
      // Update max values for diagonal line
      maxWeeklyVal = Math.max(
        maxWeeklyVal,
        statsP.weeklyExpected,
        statsP.weeklyHours
      );
      maxMonthlyVal = Math.max(
        maxMonthlyVal,
        statsP.monthlyExpected,
        statsP.monthlyHours
      );
    });
    // Add diagonal x=y guide line datasets to both charts
    if (weeklyDatasets.length > 0) {
      weeklyDatasets.unshift({
        label: 'Ideal (x=y)',
        data: [
          { x: 0, y: 0 },
          { x: maxWeeklyVal, y: maxWeeklyVal }
        ],
        borderColor: '#94a3b8',
        borderDash: [5, 5],
        showLine: true,
        fill: false,
        pointRadius: 0
      });
    }
    if (monthlyDatasets.length > 0) {
      monthlyDatasets.unshift({
        label: 'Ideal (x=y)',
        data: [
          { x: 0, y: 0 },
          { x: maxMonthlyVal, y: maxMonthlyVal }
        ],
        borderColor: '#94a3b8',
        borderDash: [5, 5],
        showLine: true,
        fill: false,
        pointRadius: 0
      });
    }
    // Weekly scatter chart
    const weeklyCanvas = document.getElementById('weeklyScatter');
    if (weeklyCanvas && typeof Chart !== 'undefined') {
      if (!weeklyScatterChart) {
        const ctx = weeklyCanvas.getContext('2d');
        weeklyScatterChart = createChartIfAvailable(ctx, {
          type: 'scatter',
          data: { datasets: weeklyDatasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: {
                display: true,
                position: 'bottom',
                labels: { boxWidth: 12 }
              },
              tooltip: {
                callbacks: {
                  label: function (context) {
                    const label = context.dataset.label || '';
                    const xVal = context.parsed.x;
                    const yVal = context.parsed.y;
                    return (
                      label +
                      ': Expected ' +
                      xVal.toFixed(1) +
                      'h, Actual ' +
                      yVal.toFixed(1) +
                      'h'
                    );
                  }
                }
              },
              title: { display: false }
            },
            scales: {
              x: {
                title: { display: true, text: 'Expected Hours' },
                beginAtZero: true
              },
              y: {
                title: { display: true, text: 'Actual Hours' },
                beginAtZero: true
              }
            }
          }
        });
      } else {
        weeklyScatterChart.data.datasets = weeklyDatasets;
        weeklyScatterChart.update('none');
      }
    }
    // Monthly scatter chart
    const monthlyCanvas = document.getElementById('monthlyScatter');
    if (monthlyCanvas && typeof Chart !== 'undefined') {
      if (!monthlyScatterChart) {
        const ctx2 = monthlyCanvas.getContext('2d');
        monthlyScatterChart = createChartIfAvailable(ctx2, {
          type: 'scatter',
          data: { datasets: monthlyDatasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: {
                display: true,
                position: 'bottom',
                labels: { boxWidth: 12 }
              },
              tooltip: {
                callbacks: {
                  label: function (context) {
                    const label = context.dataset.label || '';
                    const xVal = context.parsed.x;
                    const yVal = context.parsed.y;
                    return (
                      label +
                      ': Expected ' +
                      xVal.toFixed(1) +
                      'h, Actual ' +
                      yVal.toFixed(1) +
                      'h'
                    );
                  }
                }
              },
              title: { display: false }
            },
            scales: {
              x: {
                title: { display: true, text: 'Expected Hours' },
                beginAtZero: true
              },
              y: {
                title: { display: true, text: 'Actual Hours' },
                beginAtZero: true
              }
            }
          }
        });
      } else {
        monthlyScatterChart.data.datasets = monthlyDatasets;
        monthlyScatterChart.update('none');
      }
    }
  }

  // Render project overview list
  function renderProjectOverview() {
    const container = document.getElementById('projectOverview');
    container.innerHTML = '';
    const activeProjects = data.projects.filter((project) =>
      isProjectActive(project)
    );
    if (activeProjects.length === 0) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'project-list';
    const header = document.createElement('div');
    header.className = 'project-list-header';
    header.textContent = 'Project Status Overview';
    wrapper.appendChild(header);
    activeProjects.forEach((project) => {
      const stats = computeProjectStats(project);
      const item = document.createElement('div');
      item.className = 'project-item';
      // info section
      const info = document.createElement('div');
      info.className = 'project-info';
      const dot = document.createElement('div');
      dot.className = 'dot';
      dot.style.backgroundColor = project.color || '#3b82f6';
      info.appendChild(dot);
      const nameDiv = document.createElement('div');
      nameDiv.style.fontWeight = '600';
      nameDiv.style.fontSize = '0.9rem';
      nameDiv.textContent = project.name;
      // Add a star marker for the project that most needs attention right now.
      if (project.id === currentRecommendedMonthlyId) {
        const starM = document.createElement('span');
        starM.textContent = '*';
        starM.style.color = '#f97316';
        starM.style.marginLeft = '0.25rem';
        starM.title = 'Recommended pace project';
        nameDiv.appendChild(starM);
      }
      info.appendChild(nameDiv);
      const hoursDiv = document.createElement('div');
      hoursDiv.style.fontSize = '0.8rem';
      hoursDiv.style.color = '#64748b';
      hoursDiv.textContent =
        stats.totalHours.toFixed(1) +
        (isWeeklyPaceProject(project)
          ? `h total | ${stats.weeklyHours.toFixed(1)} / ${stats.weeklyTargetConst.toFixed(1)}h this week`
          : `h / ${project.budgetHours.toFixed(1)}h | ${stats.requiredDailyPace.toFixed(1)}h/day pace`);
      info.appendChild(hoursDiv);
      item.appendChild(info);
      // progress bar container showing expected progress (black) and hours worked (blue) as two stacked bars
      const progressContainer = document.createElement('div');
      progressContainer.style.flex = '1';
      progressContainer.style.margin = '0 1rem';
      progressContainer.style.display = 'flex';
      progressContainer.style.flexDirection = 'column';
      progressContainer.style.gap = '0.2rem';
      // Calculate expected progress through the project (days passed / total days)
      const totalProjectDaysProg = stats.daysPassed + stats.daysLeft;
      const timeProg =
        totalProjectDaysProg > 0 && Number.isFinite(totalProjectDaysProg)
          ? (stats.daysPassed / totalProjectDaysProg) * 100
          : stats.weeklyTargetConst > 0
            ? (stats.weeklyHours / stats.weeklyTargetConst) * 100
            : 0;
      const usedProg = stats.usedPct;
      // Hours worked progress bar (blue) shown on top
      const hoursBar = document.createElement('div');
      hoursBar.className = 'progress-bar';
      const hoursFill = document.createElement('div');
      hoursFill.className = 'fill';
      hoursFill.style.width = Math.min(100, usedProg).toFixed(1) + '%';
      hoursBar.appendChild(hoursFill);
      progressContainer.appendChild(hoursBar);
      // Expected progress bar (black) shown beneath
      const expectedBar = document.createElement('div');
      expectedBar.className = 'progress-bar';
      const expectedFill = document.createElement('div');
      expectedFill.className = 'fill';
      expectedFill.style.backgroundColor = '#000000';
      expectedFill.style.width = Math.min(100, timeProg).toFixed(1) + '%';
      expectedBar.appendChild(expectedFill);
      progressContainer.appendChild(expectedBar);
      // Determine schedule status for this project by comparing used percent to time progress
      const scheduleDiffProj = usedProg - timeProg;
      let scheduleTextProj;
      if (scheduleDiffProj > 5) scheduleTextProj = 'Ahead of schedule';
      else if (scheduleDiffProj < -5) scheduleTextProj = 'Behind schedule';
      else scheduleTextProj = 'On schedule';
      // Create a small label below the bars to indicate schedule status
      const schedDivProj = document.createElement('div');
      schedDivProj.style.fontSize = '0.7rem';
      schedDivProj.style.marginTop = '0.25rem';
      // Colour code: green ahead, red behind, amber for on schedule
      if (scheduleDiffProj > 5) schedDivProj.style.color = '#15803d';
      else if (scheduleDiffProj < -5) schedDivProj.style.color = '#b91c1c';
      else schedDivProj.style.color = '#92400e';
      schedDivProj.textContent = scheduleTextProj;
      progressContainer.appendChild(schedDivProj);
      item.appendChild(progressContainer);
      // Add schedule text comment after bars
      // Note: status badge with descriptive text and tooltip will still be appended below
      // status badge with descriptive text and tooltip
      const status = document.createElement('span');
      status.className = 'status-badge ' + (stats.statusColor || 'green');
      // Determine human-friendly label
      let statusLabel;
      if (stats.status === 'over-budget') statusLabel = 'Over Budget';
      else if (stats.status === 'behind-schedule')
        statusLabel = 'Behind Schedule';
      else if (stats.status === 'tight') statusLabel = 'Tight';
      else statusLabel = 'On Track';
      status.textContent = statusLabel;
      // Tooltip explaining the reason
      if (stats.reason) {
        status.title = stats.reason;
      }
      item.appendChild(status);
      wrapper.appendChild(item);
    });
    container.appendChild(wrapper);
  }

  // Render detailed project breakdown table
  function renderDetailedBreakdown() {
    const container = document.getElementById('detailedBreakdown');
    container.innerHTML = '';
    const activeProjects = data.projects.filter((project) =>
      isProjectActive(project)
    );
    if (activeProjects.length === 0) return;
    const card = document.createElement('div');
    card.className = 'card';
    const heading = document.createElement('h3');
    heading.textContent = 'Detailed Project Breakdown';
    heading.style.margin = '0 0 0.5rem 0';
    heading.style.fontSize = '1.1rem';
    heading.style.fontWeight = '600';
    card.appendChild(heading);
    const table = document.createElement('table');
    // Add responsive-table class for mobile-friendly styling
    table.classList.add('responsive-table');
    const thead = document.createElement('thead');
    thead.innerHTML =
      '<tr><th>Project</th><th>Client</th><th>Hours</th><th>Budget</th><th>Status</th><th>Daily Pace</th><th>This Week</th><th>Last Week</th><th>30-Day Pace</th><th>Revenue</th></tr>';
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    activeProjects.forEach((project) => {
      const stats = computeProjectStats(project);
      const isRecommendedMonthly = project.id === currentRecommendedMonthlyId;
      const tr = document.createElement('tr');
      // Determine human-friendly label and color for status
      let statusLabel;
      if (stats.status === 'over-budget') statusLabel = 'Over Budget';
      else if (stats.status === 'behind-schedule')
        statusLabel = 'Behind Schedule';
      else if (stats.status === 'tight') statusLabel = 'Tight';
      else statusLabel = 'On Track';
      const projectName = escapeHtml(project.name);
      const projectClient = escapeHtml(project.client || '-');
      const statusColor = safeStatusColor(stats.statusColor);
      const statusTitle = stats.reason
        ? ` title="${escapeHtml(stats.reason)}"`
        : '';
      tr.innerHTML = `
              <td data-label="Project">${projectName}</td>
              <td data-label="Client">${projectClient}</td>
              <td data-label="Hours">${stats.totalHours.toFixed(1)}h</td>
              <td data-label="Budget">${isWeeklyPaceProject(project) ? `${getProjectWeeklyExpectedHours(project).toFixed(1)}h/week` : `${project.budgetHours.toFixed(1)}h`}</td>
              <td data-label="Status"><span class="status-badge ${statusColor}"${statusTitle}>${statusLabel}</span></td>
              <td data-label="Daily Pace">${stats.requiredDailyPace.toFixed(1)}h/workday</td>
              <td data-label="This Week">${stats.weeklyHours.toFixed(1)} / ${stats.weeklyCommitmentHours.toFixed(1)}h (commitment)</td>
              <td data-label="Last Week">${stats.lastWeekHours.toFixed(1)}h</td>
              <td data-label="30-Day Pace">${stats.rolling30Hours.toFixed(1)} / ${stats.rolling30TargetConst.toFixed(1)}h${isRecommendedMonthly ? ' (Recommended)' : ''} (pace)</td>
              <td data-label="Revenue">${formatCurrency(stats.revenue)}</td>
            `;
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    // Wrap table in a scroll container to improve mobile usability
    const wrapper = document.createElement('div');
    wrapper.style.overflowX = 'auto';
    wrapper.appendChild(table);
    card.appendChild(wrapper);
    container.appendChild(card);
  }

  // Render a heatmap of hours per day for the current month. Each cell's color intensity
  // corresponds to the number of hours worked on that day. Darker colors represent more
  // hours. The heatmap table is created dynamically within the #heatmap div.
  function renderHeatmap() {
    const heatmapDiv = document.getElementById('heatmap');
    if (!heatmapDiv) return;
    heatmapDiv.innerHTML = '';
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const firstDay = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    // Accumulate hours for each day of this month
    const dailyHours = {};
    data.entries.forEach((entry) => {
      if (!entry.duration) return;
      if (entry.isRunning) return;
      const dt = new Date(entry.startTime);
      if (dt.getFullYear() === year && dt.getMonth() === month) {
        const day = dt.getDate();
        dailyHours[day] = (dailyHours[day] || 0) + entry.duration / 3600;
      }
    });
    // Determine the maximum hours to scale colors
    let maxHours = 0;
    Object.values(dailyHours).forEach((val) => {
      if (val > maxHours) maxHours = val;
    });
    // Define function to interpolate between two colors based on a factor (0 to 1)
    function interpolateColor(color1, color2, factor) {
      const c1 = parseInt(color1.slice(1), 16);
      const c2 = parseInt(color2.slice(1), 16);
      const r1 = (c1 >> 16) & 0xff;
      const g1 = (c1 >> 8) & 0xff;
      const b1 = c1 & 0xff;
      const r2 = (c2 >> 16) & 0xff;
      const g2 = (c2 >> 8) & 0xff;
      const b2 = c2 & 0xff;
      const r = Math.round(r1 + (r2 - r1) * factor);
      const g = Math.round(g1 + (g2 - g1) * factor);
      const b = Math.round(b1 + (b2 - b1) * factor);
      const hex = (r << 16) | (g << 8) | b;
      return '#' + hex.toString(16).padStart(6, '0');
    }
    // Colors for low and high values
    const lowColor = '#e0e7ff';
    const highColor = '#1e40af';
    // Create table element
    const table = document.createElement('table');
    table.style.borderCollapse = 'collapse';
    table.style.width = '100%';
    const headerRow = document.createElement('tr');
    const daysOfWeek = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    daysOfWeek.forEach((dow) => {
      const th = document.createElement('th');
      th.textContent = dow;
      th.style.fontSize = '0.8rem';
      th.style.padding = '0.25rem';
      headerRow.appendChild(th);
    });
    table.appendChild(headerRow);
    // Determine how many blank cells before the first day (Monday=0) adjusting for Sunday=6
    // In this implementation, Monday is first column; getDay() returns 0 for Sunday so convert
    let startWeekday = firstDay.getDay();
    startWeekday = (startWeekday + 6) % 7; // convert so Monday=0, Sunday=6
    let currentDay = 1;
    // Build rows until all days placed
    while (currentDay <= daysInMonth) {
      const row = document.createElement('tr');
      for (let i = 0; i < 7; i++) {
        const cell = document.createElement('td');
        cell.style.width = '14.28%';
        cell.style.height = '2rem';
        cell.style.border = '1px solid #f1f5f9';
        cell.style.textAlign = 'center';
        cell.style.fontSize = '0.75rem';
        if (
          (currentDay === 1 && i < startWeekday) ||
          currentDay > daysInMonth
        ) {
          // empty cell
          cell.textContent = '';
          cell.style.backgroundColor = '#f8fafc';
        } else {
          const hours = dailyHours[currentDay] || 0;
          // compute color intensity
          let color;
          if (hours <= 0 || maxHours === 0) {
            color = '#f8fafc';
          } else {
            const factor = Math.min(hours / maxHours, 1);
            color = interpolateColor(lowColor, highColor, factor);
          }
          cell.style.backgroundColor = color;
          cell.textContent = currentDay;
          if (hours > 0) {
            const hoursSpan = document.createElement('div');
            hoursSpan.textContent = hours.toFixed(1) + 'h';
            hoursSpan.style.fontSize = '0.6rem';
            hoursSpan.style.color = '#0f172a';
            cell.appendChild(hoursSpan);
          }
          currentDay++;
        }
        row.appendChild(cell);
      }
      table.appendChild(row);
    }
    heatmapDiv.appendChild(table);
  }

  // Populate the burndown project selector and render the initial burndown chart
  function updateBurndownSelect() {
    const select = document.getElementById('burndownProjectSelect');
    if (!select) return;
    // Prevent multiple event listeners by cloning without listeners
    const newSelect = select.cloneNode(false);
    select.parentNode.replaceChild(newSelect, select);
    data.projects.forEach((project) => {
      const opt = document.createElement('option');
      opt.value = project.id;
      opt.textContent = project.name;
      newSelect.appendChild(opt);
    });
    newSelect.addEventListener('change', (e) => {
      renderBurndownChart(e.target.value);
    });
    // Render initial chart for first project (if any)
    if (data.projects.length > 0) {
      const firstId = data.projects[0].id;
      newSelect.value = firstId;
      renderBurndownChart(firstId);
    }
  }

  // Render the burndown chart for a given project ID. This charts cumulative hours worked
  // against the expected cumulative hours (linear budget burn) from project start to deadline.
  function renderBurndownChart(projectId) {
    const canvas = document.getElementById('burndownChart');
    if (!canvas || typeof Chart === 'undefined') return;
    const ctx = canvas.getContext('2d');
    // Destroy existing chart if present
    if (window.burndownChart) {
      try {
        window.burndownChart.destroy();
      } catch (err) {}
    }
    const project = data.projects.find(
      (p) => String(p.id) === String(projectId)
    );
    if (!project) return;
    const startDay = getProjectStartDate(project);
    const deadlineEndExclusive = getProjectDeadlineEndExclusive(project);
    if (!deadlineEndExclusive) return;
    const now = new Date();
    const todayEndExclusive = addLocalDays(
      new Date(now.getFullYear(), now.getMonth(), now.getDate()),
      1
    );
    const totalProjectDays = Math.max(
      1,
      diffCalendarDays(startDay, deadlineEndExclusive)
    );
    const totalDaysShown = diffCalendarDays(startDay, todayEndExclusive);
    if (totalDaysShown <= 0) return;

    const pad2 = (value) => String(value).padStart(2, '0');
    const labels = [];
    const actual = [];
    const expected = [];

    const dailyHoursMap = {};
    data.entries.forEach((entry) => {
      if (entry.isRunning || !entry.duration) return;
      if (entry.projectId !== project.id) return;
      const start = new Date(entry.startTime);
      const dayKey = formatLocalDateString(start);
      dailyHoursMap[dayKey] =
        (dailyHoursMap[dayKey] || 0) + entry.duration / 3600;
    });

    let cumulativeHours = 0;
    for (let i = 0; i < totalDaysShown; i++) {
      const day = addLocalDays(startDay, i);
      const dayKey = formatLocalDateString(day);
      cumulativeHours += dailyHoursMap[dayKey] || 0;
      labels.push(`${pad2(day.getMonth() + 1)}-${pad2(day.getDate())}`);
      actual.push(cumulativeHours);
      const ratio =
        totalProjectDays > 0 ? Math.min((i + 1) / totalProjectDays, 1) : 0;
      expected.push(project.budgetHours * ratio);
    }
    // Create chart
    window.burndownChart = createChartIfAvailable(ctx, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: 'Expected',
            data: expected,
            borderColor: '#64748b',
            backgroundColor: '#64748b',
            borderWidth: 2,
            fill: false
          },
          {
            label: 'Actual',
            data: actual,
            borderColor: project.color || '#3b82f6',
            backgroundColor: project.color || '#3b82f6',
            borderWidth: 2,
            fill: false
          }
        ]
      },
      options: {
        responsive: true,
        elements: { point: { radius: 0, hitRadius: 6, hoverRadius: 3 } },
        plugins: {
          legend: {
            display: true,
            position: 'bottom'
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            title: {
              display: true,
              text: 'Hours'
            }
          },
          x: {
            ticks: { sampleSize: 30, maxTicksLimit: 12, maxRotation: 45 },
            title: {
              display: true,
              text: 'Date'
            }
          }
        }
      }
    });
  }

  // Projects page rendering
  function updateProjectsPage() {
    if (activeSectionId !== 'projects') return;
    renderProjectsPageList();
  }

  function isProjectArchived(project) {
    return !!(project && (project.archived || project.isActive === false));
  }

  function getActiveProjects() {
    return data.projects.filter((project) => !isProjectArchived(project));
  }

  function getProjectScheduleType(project) {
    return isWeeklyPaceProject(project) ? 'weekly' : 'deadline';
  }

  function getProjectDialogFields(project) {
    const scheduleType = getProjectScheduleType(project);
    const rounding = Number.isFinite(Number(project.roundingMinutes))
      ? String(project.roundingMinutes)
      : '0';
    const roundingOptions = [
      { value: '0', label: 'None' },
      { value: '5', label: '5 minutes' },
      { value: '10', label: '10 minutes' },
      { value: '15', label: '15 minutes' }
    ];
    if (!roundingOptions.some((option) => option.value === rounding)) {
      roundingOptions.push({ value: rounding, label: `${rounding} minutes` });
    }
    return [
      {
        name: 'name',
        label: 'Project Name',
        value: project.name || '',
        required: true
      },
      {
        name: 'client',
        label: 'Client',
        value: project.client || ''
      },
      {
        name: 'scheduleType',
        label: 'Project Type',
        type: 'select',
        value: scheduleType,
        options: [
          { value: 'deadline', label: 'Deadline budget' },
          { value: 'weekly', label: 'Weekly pace, no deadline' }
        ]
      },
      {
        name: 'budgetHours',
        label: 'Budget Hours',
        type: 'number',
        min: 0,
        step: 0.1,
        value: project.budgetHours || 0,
        visibleWhen: (controls) =>
          controls.scheduleType && controls.scheduleType.value === 'deadline'
      },
      {
        name: 'weeklyExpectedHours',
        label: 'Expected Hours / Week',
        type: 'number',
        min: 0,
        step: 0.1,
        value: getProjectWeeklyExpectedHours(project) || 0,
        visibleWhen: (controls) =>
          controls.scheduleType && controls.scheduleType.value === 'weekly'
      },
      {
        name: 'hourlyRate',
        label: 'Hourly Rate',
        type: 'number',
        min: 0,
        step: 0.01,
        value: project.hourlyRate || 0,
        required: true
      },
      {
        name: 'startDate',
        label: 'Start Date',
        type: 'date',
        value:
          project.startDate ||
          formatLocalDateString(getProjectStartDate(project))
      },
      {
        name: 'deadline',
        label: 'Deadline',
        type: 'date',
        value: project.deadline || '',
        visibleWhen: (controls) =>
          controls.scheduleType && controls.scheduleType.value === 'deadline'
      },
      {
        name: 'roundingMinutes',
        label: 'Rounding',
        type: 'select',
        value: rounding,
        options: roundingOptions
      }
    ];
  }

  function applyProjectDialogValues(project, values) {
    const name = String(values.name || '').trim();
    const scheduleType =
      values.scheduleType === 'weekly' ? 'weekly' : 'deadline';
    const budgetHours = Number(values.budgetHours);
    const weeklyExpectedHours = Number(values.weeklyExpectedHours);
    const hourlyRate = Number(values.hourlyRate);
    const startDate = String(values.startDate || '').trim();
    const deadline = String(values.deadline || '').trim();
    const roundingMinutes = Number.parseInt(values.roundingMinutes, 10);
    if (!name) {
      showToast('Project name is required.');
      return false;
    }
    if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
      showToast('Enter a valid hourly rate.');
      return false;
    }
    if (startDate && !parseLocalDateString(startDate)) {
      showToast('Enter a valid start date.');
      return false;
    }
    if (scheduleType === 'deadline') {
      if (!Number.isFinite(budgetHours) || budgetHours < 0) {
        showToast('Enter valid budget hours.');
        return false;
      }
      if (!deadline || !parseLocalDateString(deadline)) {
        showToast('Enter a valid deadline.');
        return false;
      }
    }
    if (
      scheduleType === 'weekly' &&
      (!Number.isFinite(weeklyExpectedHours) || weeklyExpectedHours < 0)
    ) {
      showToast('Enter valid expected weekly hours.');
      return false;
    }
    project.name = name;
    project.client = String(values.client || '').trim() || null;
    project.scheduleType = scheduleType;
    project.budgetHours =
      scheduleType === 'deadline' ? Math.max(0, budgetHours) : 0;
    project.weeklyExpectedHours =
      scheduleType === 'weekly' ? Math.max(0, weeklyExpectedHours) : 0;
    project.hourlyRate = hourlyRate;
    project.startDate = startDate || formatLocalDateString(new Date());
    project.deadline = scheduleType === 'deadline' ? deadline : '';
    project.roundingMinutes = Number.isFinite(roundingMinutes)
      ? roundingMinutes
      : 0;
    return true;
  }

  function renderProjectsPageList() {
    const container = document.getElementById('projectsPageList');
    container.innerHTML = '';
    if (data.projects.length === 0) {
      const p = document.createElement('p');
      p.textContent = 'No projects yet.';
      container.appendChild(p);
      return;
    }
    const projectsToRender = data.projects.filter(
      (project) => showArchivedProjects || !isProjectArchived(project)
    );
    if (projectsToRender.length === 0) {
      const p = document.createElement('p');
      p.textContent =
        'No active projects. Show archived projects to review older work.';
      container.appendChild(p);
      return;
    }
    projectsToRender.forEach((project) => {
      const stats = computeProjectStats(project);
      // Determine if this project is the recommended one for this week or month
      const isRecommendedMonthly = project.id === currentRecommendedMonthlyId;
      // Determine a human-friendly status label and color
      let statusLabel;
      if (stats.status === 'over-budget') statusLabel = 'Over Budget';
      else if (stats.status === 'behind-schedule')
        statusLabel = 'Behind Schedule';
      else if (stats.status === 'tight') statusLabel = 'Tight';
      else statusLabel = 'On Track';
      const isWeeklyProject = isWeeklyPaceProject(project);
      const expectedProgressPct =
        stats.daysPassed + stats.daysLeft > 0 && Number.isFinite(stats.daysLeft)
          ? (stats.daysPassed / (stats.daysPassed + stats.daysLeft)) * 100
          : stats.weeklyTargetConst > 0
            ? Math.min(100, (stats.weeklyHours / stats.weeklyTargetConst) * 100)
            : 0;
      const projectIdAttr = escapeHtml(project.id);
      const projectName = escapeHtml(project.name);
      const projectClient = escapeHtml(project.client || '-');
      const statusColor = isProjectArchived(project)
        ? 'amber'
        : safeStatusColor(stats.statusColor);
      const statusTitle = stats.reason
        ? ` title="${escapeHtml(stats.reason)}"`
        : '';
      const budgetLine = isWeeklyProject
        ? `<p style="margin:0 0 0.25rem 0;"><strong>Expected:</strong> ${getProjectWeeklyExpectedHours(project).toFixed(1)}h/week @ ${formatCurrency(project.hourlyRate)}</p>`
        : `<p style="margin:0 0 0.25rem 0;"><strong>Budget:</strong> ${project.budgetHours.toFixed(1)}h @ ${formatCurrency(project.hourlyRate)}</p>`;
      const deadlineLine = isWeeklyProject
        ? '<p style="margin:0.25rem 0;"><strong>Deadline:</strong> None</p>'
        : `<p style="margin:0.25rem 0;"><strong>Deadline:</strong> ${formatDate(project.deadline)}</p>`;
      const paceLine = `<p style="margin:0.25rem 0;"><strong>Required pace:</strong> ${stats.requiredDailyPace.toFixed(1)}h/workday</p>`;
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `
              <h3 style="margin:0 0 0.5rem 0; font-size:1.1rem; font-weight:600;">${projectName}</h3>
              <p style="margin:0 0 0.25rem 0;"><strong>Client:</strong> ${projectClient}</p>
              ${budgetLine}
              ${paceLine}
              <div style="margin:0.5rem 0;">
                <!-- Dual progress bars showing actual hours vs expected timeline progress -->
                <div style="display:flex; flex-direction:column; gap:0.2rem; margin-bottom:0.25rem;">
                  <!-- Actual hours consumed (blue) -->
                  <div class="progress-bar"><div class="fill" style="width:${Math.min(100, stats.usedPct).toFixed(1)}%;"></div></div>
                  <!-- Expected progress based on time elapsed relative to deadline (black) -->
                  <div class="progress-bar"><div class="fill" style="width:${expectedProgressPct.toFixed(1)}%; background-color:#000000;"></div></div>
                </div>
                <small>${stats.totalHours.toFixed(1)}h logged${isWeeklyProject ? ` &bullet; ${stats.weeklyHours.toFixed(1)}h this week` : ` (${stats.usedPct.toFixed(1)}%) &bullet; Expected ${expectedProgressPct.toFixed(1)}%`}</small>
              </div>
              <div style="margin:0.5rem 0;">
                <div class="progress-bar" style="margin-bottom:0.25rem;"><div class="fill" style="width:${stats.weeklyTargetConst ? (stats.weeklyHours / stats.weeklyTargetConst) * 100 : 0}%"></div></div>
                <small>This week: ${stats.weeklyHours.toFixed(1)} / ${stats.weeklyCommitmentHours.toFixed(1)}h (commitment)</small>
              </div>
              <div style="margin:0.5rem 0;">
                <div class="progress-bar" style="margin-bottom:0.25rem;"><div class="fill" style="width:${stats.rolling30TargetConst ? (stats.rolling30Hours / stats.rolling30TargetConst) * 100 : 0}%"></div></div>
                <small>30-day pace: ${stats.rolling30Hours.toFixed(1)} / ${stats.rolling30TargetConst.toFixed(1)}h${isRecommendedMonthly ? ' (Recommended)' : ''}</small>
              </div>
              <p style="margin:0.25rem 0;"><strong>Start Date:</strong> ${formatDate(project.startDate || project.createdAt)}</p>
              ${deadlineLine}
              <p style="margin:0.25rem 0;"><strong>Status:</strong> <span class="status-badge ${statusColor}"${statusTitle}>${isProjectArchived(project) ? 'Archived' : statusLabel}</span></p>
              <div style="display:flex; gap:0.5rem; margin-top:0.5rem;">
                <button class="btn secondary edit-btn" data-id="${projectIdAttr}">Edit</button>
                <button class="btn secondary archive-btn" data-id="${projectIdAttr}">${isProjectArchived(project) ? 'Restore' : 'Archive'}</button>
                <button class="btn danger delete-btn" data-id="${projectIdAttr}">Delete</button>
              </div>
            `;
      // Edit button handler
      const editBtn = card.querySelector('.edit-btn');
      editBtn.addEventListener('click', async () => {
        const values = await openFormDialog({
          title: 'Edit Project',
          fields: getProjectDialogFields(project),
          submitLabel: 'Save Project'
        });
        if (!values) return;
        const snapshot = cloneData();
        if (!applyProjectDialogValues(project, values)) return;
        saveData();
        refreshAllViews();
        offerUndo('Project updated.', snapshot);
      });
      const archiveBtn = card.querySelector('.archive-btn');
      archiveBtn.addEventListener('click', () => {
        const snapshot = cloneData();
        const archived = !isProjectArchived(project);
        project.archived = archived;
        project.isActive = !archived;
        saveData();
        refreshAllViews();
        offerUndo(
          archived ? 'Project archived.' : 'Project restored.',
          snapshot
        );
      });
      // Delete button handler
      const deleteBtn = card.querySelector('.delete-btn');
      deleteBtn.addEventListener('click', async () => {
        const ok = await requestConfirm({
          title: 'Delete Project',
          message: 'Delete this project and all of its entries?',
          confirmLabel: 'Delete',
          danger: true
        });
        if (!ok) return;
        const snapshot = cloneData();
        data.projects = data.projects.filter((p) => p.id !== project.id);
        data.entries = data.entries.filter((e) => e.projectId !== project.id);
        saveData();
        refreshAllViews();
        offerUndo('Project deleted.', snapshot);
      });
      container.appendChild(card);
    });
  }

  // Create new project
  function updateProjectFormScheduleFields() {
    const typeInput = document.getElementById('projectScheduleTypePro');
    const budgetInput = document.getElementById('projectBudgetPro');
    const weeklyInput = document.getElementById('projectWeeklyHoursPro');
    const deadlineInput = document.getElementById('projectDeadlinePro');
    const isWeekly = typeInput && typeInput.value === 'weekly';
    if (budgetInput) {
      budgetInput.required = !isWeekly;
      budgetInput.style.display = isWeekly ? 'none' : '';
      const budgetLabel = document.querySelector(
        'label[for="projectBudgetPro"]'
      );
      if (budgetLabel) budgetLabel.style.display = isWeekly ? 'none' : '';
    }
    if (weeklyInput) {
      weeklyInput.required = !!isWeekly;
      weeklyInput.style.display = isWeekly ? '' : 'none';
      const weeklyLabel = document.querySelector(
        'label[for="projectWeeklyHoursPro"]'
      );
      if (weeklyLabel) weeklyLabel.style.display = isWeekly ? '' : 'none';
    }
    if (deadlineInput) {
      deadlineInput.required = !isWeekly;
      deadlineInput.style.display = isWeekly ? 'none' : '';
      const deadlineLabel = document.querySelector(
        'label[for="projectDeadlinePro"]'
      );
      if (deadlineLabel) deadlineLabel.style.display = isWeekly ? 'none' : '';
    }
  }
  const projectScheduleTypeInput = document.getElementById(
    'projectScheduleTypePro'
  );
  if (projectScheduleTypeInput) {
    projectScheduleTypeInput.addEventListener(
      'change',
      updateProjectFormScheduleFields
    );
    updateProjectFormScheduleFields();
  }
  const showArchivedProjectsToggle = document.getElementById(
    'showArchivedProjectsToggle'
  );
  if (showArchivedProjectsToggle) {
    showArchivedProjectsToggle.checked = showArchivedProjects;
    showArchivedProjectsToggle.addEventListener('change', () => {
      showArchivedProjects = showArchivedProjectsToggle.checked;
      updateProjectsPage();
    });
  }
  document.getElementById('projectFormPro').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('projectNamePro').value.trim();
    const client = document.getElementById('projectClientPro').value.trim();
    const scheduleType =
      document.getElementById('projectScheduleTypePro')?.value === 'weekly'
        ? 'weekly'
        : 'deadline';
    const budgetInputValue = document.getElementById('projectBudgetPro').value;
    const budget = parseFloat(budgetInputValue);
    const weeklyExpectedHours = parseFloat(
      document.getElementById('projectWeeklyHoursPro')?.value || ''
    );
    const rate = parseFloat(document.getElementById('projectRatePro').value);
    const startDateInput = document.getElementById('projectStartDatePro').value;
    const deadline = document.getElementById('projectDeadlinePro').value;
    if (!name) return;
    if (scheduleType === 'deadline' && (!deadline || !Number.isFinite(budget)))
      return;
    if (scheduleType === 'weekly' && !Number.isFinite(weeklyExpectedHours))
      return;
    const startDate = startDateInput || formatLocalDateString(new Date());
    const newProject = {
      id: uuid(),
      name,
      client: client || null,
      scheduleType,
      budgetHours:
        scheduleType === 'deadline'
          ? budget
          : Number.isFinite(budget)
            ? Math.max(0, budget)
            : 0,
      weeklyExpectedHours:
        scheduleType === 'weekly' ? Math.max(0, weeklyExpectedHours) : 0,
      hourlyRate: rate,
      startDate,
      deadline: scheduleType === 'deadline' ? deadline : '',
      createdAt: new Date().toISOString(),
      color: getUniqueColor(),
      isActive: true,
      archived: false,
      // Store rounding preference for this project; roundingMinutes is the interval in minutes (0 means no rounding)
      roundingMinutes:
        parseInt(document.getElementById('projectRoundingPro').value, 10) || 0
    };
    data.projects.push(newProject);
    saveData();
    e.target.reset();
    updateProjectFormScheduleFields();
    updateProjectsPage();
    updateProjectSelects();
    updateDashboard();
  });

  const wealthGoalForm = document.getElementById('wealthGoalForm');
  const wealthGoalApplyBtn = document.getElementById('wealthGoalApply');
  const wealthEntryForm = document.getElementById('wealthEntryForm');
  const wealthEntryDateInput = document.getElementById('wealthEntryDate');
  const wealthEntryAmountInput = document.getElementById('wealthEntryAmount');
  const wealthEntryNoteInput = document.getElementById('wealthEntryNote');
  if (wealthGoalForm) {
    wealthGoalForm.addEventListener('submit', (event) => {
      event.preventDefault();
      persistWealthGoal();
    });
  } else if (wealthGoalApplyBtn) {
    wealthGoalApplyBtn.addEventListener('click', (event) => {
      event.preventDefault();
      persistWealthGoal();
    });
  }
  if (wealthEntryForm) {
    wealthEntryForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const before = cloneData();
      const result = await saveWealthSnapshot({
        date: wealthEntryDateInput?.value || '',
        amountRaw: wealthEntryAmountInput?.value || '',
        noteRaw: wealthEntryNoteInput?.value || ''
      });
      if (!result.ok) {
        if (result.reason !== 'cancelled')
          showToast(wealthSaveError(result.reason));
        return;
      }
      offerUndo('Wealth updated.', before);
      if (isMobileViewport()) showToast('Wealth updated.');
      wealthEntryForm.reset();
      if (wealthEntryDateInput) {
        wealthEntryDateInput.value = formatLocalDateString(new Date());
      }
    });
  }

  // Color generator for project dots. Ensures uniqueness by selecting an unused color when possible.
  function _getRandomColor() {
    const palette = [
      '#2563eb',
      '#dc2626',
      '#10b981',
      '#8b5cf6',
      '#f59e0b',
      '#ec4899'
    ];
    return palette[Math.floor(Math.random() * palette.length)];
  }

  function getUniqueColor() {
    const palette = [
      '#2563eb',
      '#dc2626',
      '#10b981',
      '#8b5cf6',
      '#f59e0b',
      '#ec4899'
    ];
    // Collect colors already used by existing projects
    const used = new Set(data.projects.map((p) => p.color).filter((c) => c));
    // Find a color not used yet
    for (const col of palette) {
      if (!used.has(col)) {
        return col;
      }
    }
    // If all colors are used, return a random one
    return palette[Math.floor(Math.random() * palette.length)];
  }

  // Timer section functions (reuse from previous implementation but adjust IDs)
  function getRunningEntries() {
    // Return an array of all entries that are currently running
    return data.entries.filter((e) => e.isRunning);
  }

  const TIMER_LONG_RUNNING_WARNING_MS = 4 * 60 * 60 * 1000;

  function getRunningTimerWarnings(entry, now = new Date()) {
    if (!entry || !entry.startTime) return [];
    const start = new Date(entry.startTime);
    if (Number.isNaN(start.getTime())) return [];
    const warnings = [];
    if (start < startOfLocalDay(now)) {
      warnings.push(
        'Started before today. Check whether this timer was left running overnight.'
      );
    }
    const wallClockMs = now.getTime() - start.getTime();
    if (!isTimerPaused(entry) && wallClockMs >= TIMER_LONG_RUNNING_WARNING_MS) {
      warnings.push(
        `Running for ${formatDuration(Math.floor(wallClockMs / 1000))} wall-clock. Check it is still active.`
      );
    }
    return warnings;
  }

  function getRunningEntryEffectiveSeconds(entry, now = new Date()) {
    const paused = isTimerPaused(entry);
    const last = entry.lastUpdateTime
      ? new Date(entry.lastUpdateTime)
      : new Date(entry.startTime);
    const previous = Number(entry.effectiveSeconds) || 0;
    if (paused || Number.isNaN(last.getTime())) return previous;
    const factor = getEntryActiveFactor(entry, getRunningEntries().length);
    return Math.max(0, previous + ((now - last) / 1000) * factor);
  }

  function getRunningEntryElapsedSeconds(entry, now = new Date()) {
    return getEntryElapsedSeconds(entry, now);
  }

  function appendCompactFocusFactorOptions(selectEl) {
    FOCUS_FACTOR_OPTIONS.forEach((option) => {
      const opt = document.createElement('option');
      opt.value = String(option.value);
      opt.textContent = formatFocusPercent(option.value);
      selectEl.appendChild(opt);
    });
  }

  function ensureCurrentCompactFocusOption(selectEl, factor) {
    const value = String(normalizeFocusFactor(factor));
    const exists = Array.from(selectEl.options).some(
      (option) => option.value === value
    );
    if (exists) return value;
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = formatFocusPercent(value);
    selectEl.appendChild(opt);
    return value;
  }

  function updateRunningTimerFactor(entryId, value) {
    const entry = data.entries.find((e) => e.id === entryId && e.isRunning);
    if (!entry) return;
    const selectedFactor = normalizeFocusFactor(value);
    const snapshot = cloneData();
    const now = new Date();
    const runningEntries = getRunningEntries();
    const runningCount = runningEntries.length || 1;
    runningEntries.forEach((runningEntry) => {
      accumulateRunningEntry(runningEntry, now, runningCount);
    });
    entry.manualFactor = selectedFactor;
    entry.factor = selectedFactor;
    entry.focusFactor = selectedFactor;
    rebalanceActiveRunningFactors(now);
    saveData();
    refreshAllViews();
    provideHaptic('beep');
    offerUndo(
      `Timer focus set to ${formatFocusPercent(selectedFactor)}.`,
      snapshot
    );
  }

  function createRunningFactorSelect(entry, runningCount) {
    const select = document.createElement('select');
    select.className = 'running-factor-select';
    select.setAttribute('aria-label', 'Timer focus');
    select.title = 'Adjust timer focus';
    appendCompactFocusFactorOptions(select);
    select.value = ensureCurrentCompactFocusOption(
      select,
      getEntryActiveFactor(entry, runningCount)
    );
    select.addEventListener('change', () => {
      updateRunningTimerFactor(entry.id, select.value);
    });
    return select;
  }

  async function adjustRunningTimerElapsed(entryId, actualSeconds) {
    const entry = data.entries.find((e) => e.id === entryId && e.isRunning);
    if (!entry || !Number.isFinite(actualSeconds) || actualSeconds === 0) {
      return;
    }
    const now = new Date();
    const currentFactor = accumulateRunningEntry(
      entry,
      now,
      getRunningEntries().length
    );
    const delta = actualSeconds * currentFactor;
    entry.effectiveSeconds = Math.max(0, (entry.effectiveSeconds || 0) + delta);
    entry.elapsedSeconds = Math.max(
      0,
      (Number(entry.elapsedSeconds) || 0) + actualSeconds
    );
    if (!(await saveTimerChange())) return;
    updateTimerSection();
    provideHaptic('beep');
  }

  function createRunningTimerNudgeButton(entry, seconds, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn secondary';
    button.textContent = label;
    button.addEventListener('click', () => {
      adjustRunningTimerElapsed(entry.id, seconds);
    });
    return button;
  }

  function renderMobileNowBar(now = new Date()) {
    const bar = document.getElementById('mobileNowBar');
    if (!bar) return;
    if (
      !isMobileViewport() ||
      activeSectionId === 'timer' ||
      isManualEntryFormOpen()
    ) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      delete bar.dataset.renderKey;
      return;
    }
    const runningEntries = getRunningEntries();
    if (!runningEntries.length) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      delete bar.dataset.renderKey;
      return;
    }
    const activeEntries = getActiveRunningEntries();
    const entry = activeEntries[0] || runningEntries[0];
    const project = getEntryProject(entry);
    const focus = getEntryActiveFactor(entry, runningEntries.length);
    const effective = getRunningEntryEffectiveSeconds(entry, now);
    const elapsed = getRunningEntryElapsedSeconds(entry, now);
    const paused = isTimerPaused(entry);
    const labelText =
      runningEntries.length > 1
        ? `${runningEntries.length} timers`
        : project
          ? project.name
          : 'Running timer';
    const detailText = `${formatDuration(Math.floor(effective))} eff / ${formatDuration(Math.floor(elapsed))} active - ${formatFocusPercent(focus)}${paused ? ' - paused' : ''}`;
    const renderKey = [
      entry.id,
      runningEntries.map((runningEntry) => runningEntry.id).join(','),
      paused ? 'paused' : 'active',
      runningEntries.length > 1 ? 'multi' : 'single'
    ].join('|');
    bar.classList.remove('hidden');

    if (bar.dataset.renderKey === renderKey) {
      const label = bar.querySelector('.mobile-now-label');
      if (label) label.textContent = labelText;
      const detail = bar.querySelector('.mobile-now-summary strong');
      if (detail) {
        detail.textContent = `${formatDuration(Math.floor(effective))} - ${formatFocusPercent(focus)}${paused ? ' - paused' : ''}`;
        detail.title = detailText;
      }
      const select = bar.querySelector('.running-factor-select');
      if (select && document.activeElement !== select) {
        select.value = ensureCurrentCompactFocusOption(select, focus);
      }
      return;
    }

    bar.dataset.renderKey = renderKey;
    bar.innerHTML = '';

    const summary = document.createElement('button');
    summary.type = 'button';
    summary.className = 'mobile-now-summary';
    summary.addEventListener('click', () =>
      openMobileRunningTimerSheet(entry.id)
    );
    const label = document.createElement('span');
    label.className = 'mobile-now-label';
    label.textContent =
      runningEntries.length > 1
        ? `${runningEntries.length} timers`
        : project
          ? project.name
          : 'Running timer';
    const detail = document.createElement('strong');
    detail.textContent = `${formatDuration(Math.floor(effective))} - ${formatFocusPercent(focus)}${paused ? ' - paused' : ''}`;
    summary.appendChild(label);
    summary.appendChild(detail);
    bar.appendChild(summary);

    const controls = document.createElement('div');
    controls.className = 'mobile-now-controls';
    controls.appendChild(
      createRunningFactorSelect(entry, runningEntries.length)
    );
    controls.appendChild(createRunningTimerNudgeButton(entry, -300, '-5m'));
    controls.appendChild(createRunningTimerNudgeButton(entry, 300, '+5m'));
    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn danger';
    stopBtn.textContent = runningEntries.length > 1 ? 'Stop All' : 'Stop';
    stopBtn.addEventListener('click', () => {
      if (runningEntries.length > 1) stopAllTimers();
      else stopSingleTimer(entry.id);
    });
    controls.appendChild(stopBtn);
    bar.appendChild(controls);
  }

  function computeTimerStats() {
    const context = getCurrentWeekPlanningContext();
    const now = new Date();
    const dailyPlans = data.projects
      .filter((project) => isProjectActive(project, now))
      .map((project) => getProjectDailyPlan(project, null, context));
    const todayStart = context.todayStart.getTime();
    const projectIds = new Set(data.projects.map((project) => project.id));
    let todaySeconds = 0;
    data.entries.forEach((entry) => {
      if (
        !entry.isRunning &&
        entry.duration &&
        projectIds.has(entry.projectId) &&
        new Date(entry.startTime).getTime() >= todayStart
      ) {
        todaySeconds += entry.duration;
      }
    });
    return {
      dailyTarget: getPortfolioDailyTarget(dailyPlans),
      todayHours: todaySeconds / 3600
    };
  }

  function updateTimerSection({ quick = false } = {}) {
    const emptyState = document.getElementById('timerEmptyState');
    if (emptyState) emptyState.hidden = getActiveProjects().length > 0;
    const runningEntries = getRunningEntries();
    const runningDiv = document.getElementById('runningTimerPro');
    const startDiv = document.getElementById('startTimerPro');
    // Clear any previous interval that updated timers
    clearInterval(timerInterval);
    if (runningEntries.length > 0) {
      // Show the running timers section
      runningDiv.style.display = '';
      // Keep the start form visible to allow starting additional timers
      startDiv.style.display = '';
      if (startDiv.parentNode === runningDiv.parentNode) {
        startDiv.parentNode.insertBefore(runningDiv, startDiv);
      }
      // Clear and rebuild the running timers list
      runningDiv.innerHTML = '';
      // Sticky toolbar so it's hard to lose "Stop All Timers" while scrolling.
      const toolbar = document.createElement('div');
      toolbar.className = 'running-timers-toolbar';
      // Heading for running timers
      const heading = document.createElement('h3');
      heading.textContent = 'Running Timers';
      heading.style.margin = '0 0 0.5rem 0';
      heading.style.fontSize = '1.1rem';
      heading.style.fontWeight = '600';
      toolbar.appendChild(heading);
      // Display total earnings for all running timers
      const totalEarnedP = document.createElement('p');
      totalEarnedP.innerHTML =
        '<strong>Total Earned:</strong> <span id="runningTotalEarned"></span>';
      totalEarnedP.style.marginBottom = '0.5rem';
      toolbar.appendChild(totalEarnedP);
      // Display total effective elapsed time across all running timers (matches the per-timer "Elapsed" values).
      const totalElapsedP = document.createElement('p');
      totalElapsedP.innerHTML =
        '<strong>Total Elapsed:</strong> <span id="runningTotalElapsed"></span>';
      totalElapsedP.style.marginBottom = '0.5rem';
      toolbar.appendChild(totalElapsedP);
      const timeLeftTodayP = document.createElement('p');
      timeLeftTodayP.innerHTML =
        '<strong>Time Left Today:</strong> <span id="runningTimeLeftToday"></span>';
      timeLeftTodayP.style.marginBottom = '0.5rem';
      toolbar.appendChild(timeLeftTodayP);
      // Display the sum of all active focus factors.
      const totalFactorP = document.createElement('p');
      totalFactorP.innerHTML =
        '<strong>Total Focus:</strong> <span id="runningTotalFactor"></span>';
      totalFactorP.style.marginBottom = '0.5rem';
      toolbar.appendChild(totalFactorP);
      const focusStatusPanel = document.createElement('div');
      focusStatusPanel.className = 'focus-status-panel';
      focusStatusPanel.id = 'runningFocusStatus';
      toolbar.appendChild(focusStatusPanel);
      // Add a "Stop All Timers" button to allow stopping all timers at once
      const stopAllBtn = document.createElement('button');
      stopAllBtn.className = 'btn danger';
      stopAllBtn.textContent = 'Stop All Timers';
      stopAllBtn.style.marginBottom = '0';
      stopAllBtn.addEventListener('click', () => {
        stopAllTimers();
      });
      toolbar.appendChild(stopAllBtn);
      runningDiv.appendChild(toolbar);
      updateFocusStatusPanel(getPaidFocusTotal());
      // Render each running entry
      runningEntries.forEach((entry) => {
        const project = data.projects.find((p) => p.id === entry.projectId);
        const row = document.createElement('div');
        row.className = 'timer-running-row';
        row.style.marginBottom = '0.75rem';
        // Project name
        const nameP = document.createElement('p');
        appendLabeledText(nameP, 'Project:', project ? project.name : '');
        row.appendChild(nameP);
        if (entry.description) {
          const descriptionP = document.createElement('p');
          appendLabeledText(descriptionP, 'Description:', entry.description);
          row.appendChild(descriptionP);
        }
        // Started time
        const startP = document.createElement('p');
        appendLabeledText(startP, 'Started:', formatDateTime(entry.startTime));
        row.appendChild(startP);
        const timerWarnings = getRunningTimerWarnings(entry);
        if (timerWarnings.length) {
          const warningList = document.createElement('div');
          warningList.className = 'timer-warning';
          warningList.setAttribute('role', 'status');
          timerWarnings.forEach((warningText) => {
            const warning = document.createElement('div');
            warning.textContent = warningText;
            warningList.appendChild(warning);
          });
          row.appendChild(warningList);
        }
        // Elapsed time
        const elapsedP = document.createElement('p');
        elapsedP.innerHTML = '<strong>Elapsed:</strong> ';
        const elapsedSpan = document.createElement('span');
        elapsedSpan.id = 'runningElapsed-' + entry.id;
        elapsedSpan.textContent = '';
        elapsedP.appendChild(elapsedSpan);
        row.appendChild(elapsedP);
        // Factor display (for example, 100%, 150%, or 50%).
        const factorP = document.createElement('p');
        factorP.innerHTML = '<strong>Factor:</strong> ';
        const factorSpan = document.createElement('span');
        factorSpan.id = 'runningFactor-' + entry.id;
        factorSpan.textContent = '';
        factorP.appendChild(factorSpan);
        row.appendChild(factorP);
        // Earned display
        const earnP = document.createElement('p');
        earnP.innerHTML = '<strong>Earned:</strong> ';
        const earnSpan = document.createElement('span');
        earnSpan.id = 'runningEarned-' + entry.id;
        earnSpan.textContent = '';
        earnP.appendChild(earnSpan);
        row.appendChild(earnP);
        // Nudge controls: allow the user to adjust elapsed time in 5 minute increments
        const nudgeDiv = document.createElement('div');
        nudgeDiv.style.display = 'flex';
        nudgeDiv.style.gap = '0.25rem';
        // Minus 5 minutes button
        const minusBtn = document.createElement('button');
        minusBtn.className = 'btn secondary';
        minusBtn.textContent = '-5m';
        minusBtn.style.padding = '0.25rem 0.5rem';
        minusBtn.style.fontSize = '0.75rem';
        minusBtn.addEventListener('click', () => {
          adjustRunningTimerElapsed(entry.id, -300);
        });
        nudgeDiv.appendChild(minusBtn);
        // Plus 5 minutes button
        const plusBtn = document.createElement('button');
        plusBtn.className = 'btn secondary';
        plusBtn.textContent = '+5m';
        plusBtn.style.padding = '0.25rem 0.5rem';
        plusBtn.style.fontSize = '0.75rem';
        plusBtn.addEventListener('click', () => {
          adjustRunningTimerElapsed(entry.id, 300);
        });
        nudgeDiv.appendChild(plusBtn);
        row.appendChild(nudgeDiv);
        const runningControls = document.createElement('div');
        runningControls.className = 'timer-actions';
        const projectSwitch = document.createElement('select');
        const currentOption = document.createElement('option');
        currentOption.value = entry.projectId;
        currentOption.textContent = project ? project.name : 'Current project';
        projectSwitch.appendChild(currentOption);
        getActiveProjects().forEach((candidate) => {
          if (String(candidate.id) === String(entry.projectId)) return;
          const option = document.createElement('option');
          option.value = candidate.id;
          option.textContent = candidate.name;
          projectSwitch.appendChild(option);
        });
        projectSwitch.value = entry.projectId;
        projectSwitch.title = 'Switch this running timer to another project';
        projectSwitch.setAttribute('aria-label', 'Switch timer project');
        projectSwitch.addEventListener('change', () => {
          switchRunningTimerProject(entry.id, projectSwitch.value);
        });
        runningControls.appendChild(projectSwitch);
        runningControls.appendChild(
          createRunningFactorSelect(entry, runningEntries.length)
        );
        const pauseBtn = document.createElement('button');
        pauseBtn.className = 'btn secondary';
        pauseBtn.textContent = isTimerPaused(entry) ? 'Resume' : 'Pause';
        pauseBtn.addEventListener('click', () => {
          if (isTimerPaused(entry)) {
            resumeTimer(entry.id);
          } else {
            pauseTimer(entry.id);
          }
        });
        runningControls.appendChild(pauseBtn);
        const editTimerBtn = document.createElement('button');
        editTimerBtn.className = 'btn secondary';
        editTimerBtn.textContent = 'Edit';
        editTimerBtn.addEventListener('click', () => {
          editRunningTimer(entry.id);
        });
        runningControls.appendChild(editTimerBtn);
        // Stop button
        const stopBtn = document.createElement('button');
        stopBtn.className = 'btn danger';
        stopBtn.textContent = 'Stop';
        stopBtn.addEventListener('click', () => {
          stopSingleTimer(entry.id);
        });
        runningControls.appendChild(stopBtn);
        row.insertBefore(runningControls, nameP.nextSibling);
        runningDiv.appendChild(row);
      });
      // Start an interval that updates all running timers every second
      const statsSnapshot = computeTimerStats();
      const dailyTargetHours = Math.max(
        0,
        Number(statsSnapshot.dailyTarget) || 0
      );
      const completedTodayHours = Math.max(
        0,
        Number(statsSnapshot.todayHours) || 0
      );
      const tick = () => {
        if (document.hidden) return;
        const now = new Date();
        renderMobileNowBar(now);
        if (activeSectionId !== 'timer') return;
        const todayStart = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate()
        );
        let totalEarned = 0;
        let totalElapsedSeconds = 0;
        let totalFactor = 0;
        let runningTodayEffectiveSeconds = 0;
        runningEntries.forEach((entry) => {
          // Compute effective elapsed time: accumulate effectiveSeconds plus time since last update times current factor
          const paused = isTimerPaused(entry);
          const last = entry.lastUpdateTime
            ? new Date(entry.lastUpdateTime)
            : new Date(entry.startTime);
          const prev = entry.effectiveSeconds || 0;
          const factor = getEntryActiveFactor(entry, runningEntries.length);
          const extra = paused ? 0 : ((now - last) / 1000) * factor;
          const effective = prev + extra;
          totalElapsedSeconds += effective;
          if (!paused) totalFactor += factor;
          // For "Time Left Today", estimate only today's contribution from running timers.
          const entryStart = new Date(entry.startTime);
          if (entryStart >= todayStart) {
            runningTodayEffectiveSeconds += effective;
          } else if (last >= todayStart) {
            runningTodayEffectiveSeconds += extra;
          } else if (todayStart < now) {
            runningTodayEffectiveSeconds +=
              ((now - todayStart) / 1000) * factor;
          }
          // Update elapsed display
          const elapsedSpan = document.getElementById(
            'runningElapsed-' + entry.id
          );
          if (elapsedSpan)
            elapsedSpan.textContent = `${formatDuration(
              Math.floor(effective)
            )} effective / ${formatDuration(
              Math.floor(getRunningEntryElapsedSeconds(entry, now))
            )} active${paused ? ' (paused)' : ''}`;
          // Update factor display as percentage
          const factorSpan = document.getElementById(
            'runningFactor-' + entry.id
          );
          if (factorSpan)
            factorSpan.textContent = Math.round(factor * 100) + '%';
          // Compute earned amount for this entry based on the project hourly rate
          const project = data.projects.find((p) => p.id === entry.projectId);
          let earned = 0;
          if (project) {
            earned = (effective / 3600) * (project.hourlyRate || 0);
          }
          const earnSpan = document.getElementById('runningEarned-' + entry.id);
          if (earnSpan) earnSpan.textContent = formatCurrency(earned, 0);
          totalEarned += earned;
        });
        // Update total earned across all running timers
        const totalSpan = document.getElementById('runningTotalEarned');
        if (totalSpan) totalSpan.textContent = formatCurrency(totalEarned, 0);
        const totalElapsedSpan = document.getElementById('runningTotalElapsed');
        if (totalElapsedSpan)
          totalElapsedSpan.textContent = formatDuration(
            Math.floor(totalElapsedSeconds)
          );
        const todayProgressHours =
          completedTodayHours + runningTodayEffectiveSeconds / 3600;
        const remainingGoalHours = Math.max(
          0,
          dailyTargetHours - todayProgressHours
        );
        const secondsLeft =
          totalFactor > 0
            ? Math.ceil((remainingGoalHours / totalFactor) * 3600)
            : 0;
        const timeLeftTodaySpan = document.getElementById(
          'runningTimeLeftToday'
        );
        if (timeLeftTodaySpan)
          timeLeftTodaySpan.textContent = formatDuration(secondsLeft);
        const totalFactorSpan = document.getElementById('runningTotalFactor');
        if (totalFactorSpan)
          totalFactorSpan.textContent = Math.round(totalFactor * 100) + '%';
      };
      tick();
      timerTick = tick;
      timerInterval = setInterval(tick, 1000);
    } else {
      // No running entries: hide running timer section and show start form
      timerTick = null;
      runningDiv.style.display = 'none';
      runningDiv.innerHTML = '';
      startDiv.style.display = '';
      if (startDiv.parentNode === runningDiv.parentNode) {
        startDiv.parentNode.insertBefore(startDiv, runningDiv);
      }
      renderMobileNowBar();
    }
    if (quick) updateTimerProjectAvailability();
    else updateProjectSelects();
    if (!quick && activeSectionId === 'dashboard') renderTodayCommandPanel();
  }

  let timerActionRefreshQueued = false;
  function scheduleTimerActionRefresh() {
    if (!['dashboard', 'entries', 'timer'].includes(activeSectionId)) return;
    if (timerActionRefreshQueued) return;
    timerActionRefreshQueued = true;
    const sectionAtAction = activeSectionId;
    requestAnimationFrame(() => {
      window.setTimeout(() => {
        timerActionRefreshQueued = false;
        if (activeSectionId !== sectionAtAction) return;
        if (activeSectionId === 'dashboard') updateDashboard();
        else if (activeSectionId === 'entries') updateEntriesTable();
        else if (activeSectionId === 'timer') updateProjectSelects();
      }, 0);
    });
  }

  function updateTodayTimerCardFast() {
    if (activeSectionId !== 'dashboard') return;
    const card = document.querySelector(
      '#todayCommandPanel .mobile-today-primary .mobile-today-card'
    );
    if (!card) return;
    const running = getRunningEntries()[0] || null;
    const label = card.querySelector('span');
    const value = card.querySelector('strong');
    if (label) label.textContent = running ? 'Running now' : 'Timer';
    if (value)
      value.textContent = running
        ? getEntryProject(running)?.name || 'Running timer'
        : 'No active timer';
    card.classList.toggle('warm', Boolean(running));
  }

  async function pauseTimer(entryId) {
    const entry = data.entries.find((e) => e.id === entryId && e.isRunning);
    if (!entry || isTimerPaused(entry)) return;
    const now = new Date();
    accumulateRunningEntry(entry, now, getRunningEntries().length);
    entry.pausedAt = now.toISOString();
    rebalanceActiveRunningFactors(now);
    if (!(await saveTimerChange())) return;
    updateTimerSection();
    updateFocusBlocker();
  }

  async function resumeTimer(entryId) {
    const entry = data.entries.find((e) => e.id === entryId && e.isRunning);
    if (!entry || !isTimerPaused(entry)) return;
    const now = new Date();
    delete entry.pausedAt;
    entry.lastUpdateTime = now.toISOString();
    rebalanceActiveRunningFactors(now);
    if (!(await saveTimerChange())) return;
    updateTimerSection();
    updateFocusBlocker();
  }

  async function switchRunningTimerProject(entryId, projectId) {
    const entry = data.entries.find((e) => e.id === entryId && e.isRunning);
    if (!entry || !projectId) return;
    if (
      getRunningEntries().some(
        (other) =>
          other.id !== entryId && String(other.projectId) === String(projectId)
      )
    ) {
      showToast('A timer is already running for that project.');
      updateTimerSection();
      return;
    }
    const now = new Date();
    const snapshot = cloneData();
    accumulateRunningEntry(entry, now, getRunningEntries().length);
    entry.projectId = projectId;
    entry.lastUpdateTime = now.toISOString();
    if (!(await saveTimerChange())) return;
    refreshAllViews();
    offerUndo('Timer moved to another project.', snapshot);
  }

  async function editRunningTimer(entryId) {
    const entry = data.entries.find((e) => e.id === entryId && e.isRunning);
    if (!entry) return;
    const currentFactor = getEntryActiveFactor(
      entry,
      getRunningEntries().length
    );
    const factorOptions = FOCUS_FACTOR_OPTIONS.map((option) => ({
      value: String(option.value),
      label: option.label
    }));
    if (
      !factorOptions.some((option) => option.value === String(currentFactor))
    ) {
      factorOptions.push({
        value: String(currentFactor),
        label: `${formatFocusPercent(currentFactor)} - current`
      });
    }
    const values = await openFormDialog({
      title: 'Edit Running Timer',
      fields: [
        {
          name: 'description',
          label: 'Description',
          value: entry.description || ''
        },
        {
          name: 'startTime',
          label: 'Start Time',
          type: 'datetime-local',
          value: toDateTimeInputValue(entry.startTime),
          required: true
        },
        {
          name: 'focusFactor',
          label: 'Focus',
          type: 'select',
          value: String(currentFactor),
          options: factorOptions
        }
      ],
      submitLabel: 'Save Timer'
    });
    if (!values) return;
    const parsedStart = parseDateTimeInput(values.startTime);
    if (!parsedStart) {
      showToast('Enter a valid start time.');
      return;
    }
    const now = new Date();
    if (parsedStart > now) {
      showToast('Start time cannot be in the future.');
      return;
    }
    const snapshot = cloneData();
    const previousFactor = getEntryActiveFactor(
      entry,
      getRunningEntries().length
    );
    entry.description = String(values.description || '').trim();
    entry.startTime = parsedStart.toISOString();
    entry.lastUpdateTime = isTimerPaused(entry)
      ? entry.lastUpdateTime || now.toISOString()
      : now.toISOString();
    const selectedFactor = normalizeFocusFactor(values.focusFactor);
    entry.manualFactor = selectedFactor;
    entry.factor = selectedFactor;
    entry.focusFactor = selectedFactor;
    if (!isTimerPaused(entry)) {
      const activeFactor = getEntryActiveFactor(
        entry,
        getRunningEntries().length
      );
      entry.effectiveSeconds =
        Math.max(0, (now - parsedStart) / 1000) * activeFactor;
      entry.elapsedSeconds = Math.max(0, (now - parsedStart) / 1000);
    } else {
      entry.effectiveSeconds =
        entry.effectiveSeconds ||
        Math.max(0, (now - parsedStart) / 1000) * previousFactor;
      const savedElapsedSeconds = Number(entry.elapsedSeconds);
      entry.elapsedSeconds =
        Number.isFinite(savedElapsedSeconds) && savedElapsedSeconds >= 0
          ? savedElapsedSeconds
          : Math.max(0, (now - parsedStart) / 1000);
    }
    if (!(await saveTimerChange())) return;
    refreshAllViews();
    offerUndo('Timer updated.', snapshot);
  }

  // Stop a single running timer by id
  async function stopSingleTimer(entryId) {
    const toStop = data.entries.find((e) => e.id === entryId && e.isRunning);
    // Provide tactile feedback when stopping a timer
    provideHaptic('long');
    if (!toStop) return;
    const snapshot = cloneData();
    const now = new Date();
    // Gather all running entries including the one to stop
    const runningEntries = getRunningEntries();
    const n = runningEntries.length;
    // First update effective seconds for all running entries using their current factor
    runningEntries.forEach((e) => {
      accumulateRunningEntry(e, now, n);
    });
    // Finalize the stopped entry
    const finalSeconds = toStop.effectiveSeconds || 0;
    toStop.elapsedSeconds = Math.floor(
      Math.max(0, Number(toStop.elapsedSeconds) || 0)
    );
    toStop.endTime = now.toISOString();
    toStop.duration = Math.floor(finalSeconds);
    toStop.isRunning = false;
    toStop.focusFactor = getEntryFocusFactor(toStop, n);
    // Cleanup weighted fields (optional)
    delete toStop.effectiveSeconds;
    delete toStop.lastUpdateTime;
    delete toStop.factor;
    delete toStop.pausedAt;
    const remaining = runningEntries.filter((e) => e.id !== entryId);
    remaining.forEach((e) => {
      e.factor = getEntryActiveFactor(e, remaining.length || 1);
      e.focusFactor = e.factor;
      e.lastUpdateTime = now.toISOString();
    });
    // Persist and refresh
    if (!(await saveTimerChange())) return;
    updateTimerSection({ quick: true });
    updateTodayTimerCardFast();
    scheduleTimerActionRefresh();
    // Do not immediately save backup here; periodic auto-sync will handle exporting
    // Recompute focus blocker activation after stopping this timer. If the total
    // factor has dropped below or equal to 50%, the blocker will be disabled.
    updateFocusBlocker();
    offerUndo('Timer stopped.', snapshot);
  }
  let timerInterval = null;
  let timerTick = null;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) timerTick?.();
  });
  // Chart instances for weekly and monthly scatter plots
  let weeklyScatterChart = null;
  let monthlyScatterChart = null;
  async function saveTimerChange() {
    try {
      await saveData({ wait: true });
      return true;
    } catch (error) {
      await reloadSharedProfile(true);
      showToast(
        error?.name === 'ProfileConflictError'
          ? error.message
          : error?.name === 'QuotaExceededError'
            ? 'Timer could not be saved. Device storage is full. Your previous data is safe.'
            : 'Timer could not be saved. Please try again.'
      );
      return false;
    }
  }
  async function startProjectTimer(
    projectId,
    {
      description = '',
      initialHours = 0,
      overrideFactor = null,
      resetStartControls = false
    } = {}
  ) {
    if (!projectId) return;
    const projectToStart = data.projects.find(
      (project) => String(project.id) === String(projectId)
    );
    if (!projectToStart || isProjectArchived(projectToStart)) {
      showToast('Restore the project before starting a timer.');
      return;
    }
    // Check if there's already a running timer for this project
    const runningEntries = getRunningEntries();
    // Prevent starting multiple timers for the same project. Compare string representations of IDs to avoid mismatches.
    if (runningEntries.some((e) => String(e.projectId) === String(projectId))) {
      showToast(
        'A timer is already running for this project. You cannot start another timer for the same project.'
      );
      return;
    }
    // No immediate focus start here; activation of focus mode will be handled
    // by updateFocusBlocker() based on the total factor of running timers.

    // Provide tactile feedback when starting a timer
    provideHaptic('long');
    const now = new Date();
    const newEntryFactor = normalizeFocusFactor(overrideFactor);
    // Update all existing running entries without mutating their explicit focus.
    runningEntries.forEach((e) => {
      accumulateRunningEntry(e, now, runningEntries.length);
    });
    // Create new entry for the selected project
    const realStart = new Date(now.getTime() - initialHours * 3600 * 1000);
    const newEntry = {
      id: uuid(),
      projectId,
      description: String(description || '').trim(),
      startTime: realStart.toISOString(),
      endTime: null,
      duration: null,
      isRunning: true,
      createdAt: now.toISOString(),
      effectiveSeconds: initialHours * 3600,
      elapsedSeconds: initialHours * 3600,
      lastUpdateTime: now.toISOString(),
      factor: newEntryFactor,
      focusFactor: newEntryFactor,
      manualFactor: newEntryFactor
    };
    data.entries.push(newEntry);
    if (!(await saveTimerChange())) return false;
    if (resetStartControls) {
      // Reset initial input and focus factor selection
      document.getElementById('timerDescriptionPro').value = '';
      document.getElementById('timerInitialPro').value = '';
      document.getElementById('startFactorPro').value =
        String(DEFAULT_FOCUS_FACTOR);
    }
    // Update UI and timers
    updateTimerSection({ quick: true });
    updateTodayTimerCardFast();
    scheduleTimerActionRefresh();
    // After adding the new entry, update the focus blocker based on the new total factor
    updateFocusBlocker();
    return true;
  }

  document.getElementById('startTimerBtnPro').addEventListener('click', () => {
    const projectId = document.getElementById('timerProjectPro').value;
    const description = document.getElementById('timerDescriptionPro').value;
    // Hours already spent when starting the timer (pre-filled time)
    const initialHours =
      parseFloat(document.getElementById('timerInitialPro').value) || 0;
    const overrideFactor = document.getElementById('startFactorPro').value;
    startProjectTimer(projectId, {
      description,
      initialHours,
      overrideFactor,
      resetStartControls: true
    });
  });
  const pinTimerPresetBtn = document.getElementById('pinTimerPresetBtnPro');
  if (pinTimerPresetBtn) {
    pinTimerPresetBtn.addEventListener('click', () => {
      pinCurrentTimerPreset();
    });
  }
  document.getElementById('stopTimerBtnPro').addEventListener('click', () => {
    stopAllTimers();
  });

  // Stop all running timers at once, updating their weighted durations consistently
  async function stopAllTimers() {
    const runningList = getRunningEntries();
    if (runningList.length === 0) return;
    const snapshot = cloneData();
    const now = new Date();
    const n = runningList.length;
    // Update effective seconds for all entries using their current factors
    runningList.forEach((e) => {
      accumulateRunningEntry(e, now, n);
    });
    // Finalize each entry: set duration, endTime, isRunning
    runningList.forEach((e) => {
      // Compute raw duration in seconds
      let rawDuration = Math.floor(e.effectiveSeconds || 0);
      // Apply rounding based on project rounding preference
      const projR = data.projects.find(
        (p) => String(p.id) === String(e.projectId)
      );
      if (projR && projR.roundingMinutes && projR.roundingMinutes > 0) {
        const rounding = projR.roundingMinutes;
        const minutes = rawDuration / 60;
        const roundedMinutes = Math.round(minutes / rounding) * rounding;
        rawDuration = Math.floor(roundedMinutes * 60);
      }
      e.duration = rawDuration;
      e.elapsedSeconds = Math.floor(Math.max(0, Number(e.elapsedSeconds) || 0));
      e.endTime = now.toISOString();
      e.isRunning = false;
      e.focusFactor = getEntryFocusFactor(e, n);
      delete e.effectiveSeconds;
      delete e.lastUpdateTime;
      delete e.factor;
      delete e.pausedAt;
    });
    if (!(await saveTimerChange())) return;
    updateTimerSection({ quick: true });
    updateTodayTimerCardFast();
    scheduleTimerActionRefresh();
    // Do not immediately save backup here; periodic auto-sync will handle exporting
    // After stopping all timers, recompute focus blocker activation based on total factor
    updateFocusBlocker();
    offerUndo(
      runningList.length > 1 ? 'Timers stopped.' : 'Timer stopped.',
      snapshot
    );
  }

  function getStartFormTimerPreset() {
    const projectSelect = document.getElementById('timerProjectPro');
    const descriptionInput = document.getElementById('timerDescriptionPro');
    const factorSelect = document.getElementById('startFactorPro');
    const projectId = projectSelect ? projectSelect.value : '';
    const project = data.projects.find(
      (candidate) => String(candidate.id) === String(projectId)
    );
    if (!project || isProjectArchived(project)) return null;
    return {
      project,
      projectId: project.id,
      description: String(
        descriptionInput ? descriptionInput.value : ''
      ).trim(),
      focusFactor: normalizeFocusFactor(factorSelect ? factorSelect.value : 1)
    };
  }

  function pinCurrentTimerPreset() {
    const preset = getStartFormTimerPreset();
    if (!preset) {
      showToast('Choose an active project before pinning a timer.');
      return;
    }
    ensureTimerPresets();
    const now = new Date().toISOString();
    const key = makeTimerPresetKey(
      preset.projectId,
      preset.description,
      preset.focusFactor
    );
    const existing = data.timerPresets.find(
      (item) =>
        makeTimerPresetKey(
          item.projectId,
          item.description,
          item.focusFactor
        ) === key
    );
    if (existing) {
      existing.updatedAt = now;
    } else {
      data.timerPresets.unshift({
        id: uuid(),
        projectId: preset.projectId,
        description: preset.description,
        focusFactor: preset.focusFactor,
        createdAt: now,
        updatedAt: now
      });
    }
    saveData();
    updateProjectSelects();
    showToast(existing ? 'Pinned timer updated.' : 'Timer pinned.');
  }

  function removeTimerPreset(presetId) {
    ensureTimerPresets();
    const snapshot = cloneData();
    const before = data.timerPresets.length;
    data.timerPresets = data.timerPresets.filter(
      (preset) => String(preset.id) !== String(presetId)
    );
    if (data.timerPresets.length === before) return;
    saveData();
    updateProjectSelects();
    offerUndo('Pinned timer removed.', snapshot);
  }

  function moveTimerPreset(presetId, direction) {
    ensureTimerPresets();
    const index = data.timerPresets.findIndex(
      (preset) => String(preset.id) === String(presetId)
    );
    const targetIndex = index + direction;
    if (
      index < 0 ||
      targetIndex < 0 ||
      targetIndex >= data.timerPresets.length
    ) {
      return;
    }
    const snapshot = cloneData();
    const [preset] = data.timerPresets.splice(index, 1);
    data.timerPresets.splice(targetIndex, 0, preset);
    preset.updatedAt = new Date().toISOString();
    saveData();
    updateProjectSelects();
    renderTodayCommandPanel();
    offerUndo('Favorite timer reordered.', snapshot);
  }

  async function editTimerPreset(presetId) {
    ensureTimerPresets();
    const preset = data.timerPresets.find(
      (candidate) => String(candidate.id) === String(presetId)
    );
    if (!preset) return;
    const currentProject = data.projects.find(
      (project) => String(project.id) === String(preset.projectId)
    );
    const projectOptions = getActiveProjects().map((project) => ({
      value: project.id,
      label: project.name
    }));
    if (
      currentProject &&
      !projectOptions.some(
        (option) => String(option.value) === String(currentProject.id)
      )
    ) {
      projectOptions.unshift({
        value: currentProject.id,
        label: `${currentProject.name} (archived)`
      });
    }
    const values = await openFormDialog({
      title: 'Edit Favorite Timer',
      fields: [
        {
          name: 'projectId',
          label: 'Project',
          type: 'select',
          value: preset.projectId,
          options: projectOptions,
          required: true
        },
        {
          name: 'description',
          label: 'Description',
          value: preset.description || ''
        },
        {
          name: 'focusFactor',
          label: 'Focus',
          type: 'select',
          value: String(normalizeFocusFactor(preset.focusFactor)),
          options: FOCUS_FACTOR_OPTIONS.map((option) => ({
            value: String(option.value),
            label: option.label
          }))
        }
      ],
      submitLabel: 'Save Favorite'
    });
    if (!values) return;
    const project = data.projects.find(
      (candidate) => String(candidate.id) === String(values.projectId)
    );
    if (!project) {
      showToast('Choose a valid project.');
      return;
    }
    const snapshot = cloneData();
    preset.projectId = project.id;
    preset.description = String(values.description || '').trim();
    preset.focusFactor = normalizeFocusFactor(values.focusFactor);
    preset.updatedAt = new Date().toISOString();
    saveData();
    updateProjectSelects();
    renderTodayCommandPanel();
    offerUndo('Favorite timer updated.', snapshot);
  }

  function getStartableTimerProject(projectId, runningProjectIds) {
    const project = getProjectLookup().get(String(projectId));
    if (!project || isProjectArchived(project)) return null;
    if (runningProjectIds.has(String(project.id))) return null;
    return project;
  }

  function getTimerShortcutKey({
    project,
    projectId,
    description,
    focusFactor
  }) {
    return makeTimerPresetKey(
      project ? project.id : projectId,
      description,
      focusFactor
    );
  }

  function getPinnedTimerShortcuts(runningProjectIds) {
    return ensureTimerPresets()
      .map((preset) => {
        const project = getStartableTimerProject(
          preset.projectId,
          runningProjectIds
        );
        if (!project) return null;
        return {
          id: preset.id,
          source: 'pinned',
          project,
          description: String(preset.description || '').trim(),
          focusFactor: normalizeFocusFactor(preset.focusFactor)
        };
      })
      .filter(Boolean);
  }

  function getLastStoppedTimerShortcut(runningProjectIds) {
    let entry = null;
    let latestTime = -Infinity;
    data.entries.forEach((candidate) => {
      if (candidate.isRunning || isImportedAgentTimeEntry(candidate)) return;
      const time = new Date(
        candidate.endTime || candidate.createdAt || candidate.startTime || 0
      ).getTime();
      if (!entry || time > latestTime) {
        entry = candidate;
        latestTime = time;
      }
    });
    if (!entry) return null;
    const project = getStartableTimerProject(
      entry.projectId,
      runningProjectIds
    );
    if (!project) return null;
    return {
      source: 'last',
      project,
      description: String(entry.description || '').trim(),
      focusFactor: getEntryFocusFactor(entry, 1)
    };
  }

  function getYesterdayTimerShortcuts(
    runningProjectIds,
    { limit = 2, excludeKeys = new Set() } = {}
  ) {
    const today = startOfLocalDay(new Date());
    const yesterday = addLocalDays(today, -1);
    const seen = new Set(excludeKeys);
    const shortcuts = [];
    data.entries
      .filter((entry) => {
        if (entry.isRunning || isImportedAgentTimeEntry(entry)) return false;
        const start = new Date(entry.startTime);
        return start >= yesterday && start < today;
      })
      .map((entry) => ({
        entry,
        time: new Date(
          entry.endTime || entry.createdAt || entry.startTime || 0
        ).getTime()
      }))
      .sort((a, b) => b.time - a.time)
      .forEach(({ entry }) => {
        if (shortcuts.length >= limit) return;
        const project = getStartableTimerProject(
          entry.projectId,
          runningProjectIds
        );
        if (!project) return;
        const shortcut = {
          source: 'yesterday',
          project,
          description: String(entry.description || '').trim(),
          focusFactor: getEntryFocusFactor(entry, 1)
        };
        const key = getTimerShortcutKey(shortcut);
        if (seen.has(key)) return;
        seen.add(key);
        shortcuts.push(shortcut);
      });
    return shortcuts;
  }

  function getRecentTimerShortcuts(
    runningProjectIds,
    { limit = 4, excludeKeys = new Set() } = {}
  ) {
    const shortcuts = [];
    const seen = new Set(excludeKeys);
    data.entries
      .filter((entry) => !entry.isRunning && !isImportedAgentTimeEntry(entry))
      .map((entry) => ({
        entry,
        time: new Date(entry.createdAt || entry.startTime || 0).getTime()
      }))
      .sort((a, b) => b.time - a.time)
      .forEach(({ entry }) => {
        if (shortcuts.length >= limit) return;
        const project = getStartableTimerProject(
          entry.projectId,
          runningProjectIds
        );
        if (!project) return;
        const description = String(entry.description || '').trim();
        const focusFactor = getEntryFocusFactor(entry, 1);
        const shortcut = {
          source: 'recent',
          project,
          description,
          focusFactor
        };
        const key = getTimerShortcutKey(shortcut);
        if (seen.has(key)) return;
        seen.add(key);
        shortcuts.push(shortcut);
      });
    return shortcuts;
  }

  function getMostUsedTimerShortcuts(
    runningProjectIds,
    { limit = 3, excludeKeys = new Set(), minCount = 1 } = {}
  ) {
    if (
      timerShortcutGroupsCache?.data !== data ||
      timerShortcutGroupsCache.entries !== data.entries ||
      timerShortcutGroupsCache.projects !== data.projects ||
      timerShortcutGroupsCache.revision !== data.backupRevision
    ) {
      timerShortcutGroupsCache = {
        data,
        entries: data.entries,
        projects: data.projects,
        revision: data.backupRevision,
        groups: new Map()
      };
    }
    const cache = timerShortcutGroupsCache.groups;
    const key = JSON.stringify([...runningProjectIds].sort());
    if (!cache.has(key)) {
      cache.set(
        key,
        computeMostUsedTimerShortcuts(runningProjectIds, {
          limit: Infinity,
          minCount: 0
        })
      );
    }
    return cache
      .get(key)
      .filter(
        (shortcut) =>
          shortcut.count >= minCount &&
          !excludeKeys.has(getTimerShortcutKey(shortcut))
      )
      .slice(0, limit);
  }

  function computeMostUsedTimerShortcuts(
    runningProjectIds,
    { limit = 3, excludeKeys = new Set(), minCount = 1 } = {}
  ) {
    const groups = new Map();
    data.entries.forEach((entry) => {
      if (entry.isRunning || isImportedAgentTimeEntry(entry)) return;
      const project = getStartableTimerProject(
        entry.projectId,
        runningProjectIds
      );
      if (!project) return;
      const description = String(entry.description || '').trim();
      const focusFactor = getEntryFocusFactor(entry, 1);
      const shortcut = {
        source: 'used',
        project,
        description,
        focusFactor
      };
      const key = getTimerShortcutKey(shortcut);
      if (excludeKeys.has(key)) return;
      const entryTime = new Date(
        entry.createdAt || entry.endTime || entry.startTime || 0
      ).getTime();
      const duration = Number(entry.duration) || 0;
      const existing = groups.get(key);
      if (existing) {
        existing.count += 1;
        existing.duration += duration;
        existing.lastTime = Math.max(existing.lastTime, entryTime || 0);
      } else {
        groups.set(key, {
          ...shortcut,
          count: 1,
          duration,
          lastTime: entryTime || 0
        });
      }
    });
    return Array.from(groups.values())
      .filter((shortcut) => shortcut.count >= minCount)
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (b.duration !== a.duration) return b.duration - a.duration;
        return b.lastTime - a.lastTime;
      })
      .slice(0, limit);
  }

  function getActiveProjectsByRecentAndUrgency(now = new Date()) {
    const projects = getActiveProjects();
    if (projects.length < 2) return projects;
    const recentHours = getRecentProjectHours(data.entries, { now, days: 30 });
    const pinnedIds = new Set(
      ensureTimerPresets().map((preset) => String(preset.projectId || ''))
    );
    const stats = projects.map((project) => ({
      project,
      stats: computeProjectStats(project)
    }));
    const weekContext = getCurrentWeekPlanningContext(now);
    const plans = new Map(
      stats.map((item) => [
        String(item.project.id),
        getProjectDailyPlan(item.project, item.stats, weekContext)
      ])
    );
    applyPortfolioDailyCredit(plans);
    return stats
      .map((item) => {
        const projectId = String(item.project.id);
        const plan = plans.get(projectId);
        return {
          project: item.project,
          recentHours: recentHours.get(projectId) || 0,
          pressure: getProjectRecommendationPressure(item, plan),
          pinned: pinnedIds.has(projectId)
        };
      })
      .sort((left, right) => {
        if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
        const leftScore = left.pressure * 4 + left.recentHours;
        const rightScore = right.pressure * 4 + right.recentHours;
        if (rightScore !== leftScore) return rightScore - leftScore;
        return left.project.name.localeCompare(right.project.name);
      })
      .map((item) => item.project);
  }

  function getStartableTimerShortcuts({
    recommendation = null,
    runningProjectIds = null,
    limit = 3
  } = {}) {
    const runningIds =
      runningProjectIds ||
      new Set(getRunningEntries().map((entry) => String(entry.projectId)));
    const shortcuts = [];
    const seen = new Set();
    const addShortcut = (shortcut) => {
      if (!shortcut || shortcuts.length >= limit) return;
      const key = getTimerShortcutKey(shortcut);
      if (seen.has(key)) return;
      seen.add(key);
      shortcuts.push(shortcut);
    };

    if (recommendation && recommendation.project) {
      const project = getStartableTimerProject(
        recommendation.project.id,
        runningIds
      );
      if (project) {
        addShortcut({
          source: 'recommended',
          project,
          description: '',
          focusFactor: DEFAULT_FOCUS_FACTOR
        });
      }
    }

    getPinnedTimerShortcuts(runningIds).forEach(addShortcut);
    if (shortcuts.length >= limit) return shortcuts;
    getMostUsedTimerShortcuts(runningIds, {
      limit,
      excludeKeys: seen,
      minCount: 2
    }).forEach(addShortcut);
    if (shortcuts.length >= limit) return shortcuts;
    addShortcut(getLastStoppedTimerShortcut(runningIds));
    if (shortcuts.length >= limit) return shortcuts;
    getYesterdayTimerShortcuts(runningIds, {
      limit,
      excludeKeys: seen
    }).forEach(addShortcut);
    if (shortcuts.length >= limit) return shortcuts;
    getRecentTimerShortcuts(runningIds, {
      limit,
      excludeKeys: seen
    }).forEach(addShortcut);

    if (shortcuts.length < limit) {
      getActiveProjectsByRecentAndUrgency().forEach((project) => {
        const startableProject = getStartableTimerProject(
          project.id,
          runningIds
        );
        if (!startableProject) return;
        addShortcut({
          source: 'project',
          project: startableProject,
          description: '',
          focusFactor: DEFAULT_FOCUS_FACTOR
        });
      });
    }
    return shortcuts;
  }

  function startTimerShortcut(shortcut, { navigate = false } = {}) {
    if (!shortcut || !shortcut.project) return;
    if (navigate) showSection('timer', null, { quickTimer: true });
    const timerSelect = document.getElementById('timerProjectPro');
    if (timerSelect) timerSelect.value = shortcut.project.id;
    return startProjectTimer(shortcut.project.id, {
      description: shortcut.description,
      overrideFactor: shortcut.focusFactor
    });
  }

  function updateRecentDescriptionOptions() {
    const datalist = document.getElementById('recentDescriptionOptions');
    if (!datalist) return;
    const descriptions = new Map();
    data.entries.forEach((entry) => {
      const description = String(entry.description || '').trim();
      if (!description || isImportedAgentTimeEntry(entry)) return;
      const key = description.toLowerCase();
      const time = new Date(
        entry.endTime || entry.createdAt || entry.startTime || 0
      ).getTime();
      const current = descriptions.get(key) || {
        description,
        count: 0,
        lastTime: 0
      };
      current.count += 1;
      current.lastTime = Math.max(current.lastTime, time || 0);
      descriptions.set(key, current);
    });
    datalist.replaceChildren();
    Array.from(descriptions.values())
      .sort((left, right) => {
        if (right.count !== left.count) return right.count - left.count;
        return right.lastTime - left.lastTime;
      })
      .slice(0, 10)
      .forEach((item) => {
        const option = document.createElement('option');
        option.value = item.description;
        datalist.appendChild(option);
      });
  }

  // Update project selects for timer and manual forms
  function updateProjectSelects() {
    if (activeSectionId !== 'timer' && activeSectionId !== 'entries') return;
    updateRecentDescriptionOptions();
    const timerSelect = document.getElementById('timerProjectPro');
    const manualSelect = document.getElementById('manualProjectPro');
    const previousManualValue = manualSelect.value;
    const entryFilterSelect = document.getElementById('entryProjectFilter');
    const startBtn = document.getElementById('startTimerBtnPro');
    const pinTimerPresetBtn = document.getElementById('pinTimerPresetBtnPro');
    if (activeSectionId === 'timer') timerSelect.innerHTML = '';
    manualSelect.innerHTML = '';
    if (entryFilterSelect) {
      const selectedFilter = entryProjectFilter || entryFilterSelect.value;
      entryFilterSelect.innerHTML = '';
      const allOption = document.createElement('option');
      allOption.value = '';
      allOption.textContent = 'All projects';
      entryFilterSelect.appendChild(allOption);
      data.projects.forEach((project) => {
        const option = document.createElement('option');
        option.value = project.id;
        option.textContent = isProjectArchived(project)
          ? `${project.name} (archived)`
          : project.name;
        entryFilterSelect.appendChild(option);
      });
      entryProjectFilter = selectedFilter;
    }
    const activeProjects = getActiveProjects();
    if (entryFilterSelect) {
      const filterStillExists = data.projects.some(
        (p) => String(p.id) === String(entryProjectFilter)
      );
      if (entryProjectFilter && !filterStillExists) {
        entryProjectFilter = '';
      }
      entryFilterSelect.value = entryProjectFilter;
    }
    if (activeSectionId === 'entries' && activeProjects.length) {
      activeProjects.forEach((project) => {
        const option = document.createElement('option');
        option.value = project.id;
        option.textContent = project.name;
        manualSelect.appendChild(option);
      });
      const preferred = [previousManualValue, currentRecommendedMonthlyId].find(
        (id) =>
          activeProjects.some((project) => String(project.id) === String(id))
      );
      if (preferred != null) manualSelect.value = String(preferred);
      return;
    }
    if (activeProjects.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent =
        data.projects.length === 0
          ? '-- no projects --'
          : '-- no active projects --';
      timerSelect.appendChild(opt);
      manualSelect.appendChild(opt.cloneNode(true));
      if (entryFilterSelect && data.projects.length === 0) {
        entryProjectFilter = '';
        entryFilterSelect.value = '';
      }
      startBtn.disabled = true;
      if (pinTimerPresetBtn) pinTimerPresetBtn.disabled = true;
      renderTimerHints(timerSelect, null, new Map(), new Set());
      return;
    }
    // Never recommend (or auto-select) a project that already has a running timer,
    // since we prevent starting the same timer twice.
    const runningProjectIds = new Set(
      getRunningEntries().map((e) => String(e.projectId))
    );
    const weekContext = getCurrentWeekPlanningContext();
    const projectOptionData = activeProjects.map((project, index) => {
      const stats = computeProjectStats(project);
      const dailyPlan = getProjectDailyPlan(project, stats, weekContext);
      return { project, stats, dailyPlan, index };
    });
    const dailyPlanByProjectId = new Map(
      projectOptionData.map((item) => [String(item.project.id), item.dailyPlan])
    );
    applyPortfolioDailyCredit(dailyPlanByProjectId);
    const recommendedEntry = getRecommendedProjectEntry(
      projectOptionData,
      dailyPlanByProjectId
    );
    const sortedProjects = projectOptionData
      .slice()
      .sort((a, b) => {
        const pressureDiff =
          getProjectRecommendationPressure(b, b.dailyPlan) -
          getProjectRecommendationPressure(a, a.dailyPlan);
        if (Math.abs(pressureDiff) > 0.01) return pressureDiff;
        const remainingDiff =
          getDailyPlanRecommendedRemaining(b.dailyPlan) -
          getDailyPlanRecommendedRemaining(a.dailyPlan);
        if (Math.abs(remainingDiff) > 0.01) return remainingDiff;
        const weeklyDiff =
          b.dailyPlan.weeklyRemaining - a.dailyPlan.weeklyRemaining;
        if (Math.abs(weeklyDiff) > 0.01) return weeklyDiff;
        return a.index - b.index;
      })
      .map((item) => item.project);

    // Choose a startable recommendation only when a project still needs hours today.
    let recommendedForTimerId = null;
    if (
      recommendedEntry &&
      !runningProjectIds.has(String(recommendedEntry.project.id))
    ) {
      recommendedForTimerId = recommendedEntry.project.id;
    } else if (
      currentRecommendedMonthlyId &&
      !runningProjectIds.has(String(currentRecommendedMonthlyId)) &&
      getDailyPlanRecommendedRemaining(
        dailyPlanByProjectId.get(String(currentRecommendedMonthlyId))
      ) > 0
    ) {
      recommendedForTimerId = currentRecommendedMonthlyId;
    } else {
      recommendedForTimerId = null;
    }
    if (recommendedForTimerId) {
      const idx = sortedProjects.findIndex(
        (p) => String(p.id) === String(recommendedForTimerId)
      );
      if (idx > 0) {
        const [recProj] = sortedProjects.splice(idx, 1);
        sortedProjects.unshift(recProj);
      }
    }

    sortedProjects.forEach((project) => {
      // First option for timer select with possible recommendation hint
      const o1 = document.createElement('option');
      o1.value = project.id;
      let label = project.name;
      // If this project is the recommended project, append a hint about today's remaining hours.
      if (
        recommendedForTimerId &&
        String(project.id) === String(recommendedForTimerId)
      ) {
        try {
          const dailyPlan = dailyPlanByProjectId.get(String(project.id));
          label +=
            ' (Recommended, ~' +
            formatRecommendationHours(
              getDailyPlanRecommendedRemaining(dailyPlan)
            ) +
            'h today)';
        } catch (err) {
          label += ' (Recommended)';
        }
      }
      o1.textContent = label;
      timerSelect.appendChild(o1);
      // Second option for manual entry select (no recommendation hint)
      const o2 = document.createElement('option');
      o2.value = project.id;
      o2.textContent = project.name;
      manualSelect.appendChild(o2);
    });
    if (entryFilterSelect) entryFilterSelect.value = entryProjectFilter;
    // Disable timer options for projects that already have a running timer
    timerSelect.querySelectorAll('option').forEach((opt) => {
      opt.disabled = runningProjectIds.has(String(opt.value));
    });

    // If the current selection is not startable, pick the first startable option.
    const selectedOpt =
      timerSelect.selectedOptions && timerSelect.selectedOptions.length > 0
        ? timerSelect.selectedOptions[0]
        : null;
    if (!selectedOpt || selectedOpt.disabled) {
      const firstEnabled = Array.from(timerSelect.options).find(
        (o) => o.value && !o.disabled
      );
      if (firstEnabled) timerSelect.value = firstEnabled.value;
    }
    const hasStartable = Array.from(timerSelect.options).some(
      (o) => o.value && !o.disabled
    );
    startBtn.disabled = !hasStartable;
    if (pinTimerPresetBtn) pinTimerPresetBtn.disabled = !hasStartable;
    renderTimerHints(
      timerSelect,
      recommendedForTimerId,
      dailyPlanByProjectId,
      runningProjectIds
    );
  }

  function updateTimerProjectAvailability() {
    const timerSelect = document.getElementById('timerProjectPro');
    if (!timerSelect) return;
    const runningIds = new Set(
      getRunningEntries().map((entry) => String(entry.projectId))
    );
    document
      .querySelectorAll('#recentTimersPro .timer-chip')
      .forEach((chip) => {
        chip.disabled = runningIds.has(chip.dataset.projectId);
      });
    const options = Array.from(timerSelect.options);
    options.forEach((option) => {
      option.disabled = runningIds.has(String(option.value));
    });
    if (timerSelect.selectedOptions[0]?.disabled) {
      const firstStartable = options.find(
        (option) => option.value && !option.disabled
      );
      if (firstStartable) timerSelect.value = firstStartable.value;
    }
    const hasStartable = options.some(
      (option) => option.value && !option.disabled
    );
    document.getElementById('startTimerBtnPro').disabled = !hasStartable;
    const pinButton = document.getElementById('pinTimerPresetBtnPro');
    if (pinButton) pinButton.disabled = !hasStartable;
  }

  function renderTimerHints(
    timerSelect,
    recommendedForTimerId,
    dailyPlanByProjectId,
    runningProjectIds
  ) {
    const recommendationEl = document.getElementById('timerRecommendationPro');
    if (recommendationEl) {
      const recommendedProject = data.projects.find(
        (project) => String(project.id) === String(recommendedForTimerId)
      );
      if (recommendedProject) {
        const dailyPlan = dailyPlanByProjectId.get(
          String(recommendedProject.id)
        );
        recommendationEl.textContent =
          'Recommended: ' +
          recommendedProject.name +
          ' - ' +
          formatRecommendationHours(
            getDailyPlanRecommendedRemaining(dailyPlan)
          ) +
          'h today';
        recommendationEl.style.display = '';
      } else {
        recommendationEl.textContent = '';
        recommendationEl.style.display = 'none';
      }
    }

    const recentEl = document.getElementById('recentTimersPro');
    if (!recentEl) return;
    recentEl.innerHTML = '';
    const startablePinned = getPinnedTimerShortcuts(runningProjectIds);
    const pinnedKeys = new Set(startablePinned.map(getTimerShortcutKey));
    const startableRecent = getRecentTimerShortcuts(runningProjectIds, {
      limit: 4,
      excludeKeys: pinnedKeys
    });
    if (!startablePinned.length && !startableRecent.length) {
      recentEl.style.display = 'none';
      return;
    }

    recentEl.style.display = '';
    const appendStartButton = (
      row,
      { project, description, focusFactor, id },
      { editable = false } = {}
    ) => {
      const focusText = formatFocusPercent(focusFactor);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'timer-chip';
      button.dataset.projectId = String(project.id);
      button.textContent = formatTimerPresetLabel(
        project,
        description,
        focusFactor
      );
      button.title =
        'Start ' +
        project.name +
        (description ? ' - ' + description : '') +
        ' at ' +
        focusText;
      button.addEventListener('click', () => {
        startTimerShortcut({ project, description, focusFactor });
      });
      if (editable && id) {
        let pressTimer = null;
        const clearPress = () => {
          if (pressTimer) clearTimeout(pressTimer);
          pressTimer = null;
        };
        button.addEventListener('pointerdown', () => {
          clearPress();
          pressTimer = setTimeout(() => {
            editTimerPreset(id);
            pressTimer = null;
          }, 650);
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach((eventName) => {
          button.addEventListener(eventName, clearPress);
        });
      }
      row.appendChild(button);
      return button;
    };
    const appendSection = (title, items, { pinned = false } = {}) => {
      if (!items.length) return;
      const label = document.createElement('div');
      label.className = 'timer-hint-label';
      label.textContent = title;
      recentEl.appendChild(label);
      const row = document.createElement('div');
      row.className = 'timer-chip-row';
      items.forEach((item) => {
        if (!pinned) {
          appendStartButton(row, item);
          return;
        }
        const group = document.createElement('div');
        group.className = 'timer-chip-group';
        appendStartButton(group, item, { editable: true });
        const upButton = document.createElement('button');
        upButton.type = 'button';
        upButton.className = 'timer-chip-unpin';
        upButton.textContent = 'Up';
        upButton.title = 'Move favorite up';
        upButton.addEventListener('click', () => {
          moveTimerPreset(item.id, -1);
        });
        group.appendChild(upButton);
        const downButton = document.createElement('button');
        downButton.type = 'button';
        downButton.className = 'timer-chip-unpin';
        downButton.textContent = 'Down';
        downButton.title = 'Move favorite down';
        downButton.addEventListener('click', () => {
          moveTimerPreset(item.id, 1);
        });
        group.appendChild(downButton);
        const editButton = document.createElement('button');
        editButton.type = 'button';
        editButton.className = 'timer-chip-unpin';
        editButton.textContent = 'Edit';
        editButton.title = 'Edit favorite timer';
        editButton.addEventListener('click', () => {
          editTimerPreset(item.id);
        });
        group.appendChild(editButton);
        const unpinButton = document.createElement('button');
        unpinButton.type = 'button';
        unpinButton.className = 'timer-chip-unpin';
        unpinButton.textContent = 'Unpin';
        unpinButton.title = 'Remove pinned timer';
        unpinButton.addEventListener('click', () => {
          removeTimerPreset(item.id);
        });
        group.appendChild(unpinButton);
        row.appendChild(group);
      });
      recentEl.appendChild(row);
    };

    appendSection('Pinned timers', startablePinned, { pinned: true });
    appendSection('Recent timers', startableRecent);
  }

  function isManualEntryFormOpen() {
    const panel = document.getElementById('manualEntryFormPro');
    return (
      activeSectionId === 'entries' &&
      panel &&
      !panel.classList.contains('hidden')
    );
  }

  function openManualEntryForm() {
    const panel = document.getElementById('manualEntryFormPro');
    if (!panel) return;
    panel.classList.remove('hidden');
    document.getElementById('entries')?.classList.add('manual-entry-active');
    renderMobileNowBar();
    if (!isMobileViewport()) return;
    window.requestAnimationFrame(() => {
      panel.scrollIntoView({ block: 'start', behavior: 'auto' });
      const focusTarget =
        document.getElementById('manualProjectPro') ||
        document.getElementById('manualDescriptionPro');
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    });
  }

  function closeManualEntryForm({ reset = true, updateNowBar = true } = {}) {
    const panel = document.getElementById('manualEntryFormPro');
    if (!panel) return;
    panel.classList.add('hidden');
    document.getElementById('entries')?.classList.remove('manual-entry-active');
    if (reset) document.getElementById('manualFormPro')?.reset();
    if (updateNowBar) renderMobileNowBar();
  }

  // Manual entry add/cancel
  document
    .getElementById('addManualEntryBtnPro')
    .addEventListener('click', openManualEntryForm);
  document
    .getElementById('cancelManualBtnPro')
    .addEventListener('click', () => {
      closeManualEntryForm();
    });

  function applyProjectRoundingToWallSeconds(wallSeconds, project) {
    const roundingMinutes = Number(project && project.roundingMinutes);
    if (!Number.isFinite(roundingMinutes) || roundingMinutes <= 0) {
      return Math.floor(wallSeconds);
    }
    const minutesVal = wallSeconds / 60;
    const roundedMinutes =
      Math.round(minutesVal / roundingMinutes) * roundingMinutes;
    return Math.max(0, Math.floor(roundedMinutes * 60));
  }

  function createManualEntry({
    projectId,
    description = '',
    startValue = '',
    endValue = '',
    hoursValue = '',
    focusFactor = DEFAULT_FOCUS_FACTOR,
    now = new Date()
  } = {}) {
    if (!projectId) {
      showToast('Choose a project before logging time.');
      return null;
    }
    const project = data.projects.find(
      (p) => String(p.id) === String(projectId)
    );
    if (!project) {
      showToast('Choose a valid project.');
      return null;
    }
    const hoursVal = Number(hoursValue);
    const hasStart = !!startValue;
    const hasEnd = !!endValue;
    const hasHours = Number.isFinite(hoursVal) && hoursVal > 0;
    const parsedStart = hasStart ? parseDateTimeInput(startValue) : null;
    const parsedEnd = hasEnd ? parseDateTimeInput(endValue) : null;
    if (hasStart && !parsedStart) {
      showToast('Enter a valid manual start time.');
      return null;
    }
    if (hasEnd && !parsedEnd) {
      showToast('Enter a valid manual end time.');
      return null;
    }
    if (!hasHours && !(parsedStart && parsedEnd)) {
      showToast('Enter hours or both start and end times.');
      return null;
    }

    let startTime;
    let endTime;
    let wallSeconds;
    if (parsedStart && parsedEnd) {
      if (parsedEnd <= parsedStart) {
        showToast('Manual end time must be after start time.');
        return null;
      }
      if (parsedEnd > now) {
        showToast('Manual end time cannot be in the future.');
        return null;
      }
      startTime = parsedStart;
      endTime = parsedEnd;
      wallSeconds = (parsedEnd - parsedStart) / 1000;
    } else {
      wallSeconds = hoursVal * 3600;
      wallSeconds = applyProjectRoundingToWallSeconds(wallSeconds, project);
      if (parsedStart) {
        startTime = parsedStart;
        endTime = new Date(startTime.getTime() + wallSeconds * 1000);
      } else if (parsedEnd) {
        endTime = parsedEnd;
        startTime = new Date(endTime.getTime() - wallSeconds * 1000);
      } else {
        endTime = now;
        startTime = new Date(endTime.getTime() - wallSeconds * 1000);
      }
      if (endTime > now) {
        showToast('Manual end time cannot be in the future.');
        return null;
      }
    }

    wallSeconds = applyProjectRoundingToWallSeconds(wallSeconds, project);
    const normalizedFocus = normalizeFocusFactor(focusFactor);
    const durationSeconds = Math.floor(wallSeconds * normalizedFocus);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      showToast('Manual entry duration must be greater than zero.');
      return null;
    }
    const newEntry = {
      id: uuid(),
      projectId,
      description: String(description || '').trim(),
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
      duration: durationSeconds,
      elapsedSeconds: Math.floor(wallSeconds),
      focusFactor: normalizedFocus,
      manualFactor: normalizedFocus,
      source: 'manual',
      manual: true,
      isRunning: false,
      createdAt: now.toISOString()
    };
    data.entries.push(newEntry);
    saveData();
    refreshAllViews();
    return newEntry;
  }

  function parseQuickLogDate(rawText) {
    const text = String(rawText || '').trim();
    const dateMatch = text.match(/\b(\d{4}-\d{2}-\d{2}|today|yesterday)\b/i);
    if (!dateMatch) return { text, endTime: new Date() };
    const token = dateMatch[1].toLowerCase();
    const rest = `${text.slice(0, dateMatch.index)} ${text.slice(
      dateMatch.index + dateMatch[0].length
    )}`
      .replace(/\s+/g, ' ')
      .trim();
    if (token === 'today') return { text: rest, endTime: new Date() };
    const endTime = new Date();
    if (token === 'yesterday') {
      endTime.setDate(endTime.getDate() - 1);
      endTime.setHours(17, 0, 0, 0);
      return { text: rest, endTime };
    }
    const parsed = parseLocalDateString(token);
    if (!parsed) return { text, endTime: new Date() };
    parsed.setHours(17, 0, 0, 0);
    return { text: rest, endTime: parsed };
  }

  function normalizeQuickLogPhrase(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function getQuickLogProjectAliases(project) {
    const aliases = new Set();
    const name = normalizeQuickLogPhrase(project && project.name);
    const client = normalizeQuickLogPhrase(project && project.client);
    if (name) {
      aliases.add(name);
      const firstWord = name.split(' ')[0];
      if (firstWord && firstWord.length >= 3) aliases.add(firstWord);
    }
    if (client && client.length >= 3) aliases.add(client);
    return Array.from(aliases).sort((a, b) => b.length - a.length);
  }

  function findQuickLogProject(text) {
    const normalizedText = normalizeQuickLogPhrase(text);
    const candidates = getActiveProjects()
      .slice()
      .sort((a, b) => String(b.name).length - String(a.name).length);
    for (const project of candidates) {
      const aliases = getQuickLogProjectAliases(project);
      for (const alias of aliases) {
        if (!alias) continue;
        const exact = normalizedText === alias;
        const prefix = normalizedText.startsWith(alias + ' ');
        const suffix = normalizedText.endsWith(' ' + alias);
        const contained = normalizedText.includes(` ${alias} `);
        if (exact || prefix || suffix || contained) {
          return { project, alias };
        }
      }
    }
    return null;
  }

  function removeQuickLogAlias(text, alias) {
    const words = normalizeQuickLogPhrase(alias).split(' ').filter(Boolean);
    if (!words.length) return String(text || '').trim();
    let result = String(text || '').trim();
    words.forEach((word) => {
      const pattern = new RegExp(
        `(^|\\s)${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`,
        'i'
      );
      result = result.replace(pattern, ' ');
    });
    return result.replace(/\s+/g, ' ').trim();
  }

  function parseQuickLogInput(value) {
    const match = String(value || '').match(
      /^\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\s+(.+?)\s*$/i
    );
    if (!match) {
      return {
        ok: false,
        reason: 'Use a format like "1.5h Project name description yesterday".'
      };
    }
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const hours = unit.startsWith('m') ? amount / 60 : amount;
    if (!Number.isFinite(hours) || hours <= 0) {
      return { ok: false, reason: 'Quick log duration must be positive.' };
    }
    const dated = parseQuickLogDate(match[3]);
    const projectMatch = findQuickLogProject(dated.text);
    if (!projectMatch) {
      return {
        ok: false,
        reason: 'Mention an active project name, client, or project keyword.'
      };
    }
    const description = removeQuickLogAlias(dated.text, projectMatch.alias);
    return {
      ok: true,
      project: projectMatch.project,
      description,
      hours,
      endTime: dated.endTime
    };
  }

  function getQuickLogDateEndTime(dateKey) {
    const endTime = new Date();
    if (dateKey === 'yesterday') {
      endTime.setDate(endTime.getDate() - 1);
      endTime.setHours(17, 0, 0, 0);
    } else if (dateKey && dateKey !== 'today') {
      const parsed = parseLocalDateString(dateKey);
      if (parsed) {
        parsed.setHours(17, 0, 0, 0);
        return parsed;
      }
    }
    return endTime;
  }

  function openMobileQuickLogSheet(seedText = '') {
    updateRecentDescriptionOptions();
    const sheet = createMobileSheet('Quick log', {
      className: 'mobile-quick-log-sheet',
      description: 'Paste or dictate a log, or use the structured controls.'
    });
    const projectOptions = getActiveProjects();
    const listId = `mobileQuickLogProjects-${uuid()}`;
    const rawLabel = document.createElement('label');
    rawLabel.className = 'mobile-sheet-field';
    rawLabel.textContent = 'Dictation';
    const rawInput = document.createElement('textarea');
    rawInput.rows = 3;
    rawInput.value = seedText;
    rawInput.setAttribute('aria-label', 'Dictation quick log');
    rawInput.placeholder = '1.5h client call yesterday alpha';
    rawLabel.appendChild(rawInput);
    sheet.body.appendChild(rawLabel);

    const structured = document.createElement('div');
    structured.className = 'mobile-quick-log-structured';
    const projectLabel = document.createElement('label');
    projectLabel.className = 'mobile-sheet-field';
    projectLabel.textContent = 'Project';
    const projectInput = document.createElement('input');
    projectInput.setAttribute('aria-label', 'Project autocomplete');
    projectInput.setAttribute('list', listId);
    projectInput.placeholder = 'Project or client';
    const dataList = document.createElement('datalist');
    dataList.id = listId;
    projectOptions.forEach((project) => {
      const option = document.createElement('option');
      option.value = project.name;
      dataList.appendChild(option);
    });
    projectLabel.appendChild(projectInput);
    projectLabel.appendChild(dataList);
    structured.appendChild(projectLabel);

    const durationLabel = document.createElement('label');
    durationLabel.className = 'mobile-sheet-field';
    durationLabel.textContent = 'Duration';
    const durationRow = document.createElement('div');
    durationRow.className = 'mobile-stepper-row';
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'btn secondary';
    minus.textContent = '-15m';
    const durationInput = document.createElement('input');
    durationInput.type = 'number';
    durationInput.min = '0';
    durationInput.step = '0.25';
    durationInput.value = '1';
    durationInput.setAttribute('aria-label', 'Duration hours');
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'btn secondary';
    plus.textContent = '+15m';
    const adjustDuration = (delta) => {
      const current = Number(durationInput.value) || 0;
      durationInput.value = Math.max(0.25, current + delta).toFixed(2);
      renderPreview();
    };
    minus.addEventListener('click', () => adjustDuration(-0.25));
    plus.addEventListener('click', () => adjustDuration(0.25));
    durationRow.appendChild(minus);
    durationRow.appendChild(durationInput);
    durationRow.appendChild(plus);
    durationLabel.appendChild(durationRow);
    structured.appendChild(durationLabel);

    const descriptionLabel = document.createElement('label');
    descriptionLabel.className = 'mobile-sheet-field';
    descriptionLabel.textContent = 'Description';
    const descriptionInput = document.createElement('input');
    descriptionInput.setAttribute('aria-label', 'Quick log description');
    descriptionInput.placeholder = 'What did you do?';
    descriptionLabel.appendChild(descriptionInput);
    structured.appendChild(descriptionLabel);

    let dateKey = 'today';
    const chips = document.createElement('div');
    chips.className = 'mobile-date-chip-row';
    [
      ['today', 'Today'],
      ['yesterday', 'Yesterday']
    ].forEach(([value, label]) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `btn secondary mobile-date-chip${value === dateKey ? ' active' : ''}`;
      chip.textContent = label;
      chip.addEventListener('click', () => {
        dateKey = value;
        chips.querySelectorAll('.mobile-date-chip').forEach((button) => {
          button.classList.toggle('active', button === chip);
        });
        renderPreview();
      });
      chips.appendChild(chip);
    });
    structured.appendChild(chips);
    sheet.body.appendChild(structured);

    const preview = document.createElement('div');
    preview.className = 'mobile-quick-log-preview';
    preview.setAttribute('aria-live', 'polite');
    sheet.body.appendChild(preview);

    function findStructuredProject() {
      const typed = normalizeQuickLogPhrase(projectInput.value);
      return (
        projectOptions.find((project) =>
          getQuickLogProjectAliases(project).some((alias) => alias === typed)
        ) ||
        projectOptions.find(
          (project) => normalizeQuickLogPhrase(project.name) === typed
        ) ||
        null
      );
    }

    function getSheetQuickLogPayload() {
      const raw = rawInput.value.trim();
      if (raw) return parseQuickLogInput(raw);
      const project = findStructuredProject();
      const hours = Number(durationInput.value);
      if (!project) {
        return { ok: false, reason: 'Choose a project.' };
      }
      if (!Number.isFinite(hours) || hours <= 0) {
        return { ok: false, reason: 'Enter a positive duration.' };
      }
      return {
        ok: true,
        project,
        hours,
        description: descriptionInput.value.trim(),
        endTime: getQuickLogDateEndTime(dateKey)
      };
    }

    function renderPreview() {
      const parsed = getSheetQuickLogPayload();
      if (!parsed.ok) {
        preview.className = 'mobile-quick-log-preview risk';
        preview.textContent = parsed.reason;
        return;
      }
      preview.className = 'mobile-quick-log-preview';
      preview.textContent = `${parsed.hours.toFixed(2)}h - ${parsed.project.name}${parsed.description ? ` - ${parsed.description}` : ''} - ${formatLocalDateString(parsed.endTime)}`;
    }

    [rawInput, projectInput, durationInput, descriptionInput].forEach(
      (input) => {
        input.addEventListener('input', renderPreview);
        input.addEventListener('change', renderPreview);
      }
    );
    renderPreview();

    sheet.addAction('Log entry', 'primary', () => {
      const parsed = getSheetQuickLogPayload();
      if (!parsed.ok) {
        showToast(parsed.reason);
        renderPreview();
        return;
      }
      const entry = createManualEntry({
        projectId: parsed.project.id,
        description: parsed.description,
        endValue: toDateTimeInputValue(parsed.endTime),
        hoursValue: parsed.hours,
        focusFactor: DEFAULT_FOCUS_FACTOR,
        now: new Date()
      });
      if (!entry) return;
      sheet.close();
      showToast(
        `Logged ${parsed.hours.toFixed(2)}h to ${parsed.project.name}.`
      );
    });
    sheet.addAction('Cancel', 'secondary', sheet.close);
  }

  document.getElementById('manualFormPro').addEventListener('submit', (e) => {
    e.preventDefault();
    const projectId = document.getElementById('manualProjectPro').value;
    const description = document
      .getElementById('manualDescriptionPro')
      .value.trim();
    const startValue = document.getElementById('manualStartPro').value;
    const endValue = document.getElementById('manualEndPro').value;
    const focusFactor = normalizeFocusFactor(
      document.getElementById('manualFactorPro').value
    );
    const entry = createManualEntry({
      projectId,
      description,
      startValue,
      endValue,
      hoursValue: document.getElementById('manualHoursPro').value,
      focusFactor
    });
    if (!entry) return;
    e.target.reset();
    closeManualEntryForm({ reset: false });
    showToast('Manual entry logged.');
  });

  const quickLogForm = document.getElementById('quickLogForm');
  const quickLogInput = document.getElementById('quickLogInput');
  if (quickLogForm && quickLogInput) {
    quickLogForm.addEventListener('submit', (event) => {
      event.preventDefault();
      if (isMobileViewport()) {
        openMobileQuickLogSheet(quickLogInput.value);
        quickLogInput.value = '';
        return;
      }
      const parsed = parseQuickLogInput(quickLogInput.value);
      if (!parsed.ok) {
        showToast(parsed.reason);
        return;
      }
      const endValue = toDateTimeInputValue(parsed.endTime);
      const entry = createManualEntry({
        projectId: parsed.project.id,
        description: parsed.description,
        endValue,
        hoursValue: parsed.hours,
        focusFactor: DEFAULT_FOCUS_FACTOR,
        now: new Date()
      });
      if (!entry) return;
      quickLogInput.value = '';
      showToast(
        `Logged ${parsed.hours.toFixed(2)}h to ${parsed.project.name}.`
      );
    });
  }

  // Toggle between showing all entries and only recent entries (last 30 days). When
  // showing only recent entries, the button text reads "Show All". When
  // showing all entries, it reads "Show Recent". Clicking the button
  // toggles the view and re-renders the entries table.
  const toggleEntriesBtn = document.getElementById('toggleEntriesViewBtn');
  function updateEntriesViewToggleLabel() {
    if (!toggleEntriesBtn) return;
    toggleEntriesBtn.textContent = showAllEntries ? 'Show Recent' : 'Show All';
  }
  if (toggleEntriesBtn) {
    updateEntriesViewToggleLabel();
    toggleEntriesBtn.addEventListener('click', () => {
      showAllEntries = !showAllEntries;
      updateEntriesViewToggleLabel();
      updateEntriesTable();
    });
  }
  const toggleEntryGroupingBtn = document.getElementById(
    'toggleEntryGroupingBtn'
  );
  function updateEntryGroupingToggleLabel() {
    if (!toggleEntryGroupingBtn) return;
    toggleEntryGroupingBtn.textContent = ensureUsagePreferences().groupEntries
      ? 'Show Raw'
      : 'Group Entries';
  }
  if (toggleEntryGroupingBtn) {
    updateEntryGroupingToggleLabel();
    toggleEntryGroupingBtn.addEventListener('click', () => {
      const preferences = ensureUsagePreferences();
      preferences.groupEntries = !preferences.groupEntries;
      expandedEntryGroupIds.clear();
      saveData();
      updateEntryGroupingToggleLabel();
      updateEntriesTable();
    });
  }
  const entryProjectFilterSelect =
    document.getElementById('entryProjectFilter');
  if (entryProjectFilterSelect) {
    entryProjectFilterSelect.addEventListener('change', () => {
      entryProjectFilter = entryProjectFilterSelect.value || '';
      updateEntriesTable();
    });
  }
  const entrySearchInput = document.getElementById('entrySearchInput');
  if (entrySearchInput) {
    entrySearchInput.addEventListener('input', () => {
      entrySearchQuery = entrySearchInput.value.trim().toLowerCase();
      updateEntriesTable();
    });
  }
  const entryDateFromInput = document.getElementById('entryDateFromInput');
  const entryDateToInput = document.getElementById('entryDateToInput');
  const entryDateClearBtn = document.getElementById('entryDateClearBtn');
  const entryDateQuickFilters = document.getElementById(
    'entryDateQuickFilters'
  );
  const billingPresetSelect = document.getElementById('billingPresetSelect');
  const saveBillingViewBtn = document.getElementById('saveBillingViewBtn');
  const deleteBillingViewBtn = document.getElementById('deleteBillingViewBtn');
  function syncEntryDateFilterControls() {
    if (entryDateFromInput && entryDateFromInput.value !== entryDateFrom) {
      entryDateFromInput.value = entryDateFrom;
    }
    if (entryDateToInput && entryDateToInput.value !== entryDateTo) {
      entryDateToInput.value = entryDateTo;
    }
    if (entryDateClearBtn) {
      entryDateClearBtn.disabled = !entryDateFrom && !entryDateTo;
    }
  }

  function getRecommendedProjectForToday() {
    const nowTime = new Date();
    const activeProjects = data.projects.filter((project) =>
      isProjectActive(project, nowTime)
    );
    if (!activeProjects.length) return null;
    const perProjectStats = activeProjects.map((project) => ({
      project,
      stats: computeProjectStats(project)
    }));
    const weekContext = getCurrentWeekPlanningContext(nowTime);
    const dailyPlanByProjectId = new Map(
      perProjectStats.map((item) => [
        String(item.project.id),
        getProjectDailyPlan(item.project, item.stats, weekContext)
      ])
    );
    applyPortfolioDailyCredit(dailyPlanByProjectId);
    const recommendation = getRecommendedProjectEntry(
      perProjectStats,
      dailyPlanByProjectId
    );
    if (!recommendation) return null;
    return {
      ...recommendation,
      dailyPlan: dailyPlanByProjectId.get(String(recommendation.project.id))
    };
  }

  function getBackupFreshnessLabel() {
    if (backupConflict) return 'Backup conflict';
    if (!data.lastBackupAt) return 'Backup not set';
    return `Backup ${formatRelativeTime(data.lastBackupAt)}`;
  }

  function getMobileSyncState() {
    const fsSupported =
      typeof window !== 'undefined' && !!window.showDirectoryPicker;
    if (backupConflict) {
      return {
        state: 'conflict',
        label: 'Conflict',
        detail: 'Backup folder has newer data'
      };
    }
    if (!fsSupported) {
      return {
        state: 'unsupported',
        label: 'Unsupported',
        detail: 'Folder backup is unavailable here'
      };
    }
    const updatedAt = data && data.updatedAt ? new Date(data.updatedAt) : null;
    const backupAt =
      data && data.lastBackupAt ? new Date(data.lastBackupAt) : null;
    const stale =
      needsBackup ||
      !backupAt ||
      Number.isNaN(backupAt.getTime()) ||
      (updatedAt &&
        !Number.isNaN(updatedAt.getTime()) &&
        updatedAt.getTime() > backupAt.getTime());
    if (stale) {
      return {
        state: 'needs-backup',
        label: 'Needs backup',
        detail: data.lastBackupAt
          ? `Last backup ${formatRelativeTime(data.lastBackupAt)}`
          : 'No backup yet'
      };
    }
    return {
      state: 'backed-up',
      label: 'Backed up',
      detail: `Synced ${formatRelativeTime(data.lastBackupAt)}`
    };
  }

  function getPwaMobileDetail() {
    if (
      pendingServiceWorkerRegistration &&
      pendingServiceWorkerRegistration.waiting
    ) {
      return 'Update ready';
    }
    if (pendingInstallPrompt) return 'Install ready';
    return `Offline ${offlineShellStatus}`;
  }

  function triggerServiceWorkerUpdate() {
    if (
      pendingServiceWorkerRegistration &&
      pendingServiceWorkerRegistration.waiting
    ) {
      reloadAfterServiceWorkerUpdate = true;
      pendingServiceWorkerRegistration.waiting.postMessage({
        type: 'SKIP_WAITING'
      });
      return true;
    }
    return false;
  }

  function renderMobileSyncStatus() {
    const panel = document.getElementById('mobileSyncStatus');
    if (!panel) return;
    panel.innerHTML = '';
    panel.className = 'mobile-sync-status hidden';
  }

  function renderMobileMostUsedTimers(container, runningProjectIds) {
    const shortcuts = getMostUsedTimerShortcuts(runningProjectIds, {
      limit: 4,
      minCount: 2
    });
    if (!shortcuts.length) return;
    const section = document.createElement('div');
    section.className = 'mobile-today-section';
    const title = document.createElement('div');
    title.className = 'mobile-today-section-title';
    title.textContent = 'Most used timers';
    section.appendChild(title);
    const list = document.createElement('div');
    list.className = 'mobile-quick-timer-list';
    shortcuts.forEach((shortcut) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mobile-quick-timer';
      const label = document.createElement('strong');
      label.textContent = shortcut.project.name;
      const meta = document.createElement('span');
      meta.textContent = [
        shortcut.description,
        formatFocusPercent(shortcut.focusFactor),
        `${shortcut.count}x`
      ]
        .filter(Boolean)
        .join(' - ');
      button.appendChild(label);
      button.appendChild(meta);
      button.title =
        'Start ' +
        shortcut.project.name +
        (shortcut.description ? ' - ' + shortcut.description : '') +
        ' at ' +
        formatFocusPercent(shortcut.focusFactor);
      button.addEventListener('click', () => {
        startTimerShortcut(shortcut, { navigate: true });
      });
      list.appendChild(button);
    });
    section.appendChild(list);
    container.appendChild(section);
  }

  function getReviewBounds(scope) {
    if (scope === 'week') return getWeekBounds(0);
    return getDayBounds(-1);
  }

  function getEntryReviewData(scope = 'yesterday') {
    const bounds = getReviewBounds(scope);
    const from = parseLocalDateString(bounds.from);
    const to = addLocalDays(parseLocalDateString(bounds.to), 1);
    const entries = data.entries.filter((entry) =>
      entryOverlapsDateRange(entry, from, to)
    );
    const missingDescriptions = entries.filter(
      (entry) => !entry.isRunning && !String(entry.description || '').trim()
    );
    const longEntries = entries.filter(
      (entry) => !entry.isRunning && (Number(entry.duration) || 0) >= 4 * 3600
    );
    const staleRunning = entries.filter(
      (entry) => entry.isRunning && getRunningTimerWarnings(entry).length
    );
    const days = [];
    for (
      let cursor = new Date(from);
      cursor < to;
      cursor = addLocalDays(cursor, 1)
    ) {
      const dayStart = new Date(cursor);
      const dayEnd = addLocalDays(dayStart, 1);
      const hasEntries = entries.some((entry) =>
        entryOverlapsDateRange(entry, dayStart, dayEnd)
      );
      if (!hasEntries) days.push(formatLocalDateString(dayStart));
    }
    return {
      scope,
      bounds,
      entries,
      missingDescriptions,
      longEntries,
      staleRunning,
      emptyDays: days
    };
  }

  function openEntryReviewSheet(scope = 'yesterday') {
    const review = getEntryReviewData(scope);
    const sheet = createMobileSheet(
      scope === 'week' ? 'Review this week' : 'Review yesterday',
      {
        className: 'mobile-entry-review-sheet',
        description: `${review.bounds.from} to ${review.bounds.to}`
      }
    );
    const summary = document.createElement('div');
    summary.className = 'mobile-review-summary';
    [
      [`${review.entries.length} entries`, 'Entries'],
      [`${review.missingDescriptions.length}`, 'Missing descriptions'],
      [`${review.longEntries.length}`, 'Long entries'],
      [`${review.emptyDays.length}`, 'Empty days']
    ].forEach(([value, label]) => {
      const item = document.createElement('div');
      item.className = 'today-command-item';
      const span = document.createElement('span');
      span.textContent = label;
      const strong = document.createElement('strong');
      strong.textContent = value;
      item.appendChild(span);
      item.appendChild(strong);
      summary.appendChild(item);
    });
    sheet.body.appendChild(summary);
    const list = document.createElement('div');
    list.className = 'mobile-review-list';
    const addReviewAction = (text, label, action) => {
      const row = document.createElement('div');
      row.className = 'mobile-review-row';
      const copy = document.createElement('span');
      copy.textContent = text;
      row.appendChild(copy);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn secondary';
      button.textContent = label;
      button.addEventListener('click', () => {
        sheet.close();
        action();
      });
      row.appendChild(button);
      list.appendChild(row);
    };
    review.missingDescriptions.slice(0, 3).forEach((entry) => {
      const project = getEntryProject(entry);
      addReviewAction(
        `${project ? project.name : 'Entry'} is missing a description.`,
        'Edit',
        () => editStoppedEntry(entry.id)
      );
    });
    review.longEntries.slice(0, 3).forEach((entry) => {
      const project = getEntryProject(entry);
      addReviewAction(
        `${project ? project.name : 'Entry'} is ${formatDuration(entry.duration || 0)}.`,
        'Split',
        () => splitStoppedEntry(entry.id)
      );
    });
    review.emptyDays.slice(0, 3).forEach((day) => {
      addReviewAction(`${day} has no tracked entries.`, 'Quick log', () =>
        openMobileQuickLogSheet(`1h ${day}`)
      );
    });
    if (!list.childElementCount) {
      const empty = document.createElement('p');
      empty.textContent = 'No review issues found.';
      list.appendChild(empty);
    }
    sheet.body.appendChild(list);
    sheet.addAction('Open Entries', 'primary', () => {
      sheet.close();
      activateSection('entries');
      applyEntryFilterSnapshot({
        ...getCurrentEntryFilterSnapshot(),
        from: review.bounds.from,
        to: review.bounds.to,
        showAll: true
      });
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function openMobileSyncWizard() {
    const sheet = createMobileSheet('Sync setup', {
      className: 'mobile-sync-wizard-sheet',
      description:
        'Choose a folder, write a backup, verify it, then resolve conflicts if needed.'
    });
    const render = () => {
      sheet.body.innerHTML = '';
      const state = getMobileSyncState();
      const status = document.createElement('div');
      status.className = `mobile-sync-wizard-status ${state.state}`;
      const statusLabel = document.createElement('strong');
      statusLabel.textContent = state.label;
      const statusDetail = document.createElement('span');
      statusDetail.textContent = `${state.detail} - ${getPwaMobileDetail()}`;
      status.appendChild(statusLabel);
      status.appendChild(statusDetail);
      sheet.body.appendChild(status);
      const steps = document.createElement('div');
      steps.className = 'mobile-sync-wizard-steps';
      const addStep = (label, detail, action, disabled = false) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'mobile-sync-step';
        row.disabled = disabled;
        const rowLabel = document.createElement('strong');
        rowLabel.textContent = label;
        const rowDetail = document.createElement('span');
        rowDetail.textContent = detail;
        row.appendChild(rowLabel);
        row.appendChild(rowDetail);
        row.addEventListener('click', async () => {
          await action();
          renderMobileSyncStatus();
          render();
        });
        steps.appendChild(row);
      };
      addStep(
        backupDirHandle ? 'Folder selected' : 'Choose folder',
        backupDirHandle
          ? backupDirHandle.name || data.backupDirName || 'Backup folder ready'
          : 'Pick a cloud-synced folder for automatic backups',
        () => chooseBackupDir({ activateSync: true }),
        !window.showDirectoryPicker
      );
      addStep(
        'Write backup',
        data.lastBackupAt
          ? `Last backup ${formatRelativeTime(data.lastBackupAt)}`
          : 'No backup written yet',
        () => saveBackupToDir({ promptOnConflict: true }),
        !backupDirHandle || backupPermissionState !== 'granted'
      );
      addStep(
        'Verify backup',
        data.lastBackupVerifiedAt
          ? `Verified ${formatRelativeTime(data.lastBackupVerifiedAt)}`
          : 'Read latest backup, manifest, and snapshot back',
        () => verifyBackupRoundTrip(),
        !backupDirHandle || backupPermissionState !== 'granted'
      );
      addStep(
        backupConflict ? 'Resolve conflict' : 'Conflict check',
        backupConflict
          ? formatBackupConflictWarning(backupConflict)
          : 'No newer backup detected',
        () => restoreLatestBackupFromDir(),
        !backupConflict
      );
      sheet.body.appendChild(steps);
    };
    render();
    sheet.addAction('Open Backup', 'primary', () => {
      sheet.close();
      activateSection('importExport');
    });
    sheet.addAction('Close', 'secondary', sheet.close);
  }

  function renderMobileTodayCommandPanel({
    panel,
    runningEntries,
    activeEntries,
    stats,
    recommendation
  }) {
    if (!isMobileViewport()) return false;
    panel.classList.add('mobile-today-panel');
    const running = runningEntries[0] || null;
    const runningProject = running ? getEntryProject(running) : null;
    const workoutSummary = getWorkoutMobileSummary();
    const codexUsage = getCodexUsageSummary();
    const codexTopPerformance = hasCodexEntries()
      ? getCodexTopPerformanceState()
      : null;
    ensureWealthData();
    const wealthFreshness = calculateWealthFreshness(
      data.wealthHistory,
      new Date(),
      data.wealthSettings
    );
    const header = document.createElement('div');
    header.className = 'mobile-today-header';
    const title = document.createElement('div');
    title.className = 'today-command-title';
    title.textContent = 'Today';
    header.appendChild(title);
    const target = document.createElement('div');
    target.className = 'today-command-meta';
    target.textContent = `${formatDuration(Math.round(stats.todayHours * 3600))} / ${stats.dailyTarget.toFixed(1)}h`;
    header.appendChild(target);
    panel.appendChild(header);

    const primary = document.createElement('div');
    primary.className = 'mobile-today-primary';
    const appendTodayCard = (label, value, className, onClick, detail = '') => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `mobile-today-card${className ? ` ${className}` : ''}`;
      const span = document.createElement('span');
      span.textContent = label;
      const strong = document.createElement('strong');
      strong.textContent = value;
      card.appendChild(span);
      card.appendChild(strong);
      if (detail) {
        const small = document.createElement('small');
        small.className = 'mobile-today-card-detail';
        small.textContent = detail;
        card.appendChild(small);
      }
      card.addEventListener('click', onClick);
      primary.appendChild(card);
      return card;
    };
    appendTodayCard(
      running ? 'Running now' : 'Timer',
      running ? runningProject?.name || 'Running timer' : 'No active timer',
      running ? 'warm' : '',
      () => activateSection('timer')
    );
    appendTodayCard(
      'Next',
      recommendation
        ? recommendation.project.name
        : activeEntries.length
          ? `${activeEntries.length} active`
          : 'Caught up',
      'primary',
      () => {
        if (recommendation) {
          startTimerShortcut(
            {
              project: recommendation.project,
              description: '',
              focusFactor: DEFAULT_FOCUS_FACTOR
            },
            { navigate: true }
          );
        } else {
          activateSection('timer');
        }
      }
    );
    appendTodayCard(
      'Target',
      `${formatDuration(Math.round(stats.todayHours * 3600))} / ${stats.dailyTarget.toFixed(1)}h`,
      '',
      () => activateSection('timer')
    );
    appendTodayCard(
      'Daily workout target',
      workoutSummary.label,
      workoutSummary.tone,
      () => openMobileWorkoutSheet(getFavoriteWorkoutPreset())
    );
    if (codexUsage) {
      const codexCard = appendTodayCard(
        'Codex',
        codexUsage.remainingLabel || codexUsage.value,
        `codex ${codexUsage.tone}`.trim(),
        () => activateSection('codex'),
        Number.isFinite(codexUsage.remainingPercent)
          ? `Remaining - ${codexUsage.todayDetail}`
          : codexUsage.todayValue
      );
      appendCodexUsageProgress(codexCard, codexUsage);
    }
    if (codexTopPerformance) {
      const topRow = codexTopPerformance.row;
      const topCard = appendTodayCard(
        'Top Codex (30d)',
        formatCodexTopPerformanceLabel(topRow, codexTopPerformance),
        `codex-performance${topRow ? '' : ' muted'}`,
        () => activateSection('codex'),
        formatCodexTopPerformanceDetail(topRow, codexTopPerformance)
      );
      appendCodexTopPerformanceRows(topCard, codexTopPerformance);
    }
    panel.appendChild(primary);

    const runningProjectIds = new Set(
      runningEntries.map((entry) => String(entry.projectId))
    );
    renderMobileMostUsedTimers(panel, runningProjectIds);

    const actions = document.createElement('div');
    actions.className = 'mobile-today-actions';
    const nextTimerShortcut = getStartableTimerShortcuts({
      recommendation,
      runningProjectIds,
      limit: 1
    })[0];
    const actionConfigs = [];
    if (nextTimerShortcut) {
      actionConfigs.push([
        'Start next',
        'primary',
        () => startTimerShortcut(nextTimerShortcut, { navigate: true })
      ]);
    }
    actionConfigs.push([
      'Timer',
      nextTimerShortcut ? 'secondary' : 'primary',
      () => activateSection('timer')
    ]);
    actionConfigs.forEach(([label, variant, action]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn ${variant}`;
      button.textContent = label;
      button.addEventListener('click', action);
      actions.appendChild(button);
    });
    panel.appendChild(actions);

    if (
      wealthFreshness.status === 'stale' &&
      data.wealthSettings?.remindersEnabled !== false
    ) {
      const reminder = document.createElement('button');
      reminder.type = 'button';
      reminder.className = 'btn secondary mobile-today-wealth-reminder';
      reminder.textContent = 'Wealth total needs an update';
      reminder.setAttribute(
        'aria-label',
        `Wealth total needs an update. Last recorded ${wealthFreshness.actualDate}.`
      );
      reminder.addEventListener('click', () => {
        activateSection('grocery');
        window.setTimeout(() => openMobileWealthUpdateSheet(), 0);
      });
      panel.appendChild(reminder);
    }

    return true;
  }

  function renderTodayCommandPanel() {
    const panel = document.getElementById('todayCommandPanel');
    if (!panel) return;
    syncTodayCommandPanelVisibility();
    if (!shouldShowTodayCommandPanel()) return;
    panel.innerHTML = '';
    panel.classList.remove('mobile-today-panel');
    const runningEntries = getRunningEntries();
    const activeEntries = getActiveRunningEntries();
    const stats = computeGlobalStats();
    const recommendation = getRecommendedProjectForToday();
    const settings = ensureReminderSettings();
    if (
      renderMobileTodayCommandPanel({
        panel,
        runningEntries,
        activeEntries,
        stats,
        recommendation,
        settings
      })
    ) {
      return;
    }

    const audit = getLocalDataAudit();
    const codexTopPerformance = hasCodexEntries()
      ? getCodexTopPerformanceState()
      : null;

    const header = document.createElement('div');
    header.className = 'today-command-header';
    const title = document.createElement('div');
    title.className = 'today-command-title';
    title.textContent = 'Today';
    header.appendChild(title);
    const meta = document.createElement('div');
    meta.className = 'today-command-meta';
    meta.textContent = `${formatDuration(Math.round(stats.todayHours * 3600))} / ${stats.dailyTarget.toFixed(1)}h`;
    header.appendChild(meta);
    panel.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'today-command-grid';
    const addItem = (label, value, tone = '') => {
      const item = document.createElement('div');
      item.className = `today-command-item${tone ? ` ${tone}` : ''}`;
      const itemLabel = document.createElement('span');
      itemLabel.textContent = label;
      const itemValue = document.createElement('strong');
      itemValue.textContent = value;
      item.appendChild(itemLabel);
      item.appendChild(itemValue);
      grid.appendChild(item);
      return item;
    };
    addItem(
      'Timers',
      runningEntries.length
        ? `${activeEntries.length}/${runningEntries.length} active`
        : 'none',
      runningEntries.length ? 'warm' : ''
    );
    addItem(
      'Next',
      recommendation
        ? `${recommendation.project.name} ${formatRecommendationHours(getDailyPlanRecommendedRemaining(recommendation.dailyPlan))}h`
        : 'caught up'
    );
    addItem(
      'Backup',
      getBackupFreshnessLabel(),
      backupConflict || !data.lastBackupAt ? 'risk' : ''
    );
    addItem(
      'Reminders',
      settings.enabled ? 'on' : 'off',
      settings.enabled ? '' : 'muted'
    );
    const codexUsage = getCodexUsageSummary();
    if (codexUsage) {
      const codexItem = addItem(
        'Codex',
        [codexUsage.todayValue, codexUsage.todayDetail]
          .filter(Boolean)
          .join(' - '),
        codexUsage.tone
      );
      appendCodexUsageProgress(codexItem, codexUsage);
    }
    if (codexTopPerformance) {
      const topItem = addItem(
        'Top Codex (30d)',
        formatCodexTopPerformanceLabel(
          codexTopPerformance.row,
          codexTopPerformance
        ),
        `codex-performance${codexTopPerformance.row ? '' : ' muted'}`
      );
      const detail = document.createElement('small');
      detail.className = 'today-command-codex-performance-detail';
      detail.textContent = formatCodexTopPerformanceDetail(
        codexTopPerformance.row,
        codexTopPerformance
      );
      topItem.appendChild(detail);
      appendCodexTopPerformanceRows(topItem, codexTopPerformance);
    }
    if (audit.staleRunningEntries > 0) {
      addItem('Review', `${audit.staleRunningEntries} old timer`, 'risk');
    }
    panel.appendChild(grid);

    const quickTimerShortcuts = getStartableTimerShortcuts({
      recommendation,
      runningProjectIds: new Set(
        runningEntries.map((entry) => String(entry.projectId))
      ),
      limit: isMobileViewport() ? 5 : 3
    });
    if (quickTimerShortcuts.length) {
      const shortcutPanel = document.createElement('div');
      shortcutPanel.className = 'today-timer-shortcuts';
      const shortcutHeader = document.createElement('div');
      shortcutHeader.className = 'today-timer-shortcuts-header';
      shortcutHeader.textContent = 'Quick timers';
      shortcutPanel.appendChild(shortcutHeader);
      const shortcutRow = document.createElement('div');
      shortcutRow.className = 'today-timer-shortcut-row';
      quickTimerShortcuts.forEach((shortcut) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `today-timer-shortcut${shortcut.source === 'recommended' ? ' primary' : ''}`;
        if (shortcut.source === 'recommended') {
          button.textContent = `Next: ${shortcut.project.name}`;
        } else if (shortcut.source === 'last') {
          button.textContent = `Last: ${formatTimerPresetLabel(
            shortcut.project,
            shortcut.description,
            shortcut.focusFactor
          )}`;
        } else if (shortcut.source === 'yesterday') {
          button.textContent = `Yesterday: ${formatTimerPresetLabel(
            shortcut.project,
            shortcut.description,
            shortcut.focusFactor
          )}`;
        } else {
          button.textContent = formatTimerPresetLabel(
            shortcut.project,
            shortcut.description,
            shortcut.focusFactor
          );
        }
        button.title =
          'Start ' +
          shortcut.project.name +
          (shortcut.description ? ' - ' + shortcut.description : '') +
          ' at ' +
          formatFocusPercent(shortcut.focusFactor);
        button.addEventListener('click', () => {
          startTimerShortcut(shortcut, { navigate: true });
        });
        shortcutRow.appendChild(button);
      });
      shortcutPanel.appendChild(shortcutRow);
      panel.appendChild(shortcutPanel);
    }

    const actions = document.createElement('div');
    actions.className = 'today-command-actions';
    if (runningEntries.length) {
      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'btn danger';
      stopBtn.textContent = 'Stop All';
      stopBtn.addEventListener('click', () => {
        activateSection('timer');
        stopAllTimers();
      });
      actions.appendChild(stopBtn);
    }
    if (actions.childElementCount) {
      panel.appendChild(actions);
    }
  }

  function formatDateInputValue(date) {
    return formatLocalDateString(startOfLocalDay(date));
  }

  function getMonthBounds(offset = 0) {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
    return {
      from: formatDateInputValue(start),
      to: formatDateInputValue(end)
    };
  }

  function getWeekBounds(offset = 0) {
    const now = startOfLocalDay(new Date());
    const day = now.getDay() || 7;
    const monday = new Date(now);
    monday.setDate(now.getDate() - day + 1 + offset * 7);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return {
      from: formatDateInputValue(monday),
      to: formatDateInputValue(sunday)
    };
  }

  function getDayBounds(offset = 0) {
    const day = addLocalDays(startOfLocalDay(new Date()), offset);
    const value = formatDateInputValue(day);
    return { from: value, to: value };
  }

  function applyEntryDateQuickFilter(value) {
    let bounds = null;
    if (value === 'today') bounds = getDayBounds(0);
    else if (value === 'yesterday') bounds = getDayBounds(-1);
    else if (value === 'this-week') bounds = getWeekBounds(0);
    else if (value === 'last-week') bounds = getWeekBounds(-1);
    else if (value === 'this-month') bounds = getMonthBounds(0);
    if (!bounds) return;
    applyEntryFilterSnapshot({
      ...getCurrentEntryFilterSnapshot(),
      from: bounds.from,
      to: bounds.to,
      showAll: true
    });
  }

  function renderEntryDateQuickFilters() {
    if (!entryDateQuickFilters) return;
    entryDateQuickFilters.innerHTML = '';
    [
      ['today', 'Today'],
      ['yesterday', 'Yesterday'],
      ['this-week', 'This week'],
      ['last-week', 'Last week'],
      ['this-month', 'This month']
    ].forEach(([value, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn secondary entry-date-chip';
      button.textContent = label;
      button.addEventListener('click', () => {
        applyEntryDateQuickFilter(value);
      });
      entryDateQuickFilters.appendChild(button);
    });
  }

  function getCurrentEntryFilterSnapshot() {
    return {
      projectId: entryProjectFilter,
      search: entrySearchQuery,
      from: entryDateFrom,
      to: entryDateTo,
      showAll: showAllEntries
    };
  }

  function applyEntryFilterSnapshot(filters = {}) {
    entryProjectFilter = String(filters.projectId || '');
    entrySearchQuery = String(filters.search || '')
      .trim()
      .toLowerCase();
    entryDateFrom = String(filters.from || '');
    entryDateTo = String(filters.to || '');
    showAllEntries = filters.showAll === true;
    if (entryProjectFilterSelect)
      entryProjectFilterSelect.value = entryProjectFilter;
    if (entrySearchInput) entrySearchInput.value = entrySearchQuery;
    syncEntryDateFilterControls();
    updateEntriesViewToggleLabel();
    updateEntriesTable();
  }

  function applyBuiltinBillingView(value) {
    let bounds = null;
    if (value === 'this-month') bounds = getMonthBounds(0);
    else if (value === 'last-month') bounds = getMonthBounds(-1);
    else if (value === 'this-week') bounds = getWeekBounds(0);
    else if (value === 'last-week') bounds = getWeekBounds(-1);
    if (!bounds) return false;
    applyEntryFilterSnapshot({
      ...getCurrentEntryFilterSnapshot(),
      from: bounds.from,
      to: bounds.to,
      showAll: true
    });
    return true;
  }

  function syncBillingPresetControls() {
    if (!billingPresetSelect) return;
    const currentValue = billingPresetSelect.value;
    billingPresetSelect.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose view...';
    billingPresetSelect.appendChild(placeholder);
    [
      ['builtin:this-month', 'This month'],
      ['builtin:last-month', 'Last month'],
      ['builtin:this-week', 'This week'],
      ['builtin:last-week', 'Last week']
    ].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      billingPresetSelect.appendChild(option);
    });
    const savedGroup = document.createElement('optgroup');
    savedGroup.label = 'Saved views';
    ensureBillingViews().forEach((view) => {
      const option = document.createElement('option');
      option.value = `saved:${view.id}`;
      option.textContent = view.name;
      savedGroup.appendChild(option);
    });
    billingPresetSelect.appendChild(savedGroup);
    if (
      currentValue &&
      Array.from(billingPresetSelect.options).some(
        (option) => option.value === currentValue
      )
    ) {
      billingPresetSelect.value = currentValue;
    }
    if (deleteBillingViewBtn) {
      deleteBillingViewBtn.disabled =
        !billingPresetSelect.value ||
        !billingPresetSelect.value.startsWith('saved:');
    }
  }

  async function saveCurrentBillingView() {
    const values = await openFormDialog({
      title: 'Save Billing View',
      fields: [
        {
          name: 'name',
          label: 'View Name',
          value: '',
          placeholder: 'June Acme billing',
          required: true
        }
      ],
      submitLabel: 'Save View'
    });
    if (!values) return;
    const name = String(values.name || '').trim();
    if (!name) {
      showToast('Enter a name for the billing view.');
      return;
    }
    const snapshot = cloneData();
    const views = ensureBillingViews();
    const existing = views.find(
      (view) => view.name.toLowerCase() === name.toLowerCase()
    );
    const item = existing || {
      id: uuid(),
      name,
      createdAt: new Date().toISOString()
    };
    item.name = name;
    item.filters = getCurrentEntryFilterSnapshot();
    if (!existing) views.push(item);
    data.entryBillingViews = views;
    saveData();
    syncBillingPresetControls();
    offerUndo(
      existing ? 'Billing view updated.' : 'Billing view saved.',
      snapshot
    );
  }

  function deleteSelectedBillingView() {
    if (
      !billingPresetSelect ||
      !billingPresetSelect.value.startsWith('saved:')
    ) {
      return;
    }
    const id = billingPresetSelect.value.slice('saved:'.length);
    const snapshot = cloneData();
    const before = ensureBillingViews().length;
    data.entryBillingViews = ensureBillingViews().filter(
      (view) => String(view.id) !== id
    );
    if (data.entryBillingViews.length === before) return;
    saveData();
    syncBillingPresetControls();
    offerUndo('Billing view deleted.', snapshot);
  }

  if (billingPresetSelect) {
    billingPresetSelect.addEventListener('change', () => {
      const value = billingPresetSelect.value;
      if (value.startsWith('builtin:')) {
        applyBuiltinBillingView(value.slice('builtin:'.length));
      } else if (value.startsWith('saved:')) {
        const id = value.slice('saved:'.length);
        const view = ensureBillingViews().find(
          (candidate) => String(candidate.id) === id
        );
        if (view) applyEntryFilterSnapshot(view.filters);
      }
      syncBillingPresetControls();
    });
    syncBillingPresetControls();
  }
  if (saveBillingViewBtn) {
    saveBillingViewBtn.addEventListener('click', () => {
      saveCurrentBillingView();
    });
  }
  if (deleteBillingViewBtn) {
    deleteBillingViewBtn.addEventListener('click', () => {
      deleteSelectedBillingView();
    });
  }
  if (entryDateFromInput) {
    entryDateFromInput.addEventListener('change', () => {
      entryDateFrom = entryDateFromInput.value || '';
      syncEntryDateFilterControls();
      updateEntriesTable();
    });
  }
  if (entryDateToInput) {
    entryDateToInput.addEventListener('change', () => {
      entryDateTo = entryDateToInput.value || '';
      syncEntryDateFilterControls();
      updateEntriesTable();
    });
  }
  if (entryDateClearBtn) {
    entryDateClearBtn.addEventListener('click', () => {
      entryDateFrom = '';
      entryDateTo = '';
      syncEntryDateFilterControls();
      updateEntriesTable();
    });
  }
  syncEntryDateFilterControls();
  renderEntryDateQuickFilters();

  // Nudge buttons for manual entry: adjust hours by +/-5 minutes
  const minusBtn = document.getElementById('manualMinus5Btn');
  const plusBtn = document.getElementById('manualPlus5Btn');
  if (minusBtn && plusBtn) {
    minusBtn.addEventListener('click', () => {
      // Provide a short beep when nudging entry time
      provideHaptic('beep');
      const hoursInput = document.getElementById('manualHoursPro');
      let current = parseFloat(hoursInput.value) || 0;
      current -= 5 / 60;
      if (current < 0) current = 0;
      hoursInput.value = current.toFixed(2);
    });
    plusBtn.addEventListener('click', () => {
      provideHaptic('beep');
      const hoursInput = document.getElementById('manualHoursPro');
      let current = parseFloat(hoursInput.value) || 0;
      current += 5 / 60;
      hoursInput.value = current.toFixed(2);
    });
  }

  // Delete entry
  function deleteEntry(id) {
    const snapshot = cloneData();
    data.entries = data.entries.filter((e) => e.id !== id);
    selectedEntryIds.delete(String(id));
    saveData();
    refreshAllViews();
    offerUndo('Entry deleted.', snapshot);
  }

  function expandGroupedEntry(entryId) {
    if (!ensureUsagePreferences().groupEntries) return;
    const group = groupTimeEntries(data.entries).find((candidate) =>
      candidate.entries.some((entry) => String(entry.id) === String(entryId))
    );
    if (group?.count > 1) expandedEntryGroupIds.add(group.id);
  }

  function duplicateStoppedEntry(entryId) {
    const entry = data.entries.find(
      (candidate) => String(candidate.id) === String(entryId)
    );
    if (!entry || entry.isRunning) {
      showToast('Only stopped entries can be duplicated.');
      return;
    }
    const snapshot = cloneData();
    const nowIso = new Date().toISOString();
    const duplicate = {
      ...entry,
      id: uuid(),
      createdAt: nowIso,
      isRunning: false
    };
    duplicate.focusFactor = getEntryFocusFactor(entry, 1);
    duplicate.manualFactor = duplicate.focusFactor;
    delete duplicate.effectiveSeconds;
    delete duplicate.lastUpdateTime;
    delete duplicate.factor;
    delete duplicate.pausedAt;
    data.entries.push(duplicate);
    expandGroupedEntry(duplicate.id);
    saveData();
    refreshAllViews();
    offerUndo('Entry duplicated.', snapshot);
  }

  async function splitStoppedEntry(entryId) {
    const entry = data.entries.find(
      (candidate) => String(candidate.id) === String(entryId)
    );
    if (!entry || entry.isRunning) {
      showToast('Only stopped entries can be split.');
      return;
    }
    const start = new Date(entry.startTime);
    const end = new Date(entry.endTime);
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      end <= start
    ) {
      showToast(
        'Entry needs valid start and end times before it can be split.'
      );
      return;
    }
    const midpoint = new Date(
      start.getTime() + (end.getTime() - start.getTime()) / 2
    );
    const values = await openFormDialog({
      title: 'Split Entry',
      fields: [
        {
          name: 'splitTime',
          label: 'Split Time',
          type: 'datetime-local',
          value: toDateTimeInputValue(midpoint),
          required: true
        },
        {
          name: 'firstDescription',
          label: 'First Description',
          value: entry.description || ''
        },
        {
          name: 'secondDescription',
          label: 'Second Description',
          value: entry.description || ''
        }
      ],
      submitLabel: 'Split Entry'
    });
    if (!values) return;
    const splitTime = parseDateTimeInput(values.splitTime);
    if (!splitTime || splitTime <= start || splitTime >= end) {
      showToast('Split time must be between the entry start and end.');
      return;
    }
    const focusFactor = getEntryFocusFactor(entry, 1);
    const spanSeconds = (end.getTime() - start.getTime()) / 1000;
    const firstRatio =
      (splitTime.getTime() - start.getTime()) / 1000 / spanSeconds;
    const originalDuration = Math.max(0, Number(entry.duration) || 0);
    const originalElapsed = getEntryElapsedSeconds(entry);
    const firstDuration = Math.floor(originalDuration * firstRatio);
    const secondDuration = Math.max(0, originalDuration - firstDuration);
    const firstElapsed = Math.floor(originalElapsed * firstRatio);
    const secondElapsed = Math.max(0, originalElapsed - firstElapsed);
    if (firstDuration <= 0 || secondDuration <= 0) {
      showToast('Split would create an empty entry.');
      return;
    }
    const snapshot = cloneData();
    const secondEntry = {
      ...entry,
      id: uuid(),
      description: String(values.secondDescription || '').trim(),
      startTime: splitTime.toISOString(),
      endTime: end.toISOString(),
      duration: secondDuration,
      elapsedSeconds: secondElapsed,
      createdAt: new Date().toISOString(),
      isRunning: false,
      focusFactor,
      manualFactor: focusFactor
    };
    delete secondEntry.effectiveSeconds;
    delete secondEntry.lastUpdateTime;
    delete secondEntry.factor;
    delete secondEntry.pausedAt;
    entry.description = String(values.firstDescription || '').trim();
    entry.endTime = splitTime.toISOString();
    entry.duration = firstDuration;
    entry.elapsedSeconds = firstElapsed;
    entry.focusFactor = focusFactor;
    entry.manualFactor = focusFactor;
    entry.isRunning = false;
    delete entry.effectiveSeconds;
    delete entry.lastUpdateTime;
    delete entry.factor;
    delete entry.pausedAt;
    data.entries.push(secondEntry);
    expandGroupedEntry(entry.id);
    saveData();
    refreshAllViews();
    offerUndo('Entry split.', snapshot);
  }

  async function editStoppedEntry(entryId) {
    const entry = data.entries.find((candidate) => candidate.id === entryId);
    if (!entry) return;
    if (entry.isRunning) {
      editRunningTimer(entryId);
      return;
    }
    const currentProject = getEntryProject(entry);
    const projectOptions = [];
    if (currentProject) {
      projectOptions.push({
        value: currentProject.id,
        label: `${currentProject.name}${isProjectArchived(currentProject) ? ' (archived)' : ''}`
      });
    }
    getActiveProjects().forEach((project) => {
      if (currentProject && String(project.id) === String(currentProject.id)) {
        return;
      }
      projectOptions.push({ value: project.id, label: project.name });
    });
    const currentFactor = getEntryFocusFactor(entry, 1);
    const factorOptions = FOCUS_FACTOR_OPTIONS.map((option) => ({
      value: String(option.value),
      label: option.label
    }));
    if (
      !factorOptions.some((option) => option.value === String(currentFactor))
    ) {
      factorOptions.push({
        value: String(currentFactor),
        label: `${formatFocusPercent(currentFactor)} - current`
      });
    }
    const values = await openFormDialog({
      title: 'Edit Entry',
      fields: [
        {
          name: 'projectId',
          label: 'Project',
          type: 'select',
          value: currentProject ? currentProject.id : '',
          options: projectOptions,
          required: true
        },
        {
          name: 'description',
          label: 'Description',
          value: entry.description || ''
        },
        {
          name: 'startTime',
          label: 'Start Time',
          type: 'datetime-local',
          value: toDateTimeInputValue(entry.startTime),
          required: true
        },
        {
          name: 'endTime',
          label: 'End Time',
          type: 'datetime-local',
          value: toDateTimeInputValue(entry.endTime),
          required: true
        },
        {
          name: 'focusFactor',
          label: 'Focus',
          type: 'select',
          value: String(currentFactor),
          options: factorOptions
        }
      ],
      submitLabel: 'Save Entry'
    });
    if (!values) return;
    const project = data.projects.find(
      (candidate) => String(candidate.id) === String(values.projectId)
    );
    if (!project) {
      showToast('Choose a valid project.');
      return;
    }
    const parsedStart = parseDateTimeInput(values.startTime);
    const parsedEnd = parseDateTimeInput(values.endTime);
    if (!parsedStart) {
      showToast('Enter a valid start time.');
      return;
    }
    if (!parsedEnd) {
      showToast('Enter a valid end time.');
      return;
    }
    if (parsedEnd <= parsedStart) {
      showToast('End time must be after start time.');
      return;
    }
    if (parsedEnd > new Date()) {
      showToast('End time cannot be in the future.');
      return;
    }
    const focusFactor = normalizeFocusFactor(values.focusFactor);
    const snapshot = cloneData();
    entry.projectId = project.id;
    entry.description = String(values.description || '').trim();
    entry.startTime = parsedStart.toISOString();
    entry.endTime = parsedEnd.toISOString();
    entry.duration = Math.floor(
      Math.max(0, (parsedEnd.getTime() - parsedStart.getTime()) / 1000) *
        focusFactor
    );
    entry.elapsedSeconds = Math.floor(
      Math.max(0, (parsedEnd.getTime() - parsedStart.getTime()) / 1000)
    );
    entry.focusFactor = focusFactor;
    entry.manualFactor = focusFactor;
    entry.isRunning = false;
    delete entry.effectiveSeconds;
    delete entry.lastUpdateTime;
    delete entry.factor;
    delete entry.pausedAt;
    saveData();
    refreshAllViews();
    offerUndo('Entry updated.', snapshot);
  }

  async function moveEntryWithDialog(entryId) {
    const entry = data.entries.find(
      (candidate) => String(candidate.id) === String(entryId)
    );
    if (!entry) return;
    const projectOptions = getActiveProjects()
      .filter((project) => String(project.id) !== String(entry.projectId))
      .map((project) => ({ value: project.id, label: project.name }));
    if (!projectOptions.length) {
      showToast('No other active project is available.');
      return;
    }
    const values = await openFormDialog({
      title: 'Move Entry',
      fields: [
        {
          name: 'projectId',
          label: 'Project',
          type: 'select',
          options: projectOptions,
          required: true
        }
      ],
      submitLabel: 'Move Entry'
    });
    if (!values) return;
    const project = data.projects.find(
      (candidate) => String(candidate.id) === String(values.projectId)
    );
    if (!project) {
      showToast('Choose a valid project.');
      return;
    }
    const snapshot = cloneData();
    entry.projectId = project.id;
    saveData();
    refreshAllViews();
    offerUndo('Entry moved.', snapshot);
  }

  async function confirmDeleteEntry(entryId) {
    const ok = await requestConfirm({
      title: 'Delete Entry',
      message: 'Delete this time entry?',
      confirmLabel: 'Delete',
      danger: true
    });
    if (ok) deleteEntry(entryId);
  }

  function openEntryActionSheet(entryId) {
    const entry = data.entries.find(
      (candidate) => String(candidate.id) === String(entryId)
    );
    if (!entry) return;
    const project = getEntryProject(entry);
    const sheet = createMobileSheet('Entry actions', {
      className: 'mobile-entry-action-sheet',
      description: `${project ? project.name : 'Unknown project'} - ${
        entry.description || 'No description'
      }`
    });
    const grid = document.createElement('div');
    grid.className = 'mobile-entry-action-grid';
    const addButton = (label, variant, action, disabled = false) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn ${variant}`;
      button.textContent = label;
      button.disabled = disabled;
      button.addEventListener('click', () => {
        sheet.close();
        action();
      });
      grid.appendChild(button);
      return button;
    };
    addButton('Edit', 'primary', () => editStoppedEntry(entry.id));
    addButton(
      'Duplicate',
      'secondary',
      () => duplicateStoppedEntry(entry.id),
      !!entry.isRunning
    );
    addButton(
      'Split',
      'secondary',
      () => splitStoppedEntry(entry.id),
      !!entry.isRunning || !entry.endTime
    );
    addButton('Move Project', 'secondary', () => moveEntryWithDialog(entry.id));
    addButton('Delete', 'danger', () => confirmDeleteEntry(entry.id));
    sheet.body.appendChild(grid);
  }

  function shouldIgnoreSwipeTarget(target) {
    return !!(
      target &&
      target.closest &&
      target.closest('button, input, select, textarea, a, label')
    );
  }

  function attachEntrySwipeActions(row, entry) {
    row.classList.add('entry-swipe-row');
    row.dataset.entryId = entry.id;
    let startX = 0;
    let startY = 0;
    let moved = false;
    row.addEventListener(
      'touchstart',
      (event) => {
        if (!isMobileViewport() || shouldIgnoreSwipeTarget(event.target))
          return;
        const touch = event.touches && event.touches[0];
        if (!touch) return;
        startX = touch.clientX;
        startY = touch.clientY;
        moved = false;
      },
      { passive: true }
    );
    row.addEventListener(
      'touchmove',
      (event) => {
        if (!isMobileViewport() || shouldIgnoreSwipeTarget(event.target))
          return;
        const touch = event.touches && event.touches[0];
        if (!touch) return;
        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;
        if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy)) return;
        moved = true;
        row.style.transform = `translateX(${Math.max(-84, Math.min(84, dx))}px)`;
      },
      { passive: true }
    );
    row.addEventListener('touchend', (event) => {
      if (!isMobileViewport() || shouldIgnoreSwipeTarget(event.target)) return;
      const touch = event.changedTouches && event.changedTouches[0];
      row.style.transform = '';
      if (!moved || !touch) return;
      const dx = touch.clientX - startX;
      if (dx <= -56) openEntryActionSheet(entry.id);
      else if (dx >= 56) editStoppedEntry(entry.id);
    });
  }

  function getProjectLookup() {
    const cache = getRenderStatsCache();
    if (!cache.projectLookup) {
      cache.projectLookup = new Map();
      data.projects.forEach((project) => {
        const id = String(project.id);
        if (!cache.projectLookup.has(id)) cache.projectLookup.set(id, project);
      });
    }
    return cache.projectLookup;
  }

  function getEntryProject(entry) {
    return getProjectLookup().get(String(entry.projectId)) || null;
  }

  function getEntryDateRangeFilter() {
    const fromDate = entryDateFrom ? parseLocalDateString(entryDateFrom) : null;
    const toDate = entryDateTo ? parseLocalDateString(entryDateTo) : null;
    return {
      fromDate,
      toExclusive: toDate ? addLocalDays(toDate, 1) : null,
      hasDateFilter: !!(fromDate || toDate)
    };
  }

  function entryOverlapsDateRange(entry, fromDate, toExclusive) {
    const startDate = new Date(entry.startTime);
    if (Number.isNaN(startDate.getTime())) return false;
    const rawEndDate = entry.endTime ? new Date(entry.endTime) : startDate;
    const endDate =
      !Number.isNaN(rawEndDate.getTime()) && rawEndDate >= startDate
        ? rawEndDate
        : startDate;
    if (fromDate && endDate < fromDate) return false;
    if (toExclusive && startDate >= toExclusive) return false;
    return true;
  }

  function formatEntryDateRangeLabel(fromDate, toExclusive) {
    const fromLabel = fromDate ? formatLocalDateString(fromDate) : 'start';
    const toLabel = toExclusive
      ? formatLocalDateString(addLocalDays(toExclusive, -1))
      : 'end';
    return `Date range ${fromLabel} - ${toLabel}`;
  }

  function getEntriesForCurrentView() {
    let entriesToShow = data.entries;
    const { fromDate, toExclusive, hasDateFilter } = getEntryDateRangeFilter();
    if (!showAllEntries && !hasDateFilter) {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 30);
      const cutoffTime = cutoff.getTime();
      entriesToShow = entriesToShow.filter((entry) => {
        const start = new Date(entry.startTime).getTime();
        const end = entry.endTime ? new Date(entry.endTime).getTime() : start;
        return start >= cutoffTime || end >= cutoffTime;
      });
    }
    if (hasDateFilter) {
      entriesToShow = entriesToShow.filter((entry) =>
        entryOverlapsDateRange(entry, fromDate, toExclusive)
      );
    }
    if (entryProjectFilter) {
      entriesToShow = entriesToShow.filter(
        (entry) => String(entry.projectId) === String(entryProjectFilter)
      );
    }
    if (entrySearchQuery) {
      entriesToShow = entriesToShow.filter((entry) => {
        const project = getEntryProject(entry);
        const searchable = [
          project ? project.name : '',
          project ? project.client : '',
          entry.description || ''
        ]
          .join(' ')
          .toLowerCase();
        return searchable.includes(entrySearchQuery);
      });
    }
    return entriesToShow;
  }

  function renderEntrySummary(entriesToShow, groups) {
    const summaryEl = document.getElementById('entrySummaryPro');
    if (!summaryEl) return;
    summaryEl.innerHTML = '';
    const totalEffectiveSeconds = entriesToShow.reduce(
      (sum, entry) => sum + Math.max(0, Number(entry.duration) || 0),
      0
    );
    const totalElapsedSeconds = entriesToShow.reduce(
      (sum, entry) => sum + getEntryElapsedSeconds(entry),
      0
    );
    const unionSeconds = computeUnionSeconds(entriesToShow);
    const sourceCounts = entriesToShow.reduce((counts, entry) => {
      const source = getEntrySource(entry);
      counts[source] = (counts[source] || 0) + 1;
      return counts;
    }, {});
    const totalEarned = entriesToShow.reduce((sum, entry) => {
      const project = getEntryProject(entry);
      const hours = Math.max(0, Number(entry.duration) || 0) / 3600;
      return sum + (project ? hours * (Number(project.hourlyRate) || 0) : 0);
    }, 0);
    const { fromDate, toExclusive, hasDateFilter } = getEntryDateRangeFilter();
    const scopeText = hasDateFilter
      ? formatEntryDateRangeLabel(fromDate, toExclusive)
      : showAllEntries
        ? 'All time'
        : 'Last 30 days';
    const labels = [
      `${entriesToShow.length} ${entriesToShow.length === 1 ? 'entry' : 'entries'}`,
      ensureUsagePreferences().groupEntries
        ? `${groups.length} work ${groups.length === 1 ? 'episode' : 'episodes'}`
        : '',
      `${formatDuration(totalEffectiveSeconds)} effective`,
      `${formatDuration(totalElapsedSeconds)} active`,
      `${formatDuration(unionSeconds)} unique`,
      `${sourceCounts.timer || 0} timer / ${sourceCounts.manual || 0} manual / ${sourceCounts.codex || 0} Codex / ${sourceCounts.claude || 0} Claude / ${sourceCounts.antigravity || 0} Antigravity`,
      `${formatCurrency(totalEarned)} billable`,
      scopeText
    ].filter(Boolean);
    labels.forEach((label) => {
      const pill = document.createElement('span');
      pill.className = 'entry-summary-pill';
      pill.textContent = label;
      summaryEl.appendChild(pill);
    });
  }

  function appendEntryCell(row, label, value) {
    const cell = document.createElement('td');
    cell.dataset.label = label;
    cell.textContent = value;
    row.appendChild(cell);
    return cell;
  }

  function escapeCsv(value) {
    const text = String(value ?? '');
    if (/[",\r\n]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  function downloadCsv(rows, filePrefix) {
    const csv = rows.map((row) => row.map(escapeCsv).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filePrefix}-${formatLocalDateString(new Date())}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportEntriesCsv(entries) {
    const rows = [
      [
        'Project',
        'Client',
        'Description',
        'Start',
        'End',
        'Duration Hours',
        'Focus',
        'Total'
      ]
    ];
    entries.forEach((entry) => {
      const project = getEntryProject(entry);
      const hours = (entry.duration || 0) / 3600 || 0;
      const total = project ? hours * (Number(project.hourlyRate) || 0) : 0;
      rows.push([
        project ? project.name : '',
        project ? project.client || '' : '',
        entry.description || '',
        entry.startTime || '',
        entry.endTime || '',
        hours.toFixed(3),
        formatFocusPercent(getEntryFocusFactor(entry, 1)),
        total.toFixed(2)
      ]);
    });
    downloadCsv(rows, 'timekeeper-entries');
  }

  function exportEntrySummaryCsv(entries) {
    const grouped = new Map();
    entries.forEach((entry) => {
      const project = getEntryProject(entry);
      const projectId = project ? String(project.id) : 'missing-project';
      const projectName = project ? project.name : '';
      const client = project ? project.client || '' : '';
      const rate = project ? Number(project.hourlyRate) || 0 : 0;
      const key = [client, projectId, projectName, String(rate)].join('::');
      const hours = (entry.duration || 0) / 3600 || 0;
      const current = grouped.get(key) || {
        client,
        project: projectName,
        rate,
        entries: 0,
        hours: 0,
        total: 0
      };
      current.entries += 1;
      current.hours += hours;
      current.total += hours * rate;
      grouped.set(key, current);
    });
    const rows = [
      ['Client', 'Project', 'Entries', 'Duration Hours', 'Hourly Rate', 'Total']
    ];
    Array.from(grouped.values())
      .sort((a, b) => {
        const clientCompare = a.client.localeCompare(b.client, undefined, {
          sensitivity: 'base'
        });
        if (clientCompare !== 0) return clientCompare;
        return a.project.localeCompare(b.project, undefined, {
          sensitivity: 'base'
        });
      })
      .forEach((item) => {
        rows.push([
          item.client,
          item.project,
          String(item.entries),
          item.hours.toFixed(3),
          item.rate.toFixed(2),
          item.total.toFixed(2)
        ]);
      });
    const grandHours = Array.from(grouped.values()).reduce(
      (sum, item) => sum + item.hours,
      0
    );
    const grandTotal = Array.from(grouped.values()).reduce(
      (sum, item) => sum + item.total,
      0
    );
    rows.push([
      'Total',
      '',
      String(entries.length),
      grandHours.toFixed(3),
      '',
      grandTotal.toFixed(2)
    ]);
    downloadCsv(rows, 'timekeeper-entry-summary');
  }

  function pruneSelectedEntryIds() {
    const existing = new Set(data.entries.map((entry) => String(entry.id)));
    Array.from(selectedEntryIds).forEach((id) => {
      if (!existing.has(String(id))) selectedEntryIds.delete(id);
    });
  }

  function renderEntryBulkActions(entriesToShow) {
    const bulkEl = document.getElementById('entryBulkActions');
    if (!bulkEl) return;
    pruneSelectedEntryIds();
    bulkEl.innerHTML = '';
    const visibleIds = entriesToShow.map((entry) => String(entry.id));
    const selectedVisible = entriesToShow.filter((entry) =>
      selectedEntryIds.has(String(entry.id))
    );
    const count = selectedVisible.length;
    const label = document.createElement('span');
    label.textContent = count
      ? `${count} selected`
      : `${entriesToShow.length} matching`;
    bulkEl.appendChild(label);
    const selectAllBtn = document.createElement('button');
    selectAllBtn.type = 'button';
    selectAllBtn.className = 'btn secondary';
    selectAllBtn.textContent = 'Select Matching';
    selectAllBtn.disabled = entriesToShow.length === 0;
    selectAllBtn.addEventListener('click', () => {
      visibleIds.forEach((id) => selectedEntryIds.add(id));
      updateEntriesTable();
    });
    bulkEl.appendChild(selectAllBtn);
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn secondary';
    clearBtn.textContent = 'Clear';
    clearBtn.disabled = count === 0;
    clearBtn.addEventListener('click', () => {
      selectedEntryIds.clear();
      updateEntriesTable();
    });
    bulkEl.appendChild(clearBtn);
    const moveSelect = document.createElement('select');
    const movePlaceholder = document.createElement('option');
    movePlaceholder.value = '';
    movePlaceholder.textContent = 'Move to project...';
    moveSelect.appendChild(movePlaceholder);
    getActiveProjects().forEach((project) => {
      const option = document.createElement('option');
      option.value = project.id;
      option.textContent = project.name;
      moveSelect.appendChild(option);
    });
    moveSelect.disabled = count === 0;
    moveSelect.addEventListener('change', () => {
      const projectId = moveSelect.value;
      if (!projectId) return;
      const snapshot = cloneData();
      data.entries.forEach((entry) => {
        if (selectedEntryIds.has(String(entry.id))) {
          entry.projectId = projectId;
        }
      });
      selectedEntryIds.clear();
      saveData();
      refreshAllViews();
      offerUndo('Entries moved.', snapshot);
    });
    bulkEl.appendChild(moveSelect);
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn danger';
    deleteBtn.textContent = 'Delete Selected';
    deleteBtn.disabled = count === 0;
    deleteBtn.addEventListener('click', async () => {
      const ok = await requestConfirm({
        title: 'Delete Entries',
        message: `Delete ${count} selected ${count === 1 ? 'entry' : 'entries'}?`,
        confirmLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      const snapshot = cloneData();
      data.entries = data.entries.filter(
        (entry) => !selectedEntryIds.has(String(entry.id))
      );
      selectedEntryIds.clear();
      saveData();
      refreshAllViews();
      offerUndo('Entries deleted.', snapshot);
    });
    bulkEl.appendChild(deleteBtn);
    const exportVisibleBtn = document.createElement('button');
    exportVisibleBtn.type = 'button';
    exportVisibleBtn.className = 'btn secondary';
    exportVisibleBtn.textContent = 'Export Matching CSV';
    exportVisibleBtn.disabled = entriesToShow.length === 0;
    exportVisibleBtn.addEventListener('click', () => {
      exportEntriesCsv(entriesToShow);
    });
    bulkEl.appendChild(exportVisibleBtn);
    const exportSummaryBtn = document.createElement('button');
    exportSummaryBtn.type = 'button';
    exportSummaryBtn.className = 'btn secondary';
    exportSummaryBtn.textContent = 'Export Summary CSV';
    exportSummaryBtn.disabled = entriesToShow.length === 0;
    exportSummaryBtn.addEventListener('click', () => {
      exportEntrySummaryCsv(entriesToShow);
    });
    bulkEl.appendChild(exportSummaryBtn);
  }

  function setStoppedEntryElapsedSeconds(entry, requestedElapsedSeconds) {
    if (!entry || entry.isRunning) return false;
    const start = new Date(entry.startTime || '');
    if (Number.isNaN(start.getTime())) return false;
    const previousElapsed = getEntryElapsedSeconds(entry);
    const nextElapsed = Math.max(0, Math.floor(requestedElapsedSeconds));
    const elapsedDelta = nextElapsed - previousElapsed;
    const focusFactor = getEntryFocusFactor(entry, 1);
    entry.elapsedSeconds = nextElapsed;
    entry.duration = Math.max(
      0,
      Math.floor((Number(entry.duration) || 0) + elapsedDelta * focusFactor)
    );
    entry.endTime = new Date(
      start.getTime() + nextElapsed * 1000
    ).toISOString();
    return true;
  }

  // Entries table
  function renderEntryPagination(groups) {
    const pagination = document.getElementById('entryPagination');
    const preferences = ensureUsagePreferences();
    const viewKey = JSON.stringify([
      showAllEntries,
      entryProjectFilter,
      entrySearchQuery,
      entryDateFrom,
      entryDateTo,
      preferences.groupEntries
    ]);
    if (viewKey !== entryPageViewKey) {
      entryPageIndex = 0;
      entryPageViewKey = viewKey;
    }
    const lastPage = Math.max(
      0,
      Math.ceil(groups.length / ENTRY_PAGE_SIZE) - 1
    );
    entryPageIndex = Math.min(entryPageIndex, lastPage);
    const start = entryPageIndex * ENTRY_PAGE_SIZE;
    if (pagination) {
      pagination.replaceChildren();
      pagination.hidden = groups.length <= ENTRY_PAGE_SIZE;
      pagination.style.display = pagination.hidden ? 'none' : 'flex';
      if (!pagination.hidden) {
        const previous = document.createElement('button');
        previous.type = 'button';
        previous.className = 'btn secondary';
        previous.textContent = 'Previous';
        previous.disabled = entryPageIndex === 0;
        const status = document.createElement('span');
        status.setAttribute('role', 'status');
        const end = Math.min(start + ENTRY_PAGE_SIZE, groups.length);
        status.textContent = `${start + 1}–${end} of ${groups.length} ${preferences.groupEntries ? 'groups' : 'entries'}`;
        const next = document.createElement('button');
        next.type = 'button';
        next.className = 'btn secondary';
        next.textContent = 'Next';
        next.disabled = entryPageIndex === lastPage;
        const changePage = (delta) => {
          entryPageIndex += delta;
          updateEntriesTable();
          pagination.scrollIntoView({ block: 'nearest' });
        };
        previous.addEventListener('click', () => changePage(-1));
        next.addEventListener('click', () => changePage(1));
        pagination.append(previous, status, next);
      }
    }
    return groups.slice(start, start + ENTRY_PAGE_SIZE);
  }

  function updateEntriesTable() {
    if (activeSectionId !== 'entries') return;
    const tbody = document.getElementById('entriesTableBodyPro');
    tbody.innerHTML = '';
    const entriesToShow = getEntriesForCurrentView();
    const groups = ensureUsagePreferences().groupEntries
      ? groupTimeEntries(entriesToShow)
      : entriesToShow
          .map((entry, index) => ({
            id: 'raw:' + (entry.id || index),
            count: 1,
            entries: [entry],
            time: new Date(entry.startTime).getTime()
          }))
          .sort((a, b) => b.time - a.time);
    syncBillingPresetControls();
    renderEntrySummary(entriesToShow, groups);
    renderEntryBulkActions(entriesToShow);
    renderTodayCommandPanel();
    if (data.entries.length === 0 || entriesToShow.length === 0) {
      renderEntryPagination([]);
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 9;
      td.textContent =
        data.entries.length === 0
          ? 'No entries yet.'
          : 'No entries match the current filters.';
      td.style.textAlign = 'center';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }
    renderEntryPagination(groups).forEach((group) => {
      if (group.count > 1) {
        const headerRow = document.createElement('tr');
        headerRow.className = 'entry-group-row';
        const cell = document.createElement('td');
        cell.colSpan = 9;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'entry-group-toggle';
        const project = getEntryProject(group.entries[0]);
        const sourceLabel =
          group.source === 'manual'
            ? 'Manual entries'
            : group.source === 'timer'
              ? 'Timer episode'
              : `${AGENT_SOURCE_LABELS[group.source]} activity`;
        const label = document.createElement('strong');
        label.textContent = `${project?.name || 'Unknown project'} - ${sourceLabel}`;
        const detail = document.createElement('span');
        detail.textContent = `${group.dateKey} - ${group.count} records - ${formatDuration(group.effectiveSeconds)} effective - ${formatDuration(group.elapsedSeconds)} active`;
        const state = document.createElement('b');
        state.textContent = expandedEntryGroupIds.has(group.id)
          ? 'Collapse'
          : 'Expand';
        button.appendChild(label);
        button.appendChild(detail);
        button.appendChild(state);
        button.addEventListener('click', () => {
          if (expandedEntryGroupIds.has(group.id)) {
            expandedEntryGroupIds.delete(group.id);
          } else {
            expandedEntryGroupIds.add(group.id);
          }
          updateEntriesTable();
        });
        cell.appendChild(button);
        headerRow.appendChild(cell);
        tbody.appendChild(headerRow);
      }
      if (group.count > 1 && !expandedEntryGroupIds.has(group.id)) return;
      group.entries
        .slice()
        .sort((a, b) => new Date(b.startTime) - new Date(a.startTime))
        .forEach((entry) => {
          const tr = document.createElement('tr');
          attachEntrySwipeActions(tr, entry);
          const project = getEntryProject(entry);
          const hours = entry.duration ? entry.duration / 3600 : 0;
          const total = project ? hours * project.hourlyRate : 0;
          const selectTd = appendEntryCell(tr, 'Select', '');
          selectTd.className = 'entry-select-cell';
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.checked = selectedEntryIds.has(String(entry.id));
          checkbox.addEventListener('change', () => {
            if (checkbox.checked) selectedEntryIds.add(String(entry.id));
            else selectedEntryIds.delete(String(entry.id));
            renderEntryBulkActions(entriesToShow);
          });
          selectTd.appendChild(checkbox);
          appendEntryCell(tr, 'Project', project ? project.name : '');
          const entrySource = getEntrySource(entry);
          appendEntryCell(
            tr,
            'Description',
            String(entry.description || '').trim() ||
              (entrySource === 'manual'
                ? 'Manual time'
                : entrySource === 'timer'
                  ? 'Project time'
                  : `${AGENT_SOURCE_LABELS[entrySource]} activity`)
          );
          appendEntryCell(tr, 'Start', formatDateTime(entry.startTime));
          appendEntryCell(
            tr,
            'End',
            entry.endTime
              ? formatDateTime(entry.endTime)
              : entry.isRunning
                ? '-'
                : ''
          );
          appendEntryCell(
            tr,
            'Duration',
            entry.duration
              ? `${formatDuration(entry.duration)} eff / ${formatDuration(getEntryElapsedSeconds(entry))} active`
              : entry.isRunning
                ? 'Running...'
                : ''
          );
          appendEntryCell(
            tr,
            'Focus',
            formatFocusPercent(getEntryFocusFactor(entry, 1))
          );
          appendEntryCell(tr, 'Total', formatCurrency(total));
          const actionsTd = appendEntryCell(tr, 'Actions', '');
          // Action cell: add nudge and snap controls plus delete button
          actionsTd.className = 'entry-actions';
          const actionSheetBtn = document.createElement('button');
          actionSheetBtn.type = 'button';
          actionSheetBtn.className = 'btn primary entry-action-sheet-btn';
          actionSheetBtn.textContent = 'Actions';
          actionSheetBtn.addEventListener('click', () => {
            openEntryActionSheet(entry.id);
          });
          actionsTd.appendChild(actionSheetBtn);
          // -5m button
          const minusBtn = document.createElement('button');
          minusBtn.className = 'btn secondary';
          minusBtn.style.padding = '0.25rem 0.5rem';
          minusBtn.style.fontSize = '0.7rem';
          minusBtn.textContent = '-5m';
          minusBtn.addEventListener('click', () => {
            // Provide quick beep feedback
            provideHaptic('beep');
            const snapshot = cloneData();
            setStoppedEntryElapsedSeconds(
              entry,
              getEntryElapsedSeconds(entry) - 300
            );
            saveData();
            refreshAllViews();
            offerUndo('Entry duration edited.', snapshot);
          });
          actionsTd.appendChild(minusBtn);
          // +5m button
          const plusBtn = document.createElement('button');
          plusBtn.className = 'btn secondary';
          plusBtn.style.padding = '0.25rem 0.5rem';
          plusBtn.style.fontSize = '0.7rem';
          plusBtn.style.marginLeft = '0.25rem';
          plusBtn.textContent = '+5m';
          plusBtn.addEventListener('click', () => {
            provideHaptic('beep');
            const snapshot = cloneData();
            setStoppedEntryElapsedSeconds(
              entry,
              getEntryElapsedSeconds(entry) + 300
            );
            saveData();
            refreshAllViews();
            offerUndo('Entry duration edited.', snapshot);
          });
          actionsTd.appendChild(plusBtn);
          // Snap selector: choose nearest minutes (5,10,15)
          const snapSelect = document.createElement('select');
          snapSelect.style.marginLeft = '0.25rem';
          snapSelect.style.padding = '0.25rem';
          snapSelect.style.fontSize = '0.7rem';
          snapSelect.style.border = '1px solid #cbd5e1';
          snapSelect.style.borderRadius = '0.375rem';
          // Placeholder option
          const placeholderOption = document.createElement('option');
          placeholderOption.value = '';
          placeholderOption.textContent = 'Snap';
          snapSelect.appendChild(placeholderOption);
          [5, 10, 15].forEach((mins) => {
            const opt = document.createElement('option');
            opt.value = String(mins);
            opt.textContent = mins + 'm';
            snapSelect.appendChild(opt);
          });
          snapSelect.addEventListener('change', () => {
            const val = parseInt(snapSelect.value);
            if (!isNaN(val) && val > 0) {
              const snapshot = cloneData();
              const minutes = getEntryElapsedSeconds(entry) / 60;
              const snappedMinutes = Math.round(minutes / val) * val;
              setStoppedEntryElapsedSeconds(entry, snappedMinutes * 60);
              saveData();
              refreshAllViews();
              offerUndo('Entry duration edited.', snapshot);
            }
            // reset to placeholder
            snapSelect.value = '';
          });
          actionsTd.appendChild(snapSelect);
          const moveSelect = document.createElement('select');
          moveSelect.setAttribute('aria-label', 'Move Project');
          moveSelect.style.marginLeft = '0.25rem';
          moveSelect.style.padding = '0.25rem';
          moveSelect.style.fontSize = '0.7rem';
          moveSelect.style.border = '1px solid #cbd5e1';
          moveSelect.style.borderRadius = '0.375rem';
          const movePlaceholder = document.createElement('option');
          movePlaceholder.value = '';
          movePlaceholder.textContent = 'Move';
          moveSelect.appendChild(movePlaceholder);
          getActiveProjects().forEach((candidate) => {
            if (String(candidate.id) === String(entry.projectId)) return;
            const option = document.createElement('option');
            option.value = candidate.id;
            option.textContent = candidate.name;
            moveSelect.appendChild(option);
          });
          moveSelect.disabled = moveSelect.options.length <= 1;
          moveSelect.addEventListener('change', () => {
            const projectId = moveSelect.value;
            if (!projectId) return;
            const project = data.projects.find(
              (candidate) => String(candidate.id) === String(projectId)
            );
            if (!project) {
              moveSelect.value = '';
              return;
            }
            const snapshot = cloneData();
            entry.projectId = project.id;
            saveData();
            refreshAllViews();
            offerUndo('Entry moved.', snapshot);
          });
          actionsTd.appendChild(moveSelect);
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'btn secondary';
          editBtn.style.padding = '0.25rem 0.5rem';
          editBtn.style.fontSize = '0.7rem';
          editBtn.style.marginLeft = '0.25rem';
          editBtn.textContent = 'Edit';
          editBtn.addEventListener('click', () => {
            editStoppedEntry(entry.id);
          });
          actionsTd.appendChild(editBtn);
          const splitBtn = document.createElement('button');
          splitBtn.type = 'button';
          splitBtn.className = 'btn secondary';
          splitBtn.style.padding = '0.25rem 0.5rem';
          splitBtn.style.fontSize = '0.7rem';
          splitBtn.style.marginLeft = '0.25rem';
          splitBtn.textContent = 'Split';
          splitBtn.disabled = !!entry.isRunning || !entry.endTime;
          splitBtn.addEventListener('click', () => {
            splitStoppedEntry(entry.id);
          });
          actionsTd.appendChild(splitBtn);
          const duplicateBtn = document.createElement('button');
          duplicateBtn.type = 'button';
          duplicateBtn.className = 'btn secondary';
          duplicateBtn.style.padding = '0.25rem 0.5rem';
          duplicateBtn.style.fontSize = '0.7rem';
          duplicateBtn.style.marginLeft = '0.25rem';
          duplicateBtn.textContent = 'Duplicate';
          duplicateBtn.disabled = !!entry.isRunning;
          duplicateBtn.addEventListener('click', () => {
            duplicateStoppedEntry(entry.id);
          });
          actionsTd.appendChild(duplicateBtn);
          // Delete button
          const delBtn = document.createElement('button');
          delBtn.className = 'btn danger';
          delBtn.style.padding = '0.25rem 0.5rem';
          delBtn.style.fontSize = '0.7rem';
          delBtn.style.marginLeft = '0.25rem';
          delBtn.textContent = 'Delete';
          delBtn.addEventListener('click', () => {
            confirmDeleteEntry(entry.id);
          });
          actionsTd.appendChild(delBtn);
          tbody.appendChild(tr);
        });
    });
  }

  // Export / Import
  async function applyImportedData(imported) {
    if (
      !imported ||
      !Array.isArray(imported.projects) ||
      !Array.isArray(imported.entries)
    ) {
      throw new Error('Invalid data format');
    }
    const previousBackupDirName = data.backupDirName || null;
    const previousLastBackupAt = data.lastBackupAt || null;
    const previousLastBackupVerifiedAt = data.lastBackupVerifiedAt || null;
    data = normalizeWealthData(
      normalizeFinanceData(imported, { now: new Date() }),
      { now: new Date() }
    );
    if (!data.backupDirName && previousBackupDirName) {
      data.backupDirName = previousBackupDirName;
    }
    if (!data.lastBackupAt && previousLastBackupAt) {
      data.lastBackupAt = previousLastBackupAt;
    }
    if (!data.lastBackupVerifiedAt && previousLastBackupVerifiedAt) {
      data.lastBackupVerifiedAt = previousLastBackupVerifiedAt;
    }
    data.focusBlockerSites = normalizeFocusBlockedSites(
      data.focusBlockerSites,
      DEFAULT_FOCUS_BLOCKED_WEBSITES
    );
    data.timerPresets = normalizeTimerPresets(data.timerPresets);
    data.entryBillingViews = normalizeBillingViews(data.entryBillingViews);
    data.usagePreferences = normalizeUsagePreferences(data.usagePreferences);
    data.reminderSettings = normalizeReminderSettings(data.reminderSettings);
    data.codexIntegration = normalizeCodexIntegration(data.codexIntegration);
    data.claudeIntegration = normalizeClaudeIntegration(data.claudeIntegration);
    data.antigravityIntegration = normalizeAntigravityIntegration(
      data.antigravityIntegration
    );
    // Unfinished timers need their accumulated credit and last accrual time.
    data.entries = data.entries.map((entry) => normalizeEntryTiming(entry));
    data.entries.forEach((entry) => {
      if (entry.isRunning) return;
      delete entry.effectiveSeconds;
      delete entry.lastUpdateTime;
      delete entry.factor;
    });
    runCodexPolicyMigration({ persist: false });
    updateEntryGroupingToggleLabel();
    data.projects.forEach((project) => {
      if (!project.color) project.color = getUniqueColor();
    });
    try {
      await saveData({ wait: true });
    } catch (error) {
      await reloadSharedProfile(true);
      throw error;
    }
    refreshAllViews();
    scheduleAgentInboxImports();
  }

  async function restoreLatestBackupFromDir() {
    try {
      if (!backupDirHandle) {
        backupWarningMessage =
          'Choose a backup folder before restoring from backup.';
        updateAutoSyncStatus();
        return false;
      }
      const permissionGranted =
        await ensureBackupPermissionWithPrompt(backupDirHandle);
      if (!permissionGranted) {
        backupWarningMessage =
          'Permission to access the backup folder was not granted.';
        updateAutoSyncStatus();
        return false;
      }
      const text = await readTextFile(backupDirHandle, BACKUP_LATEST_FILENAME);
      const imported = JSON.parse(text);
      const ok = await requestConfirm({
        title: 'Restore Latest Backup',
        message:
          'Restore the latest backup from the selected folder? This replaces the current local data.',
        confirmLabel: 'Restore',
        danger: true
      });
      if (!ok) return false;
      const snapshot = cloneData();
      setBackupConflict(null);
      await applyImportedData(imported);
      offerUndo('Latest backup restored.', snapshot);
      await refreshBackupSnapshots({ quiet: true });
      return true;
    } catch (err) {
      console.error('Restore from backup failed:', err);
      backupWarningMessage =
        'Restore failed. Check that the backup folder contains timekeeper-data.json.';
      updateAutoSyncStatus();
      return false;
    }
  }

  async function restoreBackupSnapshotFromDir(fileName) {
    try {
      if (!backupDirHandle) {
        backupWarningMessage =
          'Choose a backup folder before restoring a snapshot.';
        updateAutoSyncStatus();
        return false;
      }
      const permissionGranted =
        await ensureBackupPermissionWithPrompt(backupDirHandle);
      if (!permissionGranted) {
        backupWarningMessage =
          'Permission to access the backup folder was not granted.';
        updateAutoSyncStatus();
        return false;
      }
      const snapshotDirHandle = await getBackupSnapshotDirHandle();
      if (!snapshotDirHandle) {
        backupWarningMessage =
          'No timestamped backup snapshot folder was found.';
        updateAutoSyncStatus();
        return false;
      }
      const text = await readTextFile(snapshotDirHandle, fileName);
      const imported = JSON.parse(text);
      const ok = await requestConfirm({
        title: 'Restore Backup Snapshot',
        message:
          'Restore this timestamped backup snapshot? This replaces the current local data.',
        confirmLabel: 'Restore',
        danger: true
      });
      if (!ok) return false;
      const snapshot = cloneData();
      setBackupConflict(null);
      await applyImportedData(imported);
      offerUndo('Backup snapshot restored.', snapshot);
      await refreshBackupSnapshots({ quiet: true });
      return true;
    } catch (err) {
      console.error('Restore backup snapshot failed:', err);
      backupWarningMessage =
        'Snapshot restore failed. Refresh snapshots and try again.';
      updateAutoSyncStatus();
      return false;
    }
  }

  function getNotificationPermissionLabel() {
    if (!('Notification' in window)) return 'not supported';
    return Notification.permission;
  }

  function showBrowserNotification(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      showToast(body || title);
      return false;
    }
    try {
      new Notification(title, {
        body,
        icon: 'assets/timekeeper-icon.svg',
        badge: 'assets/timekeeper-icon.svg'
      });
      return true;
    } catch {
      showToast(body || title);
      return false;
    }
  }

  function updateReminderSettingsPanel() {
    const settings = ensureReminderSettings();
    const toggle = document.getElementById('reminderEnableToggle');
    const timerInput = document.getElementById('reminderTimerMinutes');
    const backupInput = document.getElementById('reminderBackupHours');
    const status = document.getElementById('reminderStatus');
    const testBtn = document.getElementById('testReminderBtn');
    if (toggle && toggle.checked !== settings.enabled) {
      toggle.checked = settings.enabled;
    }
    if (timerInput && timerInput.value !== String(settings.staleTimerMinutes)) {
      timerInput.value = String(settings.staleTimerMinutes);
    }
    if (backupInput && backupInput.value !== String(settings.backupAgeHours)) {
      backupInput.value = String(settings.backupAgeHours);
    }
    const supported = 'Notification' in window;
    if (toggle) toggle.disabled = !supported;
    if (testBtn) testBtn.disabled = !supported;
    if (status) {
      status.textContent = supported
        ? `Notification permission: ${getNotificationPermissionLabel()}. Timer reminders after ${settings.staleTimerMinutes}m; backup reminders after ${settings.backupAgeHours}h.`
        : 'Browser notifications are not available in this browser.';
    }
  }

  async function setReminderEnabled(enabled) {
    const settings = ensureReminderSettings();
    if (
      enabled &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        settings.enabled = false;
        saveData();
        updateReminderSettingsPanel();
        showToast('Reminder permission was not granted.');
        return;
      }
    }
    if (
      enabled &&
      (!('Notification' in window) || Notification.permission === 'denied')
    ) {
      settings.enabled = false;
      saveData();
      updateReminderSettingsPanel();
      showToast('Browser reminders are unavailable.');
      return;
    }
    settings.enabled = enabled;
    saveData();
    updateReminderSettingsPanel();
    renderTodayCommandPanel();
  }

  function updateReminderNumberSetting(key, value) {
    const settings = ensureReminderSettings();
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    settings[key] = parsed;
    data.reminderSettings = normalizeReminderSettings(settings);
    saveData();
    updateReminderSettingsPanel();
    renderTodayCommandPanel();
  }

  function maybeSendReminder(key, title, body) {
    const now = Date.now();
    if (lastReminderKey === key && now - lastReminderAt < 30 * 60 * 1000) {
      return;
    }
    if (showBrowserNotification(title, body)) {
      lastReminderKey = key;
      lastReminderAt = now;
    }
  }

  function checkReminderConditions() {
    const settings = ensureReminderSettings();
    if (
      !settings.enabled ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    ) {
      return;
    }
    const now = new Date();
    const staleTimer = getRunningEntries()
      .map((entry) => ({
        entry,
        minutes: (now - new Date(entry.startTime)) / 60000
      }))
      .filter((item) => Number.isFinite(item.minutes))
      .sort((a, b) => b.minutes - a.minutes)[0];
    if (staleTimer && staleTimer.minutes >= settings.staleTimerMinutes) {
      const project = getEntryProject(staleTimer.entry);
      maybeSendReminder(
        `timer:${staleTimer.entry.id}`,
        'TimeKeeper timer review',
        `${project ? project.name : 'A timer'} has been running for ${Math.round(staleTimer.minutes)} minutes.`
      );
      return;
    }
    const backupTime = data.lastBackupVerifiedAt || data.lastBackupAt || '';
    const backupAgeHours = backupTime
      ? (now - new Date(backupTime)) / 3600000
      : Infinity;
    if (backupAgeHours >= settings.backupAgeHours) {
      maybeSendReminder(
        'backup',
        'TimeKeeper backup reminder',
        data.lastBackupAt
          ? `Last backup was ${formatRelativeTime(data.lastBackupAt)}.`
          : 'No backup has been recorded yet.'
      );
    }
  }

  function updatePwaStatusPanel() {
    const panel = document.getElementById('pwaStatusPanel');
    if (!panel) return;
    panel.innerHTML = '';
    const items = [];
    items.push(
      'serviceWorker' in navigator
        ? `Offline app: ${offlineShellStatus}`
        : 'Offline app: unavailable'
    );
    items.push(
      pendingInstallPrompt ? 'Install: ready' : 'Install: browser managed'
    );
    if (
      pendingServiceWorkerRegistration &&
      pendingServiceWorkerRegistration.waiting
    ) {
      items.push('Update: ready');
    }
    items.forEach((text) => {
      const pill = document.createElement('span');
      pill.className = 'entry-summary-pill';
      pill.textContent = text;
      panel.appendChild(pill);
    });
    if (pendingInstallPrompt) {
      const installBtn = document.createElement('button');
      installBtn.type = 'button';
      installBtn.className = 'btn secondary';
      installBtn.textContent = 'Install App';
      installBtn.addEventListener('click', async () => {
        const promptEvent = pendingInstallPrompt;
        pendingInstallPrompt = null;
        updatePwaStatusPanel();
        promptEvent.prompt();
        await promptEvent.userChoice.catch(() => null);
      });
      panel.appendChild(installBtn);
    }
    if (
      pendingServiceWorkerRegistration &&
      pendingServiceWorkerRegistration.waiting
    ) {
      const updateBtn = document.createElement('button');
      updateBtn.type = 'button';
      updateBtn.className = 'btn primary';
      updateBtn.textContent = 'Update App';
      updateBtn.addEventListener('click', triggerServiceWorkerUpdate);
      panel.appendChild(updateBtn);
    }
    renderMobileSyncStatus();
  }

  const reminderEnableToggle = document.getElementById('reminderEnableToggle');
  if (reminderEnableToggle) {
    reminderEnableToggle.addEventListener('change', () => {
      setReminderEnabled(reminderEnableToggle.checked);
    });
  }
  const reminderTimerMinutes = document.getElementById('reminderTimerMinutes');
  if (reminderTimerMinutes) {
    reminderTimerMinutes.addEventListener('change', () => {
      updateReminderNumberSetting(
        'staleTimerMinutes',
        reminderTimerMinutes.value
      );
    });
  }
  const reminderBackupHours = document.getElementById('reminderBackupHours');
  if (reminderBackupHours) {
    reminderBackupHours.addEventListener('change', () => {
      updateReminderNumberSetting('backupAgeHours', reminderBackupHours.value);
    });
  }
  const testReminderBtn = document.getElementById('testReminderBtn');
  if (testReminderBtn) {
    testReminderBtn.addEventListener('click', async () => {
      if ('Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission();
      }
      showBrowserNotification(
        'TimeKeeper reminder test',
        'Browser reminders are ready.'
      );
      updateReminderSettingsPanel();
    });
  }
  updateReminderSettingsPanel();
  updatePwaStatusPanel();
  setInterval(checkReminderConditions, 60000);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    pendingInstallPrompt = event;
    updatePwaStatusPanel();
  });

  document.getElementById('exportBtnPro').addEventListener('click', () => {
    // Use shared downloadData function for exports
    downloadData();
  });
  document
    .getElementById('importInputPro')
    .addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const text = await file.text();
      try {
        const imported = JSON.parse(text);
        const snapshot = cloneData();
        await applyImportedData(imported);
        offerUndo('Data imported successfully.', snapshot);
      } catch (err) {
        showToast('Failed to import: ' + err.message);
      }
    });
  const stravaImportInput = document.getElementById('stravaImportInput');
  if (stravaImportInput) {
    stravaImportInput.addEventListener('change', async (event) => {
      const file = event.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const lowerName = String(file.name || '').toLowerCase();
        const isCsv =
          lowerName.endsWith('.csv') ||
          file.type === 'text/csv' ||
          text.trimStart().toLowerCase().startsWith('activity id,');
        const payload = isCsv
          ? buildStravaPayloadFromCsv(text, {
              sourceName: file.name || 'activities.csv',
              existingActivities: cachedStravaActivities
            })
          : JSON.parse(text);
        const activities = Array.isArray(payload?.activities)
          ? payload.activities
          : null;
        if (!activities || activities.length === 0) {
          throw new Error(
            isCsv
              ? 'No activities found in the Strava CSV export.'
              : 'Expected a JSON file with an activities array.'
          );
        }
        const importedPayload = {
          ...payload,
          updated_utc: payload.updated_utc || new Date().toISOString(),
          source: payload.source || `browser-import:${file.name}`
        };
        saveCachedStravaFeedPayload(importedPayload);
        const updatedActivities = setActiveStravaActivities(activities);
        renderStravaActivities(updatedActivities);
        const status = document.getElementById('stravaFeedStatus');
        if (status) {
          status.textContent = `Imported ${activities.length} Strava activities from ${file.name}.`;
        }
        updateFitnessCards(true);
        updateTodoSection();
        updateAppHealthPanel();
        showToast('Strava activities imported.');
      } catch (error) {
        showToast(`Strava import failed: ${error.message}`);
      } finally {
        event.target.value = '';
      }
    });
  }
  const codexConfigBtn = document.getElementById('codexConfigBtn');
  const codexPublishConfigBtn = document.getElementById(
    'codexPublishConfigBtn'
  );
  const codexImportNowBtn = document.getElementById('codexImportNowBtn');
  const codexPageRefreshBtn = document.getElementById('codexPageRefreshBtn');
  const codexMappingAuditBtn = document.getElementById('codexMappingAuditBtn');
  const connectCodexContextBtn = document.getElementById(
    'connectCodexContextBtn'
  );
  const refreshCodexContextBtn = document.getElementById(
    'refreshCodexContextBtn'
  );
  const disconnectCodexContextBtn = document.getElementById(
    'disconnectCodexContextBtn'
  );
  if (codexConfigBtn) {
    codexConfigBtn.addEventListener('click', () => {
      editCodexIntegrationSettings();
    });
  }
  for (const bridge of agentInboxBridges) {
    document
      .getElementById(bridge.source + 'ConfigBtn')
      ?.addEventListener('click', () => editAgentInboxSettings(bridge));
    document
      .getElementById(bridge.source + 'ImportNowBtn')
      ?.addEventListener('click', () => importAgentInbox(bridge));
  }
  if (codexPublishConfigBtn) {
    codexPublishConfigBtn.addEventListener('click', () => {
      publishCodexIntegrationConfig();
    });
  }
  if (codexImportNowBtn) {
    codexImportNowBtn.addEventListener('click', () => {
      importCodexUsage();
    });
  }
  if (codexPageRefreshBtn) {
    codexPageRefreshBtn.addEventListener('click', () => {
      importCodexUsage();
      for (const bridge of agentInboxBridges) importAgentInbox(bridge);
    });
  }
  if (codexMappingAuditBtn) {
    codexMappingAuditBtn.addEventListener('click', () => {
      document
        .getElementById('codexMappingAudit')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  if (connectCodexContextBtn) {
    connectCodexContextBtn.addEventListener('click', () => {
      enableCodexRemoteContextSync();
    });
  }
  if (refreshCodexContextBtn) {
    refreshCodexContextBtn.addEventListener('click', () => {
      publishCodexRemoteContext({ force: true });
    });
  }
  if (disconnectCodexContextBtn) {
    disconnectCodexContextBtn.addEventListener('click', () => {
      pauseCodexRemoteContextSync();
    });
  }

  // Initial render
  updateCodexContextStatus();
  primeStravaCacheFromBrowserStorage();
  updateProjectSelects();
  updateTimerSection({ quick: true });
  updateCodexIntegrationPanel();
  scheduleCodexAutoImport();
  scheduleAgentInboxImports();
  scheduleCodexRemoteContextPublish({ delay: 0, force: true });
  setInterval(() => {
    scheduleCodexRemoteContextPublish({ delay: 0 });
  }, CODEX_CONTEXT_RUNNING_REFRESH_MS);
  window.addEventListener('online', () => {
    scheduleCodexRemoteContextPublish({ delay: 0, force: true });
  });
  loadStravaFeed();
  setInterval(refreshStravaFeedIfDue, STRAVA_FEED_REFRESH_MS);
  document.addEventListener('visibilitychange', refreshStravaFeedIfDue);
  window.addEventListener('online', refreshStravaFeedIfDue);
  if (
    'serviceWorker' in navigator &&
    window.location.protocol.startsWith('http')
  ) {
    offlineShellStatus = 'registering';
    updateAppHealthPanel();
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadAfterServiceWorkerUpdate) {
        window.location.reload();
        return;
      }
      offlineShellStatus = 'active';
      offlineShellError = '';
      updateAppHealthPanel();
      updatePwaStatusPanel();
    });
    navigator.serviceWorker
      .register('./service-worker.js?v=77')
      .then((registration) => {
        pendingServiceWorkerRegistration = registration;
        if (registration.waiting) updatePwaStatusPanel();
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (
              installing.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              pendingServiceWorkerRegistration = registration;
              updatePwaStatusPanel();
              showToast('App update available.', {
                actionLabel: 'Update',
                onAction: () => {
                  if (registration.waiting) {
                    reloadAfterServiceWorkerUpdate = true;
                    registration.waiting.postMessage({ type: 'SKIP_WAITING' });
                  }
                }
              });
            }
          });
        });
        return navigator.serviceWorker.ready;
      })
      .then((registration) => {
        pendingServiceWorkerRegistration = registration;
        offlineShellStatus = navigator.serviceWorker.controller
          ? 'active'
          : 'ready-after-reload';
        offlineShellError = '';
        updateAppHealthPanel();
        updatePwaStatusPanel();
      })
      .catch((error) => {
        offlineShellStatus = 'failed';
        offlineShellError = error && error.message ? error.message : '';
        console.warn('Service worker registration failed:', error);
        updateAppHealthPanel();
        updatePwaStatusPanel();
      });
  }
  function getSectionFromHash(hash = window.location.hash) {
    const route = String(hash || '')
      .replace(/^#/, '')
      .toLowerCase();
    const routes = {
      today: 'dashboard',
      dashboard: 'dashboard',
      timer: 'timer',
      projects: 'projects',
      codex: 'codex',
      importexport: 'importExport',
      entries: 'entries',
      'quick-log': 'entries',
      workouts: 'todo',
      todo: 'todo',
      finances: 'grocery',
      grocery: 'grocery',
      'grocery/wealth-update': 'grocery',
      reports: 'analytics',
      analytics: 'analytics',
      company: 'company',
      sync: 'importExport',
      backup: 'importExport'
    };
    return routes[route] || '';
  }

  function applyLaunchRoute() {
    const launchHash = String(window.location.hash || '').toLowerCase();
    const sectionId = getSectionFromHash(launchHash) || defaultSectionId;
    showSection(sectionId, null, { resetScroll: false });
    if (launchHash === '#quick-log') {
      window.setTimeout(() => openMobileQuickLogSheet(), 0);
    }
    if (launchHash === '#grocery/wealth-update') {
      window.setTimeout(() => openMobileWealthUpdateSheet(), 0);
    }
  }

  const entryList = document.getElementById('entriesTablePro').parentElement;
  const entryPagination = document.getElementById('entryPagination');
  const filtersJump = document.getElementById('entryFiltersJump');
  const resultsJump = document.getElementById('entryResultsJump');
  function positionEntryList() {
    const mobile = isMobileViewport();
    filtersJump.classList.toggle('hidden', !mobile);
    resultsJump.classList.toggle('hidden', !mobile);
    if (mobile) {
      quickLogForm.after(entryList, entryPagination);
    } else {
      document
        .getElementById('manualEntryFormPro')
        .after(entryPagination, entryList);
    }
  }
  filtersJump.addEventListener('click', () => {
    closeManualEntryForm({ reset: false });
    document.getElementById('entryProjectFilter').focus();
  });
  resultsJump.addEventListener('click', () => {
    entryList.scrollIntoView({ block: 'start' });
    entryList.focus({ preventScroll: true });
  });
  positionEntryList();
  applyLaunchRoute();
  window.matchMedia('(max-width: 640px)').addEventListener('change', () => {
    positionEntryList();
    renderTodayCommandPanel();
    renderMobileNowBar();
    applyMobileChartCollapses();
  });
  window.addEventListener('hashchange', applyLaunchRoute);

  // Initialize auto sync toggle and status message
  function syncAutoSyncToggleUI() {
    if (!autoSyncToggle) return;
    const shouldCheck =
      autoSyncEnabled &&
      backupPermissionState === 'granted' &&
      !!backupDirHandle;
    if (autoSyncToggle.checked !== shouldCheck) {
      autoSyncToggle.checked = shouldCheck;
    }
  }
  function updateAutoSyncStatus() {
    if (!autoSyncStatusElem) return;
    syncAutoSyncToggleUI();
    const hasHandle = !!backupDirHandle;
    const backupName = hasHandle
      ? backupDirHandle.name || data.backupDirName || ''
      : (data && data.backupDirName) || '';
    const folderUsable = hasHandle && backupPermissionState === 'granted';
    if (backupNowBtn) {
      backupNowBtn.disabled = !folderUsable;
      backupNowBtn.title = folderUsable
        ? 'Write latest data, manifest, and a timestamped snapshot now.'
        : 'Select a backup folder first.';
    }
    if (verifyBackupBtn) {
      verifyBackupBtn.disabled = !folderUsable;
      verifyBackupBtn.title = folderUsable
        ? 'Write latest backup data, then read back the latest file, manifest, and snapshot.'
        : 'Select a backup folder first.';
    }
    if (restoreBackupBtn) {
      restoreBackupBtn.disabled = !folderUsable;
      restoreBackupBtn.title = folderUsable
        ? 'Restore timekeeper-data.json from the selected backup folder.'
        : 'Select a backup folder first.';
    }
    if (backupConflict && folderUsable) {
      autoSyncStatusElem.textContent = backupName
        ? `Auto sync is paused - "${backupName}" has newer backup data.`
        : 'Auto sync is paused because the backup folder has newer data.';
    } else if (autoSyncEnabled && folderUsable) {
      autoSyncStatusElem.textContent = backupName
        ? `Auto sync is ON - syncing to "${backupName}".`
        : 'Auto sync is ON - syncing to your backup folder.';
    } else if (
      autoSyncEnabled &&
      hasHandle &&
      backupPermissionState !== 'granted'
    ) {
      autoSyncStatusElem.textContent = backupName
        ? `Auto sync is ON but access to "${backupName}" must be re-authorized.`
        : 'Auto sync is ON but access to the backup folder must be re-authorized.';
    } else if (autoSyncEnabled) {
      autoSyncStatusElem.textContent =
        'Auto sync is ON but no backup folder is available.';
    } else if (!autoSyncEnabled && folderUsable) {
      autoSyncStatusElem.textContent = backupName
        ? `Auto sync is OFF - backup folder "${backupName}" is ready.`
        : 'Auto sync is OFF - backup folder is ready.';
    } else if (!autoSyncEnabled && hasHandle) {
      autoSyncStatusElem.textContent = backupName
        ? `Auto sync is OFF - allow access to "${backupName}" to resume.`
        : 'Auto sync is OFF - allow access to the backup folder to resume.';
    } else {
      autoSyncStatusElem.textContent =
        'Auto sync is OFF. No backup folder selected.';
    }
    if (autoSyncWarningElem) {
      let warning = backupWarningMessage;
      if (!warning) {
        if (!hasHandle) {
          warning = 'Select a backup folder to keep automatic backups running.';
        } else if (backupPermissionState === 'prompt') {
          warning = backupName
            ? `Grant TimeKeeper access to "${backupName}" to keep automatic backups running.`
            : 'Grant TimeKeeper access to your backup folder to keep automatic backups running.';
        }
      }
      if (warning) {
        autoSyncWarningElem.textContent = warning;
        autoSyncWarningElem.style.display = 'block';
      } else {
        autoSyncWarningElem.textContent = '';
        autoSyncWarningElem.style.display = 'none';
      }
    }
    if (lastBackupStatusElem) {
      if (data && data.lastBackupAt) {
        const relative = formatRelativeTime(data.lastBackupAt);
        const backupDate = new Date(data.lastBackupAt);
        if (!isNaN(backupDate)) {
          const snapshot = data.lastBackupSnapshotAt ? ' with snapshot' : '';
          const verified = data.lastBackupVerifiedAt
            ? `, verified ${formatRelativeTime(data.lastBackupVerifiedAt)}`
            : '';
          lastBackupStatusElem.textContent = `Last backup: ${relative}${snapshot}${verified}`;
          lastBackupStatusElem.title = backupDate.toLocaleString();
          lastBackupStatusElem.style.display = 'block';
        } else {
          lastBackupStatusElem.textContent = '';
          lastBackupStatusElem.style.display = 'none';
        }
      } else if (autoSyncEnabled && folderUsable) {
        lastBackupStatusElem.textContent = 'Last backup: pending...';
        lastBackupStatusElem.title = '';
        lastBackupStatusElem.style.display = 'block';
      } else {
        lastBackupStatusElem.textContent = '';
        lastBackupStatusElem.style.display = 'none';
      }
    }
    const backupHealthPanel = document.getElementById('backupHealthPanel');
    if (backupHealthPanel) {
      backupHealthPanel.innerHTML = '';
      const updatedAt =
        data && data.updatedAt ? new Date(data.updatedAt) : null;
      const backupAt =
        data && data.lastBackupAt ? new Date(data.lastBackupAt) : null;
      const backupIsStale =
        needsBackup ||
        (updatedAt &&
          !Number.isNaN(updatedAt.getTime()) &&
          (!backupAt ||
            Number.isNaN(backupAt.getTime()) ||
            updatedAt.getTime() > backupAt.getTime()));
      const items = [
        ['Revision', String(Number(data.backupRevision) || 0)],
        [
          'Local change',
          data.updatedAt ? formatRelativeTime(data.updatedAt) : 'none recorded'
        ],
        [
          'Last backup',
          data.lastBackupAt ? formatRelativeTime(data.lastBackupAt) : 'never'
        ],
        [
          'Snapshot',
          data.lastBackupSnapshotAt
            ? formatRelativeTime(data.lastBackupSnapshotAt)
            : 'none'
        ],
        [
          'Verified',
          data.lastBackupVerifiedAt
            ? formatRelativeTime(data.lastBackupVerifiedAt)
            : 'never'
        ],
        [
          'Folder',
          backupName
            ? `${backupName} (${backupPermissionState})`
            : backupPermissionState
        ]
      ];
      items.forEach(([label, value]) => {
        const pill = document.createElement('span');
        pill.className = 'entry-summary-pill';
        pill.textContent = `${label}: ${value}`;
        backupHealthPanel.appendChild(pill);
      });
      if (backupIsStale || backupConflict) {
        const warning = document.createElement('span');
        warning.className = 'status-warning';
        warning.textContent = backupConflict
          ? 'Newer backup detected'
          : 'Unsynced local changes';
        backupHealthPanel.appendChild(warning);
      }
    }
    renderBackupSnapshotsPanel();
    updateAppHealthPanel();
    renderMobileSyncStatus();
  }
  if (autoSyncToggle) {
    updateAutoSyncStatus();
    autoSyncToggle.addEventListener('change', async () => {
      if (autoSyncToggle.checked) {
        let ensured = true;
        if (!backupDirHandle) {
          ensured = await chooseBackupDir();
        } else {
          ensured = await ensureBackupPermissionWithPrompt(backupDirHandle);
        }
        if (!ensured || !backupDirHandle) {
          disableAutoSyncWithWarning(
            backupWarningMessage ||
              'Permission to the backup folder is required to enable auto sync.'
          );
          return;
        }
        autoSyncEnabled = true;
        localStorage.setItem('autoSyncEnabledPro', 'true');
        backupWarningMessage = '';
        updateAutoSyncStatus();
        await saveBackupToDir();
      } else {
        disableAutoSyncWithWarning(
          'Auto sync is OFF. Remember to back up manually.'
        );
      }
    });
  } else {
    updateAutoSyncStatus();
  }

  // Set Backup Folder button: prompts the user to pick a directory for backups. When
  // auto sync is enabled and no directory is selected, clicking this button
  // will call chooseBackupDir(). If auto sync is disabled, this button remains
  // functional to allow the user to preselect a folder before enabling auto sync.
  const fsAccessSupported = !!window.showDirectoryPicker;
  if (!fsAccessSupported) {
    if (autoSyncToggle) {
      autoSyncToggle.disabled = true;
      autoSyncToggle.title =
        'Auto sync requires a browser that supports folder access.';
    }
    if (chooseBtn) {
      chooseBtn.disabled = true;
      chooseBtn.title =
        'Auto sync requires a browser that supports folder access.';
    }
    if (backupNowBtn) {
      backupNowBtn.disabled = true;
      backupNowBtn.title =
        'Auto sync requires a browser that supports folder access.';
    }
    if (verifyBackupBtn) {
      verifyBackupBtn.disabled = true;
      verifyBackupBtn.title =
        'Auto sync requires a browser that supports folder access.';
    }
    if (restoreBackupBtn) {
      restoreBackupBtn.disabled = true;
      restoreBackupBtn.title =
        'Auto sync requires a browser that supports folder access.';
    }
    backupWarningMessage =
      'Auto sync unavailable: your browser does not support choosing folders.';
    updateAutoSyncStatus();
  }
  if (chooseBtn) {
    chooseBtn.addEventListener('click', () => {
      chooseBackupDir({ activateSync: true });
    });
  }
  if (backupNowBtn) {
    backupNowBtn.addEventListener('click', async () => {
      const ok = await saveBackupToDir({ promptOnConflict: true });
      if (ok) showToast('Backup written successfully.');
    });
  }
  if (verifyBackupBtn) {
    verifyBackupBtn.addEventListener('click', () => {
      verifyBackupRoundTrip();
    });
  }
  if (mobileSyncSetupBtn) {
    mobileSyncSetupBtn.addEventListener('click', openMobileSyncWizard);
  }
  if (restoreBackupBtn) {
    restoreBackupBtn.addEventListener('click', () => {
      restoreLatestBackupFromDir();
    });
  }
})();
