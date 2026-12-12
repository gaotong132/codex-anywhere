import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { t } from './i18n';
import { loadEnvironmentValue, storeEnvironmentValue } from './execution-environments';
import { normalizePermissionMode, type PermissionMode } from '../../src/shared/permission-mode';
import type { BridgeRequest } from './bridge-request-manager';
import type {
  ConnectorStatus,
  NativeDesktopState,
  ModelConfigDraft,
  SessionModelConfig,
  SessionPermissionConfig,
} from './app-types';

export const SESSION_PERMISSION_MODE_KEY = 'bridge.permissionMode';

type KeyedValue<T> = { key: string; value: T };

export function useSessionConfiguration({
  environmentId,
  online,
  threadId,
  request,
  desktopState,
  recoveryKey = '',
}: {
  environmentId: string;
  online: boolean;
  threadId: string | null;
  request: BridgeRequest;
  desktopState?: NativeDesktopState | null;
  recoveryKey?: string;
}) {
  const [modelState, setModelState] = useState<KeyedValue<SessionModelConfig | null> | null>(null);
  const [modelLoadingKey, setModelLoadingKey] = useState<string | null>(null);
  const [modelReadAttempt, setModelReadAttempt] = useState(0);
  const modelRequestRef = useRef(0);
  const modelWriteRef = useRef<string | null>(null);
  const lastDesktopModelRef = useRef('');
  const refreshModelConfig = useCallback(() => setModelReadAttempt(value => value + 1), []);
  const [connectorState, setConnectorState] = useState<KeyedValue<ConnectorStatus | null> | null>(null);
  const [permissionState, setPermissionState] = useState<KeyedValue<SessionPermissionConfig | null> | null>(null);
  const [permissionLoadingKey, setPermissionLoadingKey] = useState<string | null>(null);
  const permissionRequestRef = useRef(0);
  const desktopStateRef = useRef(desktopState);
  desktopStateRef.current = desktopState;
  const permissionRecoveryRef = useRef('');
  const selectionKey = `${environmentId}\0${threadId || ''}`;
  const selectionKeyRef = useRef(selectionKey);
  selectionKeyRef.current = selectionKey;
  const connectorStatus = connectorState?.key === environmentId ? connectorState.value : null;
  const connectorStatusPending = online && connectorState?.key !== environmentId;
  const modelConfig = online && modelState?.key === selectionKey ? modelState.value : null;
  const modelConfigLoading = Boolean(
    online && threadId && !modelConfig && (modelState?.key !== selectionKey || modelLoadingKey === selectionKey),
  );
  const permissionConfig = online && connectorStatus && permissionState?.key === selectionKey
    ? permissionState.value : null;
  const permissionConfigLoading = Boolean(
    connectorStatusPending || (connectorStatus
      && (permissionState?.key !== selectionKey || permissionLoadingKey === selectionKey)),
  );

  useEffect(() => {
    if (!online) {
      setConnectorState(null);
      return undefined;
    }
    let disposed = false;
    void request<ConnectorStatus>('connector.status', {})
      .then((status) => {
        if (!disposed) setConnectorState({ key: environmentId, value: status });
      })
      .catch(() => {
        if (!disposed) setConnectorState({ key: environmentId, value: null });
      });
    return () => { disposed = true; };
  }, [environmentId, online, request, recoveryKey]);

  const refreshPermissionConfig = useCallback(async () => {
    const requestNumber = ++permissionRequestRef.current;
    if (!online || !connectorStatus) {
      return;
    }
    if (!threadId) {
      setPermissionState({
        key: selectionKey,
        value: {
          mode: normalizePermissionMode(loadEnvironmentValue(SESSION_PERMISSION_MODE_KEY, environmentId)),
          editable: true,
          networkAccess: connectorStatus.capabilities.networkAccess,
          allowFullAccess: connectorStatus.capabilities.fullAccess,
        },
      });
      setPermissionLoadingKey(null);
      return;
    }
    const targetKey = selectionKey;
    const isCurrent = () => permissionRequestRef.current === requestNumber && selectionKeyRef.current === targetKey;
    setPermissionLoadingKey(targetKey);
    try {
      const config = await request<SessionPermissionConfig>('session.permissions.read', { threadId });
      if (isCurrent()) setPermissionState({ key: targetKey, value: config });
    } catch (error) {
      if (isCurrent()) setPermissionState((previous) => previous?.key === targetKey ? previous : { key: targetKey, value: null });
      throw error;
    } finally {
      if (isCurrent()) setPermissionLoadingKey(null);
    }
  }, [connectorStatus, environmentId, online, request, selectionKey, threadId]);

  useEffect(() => {
    void refreshPermissionConfig().catch(() => {});
    return () => { permissionRequestRef.current += 1; };
  }, [refreshPermissionConfig]);

  useEffect(() => {
    if (!online || desktopState?.threadId !== threadId || desktopState?.status === 'unknown') {
      permissionRecoveryRef.current = '';
      return;
    }
    // The first permission read can fail before a follower snapshot recovers.
    // Retry once per recovery/selection, not on every streamed state update.
    if (permissionConfigLoading || permissionConfig?.source === 'desktop'
      || permissionRecoveryRef.current === selectionKey) return;
    permissionRecoveryRef.current = selectionKey;
    void refreshPermissionConfig().catch(() => {});
  }, [desktopState, online, threadId, selectionKey, permissionConfigLoading, permissionConfig, refreshPermissionConfig]);

  const openPermissionSettingsOnDesktop = useCallback(async () => {
    if (!threadId) throw new Error('thread_id_required');
    await request('session.desktop.open', { threadId });
  }, [request, threadId]);

  const savePermissionMode = useCallback(async (mode: PermissionMode) => {
    permissionRequestRef.current += 1;
    setPermissionLoadingKey(null);
    const targetKey = selectionKeyRef.current;
    const targetThreadId = threadId;
    let nextConfig: SessionPermissionConfig;
    if (targetThreadId) {
      nextConfig = await request<SessionPermissionConfig>('session.permissions.update', {
        threadId: targetThreadId, mode, settingsToken: permissionConfig?.settingsToken,
      });
    } else {
      if (!connectorStatus) throw new Error(t('执行环境尚未就绪', 'Execution environment is not ready'));
      if (mode === 'full' && !connectorStatus.capabilities.fullAccess) {
        throw new Error(t('此执行节点未开放完全访问', 'Full access is not enabled on this connector'));
      }
      nextConfig = {
        mode,
        editable: true,
        networkAccess: connectorStatus.capabilities.networkAccess,
        allowFullAccess: connectorStatus.capabilities.fullAccess,
      };
    }
    if (!nextConfig.source) storeEnvironmentValue(SESSION_PERMISSION_MODE_KEY, environmentId, mode);
    if (selectionKeyRef.current === targetKey) {
      setPermissionState({ key: targetKey, value: nextConfig });
    }
  }, [connectorStatus, environmentId, permissionConfig, request, threadId]);

  useEffect(() => {
    if (!threadId || !online) {
      setModelLoadingKey(null);
      return undefined;
    }
    let disposed = false;
    const abort = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const targetKey = selectionKey;
    setModelLoadingKey(targetKey);
    const isCurrent = () => !disposed && selectionKeyRef.current === targetKey;
    const read = async (attempt: number) => {
      const requestNumber = ++modelRequestRef.current;
      const isLatest = () => isCurrent() && modelRequestRef.current === requestNumber;
      let retry = false;
      try {
        const config = await request<SessionModelConfig>('session.model-config.read', { threadId },
          { timeoutMs: 12_000, signal: abort.signal });
        if (!isLatest()) return;
        const native = desktopStateRef.current;
        // Only an owner snapshot can confirm writable native controls.
        const recovered = native?.modelSource !== 'appTools' && !config.appliesOnSend
          && config.readOnly && config.models.length && native?.threadId === threadId
          && native.status !== 'unknown' && native.model === config.model && native.reasoningEffort === config.reasoningEffort;
        const tier = native?.serviceTier || 'default';
        const option = config.models.find(model => model.model === config.model)?.serviceTiers.find(value => value.id === tier);
        setModelState({ key: targetKey, value: recovered ? { ...config, source: 'desktop', readOnly: false,
          serviceTier: tier, fastMode: /fast|priority/i.test(`${tier} ${option?.name || ''}`) } : config });
        // A cold catalog can arrive after the lightweight current model.
        retry = !config.models.length && attempt === 0;
      } catch (error) {
        if (!isLatest()) return;
        const message = error instanceof Error ? error.message : '';
        retry = attempt === 0 && /^(?:desktop_input_not_ready|desktop_input_unavailable|desktop_model_unavailable|desktop_state_\w+|request_timeout)$|timeout/i.test(message);
        setModelState(previous => previous?.key === targetKey ? previous : { key: targetKey, value: null });
      } finally {
        if (isLatest()) {
          if (retry) retryTimer = setTimeout(() => { if (isLatest()) void read(1); }, 800);
          else setModelLoadingKey(null);
        }
      }
    };
    void read(0);
    return () => { disposed = true; clearTimeout(retryTimer); abort.abort(); };
  }, [online, request, selectionKey, threadId, modelReadAttempt, recoveryKey]);

  const writeModelConfig = useCallback(async (draft?: ModelConfigDraft) => {
    const targetKey = selectionKeyRef.current;
    if (!threadId) throw new Error('thread_id_required');
    const requestNumber = ++modelRequestRef.current;
    modelWriteRef.current = targetKey;
    try {
      const config = await request<SessionModelConfig>(
        draft ? 'session.model-config.update' : 'session.model-config.reset', { threadId, ...draft },
      );
      if (selectionKeyRef.current === targetKey && modelRequestRef.current === requestNumber) {
        setModelState({ key: targetKey, value: config });
      }
    } finally {
      if (modelRequestRef.current === requestNumber) setModelLoadingKey(null);
      if (modelWriteRef.current === targetKey) modelWriteRef.current = null;
    }
  }, [request, threadId]);
  const resetModelConfig = useCallback(() => writeModelConfig(), [writeModelConfig]);

  // App tools report the PC selection through the existing status poll. Use
  // changes to recheck any pending web choice, never to grant owner controls.
  useEffect(() => {
    if (!online || desktopState?.modelSource !== 'appTools' || desktopState.threadId !== threadId
      || !desktopState.model || desktopState.status === 'unknown') {
      lastDesktopModelRef.current = '';
      return;
    }
    if (modelLoadingKey === selectionKey || modelWriteRef.current === selectionKey) return;
    const fingerprint = JSON.stringify([selectionKey, desktopState.model, desktopState.reasoningEffort]);
    if (lastDesktopModelRef.current === fingerprint) return;
    lastDesktopModelRef.current = fingerprint;
    if (modelConfig?.model !== desktopState.model || modelConfig.hasOverride
      || (desktopState.reasoningEffort && desktopState.reasoningEffort !== modelConfig.reasoningEffort)) {
      refreshModelConfig();
    }
  }, [online, desktopState, threadId, selectionKey, modelConfig, modelLoadingKey, refreshModelConfig]);

  useEffect(() => {
    if (!desktopState?.model || desktopState.threadId !== threadId || desktopState.modelSource === 'appTools') return;
    setModelState(previous => {
      if (previous?.key === selectionKey && previous.value?.appliesOnSend) return previous;
      if (previous?.key !== selectionKey || !previous.value) return { key: selectionKey, value: {
        model: desktopState.model!, reasoningEffort: desktopState.reasoningEffort || '',
        serviceTier: desktopState.serviceTier || null, fastMode: /fast|priority/i.test(desktopState.serviceTier || ''),
        source: 'desktop', readOnly: true, models: [],
      } };
      const tier = desktopState.serviceTier || 'default';
      const option = previous.value.models.find(model => model.model === desktopState.model)?.serviceTiers.find(value => value.id === tier);
      if (!previous.value.readOnly && previous.value.model === desktopState.model && previous.value.reasoningEffort === desktopState.reasoningEffort
        && previous.value.serviceTier === tier) return previous;
      return { key: selectionKey, value: { ...previous.value, source: 'desktop', readOnly: !previous.value.models.length, model: desktopState.model!,
        reasoningEffort: desktopState.reasoningEffort || '', serviceTier: tier,
        fastMode: /fast|priority/i.test(`${tier} ${option?.name || ''}`) } };
    });
  }, [desktopState, selectionKey, threadId]);

  return {
    connectorStatus,
    modelConfig,
    modelConfigLoading,
    refreshModelConfig,
    permissionConfig,
    permissionConfigLoading,
    refreshPermissionConfig,
    openPermissionSettingsOnDesktop,
    saveModelConfig: writeModelConfig,
    resetModelConfig,
    savePermissionMode,
  };
}
