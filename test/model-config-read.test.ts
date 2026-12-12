import assert from 'node:assert/strict';
import test from 'node:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseHTML } from 'linkedom';
import { ModelConfigControl } from '../web/src/model-config-control.js';
import { useSessionConfiguration } from '../web/src/session-configuration.js';
import type { BridgeRequest } from '../web/src/bridge-request-manager.js';

test('an existing session read failure is retryable and never presented as automatic model selection', async () => {
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const saved = keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  for (const [key, value] of [['window', window], ['document', document], ['IS_REACT_ACT_ENVIRONMENT', true]] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const root = createRoot(document.getElementById('root')!);
  let reads = 0;
  const request = (async (action: string) => {
    if (action === 'session.model-config.read') {
      if (++reads === 1) throw new Error('desktop_input_unsupported');
      return { model: 'gpt-6-astra', reasoningEffort: 'high', serviceTier: null, fastMode: false, readOnly: true, models: [] };
    }
    if (action === 'connector.status') return { capabilities: {} };
    return {};
  }) as BridgeRequest;
  function Harness() {
    const state = useSessionConfiguration({ environmentId: 'personal-pc', online: true, threadId: 'long-thread', request });
    return createElement(ModelConfigControl, { config: state.modelConfig, loading: state.modelConfigLoading,
      disabled: false, hasSession: true, onRefresh: state.refreshModelConfig, onSave: state.saveModelConfig });
  }
  try {
    await act(async () => root.render(createElement(Harness)));
    assert.match(document.body.textContent!, /模型读取失败|Model unavailable/);
    assert.doesNotMatch(document.body.textContent!, /自动选择|Automatic|默认思考|Default reasoning/);
    await act(async () => { document.querySelector<HTMLButtonElement>('button')!.click(); });
    assert.equal(reads, 2);
    assert.match(document.body.textContent!, /gpt-6-astra/);
    assert.match(document.body.textContent!, /高|High/);
    assert.equal(document.querySelector<HTMLButtonElement>('button')!.disabled, false);
    await act(async () => { document.querySelector<HTMLButtonElement>('button')!.click(); });
    assert.equal(reads, 3, 'read-only settings can be explicitly refreshed');
    assert.equal(document.querySelector('.model-config-popover'), null);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test('a new session still shows defaults before any model is selected', () => {
  const html = renderToStaticMarkup(createElement(ModelConfigControl, {
    config: null, loading: false, disabled: false, hasSession: false, onSave: async () => {},
  }));
  assert.match(html, /自动选择|Automatic/);
  assert.doesNotMatch(html, /模型读取失败|Model unavailable/);
});

test('a persisted empty Desktop chat offers model selection without inventing automatic settings', () => {
  const html = renderToStaticMarkup(createElement(ModelConfigControl, {
    config: { model: '', reasoningEffort: '', serviceTier: null, fastMode: false, source: 'message',
      appliesOnSend: true, hasOverride: false, readOnly: false, fastModeSupported: false, models: [] },
    loading: false, disabled: false, hasSession: true, onSave: async () => {},
  }));
  assert.match(html, /选择模型|Select model/);
  assert.doesNotMatch(html, /自动选择|Automatic|默认思考|Default reasoning|模型读取失败|Model unavailable/);
});

async function configurationHarness(t: any, request: BridgeRequest) {
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const saved = keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  for (const [key, value] of [['window', window], ['document', document], ['IS_REACT_ACT_ENVIRONMENT', true]] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const root = createRoot(document.getElementById('root')!);
  let state: ReturnType<typeof useSessionConfiguration>;
  function Harness(props: any) {
    state = useSessionConfiguration({ environmentId: 'pc', online: true, threadId: 'one', request, ...props });
    return null;
  }
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  return { state: () => state!, render: async (props: any = {}) => { await act(async () => root.render(createElement(Harness, props))); } };
}
const readConfig = { model: 'astra', reasoningEffort: 'high', serviceTier: 'default', fastMode: false,
  models: [{ model: 'astra', serviceTiers: [] }] };

test('message model preferences survive native pushes and resetting restores follow-computer mode', async t => {
  const selected = { ...readConfig, source: 'message', appliesOnSend: true, hasOverride: true, fastModeSupported: false };
  const request = (async (action: string) => {
    if (action === 'session.model-config.read') return selected;
    if (action === 'session.model-config.reset') return { ...selected, model: 'computer', hasOverride: false };
    return { capabilities: {} };
  }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render({ desktopState: { threadId: 'one', status: 'idle', model: 'astra', reasoningEffort: 'high' } });
  assert.equal(harness.state().modelConfig?.source, 'message');
  await harness.render({ desktopState: { threadId: 'one', status: 'active', model: 'native-other', reasoningEffort: 'low' } });
  assert.equal(harness.state().modelConfig?.model, 'astra');
  await act(async () => harness.state().resetModelConfig());
  assert.equal(harness.state().modelConfig?.model, 'computer'); assert.equal(harness.state().modelConfig?.hasOverride, false);
});

test('an older in-flight model read cannot overwrite a newly saved preference', async t => {
  let finish!: (value: any) => void;
  const request = (async (action: string) => {
    if (action === 'session.model-config.read') return new Promise(resolve => { finish = resolve; });
    if (action === 'session.model-config.update') return { ...readConfig, model: 'chosen', source: 'message', appliesOnSend: true };
    return { capabilities: {} };
  }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render();
  await act(async () => harness.state().saveModelConfig({ model: 'chosen', reasoningEffort: 'high', fastMode: false }));
  await act(async () => finish(readConfig));
  assert.equal(harness.state().modelConfig?.model, 'chosen');
  assert.equal(harness.state().modelConfigLoading, false);
});

test('app tools model and effort changes refresh the active header once without granting owner controls', async t => {
  let reads = 0;
  let config = { ...readConfig, source: 'message', appliesOnSend: true, hasOverride: true, fastModeSupported: false };
  const request = (async (action: string) => {
    if (action === 'session.model-config.read') { reads++; return { ...config }; }
    return { capabilities: {} };
  }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render();
  const state = { modelSource: 'appTools', threadId: 'one', model: 'pc', reasoningEffort: 'high', status: 'idle' };
  await harness.render({ desktopState: { ...state, threadId: 'other' } });
  assert.equal(reads, 1);
  await harness.render({ desktopState: state });
  assert.equal(harness.state().modelConfig?.model, 'astra', 'unchanged PC keeps the pending selection');
  const afterFirst = reads;
  await harness.render({ desktopState: { ...state, status: 'active' } });
  assert.equal(reads, afterFirst);
  config = { ...config, hasOverride: false, model: 'new-pc' };
  await harness.render({ desktopState: { ...state, model: 'new-pc' } });
  assert.equal(reads, afterFirst + 1);
  assert.equal(harness.state().modelConfig?.model, 'new-pc');
  config = { ...config, reasoningEffort: 'max' };
  await harness.render({ desktopState: { ...state, model: 'new-pc', reasoningEffort: 'max' } });
  assert.equal(reads, afterFirst + 2);
  assert.equal(harness.state().modelConfig?.reasoningEffort, 'max');
  assert.equal(harness.state().modelConfig?.fastModeSupported, false);
  assert.equal(harness.state().modelConfig?.source, 'message');
});

test('app tools metadata alone cannot turn a saved read-only snapshot into an owner setting', async t => {
  const request = (async (action: string) => action === 'session.model-config.read'
    ? { ...readConfig, source: 'persisted', readOnly: true } : { capabilities: {} }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render({ desktopState: { modelSource: 'appTools', status: 'idle', threadId: 'one',
    model: 'astra', reasoningEffort: 'high' } });
  assert.equal(harness.state().modelConfig?.source, 'persisted');
  assert.equal(harness.state().modelConfig?.readOnly, true);
});

test('message model picker explains send timing, disables unsupported Fast and exposes follow-computer reset', async () => {
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const saved = keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  for (const [key, value] of [['window', window], ['document', document], ['IS_REACT_ACT_ENVIRONMENT', true]] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const root = createRoot(document.getElementById('root')!);
  let resets = 0, saves = 0, refreshes = 0;
  const props = { config: { ...readConfig, source: 'message', appliesOnSend: true, hasOverride: true,
    fastModeSupported: false, models: [{ model: 'astra', displayName: 'Astra', serviceTiers: [{ id: 'fast', name: 'Fast' }],
      supportedReasoningEfforts: [{ reasoningEffort: 'high' }], defaultReasoningEffort: 'high' }] },
    loading: false, disabled: false, onSave: async () => { saves++; }, onReset: async () => { resets++; }, onRefresh: () => { refreshes++; } } as any;
  try {
    await act(async () => root.render(createElement(ModelConfigControl, props)));
    await act(async () => document.querySelector<HTMLButtonElement>('.model-config-summary')!.click());
    assert.match(document.querySelector('.model-config-hint')!.textContent!, /下一条消息|next message/);
    assert.equal(document.querySelector<HTMLButtonElement>('.model-fast-button')!.disabled, true);
    await act(async () => root.render(createElement(ModelConfigControl, { ...props, config: structuredClone(props.config) })));
    assert.ok(document.querySelector('.model-config-popover'), 'identical background refresh keeps the picker open');
    await act(async () => document.querySelector<HTMLButtonElement>('.primary-action')!.click());
    assert.equal(saves, 1);
    await act(async () => document.querySelector<HTMLButtonElement>('.model-config-summary')!.click());
    const reset = [...document.querySelectorAll<HTMLButtonElement>('footer button')].find(button => /跟随电脑端|Follow computer/.test(button.textContent!))!;
    await act(async () => reset.click()); assert.equal(resets, 1);
    await act(async () => root.render(createElement(ModelConfigControl, { ...props, config: { ...props.config, models: [], readOnly: true } })));
    await act(async () => document.querySelector<HTMLButtonElement>('.model-config-summary')!.click());
    assert.ok(document.querySelector('.model-config-popover'), 'a cold catalog remains reachable');
    assert.equal(document.querySelector<HTMLButtonElement>('.primary-action')!.disabled, true);
    const refresh = [...document.querySelectorAll<HTMLButtonElement>('footer button')].find(button => /重试读取|Retry loading/.test(button.textContent!))!;
    await act(async () => refresh.click()); assert.equal(refreshes, 1);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test('saved settings stay read-only until a live native update arrives', async t => {
  const request = (async (action: string) => action === 'session.model-config.read'
    ? { ...readConfig, source: 'persisted', serviceTier: null, readOnly: true } : { capabilities: {} }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render();
  assert.equal(harness.state().modelConfig?.source, 'persisted');
  assert.equal(harness.state().modelConfig?.readOnly, true);
  await harness.render({ desktopState: { threadId: 'one', model: 'astra', reasoningEffort: 'xhigh', serviceTier: 'default' } });
  assert.equal(harness.state().modelConfig?.source, 'desktop');
  assert.equal(harness.state().modelConfig?.reasoningEffort, 'xhigh');
  assert.equal(harness.state().modelConfig?.readOnly, false);
});

test('model initialization retries one transient failure and stops after recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reads = 0;
  const request = (async (action: string, _payload: unknown, options: any) => {
    if (action !== 'session.model-config.read') return { capabilities: {} };
    assert.equal(options.timeoutMs, 12000);
    if (++reads === 1) throw new Error('desktop_input_not_ready');
    return readConfig;
  }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render(); assert.equal(reads, 1);
  await act(async () => t.mock.timers.tick(800));
  assert.equal(reads, 2); assert.equal(harness.state().modelConfig?.model, 'astra');
  await act(async () => t.mock.timers.tick(100000)); assert.equal(reads, 2);
});

test('model reads cancel on selection change and restart on recovery without requiring an offline render', async t => {
  let firstSignal: AbortSignal | undefined, finishOld!: (value: any) => void, reads = 0;
  const request = (async (action: string, _payload: unknown, options: any) => {
    if (action !== 'session.model-config.read') return { capabilities: {} };
    reads++;
    if (reads === 1) { firstSignal = options.signal; return new Promise(r => { finishOld = r; }); }
    return readConfig;
  }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render();
  await harness.render({ threadId: 'two' }); assert.equal(firstSignal?.aborted, true);
  await act(async () => finishOld({ ...readConfig, model: 'stale' }));
  assert.equal(harness.state().modelConfig?.model, 'astra');
  await harness.render({ threadId: 'two', recoveryKey: '2:1' }); assert.equal(reads, 3);
  assert.equal(harness.state().modelConfigLoading, false);
});

test('native model push can recover a failed header without inventing catalog or editable settings', async t => {
  const request = (async (action: string) => {
    if (action === 'session.model-config.read') throw new Error('desktop_input_unsupported');
    return { capabilities: {} };
  }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render(); assert.equal(harness.state().modelConfig, null);
  await harness.render({ desktopState: { threadId: 'one', model: 'astra', reasoningEffort: 'high', serviceTier: 'default' } });
  assert.equal(harness.state().modelConfig?.model, 'astra');
  assert.equal(harness.state().modelConfig?.readOnly, true);
  assert.equal(harness.state().modelConfigLoading, false);
});

test('native settings arriving before the model catalog unlock the header without another status poll', async t => {
  let finish!: (value: any) => void;
  const request = (async (action: string) => action === 'session.model-config.read'
    ? new Promise(resolve => { finish = resolve; }) : { capabilities: {} }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render();
  await harness.render({ desktopState: { threadId: 'one', status: 'idle', model: 'astra', reasoningEffort: 'high', serviceTier: 'default' } });
  assert.equal(harness.state().modelConfig?.readOnly, true, 'no editable catalog yet');
  await act(async () => finish({ ...readConfig, source: 'desktop', readOnly: true, serviceTier: null }));
  assert.equal(harness.state().modelConfig?.readOnly, false);
  assert.equal(harness.state().modelConfig?.serviceTier, 'default');
});

test('a native snapshot for different model settings cannot unlock a late read-only response', async t => {
  let finish!: (value: any) => void;
  const request = (async (action: string) => action === 'session.model-config.read'
    ? new Promise(resolve => { finish = resolve; }) : { capabilities: {} }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render({ desktopState: { threadId: 'one', model: 'other', reasoningEffort: 'high', serviceTier: 'default' } });
  await act(async () => finish({ ...readConfig, source: 'desktop', readOnly: true, serviceTier: null }));
  assert.equal(harness.state().modelConfig?.model, 'astra');
  assert.equal(harness.state().modelConfig?.readOnly, true);
});

test('permission read recovers once when native status becomes available and does not poll on each push', async t => {
  let permissionReads = 0;
  const request = (async (action: string) => {
    if (action === 'session.model-config.read') return readConfig;
    if (action === 'session.permissions.read') {
      if (++permissionReads === 1) throw new Error('desktop_state_unavailable');
      return { source: 'desktop', editable: true, mode: 'ask' };
    }
    return { capabilities: {} };
  }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render();
  assert.equal(permissionReads, 1);
  assert.equal(harness.state().permissionConfig, null);
  const native = { threadId: 'one', status: 'idle', model: 'astra', reasoningEffort: 'high', serviceTier: 'default' };
  await harness.render({ desktopState: native });
  assert.equal(permissionReads, 2);
  assert.equal(harness.state().permissionConfig?.editable, true);
  await harness.render({ desktopState: { ...native } });
  assert.equal(permissionReads, 2);
});

test('failed permission recovery is bounded and another task state cannot trigger it', async t => {
  let permissionReads = 0;
  const request = (async (action: string) => {
    if (action === 'session.model-config.read') return readConfig;
    if (action === 'session.permissions.read') { permissionReads++; throw new Error('desktop_state_unavailable'); }
    return { capabilities: {} };
  }) as BridgeRequest;
  const harness = await configurationHarness(t, request);
  await harness.render({ desktopState: { threadId: 'other', status: 'idle' } });
  assert.equal(permissionReads, 1);
  await harness.render({ desktopState: { threadId: 'one', status: 'idle' } });
  assert.equal(permissionReads, 2);
  await harness.render({ desktopState: { threadId: 'one', status: 'idle' } });
  assert.equal(permissionReads, 2);
  await harness.render({ desktopState: null });
  await harness.render({ desktopState: { threadId: 'one', status: 'idle' } });
  assert.equal(permissionReads, 3, 'a later connection recovery gets one new attempt');
});
