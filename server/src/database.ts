// eslint-disable-next-line @typescript-eslint/no-var-requires
const initSqlJs = require('sql.js');
import path from 'path';
import fs from 'fs';

const DB_DIR = path.resolve(__dirname, '../../data');
const DB_PATH = path.join(DB_DIR, 'scale_collector.db');

let db: any = null;
let saveTimer: ReturnType<typeof setInterval> | null = null;

export async function initDb(): Promise<any> {
  if (db) return db;

  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }

  const SQL = await initSqlJs();

  // Load existing DB file if present
  if (fs.existsSync(DB_PATH)) {
    const buffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
    console.log('[DB] Loaded existing database');
  } else {
    db = new SQL.Database();
    console.log('[DB] Created new database');
  }

  initSchema(db);

  // Auto-save every 10 seconds
  saveTimer = setInterval(() => saveToFile(), 10000);

  return db;
}

export function getDb(): any {
  if (!db) throw new Error('Database not initialized. Call initDb() first.');
  return db;
}

export function saveToFile(): void {
  if (!db) return;
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  } catch (err) {
    console.error('[DB] Save error:', err);
  }
}

export function closeDb(): void {
  if (saveTimer) { clearInterval(saveTimer); saveTimer = null; }
  if (db) {
    saveToFile();
    db.close();
    db = null;
  }
}

function initSchema(db: any): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS clusters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      ip_address TEXT NOT NULL,
      username TEXT NOT NULL,
      password TEXT NOT NULL,
      polling_interval_ms INTEGER NOT NULL DEFAULT 5000,
      enabled INTEGER NOT NULL DEFAULT 1,
      ssl_verify INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS vm_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cluster_id TEXT NOT NULL,
      vm_uuid TEXT NOT NULL,
      vm_name TEXT NOT NULL DEFAULT '',
      cpu_usage REAL,
      iops_read REAL,
      iops_write REAL,
      net_rx_bps REAL,
      net_tx_bps REAL,
      disk_latency_us REAL,
      disk_read_bps REAL,
      disk_write_bps REAL,
      collected_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (cluster_id) REFERENCES clusters(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS node_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cluster_id TEXT NOT NULL,
      node_uuid TEXT NOT NULL,
      node_name TEXT NOT NULL DEFAULT '',
      cpu_usage REAL,
      disk_total_bytes REAL,
      disk_used_bytes REAL,
      mem_total_bytes REAL,
      mem_used_bytes REAL,
      num_sockets INTEGER,
      num_cores INTEGER,
      num_threads INTEGER,
      collected_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (cluster_id) REFERENCES clusters(id) ON DELETE CASCADE
    )
  `);

  // Add columns if upgrading from older schema
  try { db.run('ALTER TABLE node_stats ADD COLUMN num_sockets INTEGER'); } catch (_) {}
  try { db.run('ALTER TABLE node_stats ADD COLUMN num_cores INTEGER'); } catch (_) {}
  try { db.run('ALTER TABLE node_stats ADD COLUMN num_threads INTEGER'); } catch (_) {}

  // Indexes
  db.run(`CREATE INDEX IF NOT EXISTS idx_vm_stats_cluster_time ON vm_stats(cluster_id, collected_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_vm_stats_vm_time ON vm_stats(vm_uuid, collected_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_node_stats_cluster_time ON node_stats(cluster_id, collected_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_node_stats_node_time ON node_stats(node_uuid, collected_at)`);

  console.log('[DB] Schema initialized');
}

// ---- Query helpers ----

/** Run a query and return all rows as objects */
export function queryAll(sql: string, params: any[] = []): any[] {
  const d = getDb();
  const stmt = d.prepare(sql);
  stmt.bind(params);
  const results: any[] = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

/** Run a query and return the first row as an object, or null */
export function queryOne(sql: string, params: any[] = []): any | null {
  const d = getDb();
  const stmt = d.prepare(sql);
  stmt.bind(params);
  let result = null;
  if (stmt.step()) {
    result = stmt.getAsObject();
  }
  stmt.free();
  return result;
}

/** Execute a statement (INSERT, UPDATE, DELETE) */
export function execute(sql: string, params: any[] = []): void {
  const d = getDb();
  d.run(sql, params);
}

/** Delete records older than retentionDays */
export function runRetention(retentionDays: number = 7): { vmDeleted: number; nodeDeleted: number } {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();

  const d = getDb();

  // Count before delete
  const vmBefore = (queryOne('SELECT COUNT(*) as cnt FROM vm_stats WHERE collected_at < ?', [cutoff]) ?? {}).cnt ?? 0;
  const nodeBefore = (queryOne('SELECT COUNT(*) as cnt FROM node_stats WHERE collected_at < ?', [cutoff]) ?? {}).cnt ?? 0;

  execute('DELETE FROM vm_stats WHERE collected_at < ?', [cutoff]);
  execute('DELETE FROM node_stats WHERE collected_at < ?', [cutoff]);

  if (vmBefore > 0 || nodeBefore > 0) {
    console.log(`[Retention] Deleted ${vmBefore} vm_stats rows, ${nodeBefore} node_stats rows older than ${retentionDays}d`);
  }

  return { vmDeleted: vmBefore, nodeDeleted: nodeBefore };
}
