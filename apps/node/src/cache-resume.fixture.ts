import { expect, vi } from 'vitest';

export async function seedCache(
  start: () => Promise<void>,
  hub: { welcome: () => void; scene: (revision: number) => void; messages: { type: string }[] },
  revision: number,
  stop: () => void
) {
  await start();
  hub.welcome();
  hub.scene(revision);
  await vi.waitFor(() => expect(hub.messages.filter((message) => message.type === 'display.state')).toHaveLength(1));
  stop();
}

export async function assertCachedResume(
  start: () => Promise<void>,
  hub: { welcome: () => void; frame: (type: string) => void; messages: { type: string; body: unknown }[] },
  stop: () => void
) {
  await start();
  hub.welcome();
  hub.frame('session.ready');
  await vi.waitFor(() =>
    expect(hub.messages.find((message) => message.type === 'display.state')?.body).toMatchObject({
      sceneRev: 2,
      cached: true,
    })
  );
  stop();
}
