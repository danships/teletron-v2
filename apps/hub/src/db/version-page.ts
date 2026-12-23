export function versionPage<T extends { id: string }>(versions: T[], limit: number, beforeVersionId?: string) {
  const end = beforeVersionId === undefined ? versions.length : versions.findIndex(({ id }) => id === beforeVersionId);
  if (end < 0) return undefined;
  const start = Math.max(0, end - limit);
  return {
    items: versions.slice(start, end).toReversed(),
    nextBeforeVersionId: start > 0 ? versions[start]?.id : undefined,
  };
}
