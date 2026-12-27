import { describe, expect, it } from 'vitest';
import { parseDatabaseUrl } from './database.js';

describe('database configuration', () => {
  it('normalizes accepted schemes for SuperSave', () => {
    expect(parseDatabaseUrl('MYSQL://localhost/teletron')).toBe('mysql://localhost/teletron');
  });

  it('accepts a fixture SQLite file only in preview mode', () => {
    const file = '/tmp/preview-fixture/preview.sqlite3';
    expect(parseDatabaseUrl(file, true)).toBe('sqlite:///tmp/preview-fixture/preview.sqlite3');
    expect(() => parseDatabaseUrl(file)).toThrow('Invalid DATABASE_URL');
  });

  it.each([undefined, 'preview.sqlite3', '/tmp/', 'mysql://localhost/teletron'])(
    'rejects non-file preview configuration',
    (value) => {
      expect(() => parseDatabaseUrl(value, true)).toThrow('Invalid DATABASE_URL');
    }
  );

  it.each([undefined, '', 'invalid', 'https://localhost/teletron', 'mysql://localhost', 'mysql:///teletron'])(
    'rejects invalid configuration without exposing its value',
    (value) => {
      expect(() => parseDatabaseUrl(value)).toThrow('Invalid DATABASE_URL');
    }
  );
});
