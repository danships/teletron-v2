import path from 'node:path';

export function parseDatabaseUrl(value: string | undefined, previewSqlite = false): string {
  if (previewSqlite) return parseSqlitePath(value);
  try {
    const url = new URL(value ?? '');
    if (url.protocol === 'mysql:' && url.hostname && url.pathname.length > 1) return url.href;
  } catch {
    // Report invalid configuration without exposing credentials.
  }
  throw new Error('Invalid DATABASE_URL');
}

function parseSqlitePath(value: string | undefined): string {
  if (value && path.posix.isAbsolute(value) && !value.endsWith('/') && !value.includes('\0')) {
    return `sqlite://${value}`;
  }
  throw new Error('Invalid DATABASE_URL');
}
