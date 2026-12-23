import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  actor,
  apply,
  call,
  database,
  first,
  hub,
  log,
  loseNextResponse,
  save,
  saveVersion,
  second,
  seed,
  status,
} from './mcp-schedule-fixture.js';

const preview = 'v1_schedule_preview';
const enable = 'v1_schedule_enable';
const disable = 'v1_schedule_disable';

it('AT-MCP05 previews windows and gaps read-only and validates bytes, schema, CEL and pins', async () => {
  const { config, address, pin, node } = await seed('schedule-preview');
  Object.assign(config.playlists[0]!.entries[0]!, { condition: 'true' });
  const before = await node();
  const write = vi.spyOn(database.nodes, 'save');
  const publish = vi.spyOn(hub.registry, 'publishScene');
  const inputs = vi.spyOn(hub.sources, 'expressionInputs');
  const json = JSON.stringify(config);
  const at = '2026-01-04T01:20:00.000Z';
  expect(await call(preview, { json, at })).toEqual({
    address,
    timeZone: config.timeZone,
    at,
    window: config.windows[0],
    playlist: 'clock',
    entries: [{ scene: pin, duration: config.playlists[0]!.entries[0]!.duration, hasCondition: true }],
    fallback: pin,
    activationRequired: true,
  });
  expect(await call(preview, { json, at: '2026-01-04T02:20:00Z' })).toMatchObject({
    window: null,
    playlist: null,
    entries: [],
    fallback: pin,
  });
  await call(preview, { json: json.padEnd(262_144), at });
  await call(preview, { json: json.padEnd(262_145) }, 'invalid_spec');
  await call(preview, { json, at: '2026-01-04T02:20:00+01:00' }, 'invalid_spec');
  await call(preview, { json, actor }, 'invalid_spec');
  await call(preview, { json: JSON.stringify({ ...config, extra: true }) }, 'invalid_spec');
  const missing = { ...config, fallback: { ...pin, versionId: randomUUID() } };
  await call(preview, { json: JSON.stringify(missing) }, 'unavailable');
  Object.assign(config.playlists[0]!.entries[0]!, { condition: 'private_fixture(' });
  await call(preview, { json: JSON.stringify(config) }, 'invalid_spec');
  await call(apply, save(config), 'invalid_spec');
  expect(await node()).toEqual(before);
  for (const effect of [write, publish, inputs]) expect(effect).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain('private_fixture');
  await database.nodes.rememberDisplayLimits(before, ['hdmi'], 1);
  await call(preview, { json }, 'invalid_spec');
});

it('AT-MCP05 reconciles a lost response using original arguments and rejects a replaced candidate', async () => {
  const { config, address, node } = await seed('schedule-retry');
  const original = save(config);
  await call(apply, { json: original.json, requestId: original.requestId }, 'invalid_spec');
  loseNextResponse(apply);
  await expect(first.callTool({ name: apply, arguments: original })).rejects.toThrow('Fixture lost');
  const observed = await status(address);
  const versionId = observed?.['candidateVersionId'];
  expect(observed).toMatchObject({ assignment: null, candidateSaveRequestId: original.requestId });
  expect(await status(address, second)).not.toHaveProperty('candidateSaveRequestId');
  expect(await call(apply, original)).toEqual({ address, versionId });
  expect(await call(apply, save(config, versionId))).toEqual({ address, versionId });
  await call(apply, { ...original, expectedCandidateVersionId: versionId }, 'conflict');
  const saved = await node();
  expect(saved.schedules?.[0]?.versions).toMatchObject([
    { id: versionId, actor, save_request_id: original.requestId, save_expected_candidate_version_id: null },
  ]);
  const replacement = save({ ...config, timeZone: 'UTC' }, versionId);
  const next = await call(apply, replacement, undefined, second);
  await call(apply, original, 'conflict');
  await call(apply, save(config), 'conflict');
  const replaced = await node();
  expect(replaced.schedules?.[0]).toMatchObject({
    candidate_version_id: next?.['versionId'],
    versions: [{ id: versionId }, { id: next?.['versionId'] }],
  });
  expect(log).toHaveBeenCalledWith({
    event: 'mcp-schedule-tool',
    agentId: actor,
    operation: apply,
    outcome: 'conflict',
    address,
    requestId: original.requestId,
    expectedCandidateVersionId: null,
  });
});

it('AT-MCP05 accepts only one concurrent replacement and sanitizes an uncertain save', async () => {
  const { config, address, node } = await seed('schedule-competing');
  const versionId = await saveVersion(config);
  const persist = database.nodes.save.bind(database.nodes);
  const write = vi.spyOn(database.nodes, 'save');
  const candidates = ['UTC', 'Europe/London'].map((timeZone) => save({ ...config, timeZone }, versionId));
  const results = await Promise.all(
    candidates.map((arguments_, index) =>
      (index === 0 ? first : second).callTool({ name: apply, arguments: arguments_ })
    )
  );
  expect(results.filter(({ isError }) => isError).map(({ structuredContent }) => structuredContent)).toMatchObject([
    { code: 'conflict' },
  ]);
  expect(write).toHaveBeenCalledTimes(1);
  const acknowledged = results.find(({ isError }) => !isError)?.structuredContent?.['versionId'];
  const original = save({ ...config, timeZone: 'Asia/Tokyo' }, acknowledged);
  write.mockImplementationOnce(async (record) => {
    await persist(record);
    throw new Error('private storage detail');
  });
  const result = await call(apply, original, 'outcome_unknown');
  const observed = await status(address);
  expect(observed).toMatchObject({ candidateSaveRequestId: original.requestId });
  expect(await call(apply, original)).toEqual({ address, versionId: observed?.['candidateVersionId'] });
  const saved = await node();
  expect(saved.schedules?.[0]?.versions).toHaveLength(3);
  expect(write).toHaveBeenCalledTimes(2);
  expect(JSON.stringify({ result, audit: log.mock.calls })).not.toContain('private storage detail');
});

it('AT-MCP05 checks queued activation pointers and saves the static transition atomically', async () => {
  const { config, address, pin, node } = await seed('schedule-transition');
  const versionId = await saveVersion(config);
  const expectedActiveVersionId = versionId;
  expect(await call(enable, { address, versionId })).toEqual({ address, revision: 1 });
  const nextVersion = await saveVersion({ ...config, timeZone: 'UTC' }, versionId);
  const run = vi.spyOn(database.nodes, 'run');
  const { promise, resolve } = Promise.withResolvers<void>();
  const held = database.nodes.run(() => promise);
  const promote = call(enable, { address, versionId: nextVersion });
  await vi
    .waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    .catch((error: unknown) => {
      resolve();
      throw error;
    });
  const staleEnable = call(enable, { address, versionId }, 'conflict');
  const staleDisable = call(disable, { address, ...pin, expectedActiveVersionId }, 'conflict');
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(4)).finally(resolve);
  await held;
  expect(await promote).toEqual({ address, revision: 2 });
  await Promise.all([staleEnable, staleDisable]);
  const write = vi.spyOn(database.nodes, 'save');
  const staticPin = { address, ...pin, expectedActiveVersionId: nextVersion };
  await call(disable, { ...staticPin, sceneId: 'private_fixture_pin' }, 'unavailable');
  expect(JSON.stringify(log.mock.calls)).not.toContain('private_fixture_pin');
  expect(await call(disable, staticPin)).toEqual({ address, revision: 3 });
  const current = await node();
  expect(write).toHaveBeenCalledExactlyOnceWith(current);
  expect(current.schedules?.[0]).not.toHaveProperty('active_version_id', expect.anything());
  expect(current.schedules?.[0]).toMatchObject({
    candidate_version_id: nextVersion,
    versions: [{ id: versionId }, { id: nextVersion }],
  });
  expect(await status(address)).toMatchObject({ assignment: { ...pin, revision: 3 } });
  expect(await call(disable, { ...staticPin, expectedActiveVersionId: null })).toEqual({ address, revision: 3 });
  expect(write).toHaveBeenCalledTimes(1);
});
