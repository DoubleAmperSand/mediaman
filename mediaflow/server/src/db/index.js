import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR || join(__dirname, '..', '..', 'data');
mkdirSync(dataDir, { recursive: true });

const db = new Database(join(dataDir, 'mediaflow.db'));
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
const existingCols = db.prepare("PRAGMA table_info(media_files)").all().map(c => c.name);
const newCols = {
  audio_sync_ok:        'INTEGER DEFAULT 1',
  audio_sync_offset:    'REAL',
  quality_score:        'REAL',
  quality_notes:        "TEXT DEFAULT '[]'",
  foreign_lang_detected:'INTEGER DEFAULT 0',
  detected_language:    'TEXT',
  foreign_lang_scanned: 'INTEGER DEFAULT 0',
  verify_errors:        "TEXT DEFAULT '[]'",
  playback_issues:      "TEXT DEFAULT '[]'",
};
for (const [col, def] of Object.entries(newCols)) {
  if (!existingCols.includes(col)) {
    db.exec(`ALTER TABLE media_files ADD COLUMN ${col} ${def}`);
  }
}

// Add quality index after the column is guaranteed to exist
db.exec(`CREATE INDEX IF NOT EXISTS idx_media_quality ON media_files(quality_score)`);

export default db;
