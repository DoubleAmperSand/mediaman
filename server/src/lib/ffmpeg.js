import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { existsSync, readdirSync, readFileSync, unlinkSync } from 'fs';
import { extname, dirname, basename, join } from 'path';
import { tmpdir } from 'os';
import { listenForCancellations } from './job-cancel.js';

const execFileAsync = promisify(execFile);

// Resolve ffmpeg/ffprobe:
//   1. FFMPEG_PATH / FFPROBE_PATH env vars (set in worker containers)
//   2. /workspace/bin — dev environment persistent binary
//   3. system PATH fallback (production: apt-installed ffmpeg with NVENC)
const BIN_DIR = '/workspace/bin';
const FFMPEG  = process.env.FFMPEG_PATH  || (existsSync(`${BIN_DIR}/ffmpeg`)  ? `${BIN_DIR}/ffmpeg`  : 'ffmpeg');
const FFPROBE = process.env.FFPROBE_PATH || (existsSync(`${BIN_DIR}/ffprobe`) ? `${BIN_DIR}/ffprobe` : 'ffprobe');

// A second, older FFmpeg kept beside the current one purely for NVENC compatibility.
//
// FFmpeg master tracks the newest NVENC SDK, and each SDK bump raises the minimum driver:
// builds from 2026-06 onward require SDK 13.1, i.e. driver >= 610, and refuse to open the
// encoder on anything older — "Driver does not support the required nvenc API version.
// Required: 13.1 Found: 13.0". That silently turned every GPU node into a CPU encoder.
// Rather than pin everyone to an old FFmpeg, ship both and let the machine decide at runtime.
const FFMPEG_COMPAT = process.env.FFMPEG_COMPAT_PATH
  || (existsSync('/usr/local/bin/ffmpeg-compat') ? '/usr/local/bin/ffmpeg-compat' : null);

// Which binary can actually drive this host's NVENC. Probed once, then cached.
let _nvencBinary; // undefined = not probed, null = none work
async function probeNvenc(bin) {
  try {
    await execFileAsync(bin, [
      '-hide_banner', '-f', 'lavfi', '-i', 'nullsrc=s=320x240:d=0.1',
      '-frames:v', '1', '-c:v', 'hevc_nvenc', '-f', 'null', '-'
    ], { timeout: 15000 });
    return true;
  } catch {
    return false;
  }
}

export async function resolveNvencBinary() {
  if (_nvencBinary !== undefined) return _nvencBinary;
  for (const bin of [FFMPEG, FFMPEG_COMPAT]) {
    if (!bin) continue;
    if (await probeNvenc(bin)) {
      if (bin !== FFMPEG) {
        console.log(`[ffmpeg] NVENC unsupported by the primary build on this driver — using ${bin}`);
      }
      _nvencBinary = bin;
      return _nvencBinary;
    }
  }
  _nvencBinary = null;
  return _nvencBinary;
}

// Count NVIDIA GPUs by device node (/dev/nvidia0, /dev/nvidia1, …). This deliberately does
// NOT use nvidia-smi/NVML — that management layer frequently fails to initialise inside
// containers (e.g. "NVML: Unknown Error") even when CUDA/NVENC encoding works fine, since
// the encoder only needs the raw device index. Cached after first read.
let _gpuCount = null;
export function getGpuCount() {
  if (_gpuCount !== null) return _gpuCount;
  try {
    _gpuCount = readdirSync('/dev').filter(n => /^nvidia\d+$/.test(n)).length;
  } catch {
    _gpuCount = 0;
  }
  return _gpuCount;
}

// Cached NVENC availability — probed once at first use
let _nvencAvailable = null;
// NVENC counts as available if *either* build can open the encoder, so a driver too old for
// the current FFmpeg no longer forces the whole node onto CPU.
export async function checkNvencAvailable() {
  if (_nvencAvailable !== null) return _nvencAvailable;
  _nvencAvailable = (await resolveNvencBinary()) !== null;
  return _nvencAvailable;
}

const VIDEO_EXTENSIONS = new Set([
  '.mkv', '.mp4', '.avi', '.mov', '.wmv', '.m4v',
  '.ts', '.m2ts', '.mpg', '.mpeg', '.flv', '.webm', '.rmvb'
]);

const SUBTITLE_EXTENSIONS = new Set(['.srt', '.ass', '.ssa', '.vtt', '.sub', '.idx']);

export function isVideoFile(filePath) {
  return VIDEO_EXTENSIONS.has(extname(filePath).toLowerCase());
}

export async function probeFile(filePath) {
  const { stdout } = await execFileAsync(FFPROBE, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_streams',
    '-show_format',
    filePath
  ]);
  const data = JSON.parse(stdout);
  const fmt = data.format || {};
  const streams = data.streams || [];

  const videoStream = streams.find(s => s.codec_type === 'video');
  const audioStreams = streams.filter(s => s.codec_type === 'audio');
  const subtitleStreams = streams.filter(s => s.codec_type === 'subtitle');

  let fps = null;
  if (videoStream?.r_frame_rate) {
    const [n, d] = videoStream.r_frame_rate.split('/').map(Number);
    fps = d > 0 ? Math.round((n / d) * 100) / 100 : null;
  }

  const isHDR = videoStream?.color_transfer
    ? ['smpte2084', 'arib-std-b67', 'smpte428'].includes(videoStream.color_transfer)
    : false;

  const dir = dirname(filePath);
  const nameBase = basename(filePath, extname(filePath));
  const externalSubs = [];
  try {
    const files = readdirSync(dir);
    for (const f of files) {
      if (SUBTITLE_EXTENSIONS.has(extname(f).toLowerCase()) && f.startsWith(nameBase)) {
        externalSubs.push(f);
      }
    }
  } catch (_) {}

  // Some poorly-muxed MKV files have a wrong container-level duration (can be
  // hundreds of hours). Resolve in priority order:
  //   1. Stream-level duration (if present and shorter than format)
  //   2. Packet-count probe: count actual video frames ÷ fps (fast, ~0.5s)
  //   3. Format duration as-is
  // Also recalculate bitrate from corrected duration when the format value is wrong.
  const fmtDuration = parseFloat(fmt.duration) || 0;
  const streamDur   = videoStream?.duration ? parseFloat(videoStream.duration) : null;
  let duration = fmtDuration;

  if (fmtDuration > 86400) {
    if (streamDur && streamDur < fmtDuration) {
      duration = streamDur;
    } else if (videoStream && fps) {
      // Container and stream durations are both wrong/missing — count actual packets.
      try {
        const { stdout: countOut } = await execFileAsync(FFPROBE, [
          '-v', 'quiet',
          '-count_packets',
          '-select_streams', 'v:0',
          '-show_entries', 'stream=nb_read_packets',
          '-print_format', 'json',
          filePath
        ]);
        const nbFrames = parseInt(JSON.parse(countOut).streams?.[0]?.nb_read_packets || 0);
        if (nbFrames > 0) duration = nbFrames / fps;
      } catch (_) { /* leave duration as fmtDuration */ }
    }
  }

  const size       = parseInt(fmt.size) || 0;
  const fmtBitrate = parseInt(fmt.bit_rate) || 0;
  // fmtBitrate is reliable only when fmtDuration was correct; otherwise recalculate.
  const bitrate = fmtDuration > 86400
    ? (duration > 0 ? Math.round((size * 8) / duration / 1000) : 0)
    : (fmtBitrate > 0 ? Math.round(fmtBitrate / 1000) : 0);

  return {
    duration,
    size,
    bitrate,
    _rawStreams: streams,
    video: videoStream ? {
      codec: videoStream.codec_name,
      width: videoStream.width,
      height: videoStream.height,
      fps,
      hdr: isHDR,
      profile: videoStream.profile
    } : null,
    audioTracks: audioStreams.map((s, i) => ({
      index: i,
      codec: s.codec_name,
      channels: s.channels,
      language: s.tags?.language || 'und',
      title: s.tags?.title || null,
      bitrate: Math.round((parseInt(s.bit_rate) || 0) / 1000)
    })),
    subtitleTracks: subtitleStreams.map((s, i) => ({
      index: i,
      codec: s.codec_name,
      language: s.tags?.language || 'und',
      title: s.tags?.title || null,
      forced: !!(s.disposition?.forced)
    })),
    externalSubtitles: externalSubs
  };
}

// jobId → ffmpeg pid, so the cancel endpoint can kill the process
export const activeEncodes = new Map();

// Both the server and each remote worker load this module, so each one listens on the same
// channel and kills the job only if the pid is its own. That is what makes Cancel work on a
// job running on a different machine.
//
// Subscribed on first use rather than at import: opening a Redis connection as a side effect
// of importing would leave any one-off script that touches this module hanging with an open
// socket instead of exiting.
let _cancelListenerStarted = false;
function ensureCancelListener() {
  if (_cancelListenerStarted) return;
  _cancelListenerStarted = true;
  listenForCancellations(
    (jobId) => activeEncodes.get(jobId),
    (jobId) => activeEncodes.delete(jobId)
  );
}

const NVENC_TO_CPU = { p1:'ultrafast', p2:'superfast', p3:'veryfast', p4:'medium', p5:'slow', p6:'slower', p7:'veryslow' };
const CPU_TO_NVENC = { ultrafast:'p1', superfast:'p2', veryfast:'p3', faster:'p4', fast:'p4', medium:'p4', slow:'p5', slower:'p6', veryslow:'p7' };

// Map a configured speed onto the scale the selected encoder understands, in either direction,
// so the same setting works whether the job lands on NVENC or falls back to CPU.
export function resolvePreset(speed, useCuda) {
  const s = String(speed || '').trim().toLowerCase();
  if (useCuda) return /^p[1-7]$/.test(s) ? s : (CPU_TO_NVENC[s] || 'p4');
  return NVENC_TO_CPU[s] || (CPU_TO_NVENC[s] ? s : 'medium');
}

// Subtitle formats that are pictures rather than text. Matroska carries them happily; MP4
// has no binding for any of them.
const BITMAP_SUBS = new Set(['dvd_subtitle', 'hdmv_pgs_subtitle', 'dvb_subtitle', 'xsub']);

/**
 * Pick `-c:s` to match the *output container*, not the source.
 *
 * `-c:s copy` was unconditional, which silently breaks the common case of an .mp4 source
 * (MP4 timed text, `mov_text`) being re-encoded into .mkv: Matroska has no mov_text binding,
 * so FFmpeg aborts while writing the header — "Subtitle codec 94213 is not supported" — before
 * a single frame is encoded. Every such file failed while .mkv sources succeeded.
 */
function subtitleArgsFor(outExt, codecs) {
  if (!codecs.length) return [];                     // nothing to map
  const ext = outExt.toLowerCase();
  if (ext === '.mkv' || ext === '.webm') {
    // Matroska takes srt/ass/ssa/webvtt and every bitmap format — just not mov_text.
    return codecs.includes('mov_text') ? ['-c:s', 'srt'] : ['-c:s', 'copy'];
  }
  if (ext === '.mp4' || ext === '.m4v') {
    // Bitmap subs cannot be represented in MP4 at all; dropping them is the only way the
    // mux can succeed, so do it explicitly rather than letting FFmpeg fail.
    if (codecs.some(c => BITMAP_SUBS.has(c))) return ['-sn'];
    return codecs.every(c => c === 'mov_text') ? ['-c:s', 'copy'] : ['-c:s', 'mov_text'];
  }
  return ['-c:s', 'copy'];
}

async function probeSubtitleCodecs(input) {
  try {
    const { stdout } = await execFileAsync(FFPROBE, [
      '-v', 'error', '-select_streams', 's',
      '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', input
    ], { timeout: 15_000 });
    return stdout.split('\n').map(s => s.trim()).filter(Boolean);
  } catch {
    return null;   // probe failed — caller falls back to copy, i.e. previous behaviour
  }
}

// FFmpeg reports the real diagnosis several lines before it gives up and then signs off with a
// generic "Conversion failed!". Taking the last line (the old behaviour) therefore stored that
// same useless string for every single failure. Keep the *first* meaningful errors instead —
// with FFmpeg the earliest complaint is the root cause and everything after it is fallout.
const FFMPEG_NOISE = /^(ffmpeg version|built with|configuration:|lib(av|sw|postproc)|Input #|Output #|Stream #|Stream mapping|Metadata:|Duration:|encoder|Press \[q\]|frame=|video:|size=|\s*$)/i;
// Verify-pass messages that describe timestamp ordering rather than undecodable data. See verifyFile.
const BENIGN_VERIFY_MESSAGE = /non[ -]monotonically increasing dts|non monotonous DTS|Last message repeated \d+ times?/i;

const FFMPEG_SIGNIFICANT = /(not supported|not implemented|Invalid|No such file|Permission denied|Unable to|Could not|Cannot|Failed|Error|denied|corrupt|incorrect)/i;

export function extractFfmpegError(stderrBuf, code) {
  const stripPrefix = (l) => l.replace(/^\[[^\]]*@\s*0x[0-9a-f]+\]\s*/i, '').trim();
  const candidates = (stderrBuf || '')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !FFMPEG_NOISE.test(l))
    .map(stripPrefix)
    .filter(l => l && !/^Conversion failed!?$/i.test(l));

  const significant = candidates.filter(l => FFMPEG_SIGNIFICANT.test(l));
  const picked = [...new Set(significant.length ? significant : candidates)].slice(0, 3);
  if (!picked.length) return `FFmpeg exited with code ${code}`;
  const msg = picked.join(' | ');
  return msg.length > 500 ? `${msg.slice(0, 497)}...` : msg;
}

export async function encodeFile({ input, output, codec, preset, speed, crf, useCuda, gpu, readrate, onProgress, jobId }) {
  // gpu is a numeric index (0, 1, 2…); undefined means "let the driver decide"
  const gpuIndex = gpu != null ? parseInt(gpu) : null;
  const hwaccel = useCuda
    ? ['-hwaccel', 'cuda', ...(gpuIndex != null ? ['-hwaccel_device', String(gpuIndex)] : [])]
    : [];

  const codecMap = {
    h264: useCuda ? 'h264_nvenc' : 'libx264',
    h265: useCuda ? 'hevc_nvenc' : 'libx265',
    av1:  useCuda ? 'av1_nvenc'  : 'libaom-av1'
  };

  // GPU presets use Nvidia's p1-p7 scale; CPU uses ultrafast→veryslow. The two are not
  // interchangeable: handing libx265 a "p1" makes FFmpeg refuse to open the encoder at all
  // ("Error setting preset/tune p1/(null)"). That is exactly what a GPU job hitting the CPU
  // fallback used to do — the preset was carried over untranslated and the job died on a
  // machine with no NVENC. Translate to whichever scale the chosen encoder actually speaks.
  const encoderArgs = useCuda
    ? ['-c:v', codecMap[codec], '-preset', resolvePreset(speed, true), '-cq', String(crf || 23),
       ...(gpuIndex != null ? ['-gpu', String(gpuIndex)] : [])]
    : ['-c:v', codecMap[codec], '-preset', resolvePreset(speed, false), '-crf', String(crf || 23)];

  // -readrate limits how fast FFmpeg reads the source (input option, must go before -i)
  const readrateArgs = (readrate && readrate !== 'unlimited') ? ['-readrate', readrate] : [];

  const srcSubCodecs = await probeSubtitleCodecs(input);
  const subtitleArgs = srcSubCodecs === null ? ['-c:s', 'copy'] : subtitleArgsFor(extname(output), srcSubCodecs);
  const dropSubs = subtitleArgs[0] === '-sn';

  // Map streams explicitly. Without -map, FFmpeg's default selection keeps exactly ONE stream
  // of each type — the "best" video, audio and subtitle — so any file with more than one audio
  // track silently lost the rest. A broadcast recording with 5.1 + stereo, or a film with a
  // commentary track, came out with a single track and no error to say so. That is permanent
  // once the source is replaced.
  //
  // 0:v:0 deliberately takes only the first video stream: an MPEG-TS recording can carry
  // several programmes, and cover art appears as a second video stream that must not be
  // re-encoded as video. '?' makes audio and subtitles optional so files without them still mux.
  const mapArgs = [
    '-map', '0:v:0',
    '-map', '0:a?',
    ...(dropSubs ? [] : ['-map', '0:s?'])
  ];

  const args = [
    ...hwaccel,
    ...readrateArgs,
    '-i', input,
    ...mapArgs,
    ...encoderArgs,
    '-c:a', 'copy',
    ...subtitleArgs,
    '-progress', 'pipe:1',
    '-y',
    output
  ];

  const STDERR_LIMIT = 10 * 1024 * 1024; // 10 MB cap

  // GPU jobs run on whichever build this host's driver can actually drive; CPU jobs always
  // use the current one, which has no driver constraint.
  const binary = useCuda ? (await resolveNvencBinary()) || FFMPEG : FFMPEG;

  return new Promise((resolve, reject) => {
    const proc = spawn(binary, args);
    if (jobId) { activeEncodes.set(jobId, proc.pid); ensureCancelListener(); }
    let duration = 0;
    let stderrBuf = '';

    proc.on('error', (err) => {
      if (jobId) activeEncodes.delete(jobId);
      reject(err);
    });

    proc.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      const lines = text.split('\n');
      const info = {};
      for (const line of lines) {
        const [k, v] = line.split('=');
        if (k && v) info[k.trim()] = v.trim();
      }
      if (info.out_time_us && duration > 0) {
        const elapsed = parseInt(info.out_time_us) / 1e6;
        const pct = Math.min(100, Math.round((elapsed / duration) * 100));
        onProgress?.(pct);
      }
    });

    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      const m = text.match(/Duration: (\d+):(\d+):([\d.]+)/);
      if (m) {
        duration = parseInt(m[1]) * 3600 + parseInt(m[2]) * 60 + parseFloat(m[3]);
      }
      if (stderrBuf.length < STDERR_LIMIT) stderrBuf += text;
    });

    proc.on('close', (code) => {
      if (jobId) activeEncodes.delete(jobId);
      if (code === 0) {
        resolve({ output });
      } else {
        reject(new Error(extractFfmpegError(stderrBuf, code)));
      }
    });
  });
}

// videoOnly: decode just the video stream. The container is still demuxed end to end, so a
// truncated or structurally broken file is still caught — only the audio/subtitle *decode* is
// skipped. Used after an encode, where audio and subtitles are stream-copied bit for bit and
// any decode error in them was already in the source (Alien³'s German DTS track has two
// damaged packets in the original; it failed every encode for damage the encode didn't cause).
export async function verifyFile(filePath, { onProgress, videoOnly = false } = {}) {
  let durationSec = null;
  if (onProgress) {
    try {
      const { stdout } = await execFileAsync(FFPROBE, [
        '-v', 'quiet', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath
      ], { timeout: 10_000 });
      const d = parseFloat(stdout.trim());
      if (isFinite(d) && d > 0) durationSec = d;
    } catch { /* keep null */ }
  }

  return new Promise((resolve) => {
    const proc = spawn(FFMPEG, [
      '-v', 'error',
      '-i', filePath,
      ...(videoOnly ? ['-map', '0:v:0'] : []),
      '-progress', 'pipe:1',
      '-f', 'null', '-'
    ]);

    let stderrBuf = '';
    let stdoutBuf = '';
    const STDERR_LIMIT = 10 * 1024 * 1024;

    proc.stderr.on('data', (chunk) => {
      if (stderrBuf.length < STDERR_LIMIT) stderrBuf += chunk.toString();
    });

    proc.stdout.on('data', (chunk) => {
      if (!onProgress || !durationSec) return;
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const m = line.match(/^out_time_us=(\d+)/);
        if (m) {
          const pct = Math.min(100, (parseInt(m[1], 10) / 1_000_000 / durationSec) * 100);
          onProgress(pct);
        }
      }
    });

    proc.on('error', (err) => resolve({ status: 'corrupt', errors: [err.message] }));
    proc.on('close', () => {
      const errors = stderrBuf.split('\n').filter(l => l.trim());
      // Timestamp complaints from the null muxer are about packet ordering, not about data that
      // fails to decode, and they are inherited verbatim from the source whenever a stream is
      // stream-copied. Treating them as corruption failed good encodes: Moulin Rouge!'s German
      // DTS track has a few out-of-order DTS values, the original shows the identical warning at
      // the identical timestamp, and the copied track carried it straight into the output.
      const serious = errors.filter(e => !BENIGN_VERIFY_MESSAGE.test(e));
      if (errors.length === 0) resolve({ status: 'ok', errors: [] });
      else if (serious.some(e => /corrupt|invalid|error/i.test(e))) resolve({ status: 'corrupt', errors: serious });
      else resolve({ status: 'warning', errors });
    });
  });
}

// ── Playback Analysis ──────────────────────────────────────────────────────

function parseRational(str) {
  if (!str) return null;
  const [n, d] = str.split('/').map(Number);
  return (d && d > 0) ? n / d : null;
}

async function sampleFrameTimingCV(filePath, startSec, frameCount = 90) {
  try {
    const { stdout } = await execFileAsync(FFPROBE, [
      '-ss', String(Math.floor(startSec)),
      '-i', filePath,
      '-select_streams', 'v:0',
      '-show_frames',
      '-show_entries', 'frame=best_effort_timestamp_time',
      '-of', 'csv',
      '-frames:v', String(frameCount),
      '-v', 'quiet'
    ], { maxBuffer: 2 * 1024 * 1024, timeout: 30_000 });

    const timestamps = stdout.split('\n')
      .filter(l => l.includes(',') && !l.includes('N/A'))
      .map(l => parseFloat(l.split(',')[2]))
      .filter(t => isFinite(t) && t >= 0)
      .sort((a, b) => a - b);

    if (timestamps.length < 10) return null;

    const intervals = [];
    for (let i = 1; i < timestamps.length; i++) {
      const gap = timestamps[i] - timestamps[i - 1];
      if (gap > 0.001 && gap < 0.5) intervals.push(gap);
    }
    if (intervals.length < 5) return null;

    const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    if (mean <= 0) return null;
    const variance = intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length;
    return Math.sqrt(variance) / mean;
  } catch {
    return null;
  }
}

async function sampleBitrateRatio(filePath, startSec, windowSec = 30) {
  try {
    const { stdout } = await execFileAsync(FFPROBE, [
      '-ss', String(Math.floor(startSec)),
      '-t', String(windowSec),
      '-i', filePath,
      '-select_streams', 'v:0',
      '-show_packets',
      '-show_entries', 'packet=pts_time,size',
      '-of', 'csv',
      '-v', 'quiet'
    ], { maxBuffer: 8 * 1024 * 1024, timeout: 60_000 });

    const packets = stdout.split('\n')
      .filter(l => l.includes(',') && !l.includes('N/A'))
      .map(l => { const p = l.split(','); return { time: parseFloat(p[2]), size: parseInt(p[3]) }; })
      .filter(p => isFinite(p.time) && p.size > 0);

    if (packets.length < 20) return null;

    const t0 = packets[0].time;
    const buckets = {};
    for (const p of packets) {
      const b = Math.floor(p.time - t0);
      if (b >= 0 && b < windowSec) buckets[b] = (buckets[b] || 0) + p.size;
    }

    const values = Object.values(buckets).filter(v => v > 0);
    if (values.length < 3) return null;

    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return Math.min(...values) / avg;
  } catch {
    return null;
  }
}

async function sampleBlockDetect(filePath, startSec, windowSec = 15) {
  const tmpPath = join(tmpdir(), `mf_block_${Date.now()}_${Math.random().toString(36).slice(2)}.txt`);
  try {
    await execFileAsync(FFMPEG, [
      '-ss', String(Math.floor(startSec)),
      '-t', String(windowSec),
      '-i', filePath,
      '-vf', `fps=4,blockdetect,metadata=print:file=${tmpPath}`,
      '-an', '-f', 'null', '-',
      '-v', 'quiet'
    ], { maxBuffer: 1024 * 1024, timeout: 120_000 });

    const output = readFileSync(tmpPath, 'utf8');
    const scores = [...output.matchAll(/lavfi\.block\.average=([\d.]+)/g)]
      .map(m => parseFloat(m[1]))
      .filter(isFinite);

    return scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  } catch {
    return null;
  } finally {
    try { unlinkSync(tmpPath); } catch (_) {}
  }
}

export async function analyzePlayback(filePath, { checkArtifacts = false } = {}, onProgress) {
  const issues = [];

  let probe;
  try { probe = await probeFile(filePath); } catch { return { issues }; }

  const duration = probe.duration || 0;
  if (duration < 10) return { issues };

  const videoStream = probe._rawStreams?.find(s => s.codec_type === 'video');
  if (!videoStream) return { issues };

  // ── Frame rate mismatch (instant) ────────────────────────────────────────
  const declaredFps = parseRational(videoStream.r_frame_rate);
  const avgFps      = parseRational(videoStream.avg_frame_rate);
  if (declaredFps && avgFps && declaredFps > 1 && avgFps > 1) {
    const diff = Math.abs(declaredFps - avgFps) / declaredFps;
    if (diff > 0.10) {
      issues.push({
        type: 'framerate',
        severity: diff > 0.25 ? 'error' : 'warning',
        detail: `Declared ${declaredFps.toFixed(3)} fps but average is ${avgFps.toFixed(3)} fps — ${Math.round(diff * 100)}% mismatch (variable frame rate or dropped frames)`
      });
    }
  }

  onProgress?.(10);

  // ── Sample points across the file ─────────────────────────────────────────
  const skip   = Math.max(60, duration * 0.05); // skip first/last 5% or 60s
  const usable = duration - 2 * skip;
  if (usable < 30) { onProgress?.(100); return { issues }; }

  const N = 5;
  const pts = Array.from({ length: N }, (_, i) => skip + (usable * (i + 1)) / (N + 1));

  const stutterResults  = [];
  const bitrateResults  = [];
  const progressPerStep = checkArtifacts ? 7 : 15;

  for (let i = 0; i < pts.length; i++) {
    const t = pts[i];
    const [cv, ratio] = await Promise.all([
      sampleFrameTimingCV(filePath, t, 90),
      sampleBitrateRatio(filePath, t, 30)
    ]);
    if (cv    !== null) stutterResults.push({ cv, at: t });
    if (ratio !== null) bitrateResults.push({ ratio, at: t });
    onProgress?.(10 + (i + 1) * progressPerStep);
  }

  // ── Stutter assessment ────────────────────────────────────────────────────
  if (stutterResults.length > 0) {
    const worst = stutterResults.reduce((a, b) => b.cv > a.cv ? b : a);
    if (worst.cv > 0.30) {
      issues.push({ type: 'stutter', severity: 'error', at: worst.at,
        detail: `Highly irregular frame timing (CV=${worst.cv.toFixed(2)}) — likely causes visible stuttering` });
    } else if (worst.cv > 0.15) {
      issues.push({ type: 'stutter', severity: 'warning', at: worst.at,
        detail: `Irregular frame timing (CV=${worst.cv.toFixed(2)}) — may cause minor stuttering in some players` });
    }
  }

  // ── Bitrate drop assessment ───────────────────────────────────────────────
  if (bitrateResults.length > 0) {
    const worst = bitrateResults.reduce((a, b) => b.ratio < a.ratio ? b : a);
    if (worst.ratio < 0.05) {
      issues.push({ type: 'bitrate_drop', severity: 'error', at: worst.at,
        detail: `Severe bitrate collapse to ${Math.round(worst.ratio * 100)}% of average — significant quality drop expected` });
    } else if (worst.ratio < 0.15) {
      issues.push({ type: 'bitrate_drop', severity: 'warning', at: worst.at,
        detail: `Bitrate drops to ${Math.round(worst.ratio * 100)}% of average — possible visible quality degradation` });
    }
  }

  // ── Block artifact detection (optional) ──────────────────────────────────
  if (checkArtifacts) {
    const blockResults = [];
    for (let i = 0; i < 3; i++) {
      const score = await sampleBlockDetect(filePath, pts[i], 15);
      if (score !== null) blockResults.push({ score, at: pts[i] });
      onProgress?.(45 + (i + 1) * 17);
    }

    if (blockResults.length > 0) {
      const worst = blockResults.reduce((a, b) => b.score > a.score ? b : a);
      if (worst.score > 25) {
        issues.push({ type: 'artifacts', severity: 'error', at: worst.at,
          detail: `High blocking artifact level (${worst.score.toFixed(1)}) — pixelation likely visible` });
      } else if (worst.score > 10) {
        issues.push({ type: 'artifacts', severity: 'warning', at: worst.at,
          detail: `Moderate blocking artifacts (${worst.score.toFixed(1)}) — may be visible in detail-heavy scenes` });
      }
    }
  }

  onProgress?.(100);
  return { issues };
}

export function estimateSize(currentSizeMB, currentBitrate, targetBitrate, duration) {
  const targetSizeMB = (targetBitrate * duration) / 8 / 1024;
  const saving = currentSizeMB - targetSizeMB;
  const pct = Math.round((saving / currentSizeMB) * 100);
  return { targetSizeMB: Math.round(targetSizeMB), savingMB: Math.round(saving), savingPct: pct };
}
