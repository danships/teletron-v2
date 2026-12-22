export function toolResult<T extends Record<string, unknown>, E extends boolean>(value: T, isError: E) {
  return { structuredContent: value, content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError };
}
