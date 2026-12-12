import { stripImageAttachments } from '../../src/shared/message-content';
import { imageAttachmentFields } from '../../src/shared/user-image';
import { matchCompactionSnapshots } from './compaction-timeline';
import type { ImageAttachment, TimelineItem } from './history-utils';

export function timelineImageAttachments(item: Pick<TimelineItem, 'attachment' | 'attachments'>): ImageAttachment[] {
  return item.attachments?.length ? item.attachments : item.attachment ? [item.attachment] : [];
}

export function mergeHistorySnapshot(
  current: TimelineItem[], latest: TimelineItem[], latestTurnIds: Set<string>,
  options: { partial?: boolean } = {},
) {
  const compactions = matchCompactionSnapshots(current, latest);
  latest = compactions.latest;
  const knownTurnIds = new Set(current.map((item) => item.historyTurnId).filter(Boolean));
  const introducesNewTurn = [...latestTurnIds].some((turnId) => !knownTurnIds.has(turnId));
  const persistedFileChanges = new Map(current
    .filter((item) => item.historyTurnId && item.fileChanges)
    .map((item) => [`${item.historyTurnId}\0${messageIdentity(item)}`, item.fileChanges!]));
  const transientAttachments = new Map(current
    .filter((item) => item.transient && (item.attachment || item.attachments?.length))
    .map((item) => [messageContentIdentity(item), timelineImageAttachments(item)]));
  const crossSourceMatches = matchCrossSourceMessages(current, latest);
  const optimisticUserMatches = matchOptimisticUsers(current, latest, crossSourceMatches);
  const matchedOptimisticUserIds = new Set([...optimisticUserMatches.values()].map(item => item.id));
  const persistedIdentities = new Map<string, TimelineItem[]>();
  const claimedIds = new Set<string>();
  const currentIds = new Set(current.map(item => item.id));
  const occupiedIds = new Set([...currentIds, ...latest.map(item => item.id)]);
  for (const item of current) {
    const identity = persistedSnapshotIdentity(item);
    if (!identity) continue;
    const matches = persistedIdentities.get(identity) || [];
    matches.push(item);
    persistedIdentities.set(identity, matches);
  }
  const hydratedLatest = latest.map((item, index) => {
    // Rollout offsets and live-tail indexes change on each read. Keep the DOM
    // identity of the same persisted message, including its loaded image.
    const candidates = persistedIdentities.get(persistedSnapshotIdentity(item));
    while (candidates?.length && claimedIds.has(candidates[0].id)) candidates.shift();
    let persisted = item.compaction || item.compactionProgress ? undefined : candidates?.shift();
    const crossSource = crossSourceMatches.get(index);
    if (!persisted && crossSource && !claimedIds.has(crossSource.id)) persisted = crossSource;
    if (!persisted && options.partial) {
      persisted = current.find((previous) => !claimedIds.has(previous.id) && samePersistedMessage(previous, item));
    }
    if (persisted) claimedIds.add(persisted.id);
    const retainedFileChanges = item.historyTurnId
      ? persistedFileChanges.get(`${item.historyTurnId}\0${messageIdentity(item)}`)
      : undefined;
    let id = optimisticUserMatches.get(index)?.id || persisted?.id || item.id;
    if (options.partial && !persisted && !optimisticUserMatches.has(index)
      && currentIds.has(id) && !compactions.matched.has(id)) {
      // Tail indexes are positions in a moving window, not message identities.
      const base = id;
      let suffix = 1;
      while (occupiedIds.has(id)) id = `${base}~${suffix++}`;
      occupiedIds.add(id);
    }
    const fromUser = optimisticUserMatches.get(index) || persisted;
    const retainedImages = item.kind === 'user'
      ? timelineImageAttachments(fromUser || {})
      : transientAttachments.get(messageContentIdentity(item)) || [];
    const hydrated = {
      ...item,
      id,
      ...(timelineImageAttachments(item).length ? {} : imageAttachmentFields(retainedImages)),
      ...(item.fileChanges || !retainedFileChanges ? {} : { fileChanges: retainedFileChanges }),
    };
    if (hydrated.kind !== 'progress' || !hydrated.historyTurnId || hydrated.attachment || hydrated.visualization) return hydrated;
    for (let index = current.length - 1; index >= 0; index -= 1) {
      const previous = current[index];
      if (previous.transient
        || previous.kind !== 'progress'
        || previous.attachment || previous.visualization
        || previous.historyTurnId !== hydrated.historyTurnId) continue;
      if (hydrated.text.startsWith(previous.text)) return { ...hydrated, id: previous.id };
      if (options.partial) {
        if (previous.text.includes(hydrated.text)) return { ...previous, ...hydrated, id: previous.id, text: previous.text, progressParts: previous.progressParts };
        const paragraphs = previous.text.split('\n\n');
        for (let start = 1; start < paragraphs.length; start++) {
          const overlap = paragraphs.slice(start).join('\n\n');
          if (overlap && hydrated.text.startsWith(`${overlap}\n\n`)) {
            const combined = prependHistoryPage([previous], [hydrated]);
            const text = previous.text + hydrated.text.slice(overlap.length);
            return { ...hydrated, id: previous.id, text,
              progressParts: combined.length === 1 && combined[0].text === text ? combined[0].progressParts : undefined };
          }
        }
      }
      break;
    }
    return hydrated;
  });
  const persistedItems = new Set(hydratedLatest.map(messageIdentity));
  const persistedSnapshotItems = new Set(hydratedLatest
    .map(persistedSnapshotIdentity)
    .filter(Boolean));
  const persistedProgressByTurn = new Map<string, string[]>();
  for (const item of hydratedLatest) {
    if (item.kind !== 'progress' || !item.historyTurnId) continue;
    const progress = persistedProgressByTurn.get(item.historyTurnId) || [];
    progress.push(canonicalMessageText(item.text));
    persistedProgressByTurn.set(item.historyTurnId, progress);
  }
  const finalRepliesByTurn = new Map<string, Set<string>>();
  for (const item of hydratedLatest) {
    if (item.kind !== 'assistant' || !item.historyTurnId) continue;
    const replies = finalRepliesByTurn.get(item.historyTurnId) || new Set<string>();
    replies.add(canonicalMessageText(item.text));
    finalRepliesByTurn.set(item.historyTurnId, replies);
  }
  const replacedProgressIds = new Set<string>();
  const carriedProgressByTurn = new Map<string, TimelineItem[]>();
  for (const item of current) {
    const turnId = item.historyTurnId;
    if (!item.transient || item.kind !== 'progress' || !turnId) continue;
    const text = canonicalMessageText(item.text);
    if (finalRepliesByTurn.get(turnId)?.has(text)
      || persistedProgressByTurn.get(turnId)?.some(persisted => persisted.includes(text))) {
      replacedProgressIds.add(item.id);
    } else if (latestTurnIds.has(turnId) && !persistedItems.has(messageIdentity(item))) {
      replacedProgressIds.add(item.id);
      const progress = carriedProgressByTurn.get(turnId) || [];
      progress.push(item);
      carriedProgressByTurn.set(turnId, progress);
    }
  }
  const insertedProgressTurns = new Set<string>();
  const mergedLatest: TimelineItem[] = [];
  for (const [index, item] of hydratedLatest.entries()) {
    const turnId = item.historyTurnId;
    const progress = turnId ? carriedProgressByTurn.get(turnId) : undefined;
    if (progress?.length && item.kind === 'assistant' && !insertedProgressTurns.has(turnId!)) {
      mergedLatest.push(...progress);
      insertedProgressTurns.add(turnId!);
    }
    mergedLatest.push(item);
    const nextTurnId = hydratedLatest[index + 1]?.historyTurnId;
    if (progress?.length && nextTurnId !== turnId && !insertedProgressTurns.has(turnId!)) {
      mergedLatest.push(...progress);
      insertedProgressTurns.add(turnId!);
    }
  }
  const retained: TimelineItem[] = [];
  const omitted = new Set<TimelineItem>();
  let insertionIndex = -1;
  const latestIds = new Set(hydratedLatest.map(item => item.id));
  const byMessage = new Map<string, TimelineItem[]>();
  const progressByTurn = new Map<string | undefined, TimelineItem[]>();
  if (options.partial) {
    for (const item of hydratedLatest) {
      const identity = messageIdentity(item);
      const matches = byMessage.get(identity) || [];
      matches.push(item);
      byMessage.set(identity, matches);
      if (plainProgress(item)) {
        const progress = progressByTurn.get(item.historyTurnId) || [];
        progress.push(item);
        progressByTurn.set(item.historyTurnId, progress);
      }
    }
  }
  for (const item of current) {
    const sameTurn = item.historyTurnId && latestTurnIds.has(item.historyTurnId);
    if (sameTurn && insertionIndex < 0) insertionIndex = retained.length;
    if (compactions.matched.has(item.id) || replacedProgressIds.has(item.id)) continue;
    if (item.transient) {
      if (introducesNewTurn && item.kind === 'assistant') continue;
      if (item.kind === 'user' ? matchedOptimisticUserIds.has(item.id) : persistedItems.has(messageIdentity(item))) continue;
    } else if (sameTurn || persistedSnapshotItems.has(persistedSnapshotIdentity(item))) {
      // A bounded snapshot cannot delete the earlier part of a long turn.
      if (options.partial && !latestIds.has(item.id)
        && !byMessage.get(messageIdentity(item))?.some(next => samePersistedMessage(item, next))
        && !(plainProgress(item) && progressByTurn.get(item.historyTurnId)?.some(next => next.text.includes(item.text)))) {
        omitted.add(item);
      }
      continue;
    }
    retained.push(item);
  }
  if (insertionIndex < 0) insertionIndex = retained.length;
  const result = [...retained.slice(0, insertionIndex), ...mergedLatest, ...retained.slice(insertionIndex)];
  return omitted.size ? restoreOmittedRows(current, result, omitted) : result;
}

// Bucket each run under the next surviving DOM id. Searching all later rows
// and splicing the result once per missing row was cubic for long prefixes.
function restoreOmittedRows(current: TimelineItem[], result: TimelineItem[], omitted: Set<TimelineItem>) {
  const anchors = new Set(result.map(item => item.id));
  const before = new Map<string, TimelineItem[]>();
  let pending: TimelineItem[] = [];
  let predecessor: string | undefined;
  for (const item of current) {
    if (omitted.has(item)) pending.push(item);
    else if (anchors.has(item.id)) {
      if (pending.length) before.set(item.id, pending);
      pending = [];
      predecessor = item.id;
    }
  }
  const restored: TimelineItem[] = [];
  for (const item of result) {
    const earlier = before.get(item.id);
    if (earlier) for (const previous of earlier) restored.push(previous);
    restored.push(item);
  }
  // No successor survived for the suffix. Prefer time, then its predecessor.
  let after = predecessor == null ? -1 : restored.findIndex(item => item.id === predecessor) + 1;
  for (const item of pending) {
    const time = timelineTime(item);
    let index = time == null ? -1 : restored.findIndex(next => {
      const nextTime = timelineTime(next);
      return nextTime != null && nextTime > time;
    });
    if (index < 0) index = after >= 0 ? after
      : Math.max(0, restored.findIndex(next => next.historyTurnId === item.historyTurnId));
    restored.splice(index, 0, item);
    after = index + 1;
  }
  return restored;
}

function timelineTime(item: TimelineItem) {
  const value = item.completedAt;
  if (value == null) return null;
  const time = typeof value === 'number' ? (value < 10_000_000_000 ? value * 1_000 : value) : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function samePersistedMessage(previous: TimelineItem, next: TimelineItem) {
  if (previous.transient || next.transient || messageIdentity(previous) !== messageIdentity(next)) return false;
  const before = timelineTime(previous);
  const after = timelineTime(next);
  if (before != null && after != null) return before === after
    && JSON.stringify(previous.contexts || []) === JSON.stringify(next.contexts || []);
  return Boolean(previous.historyTurnId && !/^(tail|rollout):/.test(previous.historyTurnId)
    && previous.historyTurnId === next.historyTurnId);
}

export function prependHistoryPage(older: TimelineItem[], current: TimelineItem[]) {
  if (!older.length) return current;
  const ids = new Set(current.map((item) => item.id));
  const crossSourceMatches = matchCrossSourceMessages(current, older);
  const expand = (items: TimelineItem[]) => items.flatMap((owner) => (
    owner.progressParts?.length && plainProgress(owner)
      ? owner.progressParts.map((part) => ({ item: { ...owner, ...part, progressParts: undefined }, owner }))
      : [{ item: owner, owner }]
  ));
  const saved = expand(current);
  const snapshots = new Set(saved.map(({ item }) => persistedSnapshotIdentity(item)).filter(Boolean));
  const incoming = expand(older.filter((item, index) => !ids.has(item.id) && !crossSourceMatches.has(index)))
    .filter(({ item }) => !(persistedSnapshotIdentity(item) && snapshots.has(persistedSnapshotIdentity(item))));
  if (!incoming.length) return current;
  // A live tail can reach further back than the initial history page. Insert
  // overlapping pages chronologically instead of placing every row before it.
  const ordered: typeof saved = [];
  let left = 0;
  let right = 0;
  while (left < incoming.length && right < saved.length) {
    const before = timelineTime(incoming[left].item);
    const after = timelineTime(saved[right].item);
    if (before != null && after != null && before > after) ordered.push(saved[right++]);
    else ordered.push(incoming[left++]);
  }
  ordered.push(...incoming.slice(left), ...saved.slice(right));

  const result: TimelineItem[] = [];
  for (let start = 0; start < ordered.length;) {
    const first = ordered[start];
    let end = start + 1;
    if (plainProgress(first.item) && first.item.historyTurnId) {
      while (end < ordered.length && plainProgress(ordered[end].item)
        && ordered[end].item.historyTurnId === first.item.historyTurnId) end++;
    }
    if (end === start + 1 && first.item === first.owner) result.push(first.owner);
    else {
      const group = ordered.slice(start, end);
      // Keep the existing DOM node so paragraph-based scroll anchoring still
      // finds the text the user was reading after earlier paragraphs arrive.
      const owner = group.find((entry) => ids.has(entry.owner.id))?.owner || first.owner;
      const text = group.map(({ item }) => item.text).join('\n\n');
      const completedAt = group.at(-1)!.item.completedAt;
      result.push(owner.text === text && owner.completedAt === completedAt ? owner : {
        ...owner, text, completedAt,
        progressParts: group.map(({ item }) => ({ text: item.text, completedAt: item.completedAt })),
      });
    }
    start = end;
  }
  return result;
}

function plainProgress(item: TimelineItem) {
  return item.kind === 'progress' && !item.attachment && !item.visualization && !item.transient;
}

function matchCrossSourceMessages(current: TimelineItem[], latest: TimelineItem[]) {
  // App-server summaries may use whole seconds (or the turn start), while
  // rollout messages use their write time in milliseconds. Match only a unique
  // message on each side of the same native turn, never text across turns or
  // repeated messages within one source. A moving tail is not a stable ID.
  const key = (item: TimelineItem) => !item.transient && item.historySource
    && item.historyTurnId && !/^(tail|rollout):/.test(item.historyTurnId)
    && (item.kind === 'user' || item.kind === 'assistant')
    ? `${item.historyTurnId}\0${messageIdentity(item)}\0${JSON.stringify(item.contexts || [])}` : '';
  const group = (items: TimelineItem[]) => {
    const groups = new Map<string, number[]>();
    items.forEach((item, index) => {
      const identity = key(item);
      if (!identity) return;
      const indexes = groups.get(identity) || [];
      indexes.push(index);
      groups.set(identity, indexes);
    });
    return groups;
  };
  const previous = group(current);
  const matches = new Map<number, TimelineItem>();
  for (const [identity, indexes] of group(latest)) {
    const candidates = previous.get(identity);
    if (indexes.length !== 1 || candidates?.length !== 1) continue;
    const item = current[candidates[0]];
    if (item.historySource !== latest[indexes[0]].historySource) matches.set(indexes[0], item);
  }
  return matches;
}

function matchOptimisticUsers(current: TimelineItem[], latest: TimelineItem[], crossSourceMatches: Map<number, TimelineItem>) {
  const matches = new Map<number, TimelineItem>();
  const optimisticUsers = current.filter((item) => item.transient && item.kind === 'user').reverse();
  if (!optimisticUsers.length) return matches;
  // An unchanged poll of an older identical message is not confirmation of a
  // new submission. Reserve rows already represented by persisted history.
  const claimedLatestIndexes = new Set(latest.flatMap((item, index) => (
    crossSourceMatches.has(index) || current.some(previous => samePersistedMessage(previous, item))
      ? [index] : []
  )));
  for (const optimistic of optimisticUsers) {
    const identity = messageContentIdentity(optimistic);
    const paths = imagePathsIdentity(optimistic);
    for (let index = latest.length - 1; index >= 0; index -= 1) {
      if (claimedLatestIndexes.has(index) || latest[index]?.kind !== 'user') continue;
      if (messageContentIdentity(latest[index]) !== identity) continue;
      const historyPaths = imagePathsIdentity(latest[index]);
      if (historyPaths && paths !== historyPaths) continue;
      claimedLatestIndexes.add(index);
      matches.set(index, optimistic);
      break;
    }
  }
  return matches;
}

function imagePathsIdentity(item: TimelineItem) {
  const images = timelineImageAttachments(item);
  return images.length ? JSON.stringify(images.map(({ path }) => path.replace(/\\/g, '/'))) : '';
}

function messageIdentity(item: TimelineItem) {
  return `${messageContentIdentity(item)}\0${imagePathsIdentity(item)}\0${item.visualization?.path || ''}`;
}

function persistedSnapshotIdentity(item: TimelineItem) {
  if (item.transient || item.completedAt == null) return '';
  const rawTime = item.completedAt;
  const completedAt = typeof rawTime === 'number'
    ? (rawTime < 10_000_000_000 ? rawTime * 1_000 : rawTime)
    : Date.parse(String(rawTime));
  if (!Number.isFinite(completedAt)) return '';
  return [
    messageIdentity(item),
    String(completedAt),
    JSON.stringify(item.contexts || []),
  ].join('\0');
}

function messageContentIdentity(item: TimelineItem) {
  return [
    item.kind,
    canonicalMessageText(item.text),
    JSON.stringify(item.compaction || null),
    JSON.stringify(item.notice || null),
    JSON.stringify(item.questions || null),
    JSON.stringify(item.questionReplies || null),
  ].join('\0');
}

export function canonicalMessageText(text: string) {
  return stripImageAttachments(text)
    .replace(/(?:\r?\n)+📎[^\r\n]*$/u, '')
    .trim();
}
