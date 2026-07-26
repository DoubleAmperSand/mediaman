import { verifyFile, analyzePlayback } from '../lib/ffmpeg.js';
import db from '../db/index.js';

export default async function verifyProcessor(job) {
  const { mediaId, filePath, deep = false, checkArtifacts = false } = job.data;
  await job.updateProgress(2);

  // Integrity check occupies the bulk of the progress bar (2 → 20 for shallow,
  // 2 → 20 for deep since playback still needs 20 → 95). Stream the FFmpeg
  // decode-pass progress through so the UI advances during the long decode.
  const result = await verifyFile(filePath, {
    onProgress: (pct) => job.updateProgress(2 + Math.round(pct * 0.18))
  });
  await job.updateProgress(20);

  db.prepare(`
    UPDATE media_files
    SET verified = 1, verify_status = ?, verify_errors = ?
    WHERE id = ?
  `).run(result.status, JSON.stringify(result.errors || []), mediaId);

  // Deep mode: playback analysis
  if (deep) {
    const playback = await analyzePlayback(
      filePath,
      { checkArtifacts },
      (pct) => job.updateProgress(20 + Math.round(pct * 0.75))
    );

    db.prepare(`
      UPDATE media_files SET playback_issues = ? WHERE id = ?
    `).run(JSON.stringify(playback.issues || []), mediaId);

    await job.updateProgress(100);
    return { ...result, playback };
  }

  await job.updateProgress(100);
  return result;
}
