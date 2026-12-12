import assert from 'node:assert/strict';
import test from 'node:test';
import type { AwaitingDesktopTurn, HistoryPage } from '../web/src/app-types.js';
import { initialConversationExecution } from '../web/src/conversation-execution.js';
import { historyFingerprint, type TimelineItem } from '../web/src/history-utils.js';
import { liveHistoryUpdate, unresolvedQuestionIds } from '../web/src/live-history.js';

function page(status = 'inProgress', activityId = 't'): HistoryPage {
  return { threadId: 'thread', nextCursor: null, activityId, source: 'rolloutTail',
    turns: [{ id: 'tail:thread', status, items: [{ type: 'userMessage', text: 'again', turnId: activityId }] }] };
}
const pending: AwaitingDesktopTurn = { previousActivityId: 't', activityId: '', text: 'again', seen: false };

test('an unchanged poll keeps timeline identity but applies independent compaction and activity signals', () => {
  const input = page();
  const previous = historyFingerprint(input.turns);
  const items: TimelineItem[] = [{ id: 'one', kind: 'user', text: 'again' }];
  const current = initialConversationExecution('running');
  const update = liveHistoryUpdate({ ...input, toolPurpose: 'building' }, previous, null, 't');
  assert.equal(update.timeline(items), items);
  assert.equal(update.execution(current).purpose, 'building');
  const compact = liveHistoryUpdate({ ...input, compactionStartedAt: 1700000000000 }, previous, null, 't');
  const withMarker = compact.timeline(items);
  assert.equal(withMarker.length, 2);
  assert.equal(compact.timeline(withMarker), withMarker);
  assert.deepEqual(update.timeline(withMarker), items);
});

test('an old terminal snapshot cannot finish a newly sent identical Desktop message', () => {
  for (const status of ['failed', 'interrupted', 'completed']) {
    const input = page(status);
    const update = liveHistoryUpdate(input, historyFingerprint(input.turns), pending, 't');
    assert.equal(update.awaiting, pending);
    assert.equal(update.execution(initialConversationExecution('running')).state, 'running');
    const fresh = liveHistoryUpdate(page(status, 'new-turn'), update.fingerprint, pending, 't');
    assert.equal(fresh.awaiting, null);
    assert.equal(fresh.execution(initialConversationExecution('running')).state,
      status === 'failed' ? 'failed' : status === 'interrupted' ? 'idle' : 'completed');
  }
});

test('new turns reset stale work details and an interrupted turn stops the running indicator', () => {
  const current = { ...initialConversationExecution('running'), purpose: 'old task', startedAt: 123 };
  const next = liveHistoryUpdate(page('inProgress', 'next'), '', null, 't');
  assert.equal(next.execution(current).purpose, '');
  assert.notEqual(next.execution(current).startedAt, current.startedAt);
  const stop = liveHistoryUpdate(page('interrupted'), '', null, 't');
  assert.equal(stop.execution(current).state, 'idle');
  assert.equal(stop.execution(current).startedAt, null);
});

test('unresolved questions are unique, limited to the latest 512 and skip answered items', () => {
  const items = Array.from({ length: 520 }, (_, i): TimelineItem => ({
    id: String(i), kind: 'system', text: '', questions: [{ id: String(i), title: 'Pick one', options: [] }],
  }));
  const ids = unresolvedQuestionIds([...items, items[518]], { '519': 'done' });
  assert.equal(ids.length, 512);
  assert.equal(ids[0], '7');
  assert.equal(ids.at(-1), '518');
});
