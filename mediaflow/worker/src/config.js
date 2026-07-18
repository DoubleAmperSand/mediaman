import { existsSync, readFileSync, writeFileSync } from 'fs';

const CONFIG_PATH = process.env.CONFIG_PATH || '/workspace/worker-config.json';

const defaults = {
  serverUrl:     process.env.SERVER_URL     || '',
  redisUrl:      process.env.REDIS_URL      || 'redis://localhost:6379',
  workerName:    process.env.WORKER_NAME    || '',
  maxConcurrent: parseInt(process.env.MAX_CONCURRENT || '2'),
  hasGpu:        process.env.HAS_GPU        === 'true',
  controlPort:   parseInt(process.env.CONTROL_PORT   || '4000')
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
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}
