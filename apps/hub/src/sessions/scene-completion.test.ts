import { once } from 'node:events';
import { displaySceneSetBodySchema, envelopeSchema } from '@teletron/protocol';
import { expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { closeCode, fixture, frame, request } from './session.fixture.js';
import { sendScene } from './scene-frames.js';

const address = 'pi/hdmi';
const completion = { address, sceneRev: 1, moduleId: 'clock' };
const sceneBody = displaySceneSetBodySchema.parse({ address, sceneRev: 1, scene });
const annotated = { ...sceneBody, completionModuleId: 'clock' };

it.each(['1.0', '1.1'])('AT-SCH09 a 1.1 hub delivers scenes and gates completion for a %s node', async (protocol) => {
  const onSceneDone = vi.fn();
  const f = await fixture([], onSceneDone);
  try {
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', scene);
    const assigned = f.scenes.assigned.bind(f.scenes);
    vi.spyOn(f.scenes, 'assigned').mockImplementation(async (node, target) => {
      const current = await assigned(node, target);
      return current && { ...current, completionModuleId: 'clock' };
    });
    const socket = await f.connect();
    const received: ReturnType<typeof envelopeSchema.parse>[] = [];
    socket.on('message', (data) => received.push(envelopeSchema.parse(JSON.parse(String(data)))));
    const hello = f.hello();
    hello.body.protocol = protocol;
    socket.send(JSON.stringify(hello));
    await vi.waitFor(() => expect(received[2]?.type).toBe('session.ready'));
    expect(received[0]).toMatchObject({ type: 'welcome', body: { protocol } });

    const expectedScene = protocol === '1.1' ? annotated : sceneBody;
    expect(received[1]?.body).toEqual({ ...expectedScene, data: [] });
    const resynced = await request(socket, frame('display.resync', { address }));
    expect(resynced.body).toEqual({ ...expectedScene, data: [] });
    const wrong = await request(socket, frame('display.scene.done', { ...completion, address: 'pi/other' }));
    expect(wrong.body['code']).toBe(protocol === '1.1' ? 'FORBIDDEN' : 'UNKNOWN_TYPE');
    if (protocol === '1.1') {
      socket.send(JSON.stringify(frame('display.scene.done', completion)));
      const pong = await request(socket, frame('ping'));
      expect(pong.type).toBe('pong');
      expect(onSceneDone).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: received[0]?.body['sessionId'] }),
        completion
      );
    } else {
      const rejected = await request(socket, frame('display.scene.done', completion));
      expect(rejected.body['code']).toBe('UNKNOWN_TYPE');
      expect(onSceneDone).not.toHaveBeenCalled();
    }

    const live = once(socket, 'message');
    await f.scenes.apply('wall', f.node.node_id, 'hdmi', { ...scene, grid: { ...scene.grid, padding: 'large' } });
    const [staticFrame] = await live;
    const delivered = envelopeSchema.parse(JSON.parse(String(staticFrame)));
    expect(delivered.body).toMatchObject({ address, sceneRev: 2, scene: { grid: { padding: 'large' } } });
    expect(delivered.body).not.toHaveProperty('completionModuleId');
  } finally {
    await f.close();
  }
});

it('AT-SCH09 rejects completion from a replaced token session and from a session before ready', async () => {
  const onSceneDone = vi.fn();
  const f = await fixture([], onSceneDone);
  try {
    const hello = f.hello();
    hello.body.protocol = '1.1';
    const old = await f.login(hello);
    const current = f.registry.current(f.credential.record.id);
    if (!current) throw new Error('Missing session');
    const replacement = { ...current, id: 'replacement', close: vi.fn() };
    const takenOver = once(old, 'close');
    f.registry.install(replacement);
    expect(await closeCode(takenOver)).toBe(4010);
    expect(f.registry.sceneDone(current, completion)).toBe(false);
    expect(f.registry.sceneDone(replacement, completion)).toBe(false);
    expect(onSceneDone).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('AT-SCH09 counts completion metadata in the frame and resumes it on a matching revision', () => {
  const send = vi.fn();
  sendScene(send, { limit: 65_536, protocol: '1.0' }, annotated, []);
  const legacyFrame = send.mock.calls[0]?.[0];
  const limit = Buffer.byteLength(JSON.stringify(legacyFrame));
  send.mockClear();
  const resume = { sceneRev: 1, dataRevisions: [] };
  sendScene(send, { limit, protocol: '1.1', resume }, annotated, []);
  const [frame, options] = send.mock.calls[0] ?? [];
  expect(options).toEqual({ checkOnly: false });
  expect(Buffer.byteLength(JSON.stringify(frame))).toBeGreaterThan(limit);
  expect(frame.body.completionModuleId).toBe('clock');
  expect(frame.body).not.toHaveProperty('data');
});
