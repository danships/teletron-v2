export function scheduleFixture() {
  const scene = { sceneId: 'clock', versionId: '2b6b2626-ec40-48c7-8fd4-1cb7cbdd078a' };
  return {
    address: 'wall-pi/hdmi',
    timeZone: 'Europe/Amsterdam',
    fallback: scene,
    playlists: [
      { name: 'clock', entries: [{ scene, duration: { kind: 'fixed', durationMs: 2000, minMs: 1000, maxMs: 3000 } }] },
    ],
    windows: [{ name: 'morning', weekdays: ['sun'], start: '02:15', end: '02:45', playlist: 'clock' }],
  };
}
