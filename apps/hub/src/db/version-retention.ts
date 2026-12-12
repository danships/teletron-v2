export function retainVersions<T extends { id: string; created_at: string }>(
  versions: T[],
  protectedIds: ReadonlySet<string>
) {
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  return versions.filter(
    (item, index) => index >= versions.length - 20 || protectedIds.has(item.id) || Date.parse(item.created_at) >= cutoff
  );
}
