import { displaySceneSetBodySchema } from '@teletron/protocol';
import { expect, it, vi } from 'vitest';
import { scene } from '../scenes/scene.fixture.js';
import { sendScene } from './scene-frames.js';

const module = {
  ...scene.modules[0],
  mode: 'data',
  source: 'webhook.door',
  component: { ...scene.modules[0]!.component, value: { type: 'data', path: 'value' } },
};
const body = displaySceneSetBodySchema.parse({
  address: 'pi/hdmi',
  sceneRev: 1,
  scene: { ...scene, modules: [module] },
});
const data = [
  {
    moduleId: 'clock',
    dataRev: { generation: '7b774eff-e4a3-4f37-8b5a-b58e089a165b', sequence: 1 },
    data: { value: 42 },
  },
];

it.each(['1.0', '1.1'])('projects webhook modules and excludes values for %s', (protocol) => {
  const send = vi.fn();
  sendScene(send, { limit: 65_536, protocol, resume: { sceneRev: 1, dataRevisions: [] } }, body, data);
  expect(send).toHaveBeenCalledOnce();
  const [frame, options] = send.mock.calls[0]!;
  expect(options).toEqual({ checkOnly: false });
  expect(frame.body.scene.modules[0]).toMatchObject({ id: 'clock', mode: 'local', placement: module.placement });
  expect(JSON.stringify(frame)).not.toContain('webhook.');
  expect(JSON.stringify(frame.body)).not.toContain('42');
});

it('sends a full affected scene on a matching 1.2 resume', () => {
  const send = vi.fn();
  sendScene(send, { limit: 65_536, protocol: '1.2', resume: { sceneRev: 1, dataRevisions: [] } }, body, data);
  expect(send.mock.calls[0]?.[1]).toEqual({ checkOnly: false });
  expect(send.mock.calls[0]?.[0].body.scene.modules[0].source).toBe('webhook.door');
});
