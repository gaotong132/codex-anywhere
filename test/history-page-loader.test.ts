import assert from 'node:assert/strict';
import test from 'node:test';
import { loadHistoryPage, loadOlderHistory } from '../web/src/history-page-loader.js';
import { historyItems, mergeHistorySnapshot, prependHistoryPage } from '../web/src/history-utils.js';
import type { HistoryPage } from '../web/src/app-types.js';
import { BridgeRequestManager, type BridgeRequest } from '../web/src/bridge-request-manager.js';

const summary: HistoryPage = {
  nextCursor: 'older', turns: [
    { id: 'latest', status: 'completed', items: [
      { type: 'userMessage', text: 'question' },
      { type: 'agentMessage', phase: 'final_answer', text: 'answer' },
    ] },
    { id: 'previous', status: 'completed', items: [{ type: 'agentMessage', phase: 'final_answer', text: 'earlier answer' }] },
  ],
};
const live: HistoryPage = {
  nextCursor: null, activityId: 'latest', turns: [{ id: 'tail:session', status: 'completed', items: [
    { type: 'agentMessage', turnId: 'latest', phase: 'commentary', text: 'checking files' },
    { type: 'agentMessage', turnId: 'latest', phase: 'final_answer', text: 'answer' },
  ] }],
};

test('summary seconds and rollout write times merge once on load, polling and pagination', async () => {
  const saved: HistoryPage = { source: 'appServer', turns: [{
    id: 'native-turn', startedAt: 1_792_114_039, completedAt: 1_792_114_047, items: [
      { type: 'userMessage', text: 'add a slide' },
      { type: 'agentMessage', text: 'waiting for the screenshot' },
    ],
  }] };
  const tail: HistoryPage = { source: 'rolloutTail', turns: [{
    id: 'tail:session', items: [
      { type: 'userMessage', turnId: 'native-turn', text: 'add a slide', completedAt: 1_792_114_040_022 },
      { type: 'agentMessage', turnId: 'native-turn', text: 'waiting for the screenshot', completedAt: 1_792_114_047_004 },
    ],
  }] };
  const request: BridgeRequest = (async (_action, payload) => payload.mode === 'live' ? tail : saved) as BridgeRequest;
  const loaded = await loadHistoryPage(request, 'session', null, 6);
  assert.equal(loaded.items.length, 2);
  assert.deepEqual(loaded.items.map(item => item.id), historyItems(saved.turns).map(item => item.id));
  assert.ok(loaded.items.every(item => item.historySource === 'rollout'));
  let items = loaded.items;
  for (let index = 0; index < 5; index++) {
    items = mergeHistorySnapshot(items, historyItems(tail.turns, tail.source), new Set(['native-turn']), { partial: true });
    assert.deepEqual(items, loaded.items);
  }
  assert.deepEqual(prependHistoryPage(historyItems(saved.turns, saved.source), items), items);
  const paged = historyItems([{ ...tail.turns[0], id: 'rollout:session:older' }], 'rolloutPage');
  assert.deepEqual(prependHistoryPage(paged, items), items);
  assert.deepEqual((await loadHistoryPage(request, 'session', null, 6)).items, loaded.items);
});

test('initial history starts both reads together and publishes only after both complete', async () => {
  for (const first of ['conversation', 'live']) {
    const pending = new Map<string, (page: HistoryPage) => void>();
    const request: BridgeRequest = ((_action, payload) => new Promise((resolve) => {
      pending.set(String(payload.mode), resolve);
    })) as BridgeRequest;
    let displayed = false;
    const result = loadHistoryPage(request, 'session', null, 6).then((value) => { displayed = true; return value; });
    assert.deepEqual([...pending.keys()], ['conversation', 'live']);
    pending.get(first)!(first === 'live' ? live : summary);
    await Promise.resolve();
    assert.equal(displayed, false, 'one response cannot publish a partial timeline');
    const second = first === 'live' ? 'conversation' : 'live';
    pending.get(second)!(second === 'live' ? live : summary);
    const loaded = await result;
    assert.deepEqual(loaded.items.map((item) => item.text), ['earlier answer', 'question', 'checking files', 'answer']);
    assert.equal(loaded.page.nextCursor, 'older');
    assert.equal(loaded.snapshot?.activityId, 'latest');
  }
});

test('live failure falls back to history; older pages never fetch current progress', async () => {
  const calls: unknown[] = [];
  const request: BridgeRequest = (async (_action, payload, options) => {
    calls.push({ mode: payload.mode, options });
    if (payload.mode === 'live') throw new Error('request_timeout');
    return summary;
  }) as BridgeRequest;
  const first = await loadHistoryPage(request, 'session', null, 6);
  assert.equal(first.snapshot, null);
  assert.ok(first.items.some((item) => item.text === 'answer'));
  assert.deepEqual(calls[1], { mode: 'live', options: { timeoutMs: 5000 } });
  calls.length = 0;
  const older = await loadHistoryPage(request, 'session', 'older', 6);
  assert.equal(calls.length, 1);
  assert.equal(older.snapshot, null);
});

test('a live snapshot taken before completion cannot hide the final answer or regress status', async () => {
  const running = { ...live, turns: [{ ...live.turns[0], status: 'inProgress', items: [live.turns[0].items![0]] }] };
  const request: BridgeRequest = (async (_action, payload) => payload.mode === 'live' ? running : summary) as BridgeRequest;
  const loaded = await loadHistoryPage(request, 'session', null, 6);
  assert.deepEqual(loaded.items.map((item) => item.text), ['earlier answer', 'question', 'checking files', 'answer']);
  assert.equal(loaded.snapshot?.turns[0]?.status, 'completed');
});

test('a newer summary turn keeps its running status when the parallel live snapshot is older', async () => {
  const newer = { ...summary, turns: [{ id: 'new-turn', status: 'inProgress', items: [
    { type: 'userMessage', text: 'next question' },
  ] }, ...summary.turns] };
  const request: BridgeRequest = (async (_action, payload) => payload.mode === 'live' ? live : newer) as BridgeRequest;
  const loaded = await loadHistoryPage(request, 'session', null, 6);
  assert.equal(loaded.snapshot?.turns[0]?.id, 'new-turn');
  assert.equal(loaded.snapshot?.turns[0]?.status, 'inProgress');
  assert.equal(loaded.items.at(-1)?.text, 'next question');
});

test('an interrupted persisted turn takes precedence over an earlier in-progress tail read', async () => {
  const current: HistoryPage = { ...summary, source: 'rolloutPage', activityId: 'native',
    turns: [{ ...summary.turns[0], id: 'rollout:session:0:10', status: 'interrupted' }] };
  const stale: HistoryPage = { ...live, source: 'rolloutTail', activityId: 'native', compactionStartedAt: 1700000000000,
    turns: [{ ...live.turns[0], id: 'tail:session', status: 'inProgress' }] };
  const read: BridgeRequest = async <T>(_action: string, payload: Record<string, unknown>) =>
    (payload.mode === 'live' ? stale : current) as T;
  const result = await loadHistoryPage(read, 'session', null, 6);
  assert.equal(result.snapshot?.turns[0].status, 'interrupted');
  assert.equal(result.snapshot?.compactionStartedAt, null);
});

test('leaving a conversation drops both history requests from reconnect replay without cancelling a turn', async () => {
  const sent: string[] = [];
  let sequence = 0;
  const manager = new BridgeRequestManager({ isConnected: () => true, createId: () => String(++sequence),
    send(frame) { sent.push(frame.action); return true; } });
  const turn = manager.request('turn.start', { text: 'keep going' });
  const controller = new AbortController();
  const history = loadHistoryPage(manager.request.bind(manager), 'session', null, 6, controller.signal);
  assert.equal(manager.size, 3);
  controller.abort();
  await assert.rejects(history);
  assert.equal(manager.size, 1);
  sent.length = 0;
  manager.replay();
  assert.deepEqual(sent, ['turn.start']);
  manager.handle({ type: 'response', requestId: '1', ok: true, data: {} });
  await turn;
  assert.equal(manager.size, 0);
});

test('a mismatched conversation is rejected before it can be merged or shown', async () => {
  for (const mismatch of ['conversation', 'live']) {
    const read: BridgeRequest = (async (_action, payload) => ({
      ...(payload.mode === 'live' ? live : summary), threadId: payload.mode === mismatch ? 'other' : 'session',
    })) as BridgeRequest;
    await assert.rejects(loadHistoryPage(read, 'session', null, 6), /session_delivery_mismatch/);
  }
});

function olderProgress(from: number, to: number, nextCursor: string | null) {
  const page: HistoryPage = {
    threadId: 'session', source: 'rolloutPage', nextCursor,
    turns: [{ id: `range-${from}-${to}`, items: Array.from({ length: to - from }, (_, index) => ({
      type: 'agentMessage', phase: 'commentary', turnId: 'one-turn',
      text: `Update ${from + index}`, completedAt: 1_800_000_000_000 + from + index,
    })) }],
  };
  return { page, items: historyItems(page.turns, page.source) };
}

test('one older read skips live overlap and counts new paragraphs in the same bubble', async () => {
  const current = olderProgress(30, 60, null).items;
  const calls: string[] = [];
  const batch = await loadOlderHistory(current, 'overlap', async cursor => {
    calls.push(cursor);
    if (cursor === 'overlap') return olderProgress(35, 59, 'partial');
    if (cursor === 'partial') return olderProgress(26, 35, 'earlier');
    return olderProgress(10, 26, 'remaining');
  });
  assert.ok(batch);
  assert.deepEqual(calls, ['overlap', 'partial', 'earlier']);
  assert.equal(batch.nextCursor, 'remaining');
  assert.equal(batch.failed, false);
  const merged = batch.timeline(current);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, current[0].id);
  assert.equal(merged[0].text, olderProgress(10, 60, null).items[0].text);
  const polled = olderProgress(30, 61, null).items;
  assert.equal(batch.timeline(polled)[0].text, olderProgress(10, 61, null).items[0].text);
});

test('sparse reads stop at the request budget, a substantial message or the oldest page', async () => {
  let calls = 0;
  const empty = await loadOlderHistory([], '0', async () => olderProgress(0, 0, String(++calls)));
  assert.equal(calls, 4);
  assert.equal(empty?.reachedLimit, true);
  assert.equal(empty?.nextCursor, '4');
  const long = olderProgress(0, 1, 'remaining');
  long.items[0].text = '正文'.repeat(1500);
  const full = await loadOlderHistory([], 'first', async () => long);
  assert.equal(full?.failed, false);
  assert.equal(full?.nextCursor, 'remaining');
  const last = await loadOlderHistory([], 'last', async () => olderProgress(0, 1, null));
  assert.equal(last?.nextCursor, null);
  assert.equal(last?.timeline([])[0].text, 'Update 0');
});

test('failed continuation keeps earlier results and replies, stale reads discard the whole batch', async () => {
  const first = olderProgress(2, 5, 'retry');
  first.page.questionReplies = [{ questionItemId: 'q', answer: 'selected' }];
  const partial = await loadOlderHistory([], 'first', async cursor => {
    if (cursor === 'first') return first;
    throw new Error('request_timeout');
  });
  assert.equal(partial?.failed, true);
  assert.equal(partial?.nextCursor, 'retry');
  assert.deepEqual(partial?.replies, first.page.questionReplies);
  assert.equal(partial?.timeline([])[0].text, first.items[0].text);
  await assert.rejects(loadOlderHistory([], 'retry', async () => { throw new Error('offline'); }), /offline/);
  const stale = await loadOlderHistory([], 'first', async cursor => cursor === 'first' ? first : null);
  assert.equal(stale, null);
  const cycle = await loadOlderHistory([], 'first', async cursor =>
    cursor === 'first' ? first : olderProgress(0, 2, 'first'));
  assert.equal(cycle?.failed, true);
  assert.equal(cycle?.nextCursor, 'retry');
});
