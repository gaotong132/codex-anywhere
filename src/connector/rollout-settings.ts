import { createHash } from 'node:crypto';
import { open, type FileHandle } from 'node:fs/promises';
import type { PermissionMode } from '../shared/permission-mode.js';
import { readCompleteRows, type RolloutRow } from './rollout-file.js';

const SETTINGS_CHUNK_BYTES = 4 * 1024 * 1024;
const SETTINGS_OVERLAP_BYTES = 64 * 1024;
const PERMISSION_SNAPSHOT_BYTES = 1024 * 1024;

export type RolloutModelSettings = {
  model?: string;
  reasoningEffort?: string;
  serviceTier?: string;
};

export async function readRolloutPermissionMode(filePath: string): Promise<PermissionMode | undefined> {
  const handle = await open(filePath, 'r');
  try {
    return await findLatestPermissionModeBefore(handle, (await handle.stat()).size);
  } finally {
    await handle.close();
  }
}

function settingsFromRow(row: RolloutRow) {
  return row.type === 'turn_context' ? row.payload
    : row.payload?.type === 'thread_settings_applied' ? row.payload.thread_settings : null;
}

function sandboxForSettings(rows: RolloutRow[], index: number, settings: RolloutRow) {
  const sandbox = settings.sandbox_policy || settings.sandboxPolicy;
  const profile = settings.permission_profile;
  if (sandbox || !profile) return sandbox;
  // Reuse a legacy projection only for the exact same persisted profile.
  const profileKey = JSON.stringify(profile);
  for (let previous = index - 1; previous >= 0; previous--) {
    const context = rows[previous].type === 'turn_context' ? rows[previous].payload : null;
    if (context?.sandbox_policy && JSON.stringify(context.permission_profile) === profileKey) return context.sandbox_policy;
  }
  if (profile.type === 'disabled') return { type: 'danger-full-access' };
  const entries = profile.file_system?.entries;
  if (profile.type === 'managed' && profile.file_system?.type === 'restricted'
    && Array.isArray(entries) && typeof settings.cwd === 'string'
    && entries.some(entry => entry?.access === 'write' && entry.path?.type === 'path' && entry.path.path === settings.cwd)
    && !entries.some(entry => entry?.access === 'write' && entry.path?.type === 'special' && entry.path.value?.kind === 'root')) {
    return { type: 'workspace-write', network_access: profile.network === 'enabled' };
  }
}

function normalizedProfile(profile: RolloutRow | undefined) {
  // Resuming a thread may deduplicate workspace roots without changing permissions.
  const entries = profile?.file_system?.entries;
  if (!profile || !Array.isArray(entries)) return profile;
  return { ...profile, file_system: { ...profile.file_system,
    entries: [...new Set(entries.map(entry => JSON.stringify(entry)))].sort(),
  } };
}

function permissionSnapshot(rows: RolloutRow[]) {
  for (let index = rows.length - 1; index >= 0; index--) {
    const settings = settingsFromRow(rows[index]);
    if (!settings) continue;
    const sandbox = sandboxForSettings(rows, index, settings);
    const approval = settings.approval_policy ?? settings.approvalPolicy;
    const reviewer = settings.approvals_reviewer ?? settings.approvalsReviewer;
    const profile = settings.permission_profile;
    const active = settings.active_permission_profile ?? settings.activePermissionProfile;
    if (!sandbox && approval == null && reviewer == null && !profile && !active) continue;
    const builtin = (!profile?.type || ['disabled', 'managed'].includes(profile.type))
      && (!active?.id || [':workspace', ':danger-full-access', ':read-only'].includes(active.id));
    const unrestricted = ['danger-full-access', 'dangerFullAccess'].includes(sandbox?.type);
    let mode: PermissionMode | 'custom' = 'custom';
    if (builtin && approval === 'never' && reviewer === 'user' && unrestricted) mode = 'full';
    if (builtin && approval === 'on-request' && ['workspace-write', 'workspaceWrite'].includes(sandbox?.type)) {
      if (reviewer === 'user') mode = 'ask';
      if (reviewer === 'auto_review') mode = 'auto';
    }
    const token = { approval, reviewer, cwd: settings.cwd,
      permissions: normalizedProfile(profile) ?? sandbox, profile: builtin ? null : active };
    return {
      mode, settingsToken: 'persisted:' + createHash('sha256').update(JSON.stringify(token)).digest('hex'),
      networkAccess: unrestricted || (sandbox?.network_access ?? sandbox?.networkAccess) === true,
    };
  }
  throw new Error('desktop_permissions_unavailable');
}

// Cold Desktop tasks have no native owner. Keep this read bounded even for large conversations.
export async function readRolloutPermissionSnapshot(filePath: string) {
  const handle = await open(filePath, 'r');
  try {
    const end = (await handle.stat()).size;
    const start = Math.max(0, end - PERMISSION_SNAPSHOT_BYTES);
    const { rows } = await readCompleteRows(handle, start, end, start > 0);
    return permissionSnapshot(rows);
  } finally { await handle.close(); }
}

export async function readRolloutModelSettings(filePath: string, maxBytes?: number): Promise<RolloutModelSettings> {
  const handle = await open(filePath, 'r');
  try {
    const end = (await handle.stat()).size;
    return await findLatestModelSettingsBefore(handle, end, maxBytes == null ? 0 : Math.max(0, end - maxBytes));
  } finally {
    await handle.close();
  }
}

// Legacy web choices have no Desktop baseline. Only an actual model record
// can supersede them. Thread activity timestamps also change on rename.
export async function readDesktopModelObservation(filePath: string) {
  const handle = await open(filePath, 'r');
  try {
    const end = (await handle.stat()).size;
    const floor = Math.max(0, end - 16 * 1024 * 1024);
    for (let cursor = end; cursor > floor;) {
      const start = Math.max(floor, cursor - SETTINGS_CHUNK_BYTES);
      const { rows } = await readCompleteRows(handle, start, Math.min(end, cursor + SETTINGS_OVERLAP_BYTES), start > 0);
      for (let i = rows.length - 1; i >= 0; i--) {
        const settings = modelSettingsFromRow(rows[i]);
        if (!settings?.model) continue;
        const appliedAt = Date.parse(rows[i].timestamp);
        return Number.isFinite(appliedAt) ? { ...settings, appliedAt } : undefined;
      }
      cursor = start;
    }
  } finally { await handle.close(); }
}

export async function findLatestModelSettingsBefore(
  handle: FileHandle, endOffset: number, earliestOffset = 0,
): Promise<RolloutModelSettings> {
  const settings: RolloutModelSettings = {};
  let cursor = endOffset;
  while (cursor > earliestOffset) {
    const start = Math.max(earliestOffset, cursor - SETTINGS_CHUNK_BYTES);
    const readEnd = Math.min(endOffset, cursor + SETTINGS_OVERLAP_BYTES);
    const window = await readCompleteRows(handle, start, readEnd, start > 0);
    for (let index = window.rows.length - 1; index >= 0; index -= 1) {
      const rowSettings = modelSettingsFromRow(window.rows[index]);
      if (!rowSettings) continue;
      settings.model ||= rowSettings.model;
      settings.reasoningEffort ||= rowSettings.reasoningEffort;
      settings.serviceTier ||= rowSettings.serviceTier;
      if (settings.model && settings.reasoningEffort && settings.serviceTier) return settings;
    }
    cursor = start;
  }
  return settings;
}

async function findLatestPermissionModeBefore(
  handle: FileHandle, endOffset: number,
): Promise<PermissionMode | undefined> {
  let cursor = endOffset;
  while (cursor > 0) {
    const start = Math.max(0, cursor - SETTINGS_CHUNK_BYTES);
    const readEnd = Math.min(endOffset, cursor + SETTINGS_OVERLAP_BYTES);
    const window = await readCompleteRows(handle, start, readEnd, start > 0);
    for (let index = window.rows.length - 1; index >= 0; index -= 1) {
      const mode = permissionModeFromRow(window.rows[index]);
      if (mode) return mode;
    }
    cursor = start;
  }
  return undefined;
}

function permissionModeFromRow(row: RolloutRow): PermissionMode | undefined {
  const source = settingsFromRow(row);
  if (!source) return undefined;
  const approvalPolicy = String(source.approval_policy || source.approvalPolicy || '').trim();
  const reviewer = String(source.approvals_reviewer || source.approvalsReviewer || '').trim();
  const sandbox = String(
    source.sandbox_policy?.type || source.sandboxPolicy?.type || source.permission_profile?.type || '',
  ).replace(/[A-Z]/g, (match: string) => `-${match.toLowerCase()}`);
  if (approvalPolicy === 'never' && /danger-full-access|disabled/.test(sandbox)) return 'full';
  if (approvalPolicy === 'on-request' && reviewer === 'auto_review') return 'auto';
  if (approvalPolicy || reviewer || sandbox) return 'ask';
  return undefined;
}

export function modelSettingsFromRow(row: RolloutRow): RolloutModelSettings | undefined {
  const source = settingsFromRow(row);
  if (!source) return undefined;
  const model = String(source.model || '').trim();
  const reasoningEffort = String(
    source.reasoning_effort || source.effort || source.collaboration_mode?.settings?.reasoning_effort || '',
  ).trim();
  const serviceTier = String(source.service_tier || '').trim();
  if (!model && !reasoningEffort && !serviceTier) return undefined;
  return {
    ...(model ? { model } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(serviceTier ? { serviceTier } : {}),
  };
}
