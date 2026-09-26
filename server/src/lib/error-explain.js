import db from '../db/index.js';

// Turns a raw job error into something a person can act on: a short headline, a plain-English
// explanation of what went wrong, what to do about it, and — where MediaMan can do the fix
// itself — an action the UI can offer as a button. Applied when jobs are read rather than when
// they fail, so every failure already in the history gets an explanation too, and improving a
// rule here improves old failures as well as new ones.
//
// Rules are tried in order; the first match wins, so specific rules sit above general ones.

const LANGUAGES = {
  eng: 'English', en: 'English', ger: 'German', deu: 'German', de: 'German', fre: 'French',
  fra: 'French', fr: 'French', spa: 'Spanish', es: 'Spanish', ita: 'Italian', it: 'Italian',
  jpn: 'Japanese', ja: 'Japanese', dut: 'Dutch', nld: 'Dutch', por: 'Portuguese', rus: 'Russian',
  chi: 'Chinese', zho: 'Chinese', kor: 'Korean', swe: 'Swedish', nor: 'Norwegian', dan: 'Danish',
  fin: 'Finnish', pol: 'Polish', cze: 'Czech', ces: 'Czech', hun: 'Hungarian', tur: 'Turkish',
  hin: 'Hindi', ara: 'Arabic', heb: 'Hebrew', gre: 'Greek', ell: 'Greek', tha: 'Thai'
};

// FFmpeg names decoders differently from the codecs the library records.
const DECODER_TO_CODEC = { dca: 'dts', dts: 'dts', ac3: 'ac3', eac3: 'eac3', mp2: 'mp2', mp3: 'mp3',
  aac: 'aac', truehd: 'truehd', flac: 'flac', opus: 'opus', vorbis: 'vorbis', pcm_s16le: 'pcm_s16le' };

const AUDIO_DECODERS = Object.keys(DECODER_TO_CODEC).join('|');

function describeTrack(t) {
  const lang = LANGUAGES[(t.language || '').toLowerCase()];
  const codec = (t.codec || '').toUpperCase();
  const ch = t.channels === 6 ? ' 5.1' : t.channels === 8 ? ' 7.1' : t.channels === 2 ? ' stereo' : '';
  return [lang || (t.language && t.language !== 'und' ? t.language : null), codec + ch].filter(Boolean).join(' ') || 'an audio track';
}

// Work out which of the file's audio tracks an FFmpeg decode error is about. The error names
// the stream by its position in the whole file ("aist#0:1" = stream 1) and by decoder
// ("dca"), while the library numbers audio tracks from 0 — match on codec first (exact when
// the file has only one track of that codec), then fall back to position.
function findDamagedAudioTrack(error, mediaId) {
  if (!mediaId) return null;
  let tracks;
  try {
    const row = db.prepare('SELECT audio_tracks FROM media_files WHERE id = ?').get(mediaId);
    tracks = JSON.parse(row?.audio_tracks || '[]');
  } catch { return null; }
  if (!tracks.length) return null;

  const decoder = (error.match(new RegExp(`\\[(?:dec:)?(${AUDIO_DECODERS})\\s@`, 'i')) || [])[1]?.toLowerCase();
  const codec = decoder && DECODER_TO_CODEC[decoder];
  const sameCodec = codec ? tracks.filter(t => (t.codec || '').toLowerCase() === codec) : [];
  if (sameCodec.length === 1) return sameCodec[0];

  const streamNo = parseInt((error.match(/aist#\d+:(\d+)/) || [])[1], 10);
  if (Number.isInteger(streamNo)) {
    // Streams are almost always video first, then audio — so audio track = stream - 1.
    const guess = tracks.find(t => t.index === streamNo - 1);
    if (guess && (!codec || (guess.codec || '').toLowerCase() === codec)) return guess;
  }
  return sameCodec[0] || null;
}

const RULES = [
  {
    // Must precede everything else: a deliberate cancel isn't a failure to explain.
    test: /^Cancelled\b/i,
    explain: () => ({ severity: 'info', title: 'Cancelled', what: 'You cancelled this job. Nothing was changed.', fix: 'Retry it whenever you like.' })
  },
  {
    // Damaged audio in the source, surfaced by post-encode verification (or by any job that
    // decodes audio). Pre-existing: the encode copies audio untouched.
    test: new RegExp(`(\\[(?:dec:)?(${AUDIO_DECODERS}) @|aist#\\d+:\\d+).*(Failed to decode|Invalid data found|Error submitting packet|snr offsets|error while decoding|Header missing|invalid frame|incomplete frame)`, 'i'),
    explain: ({ error, data }) => {
      const t = findDamagedAudioTrack(error, data.mediaId);
      const name = t ? `the ${describeTrack(t)} audio track` : 'one of the audio tracks';
      return {
        severity: 'warning',
        title: `Damaged audio in the original file`,
        what: `${cap(name)} in your original file has a few damaged audio frames. This was already there before MediaMan touched it — the encode copies audio across untouched, so the damage came along with it and the safety check caught it. Your original has not been changed. At most you would hear a brief glitch in that track.`,
        fix: t
          ? `If you don't need ${name}, remove it and then retry the encode. If you do want to keep it, just retry: newer versions of MediaMan only check the video after an encode, so this no longer blocks it.`
          : `Retry the encode — newer versions of MediaMan only check the video after an encode, so this no longer blocks it. Or remove the damaged audio track with the Audio & Subs tools.`,
        action: t ? { kind: 'remove-audio', label: `Remove ${describeTrack(t)} track`, mediaId: data.mediaId, audioIndex: t.index } : null
      };
    }
  },
  {
    test: /non[ -]monotonically increasing dts|non monotonous DTS/i,
    explain: () => ({
      severity: 'warning',
      title: 'Harmless timestamp quirk in the original',
      what: 'One of the audio tracks in your original file has a few timestamps out of order. It plays fine; an older version of the safety check mistook the warning for damage. Your original has not been changed.',
      fix: 'Retry the encode. Once your worker is up to date, this is treated as the harmless warning it is.'
    })
  },
  {
    // The encode itself produced undecodable video — the one case that really is about our output.
    test: /failed verification.*\[(h264|hevc|av1|mpeg2video|vc1|mpeg4) @/i,
    explain: () => ({
      severity: 'error',
      title: 'The new video came out damaged',
      what: 'The re-encoded video failed its safety check, so MediaMan threw it away. Your original has not been changed.',
      fix: 'Retry the encode. If it fails again on the same file, the original video itself may be damaged — run Verify on it, or try encoding on CPU instead of GPU.'
    })
  },
  {
    test: /minimum required Nvidia driver|Driver does not support the required nvenc API version/i,
    explain: () => ({
      severity: 'error',
      title: "The GPU driver is too old for this worker's encoder",
      what: 'The machine that took this job has an NVIDIA driver older than its copy of FFmpeg needs, so it could not use the GPU.',
      fix: 'Update the worker container to the latest image — it carries a second encoder built for older drivers and picks whichever works. Updating the NVIDIA driver on that machine also fixes it.'
    })
  },
  {
    test: /OpenEncodeSessionEx failed|No capable devices found|out of memory|incompatible client key|CUDA_ERROR/i,
    explain: () => ({
      severity: 'error',
      title: 'The graphics card was too busy',
      what: 'The GPU refused to start another encode, usually because it already had as many running as it can handle.',
      fix: 'Retry it. If it keeps happening, lower Max Concurrent Jobs for that worker (about 2 per graphics card is the limit for these cards).'
    })
  },
  {
    test: /Error setting preset|Unable to parse option value .*preset/i,
    explain: () => ({
      severity: 'error',
      title: 'Speed setting not understood by this encoder',
      what: 'The speed setting was meant for the GPU encoder, but this job ran on the CPU (or the other way round) on an older worker that did not translate it.',
      fix: 'Update the worker container, then retry.'
    })
  },
  {
    test: /Subtitle codec .* is not supported|subtitle.*not supported|Could not find tag for codec (mov_text|dvd_subtitle|hdmv_pgs_subtitle)/i,
    explain: () => ({
      severity: 'error',
      title: "The subtitles don't fit the chosen file type",
      what: "This file's subtitles can't be stored in the container you picked (MP4 can't hold picture-based subtitles, for example).",
      fix: 'Encode to MKV, which can hold every subtitle type, then retry.'
    })
  },
  {
    test: /No space left on device|ENOSPC/i,
    explain: () => ({
      severity: 'error',
      title: 'Ran out of disk space',
      what: 'The disk filled up while the new file was being written. Your original has not been changed.',
      fix: 'Free some space on the NAS (and on the worker, if it uses local-copy mode), then retry.'
    })
  },
  {
    test: /EACCES|Permission denied|EPERM|operation not permitted/i,
    explain: () => ({
      severity: 'error',
      title: "MediaMan isn't allowed to change this file",
      what: 'The operating system refused access to the file or its folder.',
      fix: 'Check the share permissions for that folder on the NAS, then retry.'
    })
  },
  {
    test: /Cannot save the encode as/i,
    explain: ({ error }) => ({
      severity: 'error',
      title: 'A file with the new name already exists',
      what: 'Changing the file type would have produced a filename that is already taken in that folder, so MediaMan stopped rather than overwrite it.',
      fix: 'Remove or rename the duplicate in that folder, then retry.'
    })
  },
  {
    test: /Source file not accessible|ENOENT|No such file or directory|Original file disappeared/i,
    explain: ({ data }) => ({
      severity: 'error',
      title: 'The file had moved or been replaced',
      what: 'The file was not where MediaMan expected when the job ran. Usually Sonarr or Radarr upgraded or renamed it, or it was deleted.',
      fix: 'Rescan the library so MediaMan knows the current file, then queue it again if it still needs work. If the file is definitely there, check the worker can reach the NAS share.',
      action: libraryFor(data.mediaId) ? { kind: 'rescan', label: 'Rescan library', libraryId: libraryFor(data.mediaId) } : null
    })
  },
  {
    test: /ETIMEDOUT|EHOSTDOWN|EHOSTUNREACH|ECONNRESET|Stale file handle|ESTALE|EIO|Input\/output error|written to NAS but is empty/i,
    explain: () => ({
      severity: 'error',
      title: 'Lost the connection to the NAS',
      what: 'The network share stopped responding while the file was being read or written. Your original has not been changed.',
      fix: 'Check the NAS is up and reachable, then retry.'
    })
  },
  {
    test: /job stalled more than allowable limit|Processing node stopped|received signal (15|9)|Exiting normally, received signal/i,
    explain: () => ({
      severity: 'warning',
      title: 'The worker stopped part-way through',
      what: 'The machine running this job restarted, was updated, or lost contact with the server before it finished. Your original has not been changed.',
      fix: 'Just retry it.'
    })
  },
  {
    // Recorded before errors kept FFmpeg's first real complaint: all that survived is its
    // generic sign-off, so there is genuinely nothing more specific to say.
    test: /^(Conversion failed!|FFmpeg exited (with code )?\d+)\s*$/i,
    explain: () => ({
      severity: 'error',
      title: 'FFmpeg failed without saying why',
      what: 'FFmpeg stopped with an error, but this job ran on an older version that only saved FFmpeg\'s generic last line, so the real reason was lost. Your original has not been changed.',
      fix: 'Retry it. If it fails again, the new error message will say exactly what went wrong.'
    })
  },
  {
    // Old failures recorded FFmpeg's stream listing instead of a reason — what it prints when
    // it's killed mid-run. Almost always a cancel or restart.
    test: /Side data:|creation_time\s*:|DURATION-\w+\s*:|BPS-\w+\s*:|^\s*Stream #/im,
    explain: () => ({
      severity: 'warning',
      title: 'Stopped without a clear reason',
      what: 'FFmpeg was stopped part-way through — most likely the job was cancelled or its worker restarted. Older versions recorded file details here instead of the reason.',
      fix: 'Retry it.'
    })
  }
];

function libraryFor(mediaId) {
  if (!mediaId) return null;
  try { return db.prepare('SELECT library_id FROM media_files WHERE id = ?').get(mediaId)?.library_id ?? null; }
  catch { return null; }
}

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

export function explainJobError(job) {
  const error = job?.error;
  if (!error) return null;
  const data = typeof job.data === 'string' ? safeParse(job.data) : (job.data || {});
  for (const rule of RULES) {
    if (rule.test.test(error)) {
      try { return rule.explain({ error, data, job }); } catch { break; }
    }
  }
  return {
    severity: 'error',
    title: 'Something went wrong',
    what: "MediaMan doesn't recognise this error yet. Your original has not been changed — every job writes to a temporary file first.",
    fix: 'Retry it once. If it fails the same way, the technical details below say what FFmpeg reported.'
  };
}

function safeParse(s) { try { return JSON.parse(s || '{}'); } catch { return {}; } }
