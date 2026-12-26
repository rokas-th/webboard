export function blob(value: SqlStorageValue): Uint8Array {
  if (!(value instanceof ArrayBuffer)) {
    throw new Error(`Storage holds a ${typeof value} where a BLOB belongs`);
  }
  return new Uint8Array(value);
}

export function int(row: Record<string, SqlStorageValue>, column: string): number {
  const value = row[column];
  if (typeof value !== 'number') {
    throw new Error(`Storage holds a ${typeof value} in ${column} where a number belongs`);
  }
  return value;
}

export function text(row: Record<string, SqlStorageValue>, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new Error(`Storage holds a ${typeof value} in ${column} where text belongs`);
  }
  return value;
}

export function hasTable(sql: SqlStorage, name: string): boolean {
  return sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", name).toArray().length > 0;
}

export function hasColumn(sql: SqlStorage, table: string, column: string): boolean {
  return sql.exec('SELECT 1 FROM pragma_table_info(?) WHERE name = ?', table, column).toArray().length > 0;
}

export function metaValue(sql: SqlStorage, key: string): string | null {
  const rows = sql.exec('SELECT value FROM meta WHERE key = ?', key).toArray();
  return rows.length === 0 ? null : text(rows[0], 'value');
}
