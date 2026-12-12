import { normalizeToolPurpose } from '../../src/shared/message-content';
import { normalizeTurnProgress } from '../../src/shared/turn-progress';
import type { AwaitingDesktopTurn, ExecutionState, HistoryPage } from './app-types';
import { clearPendingCompactions, syncTimelineCompaction } from './compaction-timeline';
import type { ConversationExecution, ConversationExecutionPatch } from './conversation-execution';
import { epochMillis, safeActivityKind } from './live-activity';
import {
  attachLatestAssistantFileChanges, historyFingerprint, historyItems, mergeHistorySnapshot, type TimelineItem,
} from './history-utils';

export function unresolvedQuestionIds(items: TimelineItem[], answered: Record<string, string>) {
  const ids = new Set<string>();
  for (const item of items) {
    for (const question of item.questions || []) {
      if (!Object.hasOwn(answered, question.id)) ids.add(question.id);
    }
  }
  return [...ids].slice(-512);
}

// Initial hydration and polling must interpret progress, timestamps and activity in the same way.
function activityPatch(page: HistoryPage, previous?: ConversationExecution): ConversationExecutionPatch {
  const active = page.turns[0]?.status === 'inProgress';
  return {
    compactionStartedAt: active ? epochMillis(page.compactionStartedAt) : null,
    purpose: active ? normalizeToolPurpose(page.toolPurpose) || previous?.purpose || '' : '',
    detail: active ? normalizeToolPurpose(page.activityDetail) : '',
    activity: active ? safeActivityKind(page.activityKind || (page.toolPurpose ? 'planning' : 'working')) : 'working',
    startedAt: active
      ? epochMillis(page.activityStartedAt || page.turns[0]?.startedAt) || previous?.startedAt || Date.now()
      : null,
    progress: active ? normalizeTurnProgress(page.turnProgress) : {},
  };
}

export function initialHistoryExecution(page: HistoryPage): ConversationExecutionPatch {
  const status = page.turns[0]?.status;
  return { ...activityPatch(page), state: status === 'inProgress' ? 'running' : status === 'failed' ? 'failed' : 'idle' };
}

function terminalState(status: string | undefined, current: ExecutionState, waiting: boolean): ExecutionState {
  if (status === 'inProgress') return 'running';
  if (waiting) return current;
  if (status === 'failed') return 'failed';
  if (status === 'interrupted') return 'idle';
  if (status === 'completed' && (current === 'running' || current === 'waiting')) return 'completed';
  return current;
}

export function liveHistoryUpdate(
  page: HistoryPage, previousFingerprint: string, pending: AwaitingDesktopTurn | null, previousActivityId: string,
) {
  const fingerprint = historyFingerprint(page.turns, page.turnProgress);
  const changed = previousFingerprint !== fingerprint;
  const status = page.turns[0]?.status;
  const active = status === 'inProgress';
  const newTurn = Boolean(page.activityId && previousActivityId && page.activityId !== previousActivityId);
  // A heartbeat can carry activity, compaction and question updates independently of message content.
  const items = changed ? attachLatestAssistantFileChanges(historyItems(page.turns, page.source), page.turnProgress) : null;
  const turnIds = new Set(items?.map(item => item.historyTurnId).filter((id): id is string => Boolean(id)));
  let awaiting = pending;
  if (pending) {
    const advanced = pending.previousActivityId && page.activityId && page.activityId !== pending.previousActivityId;
    const delivered = items?.some(item => item.kind === 'user' && item.text.trim() === pending.text);
    if (advanced || delivered) awaiting = { ...pending, seen: true, activityId: page.activityId || pending.activityId };
    if (awaiting?.seen && (!awaiting.activityId || !page.activityId || awaiting.activityId === page.activityId)
      && (status === 'completed' || status === 'failed' || status === 'interrupted')) awaiting = null;
  }
  const following = active || (changed && Boolean(previousFingerprint));
  return {
    fingerprint, awaiting, following,
    followBottom: changed || Boolean(page.compactionStartedAt),
    execution(current: ConversationExecution): ConversationExecutionPatch {
      return {
        ...activityPatch(page, newTurn ? undefined : current),
        state: terminalState(status, current.state, Boolean(awaiting)),
      };
    },
    timeline(current: TimelineItem[]) {
      const merged = items ? mergeHistorySnapshot(current, items, turnIds, { partial: true }) : current;
      return active
        ? syncTimelineCompaction(merged, page.activityId || '', epochMillis(page.compactionStartedAt))
        : clearPendingCompactions(merged);
    },
  };
}
