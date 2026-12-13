import { describe, expect, it } from 'vitest';
import { decodeSessionMessage } from './session-messages.js';
import { scene } from './scene.fixture.js';

const generation = '00000000-0000-4000-8000-000000000001';
const address = 'livingroom/hdmi';
const revision = { generation, sequence: 1 };
const bodies = {
  'display.scene.set': {
    address,
    sceneRev: 1,
    scene,
    data: [{ moduleId: 'weather', dataRev: revision, data: { temperature: 12 } }],
  },
  'display.data.update': { address, sceneRev: 1, moduleId: 'weather', dataRev: revision, data: { temperature: 12 } },
  'display.state': { address, sceneRev: 1, dataRevisions: [{ moduleId: 'weather', ...revision }], cached: true },
  'display.resync': { address },
};
function decode(type: string, body: unknown) {
  return decodeSessionMessage(JSON.stringify({ v: 1, type, id: generation, ts: 1, body }), 65_536);
}
describe('display messages AT-M08', () => {
  it('decodes each known message and rejects bad addresses', () => {
    for (const [type, body] of Object.entries(bodies)) {
      expect(decode(type, body)).toMatchObject({ ok: true, value: { known: true } });
      expect(decode(type, { ...body, address: 'bad' }).ok).toBe(false);
    }
  });
  it('rejects invalid revisions and module IDs', () => {
    expect(decode('display.data.update', { ...bodies['display.data.update'], sceneRev: 0 }).ok).toBe(false);
    expect(
      decode('display.data.update', { ...bodies['display.data.update'], dataRev: { ...revision, sequence: 0 } }).ok
    ).toBe(false);
    expect(decode('display.data.update', { ...bodies['display.data.update'], moduleId: '' }).ok).toBe(false);
    expect(
      decode('display.scene.set', {
        ...bodies['display.scene.set'],
        data: [{ moduleId: 'unknown', dataRev: revision, data: {} }],
      }).ok
    ).toBe(false);
  });
});

describe('AT-SCH09 completion messages', () => {
  const done = { address, sceneRev: Number.MAX_SAFE_INTEGER, moduleId: 'weather' };

  it('decodes completion and strips additive body fields', () => {
    expect(decode('display.scene.done', { ...done, future: true })).toMatchObject({
      ok: true,
      value: { known: true, message: { type: 'display.scene.done', body: done } },
    });
    const roundTrip = decode('display.scene.done', { ...done, future: true });
    if (roundTrip.ok && roundTrip.value.known) expect(roundTrip.value.message.body).toEqual(done);
  });

  it.each([
    { address: 'invalid' },
    { address: undefined },
    { sceneRev: undefined },
    { sceneRev: 0 },
    { sceneRev: -1 },
    { sceneRev: 1.5 },
    { sceneRev: Number.MAX_SAFE_INTEGER + 1 },
    { sceneRev: '1' },
    { moduleId: undefined },
    { moduleId: '' },
    { moduleId: 'bad/id' },
  ])('rejects invalid completion fields %o', (patch) => {
    expect(decode('display.scene.done', { ...done, ...patch })).toMatchObject({
      ok: false,
      error: { code: 'BAD_REQUEST' },
    });
  });

  it('accepts completion metadata only for a module in the scene', () => {
    const body = bodies['display.scene.set'];
    expect(decode('display.scene.set', { ...body, completionModuleId: 'weather' })).toMatchObject({
      ok: true,
      value: { known: true, message: { body: { completionModuleId: 'weather' } } },
    });
    expect(decode('display.scene.set', { ...body, completionModuleId: 'missing' }).ok).toBe(false);
  });
});
