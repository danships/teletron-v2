import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { scene } from '../src/scenes/scene.fixture.js';
import { expressionWorker } from '../src/scheduling/expression-worker.js';
import { scheduleConfigSchema } from '../src/scheduling/schedule-config.js';
import * as fixture from './mcp-schedule-fixture.js';
const { call, log, loseNextResponse, restart, saveVersion, seed, status } = fixture;
const history = 'v1_schedule_history';
const get = 'v1_schedule_get';
const rollback = 'v1_schedule_rollback';
const enable = 'v1_schedule_enable';
const disable = 'v1_schedule_disable';

it('AT-MCP05 reconciles a lost rollback while preserving the active assignment until explicit enable', async () => {
  const { actor, first, hub } = fixture;
  const { config, address, pin, node } = await seed('schedule-restore');
  const versionId = await saveVersion(config);
  const expectedCandidateVersionId = await saveVersion({ ...config, timeZone: 'UTC' }, versionId);
  await call(enable, { address, versionId: expectedCandidateVersionId });
  const before = await node();
  const publish = vi.spyOn(hub.registry, 'publishScene');
  const request = { address, versionId, expectedCandidateVersionId };
  loseNextResponse(rollback);
  await expect(first.callTool({ name: rollback, arguments: request })).rejects.toThrow('Fixture lost');
  const current = await status(address);
  const restored = current?.['candidateVersionId'];
  const after = await node();
  const appended = after.schedules![0]!.versions.at(-1)!;
  expect(current).toMatchObject({ activeVersionId: expectedCandidateVersionId, assignment: { revision: 1 } });
  expect(after.assignments).toEqual(before.assignments);
  expect(after.schedules![0]!.versions).toEqual([...before.schedules![0]!.versions, appended]);
  expect(appended).toEqual({
    id: restored,
    actor,
    config,
    restored_from_version_id: versionId,
    created_at: expect.any(String),
  });
  const metadata = {
    versionId: restored,
    actor,
    createdAt: appended.created_at,
    restoredFromVersionId: versionId,
    candidate: true,
    active: false,
  };
  expect(await call(history, { address, limit: 1 })).toEqual({ items: [metadata], nextBeforeVersionId: restored });
  const previous = await call(history, { address, beforeVersionId: restored });
  expect(previous?.['items']).toEqual([
    { versionId: expectedCandidateVersionId, actor, createdAt: expect.any(String), candidate: false, active: true },
    { versionId, actor, createdAt: expect.any(String), candidate: false, active: false },
  ]);
  expect(await call(get, { address, versionId: restored })).toEqual({ ...metadata, config });
  await call(rollback, request, 'conflict');
  await call(enable, { address, versionId: expectedCandidateVersionId }, 'conflict');
  expect(publish).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith({
    event: 'mcp-schedule-tool',
    agentId: actor,
    operation: rollback,
    outcome: 'success',
    address,
    sourceVersionId: versionId,
    expectedCandidateVersionId,
    versionId: restored,
  });
  vi.restoreAllMocks();
  await restart();
  expect(await call(get, { address, versionId: restored })).toEqual({ ...metadata, config });
  expect(await call(enable, { address, versionId: restored })).toEqual({ address, revision: 2 });
  expect(await call(disable, { address, ...pin, expectedActiveVersionId: restored })).toEqual({ address, revision: 3 });
  const disabled = await status(address);
  expect(disabled).toMatchObject({ candidateVersionId: restored, assignment: { ...pin, revision: 3 } });
  expect(disabled).not.toHaveProperty('activeVersionId');
});

it('AT-MCP05 guards equal-config restores, target scoping, current pins and CEL validation', async () => {
  const { database, first, second } = fixture;
  const { address, config, node } = await seed('schedule-restore-guard');
  const other = await seed('schedule-restore-other');
  expect(await call(history, { address })).toEqual({ items: [] });
  const versionId = await saveVersion(config);
  const otherId = await saveVersion(other.config);
  const request = { address, versionId, expectedCandidateVersionId: versionId };
  await call(history, { address, limit: 51 }, 'invalid_spec');
  await call(history, { address, limit: 0 }, 'invalid_spec');
  await call(history, { address, candidate: true }, 'invalid_spec');
  await call(history, { address, beforeVersionId: otherId }, 'unavailable');
  await call(get, { address: other.address, versionId }, 'unavailable');
  await call(rollback, { ...request, versionId: otherId }, 'unavailable');
  await call(rollback, { ...request, address: 'schedule-restore-guard/unknown' }, 'unavailable');
  await call(rollback, { ...request, expectedCandidateVersionId: null }, 'invalid_spec');
  const before = await node();
  const validate = vi.spyOn(expressionWorker, 'validate');
  await database.nodes.rememberDisplayLimits(before, ['hdmi'], 1);
  await call(rollback, request, 'invalid_spec');
  const broken = structuredClone(before.schedules![0]!);
  broken.versions[0]!.config.playlists[0]!.entries[0]!.condition = 'invalid_cel(';
  await database.nodes.save({ ...before, schedules: [broken] });
  await call(rollback, request, 'invalid_spec');
  await expect(status(address)).resolves.toHaveProperty('candidateVersionId', versionId);
  delete broken.versions[0]!.config.playlists[0]!.entries[0]!.condition;
  broken.versions[0]!.config.fallback.versionId = randomUUID();
  await database.nodes.save({ ...before, schedules: [broken] });
  await call(rollback, request, 'unavailable');
  await expect(node()).resolves.toMatchObject({ schedules: [broken] });
  await database.nodes.save(before);
  const write = vi.spyOn(database.nodes, 'save');
  const tool = { name: rollback, arguments: request };
  const outcomes = await Promise.all([first, second].map((client) => client.callTool(tool)));
  expect(outcomes.filter(({ isError }) => isError).map(({ structuredContent }) => structuredContent)).toEqual([
    expect.objectContaining({ code: 'conflict' }),
  ]);
  expect(write).toHaveBeenCalledTimes(1);
  expect(validate).toHaveBeenCalledTimes(4);
  const updated = await node();
  const saved = updated.schedules![0]!;
  expect(saved.versions).toHaveLength(2);
  expect(saved.candidate_version_id).not.toBe(versionId);
  expect(saved.versions.at(-1)).toMatchObject({ config, restored_from_version_id: versionId });
});

it('AT-MCP05 expires completion history and restore sources while keeping copied scene pins', async () => {
  const { actor, database } = fixture;
  const { address, config, node, nodeId } = await seed('schedule-restore-retention');
  const stage = (padding: string) =>
    database.scenes.stage('retention-pin', nodeId, 'hdmi', { ...scene, grid: { ...scene.grid, padding } });
  vi.setSystemTime(new Date('2020-01-01T00:00:00.000Z'));
  const obsolete = await stage('small');
  const pinned = await stage('large');
  vi.useRealTimers();
  const versions = Array.from({ length: 22 }, () => ({
    id: randomUUID(),
    actor: 'local-control',
    created_at: '2020-01-01T00:00:00.000Z',
    config: scheduleConfigSchema.parse(config),
  }));
  versions[1]!.created_at = new Date().toISOString();
  const active = versions[0]!;
  const recent = versions[1]!;
  const done = versions[2]!;
  const source = versions[3]!;
  done.config.playlists[0]!.entries[0]!.duration = { kind: 'done', moduleId: 'clock', minMs: 1000, maxMs: 3000 };
  source.config.fallback = pinned;
  const expectedCandidateVersionId = versions.at(-1)!.id;
  await database.nodes.save({
    ...(await node()),
    schedules: [
      { instance: 'hdmi', active_version_id: active.id, candidate_version_id: expectedCandidateVersionId, versions },
    ],
  });
  expect(await call(get, { address, versionId: done.id })).toHaveProperty('config', done.config);
  const firstCopy = await call(rollback, { address, versionId: source.id, expectedCandidateVersionId });
  await call(history, { address, beforeVersionId: done.id }, 'unavailable');
  await call(get, { address, versionId: done.id }, 'unavailable');
  const pending = firstCopy?.['versionId'];
  const secondCopy = await call(rollback, { address, versionId: source.id, expectedCandidateVersionId: pending });
  expect(await call(get, { address, versionId: secondCopy?.['versionId'] })).toMatchObject({
    config: source.config,
    restoredFromVersionId: source.id,
    actor,
    candidate: true,
    active: false,
  });
  await call(get, { address, versionId: source.id }, 'unavailable');
  const updated = await node();
  const retained = updated.schedules![0]!.versions;
  expect(retained).toHaveLength(22);
  expect(retained.slice(0, 2)).toEqual([active, recent]);
  const page = await call(history, { address });
  expect(page?.['items']).toHaveLength(20);
  expect(await call(history, { address, beforeVersionId: page?.['nextBeforeVersionId'], limit: 50 })).toMatchObject({
    items: [{ versionId: recent.id }, { versionId: active.id, active: true }],
  });
  for (let index = 0; index < 20; index++) await stage(index % 2 === 0 ? 'small' : 'large');
  await call('v1_scene_get', pinned);
  await call('v1_scene_get', obsolete, 'unavailable');
});
