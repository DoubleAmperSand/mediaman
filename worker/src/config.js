import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname } from 'path';

const CONFIG_PATH = process.env.CONFIG_PATH || '/workspace/worker-config.json';

const defaults = {
  serverUrl:       process.env.SERVER_URL        || '',
  redisUrl:        process.env.REDIS_URL         || 'redis://localhost:6379',
  workerName:      process.env.WORKER_NAME       || '',
  workerSecret:    process.env.WORKER_SECRET     || '',
  workerToken:     '',
  serverMediaPath: process.env.SERVER_MEDIA_PATH || '',
  workerMediaPath: process.env.WORKER_MEDIA_PATH || '',
  maxConcurrent:   parseInt(process.env.MAX_CONCURRENT || '2'),
  // auto | localcopy | inplace. 'auto' keeps the historical behaviour (remote workers copy
  // locally). A worker running on the storage itself should be 'inplace' — copying a file to
  // scratch on the same box doubles its disk I/O and buys nothing.
  encodeMode:      process.env.ENCODE_MODE       || 'auto',
  hasGpu:          process.env.HAS_GPU           === 'true',
  controlPort:     parseInt(process.env.CONTROL_PORT   || '4000')
};

export function loadConfig() {
  if (existsSync(CONFIG_PATH)) {
    try {
      return { ...defaults, ...JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) };
    } catch (_) {}
  }
  return { ...defaults };
}

export function saveConfig(cfg) {
  try {
    mkdirSync(dirname(CONFIG_PATH), { recursive: true });
    writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  } catch (err) {
    console.error('Failed to save config:', err.message);
  }
}