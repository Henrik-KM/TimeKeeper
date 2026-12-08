import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { isPassiveAgentTool } from '../src/features/agents/activity.mjs';
import {
  ANTIGRAVITY_FOCUS_POLICY,
  normalizeAntigravityModel,
  summarizeAntigravityFocus
} from '../src/features/antigravity/policy.mjs';
import {
  DEFAULT_IDLE_GAP_MS,
  DEFAULT_MATURE_MS,
  findTrackedProjectForCwd,
  getGitHubProjectPathInfo,
  getRepoNameFromCwd,
  normalizeTrackedProjects
} from './codex-usage-core.mjs';

const CONVERSATION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function readVarint(bytes, cursor) {
  let value = 0;
  for (let shift = 0; shift < 70 && cursor.offset < bytes.length; shift += 7) {
    const byte = bytes[cursor.offset++];
    value += (byte & 127) * 2 ** shift;
    if (byte < 128) return value;
  }
  throw new RangeError('Invalid Antigravity metadata varint');
}

function readFields(bytes) {
  /** @type {Array<[number, number | Buffer]>} */
  const fields = [];
  if (!(bytes instanceof Uint8Array)) return fields;
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const cursor = { offset: 0 };
  try {
    while (cursor.offset < buffer.length) {
      const tag = readVarint(buffer, cursor);
      const field = tag >>> 3;
      const wireType = tag & 7;
      if (!field) return [];
      if (wireType === 0) {
        fields.push([field, readVarint(buffer, cursor)]);
      } else if (wireType === 2) {
        const length = readVarint(buffer, cursor);
        if (length > buffer.length - cursor.offset) return [];
        const end = cursor.offset + length;
        fields.push([field, buffer.subarray(cursor.offset, end)]);
        cursor.offset = end;
      } else if (wireType === 1 || wireType === 5) {
        cursor.offset += wireType === 1 ? 8 : 4;
        if (cursor.offset > buffer.length) return [];
      } else {
        return [];
      }
    }
  } catch (error) {
    if (error instanceof RangeError) return [];
    throw error;
  }
  return fields;
}

function fieldValue(fields, tag) {
  return fields.find(([field]) => field === tag)?.[1];
}

function generationStepIndices(value) {
  if (typeof value === 'number') return [value];
  const indices = [];
  const cursor = { offset: 0 };
  try {
    while (cursor.offset < value.length) {
      indices.push(readVarint(value, cursor));
    }
  } catch (error) {
    if (error instanceof RangeError) return [];
    throw error;
  }
  return indices;
}

function readGenerationModels(db) {
  const modelsByStep = new Map();
  const columns = db.prepare('PRAGMA table_info(gen_metadata)').all();
  if (
    !['idx', 'data'].every((name) =>
      columns.some((column) => column.name === name)
    )
  ) {
    return modelsByStep;
  }
  const generations = [];
  const modelsByEnum = new Map();
  // Generator metadata names the model and links it to the planner and tools
  // through repeated step indices. The display name disambiguates generic aliases.
  for (const { data } of db
    .prepare('SELECT data FROM gen_metadata ORDER BY idx')
    .iterate()) {
    const occurrence = readFields(data);
    const metadata = readFields(fieldValue(occurrence, 1));
    const model =
      normalizeAntigravityModel(fieldValue(metadata, 21)?.toString()) ||
      normalizeAntigravityModel(fieldValue(metadata, 19)?.toString());
    const attributes = metadata
      .filter(([tag]) => tag === 20)
      .map(([, value]) => readFields(value));
    const enumAttribute = attributes.find(
      (fields) => fieldValue(fields, 1)?.toString() === 'model_enum'
    );
    const modelEnum = enumAttribute && fieldValue(enumAttribute, 2)?.toString();
    if (model && modelEnum) {
      const previous = modelsByEnum.get(modelEnum);
      modelsByEnum.set(
        modelEnum,
        previous === undefined || previous === model ? model : ''
      );
    }
    const indices = occurrence
      .filter(([tag]) => tag === 2)
      .flatMap(([, value]) => generationStepIndices(value));
    generations.push({ model, modelEnum, indices });
  }
  for (const { model, modelEnum, indices } of generations) {
    const known = model || modelsByEnum.get(modelEnum);
    if (!known) continue;
    for (const index of indices) modelsByStep.set(index, known);
  }
  return modelsByStep;
}

function timestamp(bytes) {
  const fields = readFields(bytes);
  const seconds = Number(fieldValue(fields, 1));
  const nanos = Number(fieldValue(fields, 2) ?? 0);
  const millis = seconds * 1000 + Math.floor(nanos / 1e6);
  return Number.isFinite(millis) && millis > 0 ? millis : null;
}

function fileWorkspace(value) {
  if (typeof value !== 'string' || !value.startsWith('file://')) return '';
  const uri = value.replace(/^file:\/\/\/([a-z])%3a\//i, 'file:///$1:/');
  try {
    return fileURLToPath(uri, {
      windows: /^file:\/\/\/[a-z]:\//i.test(uri) || !uri.startsWith('file:///')
    }).replaceAll('\\', '/');
  } catch {
    return '';
  }
}

function workspaceList(uris) {
  return [...new Set(uris.map(fileWorkspace).filter(Boolean))];
}

function isPassiveAntigravityTool(name, args) {
  if (
    /^(ask_permission|ask_user|notify_user|request_review|exit_plan_mode|command_status|wait_for_command)$/i.test(
      name
    )
  )
    return true;
  let input = args;
  if (typeof args === 'string') {
    try {
      input = JSON.parse(args);
    } catch {
      input = {};
    }
  }
  return isPassiveAgentTool({
    name,
    input: { command: input?.CommandLine || input?.command || input?.cmd || '' }
  });
}

function isPassiveToolCall(value) {
  const fields = readFields(value);
  return isPassiveAntigravityTool(
    fieldValue(fields, 2)?.toString() || '',
    fieldValue(fields, 3)?.toString()
  );
}

function fromDatabaseRow(row, model) {
  // CortexStepMetadata stores start, source, tool call, and completion fields.
  const fields = readFields(row.metadata);
  const created = timestamp(fieldValue(fields, 1));
  const start = timestamp(fieldValue(fields, 32)) ?? created;
  if (start === null) return null;
  const source = fieldValue(fields, 3);
  if (row.step_type === 14 && (!source || source === 4))
    return { kind: 'input', start };
  if (row.step_type === 2 || row.step_type === 17)
    return { kind: 'stop', start };
  if (source !== 2) return null;
  const end =
    timestamp(fieldValue(fields, 8)) ?? timestamp(fieldValue(fields, 7));
  if (row.step_type === 15) {
    const planner = readFields(fieldValue(readFields(row.planner), 20));
    if (!planner.length && !end) return null;
    const calls = planner.filter(([field]) => field === 7);
    return {
      kind: 'planner',
      start,
      end,
      model,
      index: row.idx,
      recordedAt: created ?? start,
      stop:
        [6, 7, 12].includes(row.status) ||
        (planner.length > 0 && calls.length === 0),
      passive:
        calls.length > 0 && calls.every(([, call]) => isPassiveToolCall(call))
    };
  }
  const call = fieldValue(fields, 4);
  return call
    ? {
        kind: 'tool',
        start,
        end,
        created,
        model,
        passive: isPassiveToolCall(call)
      }
    : null;
}

function readDatabase(file, read) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return read(db);
  } catch (error) {
    if (error.code === 'ERR_SQLITE_ERROR') return null;
    throw error;
  } finally {
    db?.close();
  }
}

function readConversation(file) {
  return readDatabase(file, (db) => {
    // CortexTrajectoryMetadata stores workspace URIs and parent conversation IDs.
    const blob = db
      .prepare("SELECT data FROM trajectory_metadata_blob WHERE id = 'main'")
      .get()?.data;
    const fields = readFields(blob);
    const uris = fields
      .filter(([tag]) => tag === 7)
      .map(([, value]) => value.toString());
    const nestedUris = fields
      .filter(([tag]) => tag === 1)
      .map(([, value]) => fieldValue(readFields(value), 1)?.toString());
    const workspaces = workspaceList(uris.length ? uris : nestedUris);
    const parentId = fieldValue(fields, 5)?.toString().toLowerCase();
    const models = readGenerationModels(db);
    const rows = db
      .prepare(
        'SELECT idx, step_type, status, metadata, CASE WHEN step_type = 15 THEN step_payload END AS planner FROM steps ORDER BY idx'
      )
      .iterate();
    const steps = [];
    for (const row of rows) {
      const step = fromDatabaseRow(row, models.get(row.idx));
      if (step) steps.push(step);
    }
    return { workspaces, parentId, steps, native: true };
  });
}

function readConversationSummaries(root) {
  return (
    readDatabase(path.join(root, 'conversation_summaries.db'), (db) => {
      const columns = db
        .prepare('PRAGMA table_info(conversation_summaries)')
        .all();
      const parent = columns.some(
        (column) => column.name === 'parent_conversation_id'
      )
        ? 'parent_conversation_id'
        : 'NULL AS parent_conversation_id';
      const rows = db
        .prepare(
          'SELECT conversation_id, workspace_uris, ' +
            parent +
            ' FROM conversation_summaries'
        )
        .all();
      return new Map(
        rows
          .filter((row) => CONVERSATION_ID.test(String(row.conversation_id)))
          .map((row) => {
            let uris;
            try {
              uris = JSON.parse(String(row.workspace_uris || '[]'));
            } catch {
              uris = [];
            }
            return [
              String(row.conversation_id).toLowerCase(),
              {
                workspaces: workspaceList(Array.isArray(uris) ? uris : []),
                parentId: String(row.parent_conversation_id || '').toLowerCase()
              }
            ];
          })
      );
    }) ?? new Map()
  );
}

function fromTranscript(text) {
  const steps = [];
  for (const line of text.split(/\r?\n/)) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const start = Date.parse(row?.created_at || '');
    if (!Number.isFinite(start)) continue;
    if (row.type === 'USER_INPUT' && row.source === 'USER_EXPLICIT') {
      steps.push({ kind: 'input', start });
    } else if (['ERROR_MESSAGE', 'FINISH'].includes(row.type)) {
      steps.push({ kind: 'stop', start });
    } else if (row.source === 'MODEL' && row.type === 'PLANNER_RESPONSE') {
      const calls = Array.isArray(row.tool_calls) ? row.tool_calls : [];
      steps.push({
        kind: 'planner',
        start,
        model: normalizeAntigravityModel(row.model),
        index: row.step_index,
        stop:
          !calls.length ||
          ['CANCELED', 'ERROR', 'INTERRUPTED'].includes(row.status),
        passive:
          calls.length > 0 &&
          calls.every((call) =>
            isPassiveAntigravityTool(call?.name, call?.args)
          )
      });
    } else if (row.source === 'MODEL') {
      steps.push({
        kind: 'tool',
        start,
        model: normalizeAntigravityModel(row.model)
      });
    }
  }
  return steps;
}

async function listDirectory(directory) {
  try {
    return await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export async function readAntigravityConversations(roots) {
  const conversations = new Map();
  for (const root of roots) {
    const summaries = readConversationSummaries(root);
    const [files, folders] = await Promise.all([
      listDirectory(path.join(root, 'conversations')),
      listDirectory(path.join(root, 'brain'))
    ]);
    const databaseFiles = new Map(
      files
        .filter((entry) => entry.isFile() && entry.name.endsWith('.db'))
        .map((entry) => [entry.name.slice(0, -3).toLowerCase(), entry.name])
    );
    const transcriptFolders = new Map(
      folders
        .filter((entry) => entry.isDirectory())
        .map((entry) => [entry.name.toLowerCase(), entry.name])
    );
    for (const sessionId of new Set([
      ...databaseFiles.keys(),
      ...transcriptFolders.keys()
    ])) {
      if (!CONVERSATION_ID.test(sessionId)) continue;
      const summary = summaries.get(sessionId);
      const database = databaseFiles.has(sessionId)
        ? readConversation(
            path.join(root, 'conversations', databaseFiles.get(sessionId))
          )
        : null;
      let steps = database?.steps;
      const missingModels = steps?.some(
        (step) => step.kind === 'planner' && !step.model
      );
      if (
        (!steps?.length || missingModels) &&
        transcriptFolders.has(sessionId)
      ) {
        const transcript = path.join(
          root,
          'brain',
          transcriptFolders.get(sessionId),
          '.system_generated',
          'logs',
          'transcript.jsonl'
        );
        const text = await fs.readFile(transcript, 'utf8').catch((error) => {
          if (['ENOENT', 'EBUSY', 'EACCES'].includes(error.code)) return '';
          throw error;
        });
        const transcriptSteps = fromTranscript(text);
        if (!steps?.length) {
          steps = transcriptSteps;
        } else {
          const modelSteps = new Map(
            transcriptSteps
              .filter((step) => step.kind === 'planner' && step.model)
              .map((step) => [step.index, step])
          );
          for (const step of steps) {
            if (step.kind !== 'planner' || step.model) continue;
            const candidate = modelSteps.get(step.index);
            if (
              candidate &&
              Math.abs(candidate.start - step.recordedAt) < 1000
            ) {
              step.model = candidate.model;
            }
          }
        }
      }
      if (!steps?.length) continue;
      const previous = conversations.get(sessionId);
      // A conversation copied between the desktop app and CLI is still one session.
      const lastActivity = steps.at(-1).end ?? steps.at(-1).start;
      const native = Boolean(database?.steps?.length);
      const useCurrent =
        !previous ||
        lastActivity > previous.lastActivity ||
        (lastActivity === previous.lastActivity &&
          ((native && !previous.native) ||
            steps.length > previous.steps.length));
      const snapshot = useCurrent ? { lastActivity, steps, native } : previous;
      const workspaces = database?.workspaces?.length
        ? database.workspaces
        : summary?.workspaces;
      conversations.set(sessionId, {
        ...snapshot,
        sessionId,
        parentId: database?.parentId || summary?.parentId || previous?.parentId,
        workspaces:
          (useCurrent && workspaces?.length
            ? workspaces
            : previous?.workspaces) ||
          workspaces ||
          []
      });
    }
  }
  return [...conversations.values()];
}

function collectSpans(steps, now) {
  const intervals = [];
  let turnOpen = false;
  let paused = false;
  let last = null;
  let activeModel = 'unknown';
  for (const { kind, start, end, created, stop, passive, model } of steps) {
    if (start > now) continue;
    if (kind === 'input') {
      turnOpen = true;
      paused = false;
      last = start;
      activeModel = 'unknown';
      continue;
    }
    if (!turnOpen) continue;
    const completed = end >= start && end <= now ? end : start;
    if (paused && kind === 'tool') {
      if (passive && completed > start)
        last = Math.max(last ?? start, completed);
      continue;
    }
    if (kind === 'planner' || model) activeModel = model || 'unknown';
    const queued = created && created < start ? created : start;
    if (
      last !== null &&
      queued > last &&
      queued - last <= DEFAULT_IDLE_GAP_MS
    ) {
      intervals.push({ start: last, end: queued, model: activeModel });
    }
    if ((kind !== 'tool' || !passive) && completed > start) {
      intervals.push({ start, end: completed, model: activeModel });
    }
    if (kind === 'planner') paused = Boolean(passive);
    if (kind === 'stop' || stop) turnOpen = false;
    last =
      paused || (passive && completed === start)
        ? null
        : Math.max(last ?? start, completed);
  }

  intervals.sort((a, b) => a.start - b.start);
  const spans = [];
  for (const { start, end, model } of intervals) {
    let span = spans.at(-1);
    if (!span || start - span.end > DEFAULT_IDLE_GAP_MS) {
      span = { start, end: start, modelMilliseconds: new Map() };
      spans.push(span);
    }
    if (end <= span.end) continue;
    const added = end - Math.max(start, span.end);
    span.modelMilliseconds.set(
      model,
      (span.modelMilliseconds.get(model) || 0) + added
    );
    span.end = end;
  }
  return spans.filter((span) => now - span.end >= DEFAULT_MATURE_MS);
}

export function buildAntigravityRecords({
  conversations = [],
  trackedProjects = [],
  mappings = [],
  rangeStart = new Date(0),
  now = new Date()
} = {}) {
  const projects = normalizeTrackedProjects(trackedProjects);
  const records = [];
  for (const conversation of conversations) {
    // Delegated conversations share wall time with the parent.
    if (
      CONVERSATION_ID.test(conversation.parentId) &&
      conversation.parentId !== conversation.sessionId
    )
      continue;
    const matches = new Map();
    for (const cwd of conversation.workspaces) {
      const match = findTrackedProjectForCwd(cwd, projects, mappings);
      if (match) matches.set(match.projectId, cwd);
    }
    if (matches.size !== 1) continue;
    const [[projectId, cwd]] = matches;
    const project = projects.find((item) => item.projectId === projectId);
    if (!project) continue;
    const repo =
      getGitHubProjectPathInfo(cwd)?.repoName || getRepoNameFromCwd(cwd);
    const repoName = /^[\p{L}\p{N}_. -]{1,80}$/u.test(repo) ? repo : '';
    for (const span of collectSpans(conversation.steps, now.getTime())) {
      if (span.start < rangeStart.getTime()) continue;
      const modelBreakdown = [...span.modelMilliseconds.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([model, wallMs]) => ({ model, wallMs }));
      const { wallSeconds, effectiveSeconds } =
        summarizeAntigravityFocus(modelBreakdown);
      if (!effectiveSeconds) continue;
      const startTime = new Date(span.start).toISOString();
      const hash = crypto
        .createHash('sha256')
        .update([conversation.sessionId, startTime].join('\u001f'))
        .digest('hex')
        .slice(0, 32);
      records.push({
        id: 'antigravity:' + hash,
        sessionId: conversation.sessionId,
        timekeeperProjectId: project.projectId,
        repoName,
        startTime,
        endTime: new Date(span.end).toISOString(),
        wallSeconds,
        effectiveSeconds,
        modelBreakdown,
        focusPolicyVersion: ANTIGRAVITY_FOCUS_POLICY.version
      });
    }
  }
  return records.sort(
    (a, b) => a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id)
  );
}
