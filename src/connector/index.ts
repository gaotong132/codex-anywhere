import { WebSocket } from 'ws';
import { BrowserSessionBroker } from '../browser-control/session-broker.js';
import { startBrowserEndpoint } from '../browser-control/local-endpoint.js';
import { CodexAppServer } from './codex-app-server.js';
import { CodexDesktopClient } from './codex-desktop.js';
import { readImageAttachment, saveImageAttachment, resolveNativeImageAttachment } from './attachments.js';
import { desktopSummary } from './desktop-controls.js';
import { FileUploadManager, UPLOAD_DIRECTORY } from './file-uploads.js';
import { loadConnectorConfig } from './config.js';
import { DownloadManager } from './file-downloads.js';
import { generatedImagesDirectory } from './generated-images.js';
import { readVisualization, visualizationsDirectory } from './visualizations.js';
import { acquireConnectorInstanceLock } from './instance-lock.js';
import { loadOrCreateConnectorDeviceIdentity } from './device-identity.js';
import { createRequestHandler } from './request-handler.js';
import { monitorConnectorSocket, scheduleReferencedRetry } from './reconnect.js';
import { ConnectorSecureChannels } from './secure-channels.js';
import { connectorSessionModelSettingsPath, connectorDesktopMessageModelSettingsPath } from './session-model-settings.js';
import { createConnectorAuthProof } from '../shared/auth.js';
import { createDeviceAuthProof } from '../shared/device-auth.js';
import {
  requireCurrentProtocol,
} from '../shared/protocol-contract.js';
import {
  MAX_FRAME_BYTES, parseFrame, safeSend,
} from '../shared/protocol.js';

const {
  token,
  url,
  deviceId,
  deviceLabel,
  mode,
  codexBin,
  allowedRoots,
  networkAccess,
  allowFullAccess,
  allowAnyFileDownload,
} = loadConnectorConfig();
const deviceIdentity = loadOrCreateConnectorDeviceIdentity();
const instanceLock = await acquireConnectorInstanceLock();
if (!instanceLock) {
  console.log('Codex Anywhere connector is already running.');
  process.exit(0);
}
const connectorLock = instanceLock;
const codex = new CodexAppServer({
  releaseRuntimeAfterTurn: mode === 'desktop',
  bin: codexBin,
  allowedRoots,
  networkAccess,
  allowFullAccess,
  modelSettingsPath: connectorSessionModelSettingsPath(deviceId),
});
const desktop = mode === 'desktop' ? new CodexDesktopClient({
  messageModelSettingsPath: connectorDesktopMessageModelSettingsPath(deviceId),
  readMessageModel: (threadId, checkLegacyChoice) => codex.readStoredModelConfig(threadId, [], { allowUnknownModel: true, checkLegacyChoice }),
}) : null;
const downloads = new DownloadManager({
  allowedRoots: [...allowedRoots, generatedImagesDirectory(), visualizationsDirectory(), UPLOAD_DIRECTORY],
  allowAnyFileDownload,
});
// Opt in per environment; no MCP listener or configuration change on stable installs.
const browser = process.env.BRIDGE_BROWSER_ENDPOINT_FILE
  ? new BrowserSessionBroker(deviceId, (frame) => secureChannels.sendEvent(frame)) : undefined;
const browserEndpoint = browser
  ? await startBrowserEndpoint(browser, process.env.BRIDGE_BROWSER_ENDPOINT_FILE!) : undefined;
const handleRequest = createRequestHandler({
  onSessionStatuses: snapshot => secureChannels.broadcastEvent({ type: 'event', event: 'sessions.status', payload: snapshot }),
  browser,
  codex,
  desktop,
  fileUploads: new FileUploadManager(),
  attachments: {
    save: saveImageAttachment,
    nativeInput: resolveNativeImageAttachment,
    read: (payload) => readImageAttachment(payload),
  },
  visualizations: { read: readVisualization },
  downloads,
  deviceId,
  deviceLabel,
  mode,
  networkAccess,
  allowFullAccess,
});
const secureChannels = new ConnectorSecureChannels({
  identity: deviceIdentity,
  deviceId,
  send: (frame) => safeSend(socket, frame),
  handleRequest,
});

let socket: WebSocket | undefined;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let stopped = false;
codex.on('turn-event', (message) => {
  const frame = { type: 'event', ...message };
  secureChannels.sendEvent(frame);
});
// Project only operational state; raw Desktop snapshots can contain private context.
const desktopUpdates = new Map<string, NodeJS.Timeout>();
const desktopSummaries = new Map<string, ReturnType<typeof desktopSummary>>();
const desktopPending = new Map<string, { state: Record<string, any>; owner: string }>();
desktop?.userInput.state.on('changed', (threadId: string, state: Record<string, any>, owner: string) => {
  desktopPending.set(threadId, { state, owner });
  if (desktopUpdates.has(threadId)) return;
  const timer = setTimeout(() => {
    desktopUpdates.delete(threadId);
    const latest = desktopPending.get(threadId);
    desktopPending.delete(threadId);
    if (!latest) return;
    const summary = desktopSummary(latest.state, latest.owner);
    if (JSON.stringify(summary) === JSON.stringify(desktopSummaries.get(threadId))) return;
    desktopSummaries.set(threadId, summary);
    secureChannels.broadcastEvent({ type: 'event', event: 'desktop.state', payload: summary });
  }, 100);
  timer.unref(); desktopUpdates.set(threadId, timer);
});
desktop?.userInput.state.on('invalidated', (threadId: string) => {
  clearTimeout(desktopUpdates.get(threadId)); desktopUpdates.delete(threadId);
  desktopSummaries.delete(threadId);
  desktopPending.delete(threadId);
  secureChannels.broadcastEvent({ type: 'event', event: 'desktop.state', payload: { threadId, status: 'unknown', canStop: false, turnId: null } });
});

function connect() {
  if (stopped) return;
  const current = new WebSocket(url, {
    maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false, handshakeTimeout: 15_000,
  });
  socket = current;
  monitorConnectorSocket(current, {
    onTimeout: () => console.log('Connector relay connection became stale; reconnecting.'),
  });
  current.on('message', async (data) => {
    if (socket !== current || stopped) return;
    let message;
    try { message = parseFrame(data); } catch { return; }
    if (message.type === 'auth.challenge') {
      try {
        const protocol = requireCurrentProtocol(message.protocol);
        const proof = createConnectorAuthProof(token, String(message.challenge || ''), deviceId);
        const device = createDeviceAuthProof(deviceIdentity, {
          challenge: String(message.challenge || ''),
          role: 'connector',
          routeDeviceId: deviceId,
          authProof: proof,
        }, deviceLabel);
        safeSend(current, {
          type: 'auth.connector', role: 'connector', proof, deviceId, device, protocol,
        });
      } catch {
        current.close(4003, 'invalid authentication challenge');
      }
      return;
    }
    if (message.type === 'auth.pairing') {
      console.log('Connector device approval required. Approve the pending connector from the relay host.');
      return;
    }
    if (message.type === 'auth.ok') {
      reconnectAttempt = 0;
      return;
    }
    if (await secureChannels.handle(message)) return;
  });
  current.on('close', (code, reason) => {
    if (socket !== current) return;
    if (code === 4409) console.error(`Connector route rejected (${deviceId}): ${reason.toString()}. Use a unique device ID and approve its registration.`);
    socket = undefined;
    scheduleReconnect();
  });
  current.on('error', () => { current.terminate(); });
}

function scheduleReconnect() {
  if (stopped || reconnectTimer) return;
  browser?.clear();
  secureChannels.clear();
  const delay = Math.min(30_000, 1_000 * (2 ** reconnectAttempt)) + Math.floor(Math.random() * 500);
  reconnectAttempt += 1;
  reconnectTimer = scheduleReferencedRetry(() => {
    reconnectTimer = undefined;
    connect();
  }, delay);
}

async function shutdown() {
  stopped = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  await browserEndpoint?.close();
  secureChannels.clear();
  socket?.close(1000, 'connector shutdown');
  desktop?.close();
  await downloads.closeAll();
  await codex.close();
  await connectorLock.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
console.log(`Connecting ${deviceLabel} (${deviceId}, ${mode}) to ${new URL(url).origin}`);
connect();
