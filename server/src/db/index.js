import { mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { RES_CLASS_SQL, calcQuality } from '../lib/resolution.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR || join(__dirname, '..', '..', 'data');
mkdirSync(dataDir, { recursive: true });

// Stub used on remote worker nodes where better-sqlite3 isn't installed.
// Processors get all job data from job.data; DB writes are handled by the
// server via BullMQ job-completion events, so workers can safely no-op them.
function makeStub() {
  const stmt = {
    get: () => null,
    all: () => [],
    run: () => ({ changes: 0 }),
    iterate: () => [][Symbol.iterator](),
  };
  return {
    prepare: () => stmt,
    exec: () => {},
    pragma: () => {},
    transaction: fn => fn,
  };
}

let db;
try {
  const require = createRequire(import.meta.url);
  const Database = require('better-sqlite3');

  db = new Database(join(dataDir, 'mediaflow.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS libraries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      category TEXT DEFAULT 'unknown',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_scan DATETIME
    );

    CREATE TABLE IF NOT EXISTS media_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      library_id INTEGER REFERENCES libraries(id) ON DELETE CASCADE,
      path TEXT NOT NULL UNIQUE,
      filename TEXT NOT NULL,
      size INTEGER DEFAULT 0,
      duration REAL DEFAULT 0,
      video_codec TEXT,
      width INTEGER,
      height INTEGER,
      bitrate INTEGER,
      fps REAL,
      hdr INTEGER DEFAULT 0,
      audio_tracks TEXT DEFAULT '[]',
      subtitle_tracks TEXT DEFAULT '[]',
      external_subtitles TEXT DEFAULT '[]',
      audio_sync_ok INTEGER DEFAULT 1,
      audio_sync_offset REAL,
      quality_score REAL,
      quality_notes TEXT DEFAULT '[]',
      verified INTEGER DEFAULT 0,
      verify_status TEXT,
      scanned_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      data TEXT DEFAULT '{}',
      result TEXT,
      progress INTEGER DEFAULT 0,
      worker_id TEXT,
      error TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY,
      name TEXT,
      host TEXT,
      has_gpu INTEGER DEFAULT 0,
      max_concurrent INTEGER DEFAULT 2,
      status TEXT DEFAULT 'online',
      current_job TEXT,
      last_heartbeat DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      api_key TEXT,
      token TEXT,
      enabled INTEGER DEFAULT 1,
      poll_interval INTEGER DEFAULT 15,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS rename_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL,
      media_id INTEGER NOT NULL,
      old_filename TEXT NOT NULL,
      new_filename TEXT NOT NULL,
      old_path TEXT NOT NULL,
      new_path TEXT NOT NULL,
      renamed_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_media_library ON media_files(library_id);
    CREATE INDEX IF NOT EXISTS idx_media_codec ON media_files(video_codec);
    CREATE INDEX IF NOT EXISTS idx_media_height ON media_files(height);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_type ON jobs(type);
    CREATE INDEX IF NOT EXISTS idx_rename_batch ON rename_log(batch_id);
  `);

  // Add control_url to workers if upgrading
  const workerCols = db.prepare("PRAGMA table_info(workers)").all().map(c => c.name);
  if (!workerCols.includes('control_url')) {
    db.exec("ALTER TABLE workers ADD COLUMN control_url TEXT");
  }
  if (!workerCols.includes('paused')) {
    db.exec("ALTER TABLE workers ADD COLUMN paused INTEGER DEFAULT 0");
  }

  // Add new columns if upgrading from an earlier schema
  // table_xinfo, not table_info: the latter hides generated columns, so res_class would look
  // missing on every start and re-adding it throws "duplicate column".
  const existingCols = db.prepare("PRAGMA table_xinfo(media_files)").all().map(c => c.name);
  const newCols = {
    audio_sync_ok:         'INTEGER DEFAULT 1',
    audio_sync_offset:     'REAL',
    quality_score:         'REAL',
    quality_notes:         "TEXT DEFAULT '[]'",
    foreign_lang_detected: 'INTEGER DEFAULT 0',
    detected_language:     'TEXT',
    foreign_lang_scanned:  'INTEGER DEFAULT 0',
    verify_errors:         "TEXT DEFAULT '[]'",
    playback_issues:       "TEXT DEFAULT '[]'",
    // Resolution tier from width *and* height — see lib/resolution.js. Computed by SQLite so
    // filters, stats and sorting can't drift from each other.
    res_class:             `INTEGER GENERATED ALWAYS AS (${RES_CLASS_SQL}) VIRTUAL`,
  };
  for (const [col, def] of Object.entries(newCols)) {
    if (!existingCols.includes(col)) {
      db.exec(`ALTER TABLE media_files ADD COLUMN ${col} ${def}`);
    }
  }

  db.exec(`CREATE INDEX IF NOT EXISTS idx_media_quality ON media_files(quality_score)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_media_res_class ON media_files(res_class)`);

  // One-time: quality scores used to judge bitrate by height alone, so letterboxed films were
  // scored against the tier below (Ben-Hur, 1920×696, against SD). Recompute every score from
  // the stored fields with the corrected tiers — no re-probe needed.
  db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`);
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'migration_rescore_by_width'").get()) {
    const rows = db.prepare(`SELECT id, video_codec, width, height, hdr, bitrate, quality_score, quality_notes
      FROM media_files WHERE bitrate IS NOT NULL AND bitrate > 0 AND video_codec IS NOT NULL`).all();
    const upd = db.prepare('UPDATE media_files SET quality_score = ?, quality_notes = ? WHERE id = ?');
    let changed = 0;
    db.transaction(() => {
      for (const r of rows) {
        const { score, notes } = calcQuality({ codec: r.video_codec, width: r.width, height: r.height, hdr: r.hdr }, r.bitrate);
        const json = JSON.stringify(notes);
        if (score !== r.quality_score || json !== (r.quality_notes || '[]')) { upd.run(score, json, r.id); changed++; }
      }
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('migration_rescore_by_width', ?)").run(new Date().toISOString());
    })();
    console.log(`[db] Re-scored ${changed} of ${rows.length} files using width-aware resolution tiers`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER DEFAULT 1,
      flow_json TEXT NOT NULL DEFAULT '{"nodes":[],"edges":[]}',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS workflow_runs (
      id TEXT PRIMARY KEY,
      media_id INTEGER NOT NULL,
      pending_steps TEXT NOT NULL DEFAULT '[]',
      current_job_id TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_workflow_runs_job ON workflow_runs(current_job_id);
  `);

  // Additive migrations — silently ignore if columns already exist
  try { db.exec("ALTER TABLE jobs ADD COLUMN workflow_run_id TEXT"); } catch {}
  try { db.exec("ALTER TABLE workflow_runs ADD COLUMN workflow_id TEXT"); } catch {}
  try { db.exec("CREATE INDEX IF NOT EXISTS idx_jobs_workflow_run ON jobs(workflow_run_id)"); } catch {}
  try { db.exec("ALTER TABLE users ADD COLUMN must_change_password INTEGER DEFAULT 0"); } catch {}
  try { db.exec("ALTER TABLE workers ADD COLUMN token TEXT"); } catch {}

  db.exec(`
    CREATE TABLE IF NOT EXISTS pairing_codes (
      code TEXT PRIMARY KEY,
      expires_at TEXT NOT NULL,
      used INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      must_change_password INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  // Older databases made the table before this column existed. (The ALTER above runs before
  // the CREATE, so on a brand-new database it used to fail silently and every user insert
  // then crashed — found by testing a fresh install.)
  try { db.exec("ALTER TABLE users ADD COLUMN must_change_password INTEGER DEFAULT 0"); } catch {}

} catch (e) {
  if (e.code === 'MODULE_NOT_FOUND' || e.message?.includes('better-sqlite3')) {
    console.warn('[db] better-sqlite3 not available — stub mode (worker node)');
    db = makeStub();
  } else {
    throw e;
  }
}

export default db;
