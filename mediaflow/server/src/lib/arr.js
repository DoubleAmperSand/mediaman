// Sonarr / Radarr API client ("arr" = community shorthand for both)

async function arrFetch(baseUrl, apiKey, path) {
  const url = `${baseUrl.replace(/\/$/, '')}${path}`;
  const resp = await fetch(url, {
    headers: { 'X-Api-Key': apiKey },
    signal: AbortSignal.timeout(8000)
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} from ${url}`);
  return resp.json();
}

export async function testArrConnection(baseUrl, apiKey) {
  const data = await arrFetch(baseUrl, apiKey, '/api/v3/system/status');
  return { ok: true, appName: data.appName, version: data.version };
}

// Returns array of absolute file paths imported since `sinceISO` (or all recent if null).
export async function getRecentImports(baseUrl, apiKey, sinceISO) {
  const data = await arrFetch(baseUrl, apiKey,
    '/api/v3/history?pageSize=50&sortKey=date&sortDirection=descending'
  );

  const since = sinceISO ? new Date(sinceISO) : new Date(0);

  return (data.records || [])
    .filter(r => r.eventType === 'downloadFolderImported' && new Date(r.date) > since)
    .map(r => r.data?.importedPath)
    .filter(Boolean);
}
