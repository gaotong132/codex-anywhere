import type { WebSocket } from 'ws';
import type { DeviceAuthProof } from '../shared/device-auth.js';
import { safeSend, type BridgeFrame } from '../shared/protocol.js';
import type { ApprovedDevice, DeviceRegistry } from './device-registry.js';

export type AliveWebSocket = WebSocket & { isAlive?: boolean };
type AuthenticatedDevice = Pick<DeviceAuthProof, 'id' | 'publicKey'>;
export type SocketMeta =
  | { role: 'client'; id: string; device: AuthenticatedDevice }
  | { role: 'connector'; deviceId: string; device: AuthenticatedDevice };

export function routeClientMessage({ socket, meta, message, connectors }: {
  socket: AliveWebSocket;
  meta: Extract<SocketMeta, { role: 'client' }>;
  message: BridgeFrame;
  connectors: Map<string, AliveWebSocket>;
}) {
  const deviceId = String(message.deviceId || 'personal-pc');
  const connector = connectors.get(deviceId);
  if (isSecureClientFrame(message.type)) {
    if (!connector) {
      safeSend(socket, { type: 'channel.error', error: 'connector_offline', deviceId });
      return;
    }
    if (message.type === 'channel.offer') {
      const initiator = message.offer?.initiator;
      if (initiator?.id !== meta.device.id || initiator?.publicKey !== meta.device.publicKey) {
        safeSend(socket, { type: 'channel.error', error: 'secure_channel_identity_mismatch', deviceId });
        return;
      }
      safeSend(connector, { type: message.type, clientId: meta.id, offer: message.offer });
      return;
    }
    if (message.type === 'channel.confirm') {
      safeSend(connector, {
        type: message.type, clientId: meta.id,
        channelId: message.channelId, signature: message.signature,
      });
      return;
    }
    safeSend(connector, { type: message.type, clientId: meta.id, envelope: message.envelope });
    return;
  }
  safeSend(socket, { type: 'error', requestId: message.requestId, error: 'secure_channel_required' });
}

export function routeConnectorMessage({ message, clients, meta }: {
  message: BridgeFrame;
  clients: Map<string, AliveWebSocket>;
  meta: Extract<SocketMeta, { role: 'connector' }>;
}) {
  if (isSecureConnectorFrame(message.type)) {
    const clientId = String(message.clientId || '');
    const client = clients.get(clientId);
    if (!client) return;
    if (message.type === 'channel.accept') {
      const responder = message.accept?.transcript?.responder;
      if (responder?.id !== meta.device.id || responder?.publicKey !== meta.device.publicKey) return;
      safeSend(client, { type: message.type, accept: message.accept, deviceId: meta.deviceId });
      return;
    }
    if (message.type === 'channel.ready' || message.type === 'channel.error') {
      safeSend(client, {
        type: message.type, channelId: message.channelId,
        error: message.error, deviceId: meta.deviceId,
      });
      return;
    }
    safeSend(client, { type: message.type, envelope: message.envelope, deviceId: meta.deviceId });
    return;
  }
}

function isSecureClientFrame(type: unknown) {
  return type === 'channel.offer' || type === 'channel.confirm' || type === 'secure';
}

function isSecureConnectorFrame(type: unknown) {
  return type === 'channel.accept' || type === 'channel.ready'
    || type === 'channel.error' || type === 'secure';
}

export function broadcastPresence(
  clients: Map<string, AliveWebSocket>,
  connectors: Map<string, AliveWebSocket>,
  approved: readonly ApprovedDevice[],
) {
  const payload = {
    type: 'presence',
    devices: [...connectors.keys()].sort(),
    environments: connectorInventory(approved, connectors),
  };
  for (const socket of clients.values()) safeSend(socket, payload);
}

export function connectorInventory(approved: readonly ApprovedDevice[], connectors: Map<string, AliveWebSocket>) {
  const inventory = new Map<string, { id: string; label: string; online: boolean }>();
  for (const entry of approved) {
    if (entry.role !== 'connector' || !entry.routeDeviceId || inventory.has(entry.routeDeviceId)) continue;
    inventory.set(entry.routeDeviceId, { id: entry.routeDeviceId, label: entry.label, online: connectors.has(entry.routeDeviceId) });
  }
  return [...inventory.values()].sort((a, b) => a.id.localeCompare(b.id));
}

// One synchronous snapshot per tick. Never reuse trust decisions across heartbeats.
export function heartbeat(
  sockets: Iterable<AliveWebSocket>,
  socketMeta: WeakMap<AliveWebSocket, SocketMeta>,
  clients: Map<string, AliveWebSocket>,
  connectors: Map<string, AliveWebSocket>,
  registry: DeviceRegistry,
) {
  let snapshot;
  try { snapshot = registry.approvalSnapshot(); }
  catch {
    for (const socket of sockets) socket.close(1011, 'device registry unavailable');
    return;
  }
  for (const socket of sockets) {
    const meta = socketMeta.get(socket);
    if (meta && !snapshot.isApproved(meta.role, meta.device)) {
      socket.close(4403, 'device approval revoked');
      continue;
    }
    if (socket.isAlive === false) {
      socket.terminate();
      continue;
    }
    if (socket.readyState !== socket.OPEN) continue;
    socket.isAlive = false;
    try { socket.ping(); } catch { socket.terminate(); }
  }
  broadcastPresence(clients, connectors, snapshot.entries);
}
