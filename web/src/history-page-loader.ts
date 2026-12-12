import type { HistoryPage } from './app-types';
import type { BridgeRequest } from './bridge-request-manager';
import {
  attachLatestAssistantFileChanges, historyItems, mergeHistorySnapshot, prependHistoryPage, type TimelineItem,
} from './history-utils';

const MAX_OLDER_PAGES = 4;
const MIN_NEW_MESSAGES = 12;
const MIN_NEW_CHARACTERS = 1_600;

function conversationSize(items: TimelineItem[]) {
  let messages = 0;
  let characters = 0;
  for (const item of items) {
    if (item.kind === 'system' || item.kind === 'error') continue;
    messages += item.progressParts?.length || 1;
    characters += item.text.length;
  }
  return { messages, characters };
}

// The live snapshot can reach several pages behind the initial cursor. Size
// one user action by what survives deduplication, including paragraphs added
// inside an existing progress block. Commit the batch with one scroll anchor.
export async function loadOlderHistory(
  current: TimelineItem[], cursor: string,
  read: (cursor: string) => Promise<{ page: HistoryPage; items: TimelineItem[] } | null>,
) {
  const before = conversationSize(current);
  const visited = new Set<string>();
  const pages: TimelineItem[][] = [];
  const replies: NonNullable<HistoryPage['questionReplies']> = [];
  let merged = current;
  let nextCursor: string | null = cursor;
  let failed = false;
  while (nextCursor && pages.length < MAX_OLDER_PAGES) {
    visited.add(nextCursor);
    let result;
    try {
      result = await read(nextCursor);
    } catch (error) {
      if (!pages.length) throw error;
      // Keep successful pages and retry from the exact failed cursor.
      failed = true;
      break;
    }
    if (!result) return null;
    const { page, items } = result;
    pages.push(items);
    replies.unshift(...(page.questionReplies || []));
    merged = prependHistoryPage(items, merged);
    if (page.nextCursor && visited.has(page.nextCursor)) {
      failed = true;
      break;
    }
    nextCursor = page.nextCursor;
    const after = conversationSize(merged);
    if (after.messages - before.messages >= MIN_NEW_MESSAGES
      || after.characters - before.characters >= MIN_NEW_CHARACTERS) break;
  }
  return {
    nextCursor, replies, failed, reachedLimit: pages.length === MAX_OLDER_PAGES,
    // A poll or a new message may have landed during the read.
    timeline(latest: TimelineItem[]) {
      return latest === current ? merged : pages.reduce((items, page) => prependHistoryPage(page, items), latest);
    },
  };
}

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
