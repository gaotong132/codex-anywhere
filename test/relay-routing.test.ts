import assert from 'node:assert/strict';
import test from 'node:test';
import { DeviceRegistry, type ApprovedDevice } from '../src/server/device-registry.js';
import { heartbeat, type AliveWebSocket, type SocketMeta } from '../src/server/relay-routing.js';

const approved: ApprovedDevice[] = [
  { id: 'primary', role: 'client', publicKey: 'one', approvedAt: 1, label: 'phone' },
  { id: 'linked', role: 'client', publicKey: 'two', approvedAt: 2, label: 'browser',
    linkedFrom: { id: 'primary', publicKey: 'one' } },
  { id: 'primary', role: 'connector', publicKey: 'three', approvedAt: 3, label: 'work', routeDeviceId: 'pc' },
];

test('one registry read covers the heartbeat, named environments and linked browser checks', () => {
  const registry = new DeviceRegistry(null);
  let reads = 0;
  let rows = approved;
  registry.listApproved = () => { reads++; return rows; };
  const closed: number[] = [];
  const messages: string[] = [];
  const sockets = approved.map(() => ({
    OPEN: 1, readyState: 1, isAlive: true,
    close(this: { readyState: number }, code: number) { closed.push(code); this.readyState = 3; },
    send(data: string) { messages.push(data); },
    ping(this: { isAlive: boolean }) { this.isAlive = true; },
  } as unknown as AliveWebSocket));
  const meta = new WeakMap<AliveWebSocket, SocketMeta>();
  meta.set(sockets[0], { role: 'client', id: 'a', device: approved[0] });
  meta.set(sockets[1], { role: 'client', id: 'b', device: approved[1] });
  meta.set(sockets[2], { role: 'connector', deviceId: 'pc', device: approved[2] });
  const tick = () => heartbeat(sockets, meta, new Map([['a', sockets[0]], ['b', sockets[1]]]),
    new Map([['pc', sockets[2]]]), registry);
  tick();
  assert.equal(reads, 1);
  assert.equal(messages.length, 2);
  assert.deepEqual(JSON.parse(messages[0]).environments, [{ id: 'pc', label: 'work', online: true }]);
  assert.doesNotMatch(messages[0], /publicKey|primary|linked/);
  rows = [{ ...approved[0], publicKey: 'rotated' }, approved[1], approved[2]];
  tick();
  assert.equal(reads, 2);
  assert.deepEqual(closed, [4403, 4403]);
  assert.equal(messages.length, 2);
});

test('a failed registry read closes connections without publishing stale approvals', () => {
  const registry = new DeviceRegistry(null);
  registry.listApproved = () => { throw new Error('unreadable registry'); };
  const closed: number[] = [];
  const socket = {
    close(code: number) { closed.push(code); },
    send() { assert.fail('no broadcast after a failed registry read'); },
  } as unknown as AliveWebSocket;
  heartbeat([socket], new WeakMap(), new Map([['a', socket]]), new Map(), registry);
  assert.deepEqual(closed, [1011]);
});
