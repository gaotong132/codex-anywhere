import type { HistoryPage } from './app-types';
import type { BridgeRequest } from './bridge-request-manager';
import { attachLatestAssistantFileChanges, historyItems, mergeHistorySnapshot, type TimelineItem } from './history-utils';

export async function loadHistoryPage(
  request: BridgeRequest, threadId: string, cursor: string | null, limit: number, signal?: AbortSignal,
) {
  const [page, live] = await Promise.all([
    request<HistoryPage>('session.turns.list', { threadId, cursor, limit, mode: 'conversation' }, signal ? { signal } : undefined),
    cursor ? Promise.resolve(null) : request<HistoryPage>(
      'session.turns.list', { threadId, limit: 2, mode: 'live' }, { timeoutMs: 5_000, ...(signal && { signal }) },
    ).catch(() => null),
  ]);
  signal?.throwIfAborted();
  if ((page.threadId && page.threadId !== threadId) || (live?.threadId && live.threadId !== threadId)) {
    throw new Error('session_delivery_mismatch');
  }
  const current = attachLatestAssistantFileChanges(historyItems(page.turns, page.source), page.turnProgress);
  const snapshot = live?.turns.length ? live : null;
  if (!snapshot) return { page, snapshot, items: current };
  const latest = attachLatestAssistantFileChanges(historyItems(snapshot.turns, snapshot.source), snapshot.turnProgress);
  const turnIds = new Set(latest.map((item) => item.historyTurnId).filter((id): id is string => Boolean(id)));
  // A bounded live tail can omit the user's input or a final answer that the
  // summary already has. Retain those messages when adding process details.
  const combined = includeMissingMessages(current, latest, turnIds);
  // Parallel reads can straddle completion. Do not turn an already completed
  // summary back into a running task just because the live read finished first.
  const newest = page.turns[0];
  const liveId = snapshot.activityId || snapshot.turns[0]?.id;
  const newestId = page.activityId || newest?.id;
  const completed = newestId === liveId && /^(completed|failed|interrupted)$/.test(newest?.status || '')
    && snapshot.turns[0]?.status === 'inProgress';
  const summaryHasNewerTurn = newestId !== liveId && page.turns.some(turn =>
    turn.id === liveId || turn.items?.some(item => item.turnId === liveId));
  return {
    page, snapshot: summaryHasNewerTurn ? page
      : completed ? { ...snapshot, compactionStartedAt: null, turns: [{ ...snapshot.turns[0], status: newest.status }] } : snapshot,
    items: mergeHistorySnapshot(current, combined, turnIds, { partial: true }),
  };
}

function includeMissingMessages(current: TimelineItem[], latest: TimelineItem[], turnIds: Set<string>) {
  const key = (item: TimelineItem) => JSON.stringify([item.historyTurnId, item.kind, item.text, item.attachment?.path]);
  const present = new Set(latest.filter(item => item.kind === 'user' || item.kind === 'assistant').map(key));
  const missing = new Map<string, { user: TimelineItem[]; assistant: TimelineItem[] }>();
  for (const item of current) {
    const turn = item.historyTurnId;
    if (!turn || !turnIds.has(turn) || (item.kind !== 'user' && item.kind !== 'assistant') || present.has(key(item))) continue;
    const group = missing.get(turn) || { user: [], assistant: [] };
    group[item.kind].push(item);
    missing.set(turn, group);
  }
  if (!missing.size) return latest;
  const combined: TimelineItem[] = [];
  for (const [index, item] of latest.entries()) {
    const group = missing.get(item.historyTurnId || '');
    if (group && latest[index - 1]?.historyTurnId !== item.historyTurnId) combined.push(...group.user);
    combined.push(item);
    if (group && latest[index + 1]?.historyTurnId !== item.historyTurnId) combined.push(...group.assistant);
  }
  return combined;
}
