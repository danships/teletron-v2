function parseFrame(frame: string): unknown {
  const data = frame.split('\n').find((line) => line.startsWith('data: '));
  if (!frame.startsWith('event: state\n') || !data) throw new Error('Invalid state frame');
  return JSON.parse(data.slice(6)) as unknown;
}

export async function* readStates(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf('\n\n');
      while (end !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        yield parseFrame(frame);
        end = buffer.indexOf('\n\n');
      }
    }
  } finally {
    await reader.cancel();
  }
}

export async function nextState(states: ReturnType<typeof readStates>) {
  const result = await states.next();
  if (result.done) throw new Error('SSE stream ended');
  return result.value;
}
