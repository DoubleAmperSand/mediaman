import axios from 'axios';

const api = axios.create({ baseURL: '/api' });

api.interceptors.request.use(config => {
  const token = localStorage.getItem('mm_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  r => r,
  err => {
    // Skip redirect for auth mutation endpoints — a wrong password is a user error, not an expired session
    const SKIP_LOGOUT = ['/auth/me', '/auth/change-password', '/auth/change-username', '/auth/login'];
    if (err.response?.status === 401 && !SKIP_LOGOUT.some(u => err.config.url.includes(u))) {
      localStorage.removeItem('mm_token');
      if (window.location.pathname !== '/login') window.location.href = '/login';
    }
    return Promise.reject(err);
  }
);

export const libraries = {
  list: () => api.get('/libraries').then(r => r.data),
  add: (data) => api.post('/libraries', data).then(r => r.data),
  remove: (id) => api.delete(`/libraries/${id}`).then(r => r.data),
  scan: (id) => api.post(`/libraries/${id}/scan`).then(r => r.data)
};

export const media = {
  list: (params) => api.get('/media', { params }).then(r => r.data),
  get: (id) => api.get(`/media/${id}`).then(r => r.data),
  stats: () => api.get('/media/stats').then(r => r.data),
  qualityReport: (params) => api.get('/media/quality-report', { params }).then(r => r.data),
  audioSubtitleReport: () => api.get('/media/audio-subtitle-report').then(r => r.data),
  verifyReport:  (params) => api.get('/media/verify-report', { params }).then(r => r.data),
  foreignReport: (params) => api.get('/media/foreign-report', { params }).then(r => r.data),
  encodeEstimate: (id, params) => api.get(`/media/${id}/encode-estimate`, { params }).then(r => r.data),
  encodeEstimateBatch: (mediaIds, params) => api.post('/media/encode-estimate', { mediaIds, ...params }).then(r => r.data),
  rescan: (id) => api.post(`/media/${id}/rescan`).then(r => r.data),
  rescanBadMetadata: () => api.post('/media/rescan-bad-metadata').then(r => r.data),
  rescanBadMetadataStatus: () => api.get('/media/rescan-bad-metadata/status').then(r => r.data),
  badMetadataCount: () => api.get('/media/bad-metadata-count').then(r => r.data)
};

export const naming = {
  preview: (data) => api.post('/naming/preview', data).then(r => r.data),
  apply:   (data) => api.post('/naming/apply', data).then(r => r.data),
  log:     ()     => api.get('/naming/log').then(r => r.data),
  undo:    (batchId) => api.post(`/naming/undo/${batchId}`).then(r => r.data)
};

export const settings = {
  get:        () => api.get('/settings').then(r => r.data),
  save:       (data) => api.put('/settings', data).then(r => r.data),
  aiStatus:   () => api.get('/settings/ai-status').then(r => r.data),
  plexStatus: (url, token) => api.get('/settings/plex-status', { params: { url, token } }).then(r => r.data),
  gpus:       () => api.get('/settings/gpus').then(r => r.data),
  arrTest:    (type) => api.get('/settings/arr-test', { params: { type } }).then(r => r.data)
};

export const jobs = {
  list: (params) => api.get('/jobs', { params }).then(r => r.data),
  get: (id) => api.get(`/jobs/${id}`).then(r => r.data),
  queueStats: () => api.get('/jobs/queue-stats').then(r => r.data),
  queueState: () => api.get('/jobs/queue-state').then(r => r.data),
  pauseQueue: () => api.post('/jobs/pause').then(r => r.data),
  resumeQueue: () => api.post('/jobs/resume').then(r => r.data),
  encode: (data) => api.post('/jobs/encode', data).then(r => r.data),
  verify: (data) => api.post('/jobs/verify', data).then(r => r.data),
  scan: (data) => api.post('/jobs/scan', data).then(r => r.data),
  audioRemove: (data) => api.post('/jobs/audio-remove', data).then(r => r.data),
  subtitleExtract: (data) => api.post('/jobs/subtitle-extract', data).then(r => r.data),
  subtitleRemove: (data) => api.post('/jobs/subtitle-remove', data).then(r => r.data),
  trackRemove: (data) => api.post('/jobs/track-remove', data).then(r => r.data),
  cancel: (id) => api.delete(`/jobs/${id}`).then(r => r.data),
  clearHistory: (status) => api.delete('/jobs/history', { params: status ? { status } : {} }).then(r => r.data),
  retry:  (id) => api.post(`/jobs/${id}/retry`).then(r => r.data),
  foreignScan:  (data) => api.post('/jobs/foreign-scan', data).then(r => r.data),
  subtitleBurn: (data) => api.post('/jobs/subtitle-burn', data).then(r => r.data)
};

export const audiotools = {
  preview:     (data) => api.post('/audiotools/preview', data).then(r => r.data),
  applyBulk:   (data) => api.post('/audiotools/apply-bulk', data).then(r => r.data),
  applySingle: (data) => api.post('/audiotools/apply-single', data).then(r => r.data),
  languages:   ()     => api.get('/audiotools/languages').then(r => r.data),
  fixSync:     (mediaId) => api.post('/audiotools/fix-sync', { mediaId }).then(r => r.data),
  fixSyncAll:  (data = {}) => api.post('/audiotools/fix-sync-all', data).then(r => r.data)
};

export const workers = {
  list:             () => api.get('/workers').then(r => r.data),
  command:          (id, command, value) => api.post(`/workers/${id}/command`, { command, value }).then(r => r.data),
  remove:           (id) => api.delete(`/workers/${id}`).then(r => r.data),
  generatePairingCode: () => api.post('/workers/pairing-code').then(r => r.data),
};

export const services = {
  list:   (type) => api.get('/services', { params: type ? { type } : {} }).then(r => r.data),
  add:    (data) => api.post('/services', data).then(r => r.data),
  update: (id, data) => api.put(`/services/${id}`, data).then(r => r.data),
  remove: (id) => api.delete(`/services/${id}`).then(r => r.data),
  test:   (id) => api.post(`/services/${id}/test`).then(r => r.data),
};

export const browse = {
  dirs: (path) => api.get('/browse', { params: { path } }).then(r => r.data)
};

export const auth = {
  login:                 (username, password)           => api.post('/auth/login', { username, password }).then(r => r.data),
  status:                ()                             => api.get('/auth/status', { timeout: 5000 }).then(r => r.data),
  setup:                 (username, password)           => api.post('/auth/setup', { username, password }).then(r => r.data),
  me:                    ()                             => api.get('/auth/me').then(r => r.data),
  config:                ()                             => api.get('/auth/config').then(r => r.data),
  setConfig:             (data)                         => api.put('/auth/config', data).then(r => r.data),
  changePassword:        (currentPassword, newPassword) => api.post('/auth/change-password', { currentPassword, newPassword }).then(r => r.data),
  changeUsername:        (newUsername, password)        => api.post('/auth/change-username', { newUsername, password }).then(r => r.data),
  workerSecret:          ()                             => api.get('/auth/worker-secret').then(r => r.data),
  regenerateWorkerSecret:()                             => api.post('/auth/worker-secret/regenerate').then(r => r.data),
  deleteWorkerSecret:    ()                             => api.delete('/auth/worker-secret').then(r => r.data),
};

export const health = () => api.get('/health').then(r => r.data);
export const healthDetailed = () => api.get('/health/detailed').then(r => r.data);

export const automation = {
  list:            ()                => api.get('/automation/workflows').then(r => r.data),
  create:          (data)            => api.post('/automation/workflows', data).then(r => r.data),
  update:          (id, data)        => api.put(`/automation/workflows/${id}`, data).then(r => r.data),
  remove:          (id)              => api.delete(`/automation/workflows/${id}`).then(r => r.data),
  run:             (id, mediaId)     => api.post(`/automation/workflows/${id}/run`, { mediaId }).then(r => r.data),
  registerWebhook: (data)            => api.post('/automation/register-webhook', data).then(r => r.data),
  workflowRuns:    (params)          => api.get('/automation/workflow-runs', { params }).then(r => r.data),
};

export const arr = {
  status:         ()          => api.get('/arr/status').then(r => r.data),
  link:           (id, service) => api.get(`/arr/links/${id}`, { params: { service } }).then(r => r.data),
  upgradeOptions: (mediaIds)  => api.post('/arr/upgrade-options', { mediaIds }).then(r => r.data),
  upgrade:        (data)      => api.post('/arr/upgrade', data).then(r => r.data),
  upgrades:       ()          => api.get('/arr/upgrades').then(r => r.data),
  dismiss:        (id)        => api.delete(`/arr/upgrades/${id}`).then(r => r.data),
};

export default api;
