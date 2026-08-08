import { useEffect, useState, useRef } from 'react';
import {
  Server, Cpu, Activity, Pause, Play, Square, Trash2, Minus, Plus,
  ExternalLink, RefreshCw, CheckCircle2, X, Copy, Check, ChevronDown, ChevronUp, Link2
} from 'lucide-react';
import { workers as workersApi } from '../lib/api.js';
import { timeAgo, cn } from '../lib/utils.js';

const IMAGE_GPU = 'ghcr.io/doubleampersand/mediaman-worker:latest';
const IMAGE_CPU = 'ghcr.io/doubleampersand/mediaman-worker:cpu';
const TEMPLATE_REPO = 'https://github.com/DoubleAmperSand/mediaman';
const INSTALL_URL = 'https://raw.githubusercontent.com/DoubleAmperSand/mediaman/main/mediaflow/deploy/install.sh';

// ── Main page ────────────────────────────────────────────────────────────────

export default function Workers() {
  const [workerList, setWorkerList] = useState([]);
  const [loading, setLoading]       = useState(false);
  const [toast, setToast]           = useState(null);
  const [showGuide, setShowGuide]   = useState(false);
  const [showPairModal, setShowPairModal] = useState(false);
  const intervalRef = useRef(null);

  function showToast(msg, error = false) {
    setToast({ msg, error });
    setTimeout(() => setToast(null), 4000);
  }

  function fetchWorkers() {
    setLoading(true);
    workersApi.list().then(setWorkerList).catch(() => {}).finally(() => setLoading(false));
  }

  useEffect(() => {
    fetchWorkers();
    intervalRef.current = setInterval(fetchWorkers, 10000);
    return () => clearInterval(intervalRef.current);
  }, []);

  async function sendCommand(id, command, value) {
    try {
      await workersApi.command(id, command, value);
      fetchWorkers();
      const labels = { pause: 'Worker paused', resume: 'Worker resumed', stop: 'Worker stopping…' };
      showToast(labels[command] || 'Command sent');
    } catch (e) {
      showToast(e.response?.data?.error || e.message, true);
    }
  }

  async function removeWorker(id) {
    try {
      await workersApi.remove(id);
      setWorkerList(list => list.filter(w => w.id !== id));
    } catch (e) {
      showToast(e.response?.data?.error || e.message, true);
    }
  }

  const online = workerList.filter(w => w.status !== 'offline').length;
  const paused = workerList.filter(w => w.status === 'paused').length;
  const busy   = workerList.filter(w => w.status === 'busy').length;
  const hasWorkers = workerList.length > 0;

  return (
    <div className="p-6 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-text-primary">Worker Nodes</h1>
          <p className="text-text-secondary text-sm mt-0.5">
            {hasWorkers
              ? `${online} online · ${busy} busy · ${paused} paused · ${workerList.length} registered`
              : 'Distribute encoding and processing across your network'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowPairModal(true)}
            className="flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm transition-colors"
          >
            <Link2 size={14} />
            Pair Worker
          </button>
          {hasWorkers && (
            <button
              onClick={() => setShowGuide(v => !v)}
              className="flex items-center gap-1.5 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors"
            >
              {showGuide ? <ChevronUp size={14} /> : <Plus size={14} />}
              Setup Guide
            </button>
          )}
          <button
            onClick={fetchWorkers}
            className="flex items-center gap-2 px-3 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary hover:text-text-primary rounded-lg text-sm transition-colors"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* Worker cards */}
      {hasWorkers && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {workerList.map(worker => (
            <WorkerCard
              key={worker.id}
              worker={worker}
              onCommand={(cmd, val) => sendCommand(worker.id, cmd, val)}
              onRemove={() => removeWorker(worker.id)}
            />
          ))}
        </div>
      )}

      {/* Setup guide — shown always when no workers, or toggled when there are workers */}
      {(!hasWorkers || showGuide) && <SetupGuide />}

      {/* Pair modal */}
      {showPairModal && (
        <PairModal onClose={() => setShowPairModal(false)} onPaired={() => { setShowPairModal(false); fetchWorkers(); }} />
      )}

      {/* Toast */}
      {toast && (
        <div className={cn(
          'fixed bottom-6 left-1/2 -translate-x-1/2 z-50 border text-text-primary text-sm rounded-lg shadow-xl px-4 py-3 flex items-center gap-2.5 max-w-lg',
          toast.error ? 'bg-surface-800 border-red-500/40' : 'bg-surface-800 border-green-500/40'
        )}>
          {toast.error
            ? <X size={15} className="text-red-400 flex-shrink-0" />
            : <CheckCircle2 size={15} className="text-green-400 flex-shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}

// ── Pair modal ────────────────────────────────────────────────────────────────

function PairModal({ onClose, onPaired }) {
  const [codeData, setCodeData]     = useState(null);
  const [loading, setLoading]       = useState(false);
  const [error, setError]           = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const timerRef = useRef(null);

  async function generateCode() {
    setLoading(true);
    setError('');
    try {
      const data = await workersApi.generatePairingCode();
      setCodeData(data);
      const expiry = new Date(data.expiresAt).getTime();
      clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        const left = Math.max(0, Math.round((expiry - Date.now()) / 1000));
        setSecondsLeft(left);
        if (left === 0) clearInterval(timerRef.current);
      }, 1000);
      setSecondsLeft(Math.round((expiry - Date.now()) / 1000));
    } catch (e) {
      setError(e.response?.data?.error || e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    generateCode();
    return () => clearInterval(timerRef.current);
  }, []);

  const expired = codeData && secondsLeft === 0;
  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const countdown = `${mins}:${String(secs).padStart(2, '0')}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-surface-800 border border-border rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <div className="flex items-center gap-2.5">
            <Link2 size={18} className="text-indigo-400" />
            <h2 className="text-text-primary font-semibold text-base">Pair a Worker</h2>
          </div>
          <button onClick={onClose} className="text-text-muted hover:text-text-primary transition-colors">
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-6 space-y-5">
          <p className="text-text-secondary text-sm leading-relaxed">
            Enter this code in the worker's Config UI (port 4000) under <strong className="text-text-primary">Server Pairing</strong>.
            The worker will connect automatically once paired.
          </p>

          {error && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 text-red-400 text-xs">{error}</div>
          )}

          {loading && (
            <div className="flex items-center justify-center py-8">
              <RefreshCw size={22} className="animate-spin text-indigo-400" />
            </div>
          )}

          {codeData && !loading && (
            <div className="space-y-4">
              {/* Big code display */}
              <div className={cn(
                'rounded-xl border p-6 text-center transition-all',
                expired ? 'border-red-500/30 bg-red-500/5' : 'border-indigo-500/30 bg-indigo-500/5'
              )}>
                <div className={cn(
                  'text-5xl font-mono font-bold tracking-[0.25em] mb-3',
                  expired ? 'text-text-muted line-through' : 'text-indigo-300'
                )}>
                  {codeData.code}
                </div>
                {expired ? (
                  <p className="text-red-400 text-xs font-medium">Code expired</p>
                ) : (
                  <p className="text-text-muted text-xs">
                    Expires in <span className={cn('font-mono font-semibold', secondsLeft < 60 ? 'text-amber-400' : 'text-text-secondary')}>{countdown}</span>
                  </p>
                )}
              </div>

              {expired && (
                <button
                  onClick={generateCode}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium transition-colors"
                >
                  <RefreshCw size={14} />
                  Generate New Code
                </button>
              )}
            </div>
          )}

          <div className="bg-surface-700/50 rounded-lg border border-border px-3 py-2.5 text-xs text-text-muted space-y-1">
            <p><strong className="text-text-secondary">Steps:</strong></p>
            <p>1. Open the worker Config UI at <code className="text-indigo-300">http://worker-ip:4000</code></p>
            <p>2. Set the Server URL and click <strong className="text-text-secondary">Save &amp; Apply</strong></p>
            <p>3. Enter the code above under <strong className="text-text-secondary">Server Pairing</strong> and click <strong className="text-text-secondary">Pair</strong></p>
          </div>
        </div>

        <div className="px-6 pb-5">
          <button onClick={onClose} className="w-full px-4 py-2 bg-surface-700 hover:bg-surface-600 text-text-secondary rounded-lg text-sm transition-colors">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Setup guide ───────────────────────────────────────────────────────────────

const PLATFORMS = [
  { id: 'unraid',   label: 'Unraid',         Logo: UnraidLogo   },
  { id: 'synology', label: 'Synology NAS',   Logo: SynologyLogo },
  { id: 'linux',    label: 'Any Linux',      Logo: LinuxLogo    },
  { id: 'compose',  label: 'Docker Compose', Logo: DockerLogo   },
];

function SetupGuide() {
  const [platform, setPlatform] = useState('unraid');

  return (
    <div className="space-y-4">
      {/* Hero banner */}
      <div className="bg-surface-800 border border-border rounded-xl p-6">
        <div className="flex items-center gap-4 mb-4">
          <img src="/icon.svg" alt="MediaMan" className="w-12 h-12 rounded-xl flex-shrink-0" />
          <div>
            <h2 className="text-text-primary font-semibold text-base">Add a Worker Node</h2>
            <p className="text-text-secondary text-sm mt-0.5">
              Workers run on any machine on your LAN and pick up jobs automatically.
              The server's built-in processor handles jobs until a worker connects.
            </p>
          </div>
        </div>


      </div>

      {/* Platform tabs + instructions */}
      <div className="bg-surface-800 border border-border rounded-xl overflow-hidden">
        {/* Tab bar */}
        <div className="flex items-center gap-1 px-4 py-3 border-b border-border overflow-x-auto">
          {PLATFORMS.map(p => (
            <button
              key={p.id}
              onClick={() => setPlatform(p.id)}
              className={cn(
                'flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors',
                platform === p.id ? 'bg-indigo-600 text-white' : 'text-text-secondary hover:text-text-primary hover:bg-surface-700'
              )}
            >
              <span className="w-5 h-5 flex-shrink-0 rounded overflow-hidden">
                <p.Logo />
              </span>
              {p.label}
            </button>
          ))}
        </div>

        {/* Instructions panel */}
        <div className="p-6">
          {platform === 'unraid'   && <UnraidInstructions />}
          {platform === 'synology' && <SynologyInstructions />}
          {platform === 'linux'    && <LinuxInstructions />}
          {platform === 'compose'  && <ComposeInstructions />}
        </div>
      </div>
    </div>
  );
}

// ── Platform instructions ─────────────────────────────────────────────────────

function UnraidInstructions() {
  return (
    <div className="space-y-6">
      <PlatformHeader
        logo={<UnraidLogo />}
        title="Unraid"
        description="Add the worker as a Docker container. GPU/NVENC is fully supported."
      />

      <div className="space-y-5">
        <Step num={1} title="Open Add Container">
          <p className="text-text-muted text-xs">Go to the <strong className="text-text-secondary">Docker</strong> tab and click <strong className="text-text-secondary">Add Container</strong>.</p>
        </Step>

        <Step num={2} title="Fill in the basic settings">
          <div className="bg-surface-700/50 rounded-lg border border-border p-3 space-y-2">
            <SettingRow label="Name" value="mediaman-worker" />
            <SettingRow label="Repository" value="ghcr.io/doubleampersand/mediaman-worker:cpu" note="Use :latest for GPU" />
            <SettingRow label="Network Type" value="Host" note="Required for auto-discovery" />
            <SettingRow label="Extra Parameters" value="--restart=unless-stopped" />
          </div>
        </Step>

        <Step num={3} title="Add paths (volumes)">
          <p className="text-text-muted text-xs mb-2">Click <strong className="text-text-secondary">Add another Path</strong> for each of the three paths below.</p>
          <p className="text-text-muted text-xs font-medium text-text-secondary mb-1.5">1 — Config (stores settings and pairing token, survives updates):</p>
          <div className="bg-surface-700/50 rounded-lg border border-border p-3 space-y-2 mb-3">
            <SettingRow label="Container Path" value="/workspace" />
            <SettingRow label="Host Path" value="/mnt/user/appdata/mediaman-worker" />
            <SettingRow label="Access Mode" value="Read/Write" />
          </div>
          <p className="text-text-muted text-xs font-medium text-text-secondary mb-1.5">2 — Media files (worker reads and writes your media here):</p>
          <div className="bg-surface-700/50 rounded-lg border border-border p-3 space-y-2 mb-3">
            <SettingRow label="Container Path" value="/mnt/Media" />
            <SettingRow label="Host Path" value="/mnt/user/Media" note="your Unraid Media share" />
            <SettingRow label="Access Mode" value="Read/Write" />
          </div>
          <p className="text-text-muted text-xs font-medium text-text-secondary mb-1.5">3 — Temp / scratch space (encode work files go here, use a fast disk):</p>
          <div className="bg-surface-700/50 rounded-lg border border-border p-3 space-y-2">
            <SettingRow label="Container Path" value="/mnt/Temp" />
            <SettingRow label="Host Path" value="/mnt/cache/Temp" note="cache drive recommended for speed" />
            <SettingRow label="Access Mode" value="Read/Write" />
          </div>
        </Step>

        <Step num={4} title="Add environment variables">
          <p className="text-text-muted text-xs mb-2">Click <strong className="text-text-secondary">Add another Variable</strong> for each. These survive container updates and act as defaults even if the config volume is wiped.</p>
          <div className="bg-surface-700/50 rounded-lg border border-border p-3 space-y-2">
            <SettingRow label="WORKER_NAME" value="unraid-worker" note="Any name to identify this machine" />
            <SettingRow label="SERVER_URL" value="http://192.168.1.x:9050" note="Your MediaMan server address — required for pairing" />
            <SettingRow label="REDIS_URL" value="redis://192.168.1.x:6379" note="Your Redis address" />
            <SettingRow label="WORKER_TEMP_DIR" value="/mnt/Temp" note="Must match the container path above" />
            <SettingRow label="SERVER_MEDIA_PATH" value="/Media" note="Prefix as stored in the server's library paths — NOT the Unraid host path" />
            <SettingRow label="WORKER_MEDIA_PATH" value="/mnt/Media" note="How the same files are mounted on this worker" />
            <SettingRow label="HAS_GPU" value="false" note="Set to true if this machine has an NVIDIA GPU" />
            <SettingRow label="MAX_CONCURRENT" value="2" note="Increase for faster machines" />
          </div>
          <Note>
            <strong>SERVER_MEDIA_PATH</strong> must match the prefix the <em>server</em> stores in its
            database, which is the container path the server mounts media at — check
            Libraries in the server UI. If your libraries read <code className="text-indigo-300">/Media/Movies</code>,
            the prefix is <code className="text-indigo-300">/Media</code>. Using the Unraid host path
            (<code className="text-indigo-300">/mnt/user/Media</code>) here silently disables translation
            and every job fails with "Source file not accessible".
          </Note>
        </Step>

        <Step num={5} title="Enable GPU acceleration (optional)">
          <p className="text-text-muted text-xs mb-2">Requires the <strong className="text-text-secondary">Nvidia-Driver</strong> plugin from Community Apps. Change the repository to <strong className="text-text-secondary">:latest</strong>, set <strong className="text-text-secondary">HAS_GPU = true</strong>, and set Extra Parameters to:</p>
          <CodeBlock code="--restart=unless-stopped --runtime=nvidia" />
          <p className="text-text-muted text-xs mt-2">If you get a "unknown runtime" error, open the Unraid terminal and run:</p>
          <CodeBlock code={`cat > /etc/docker/daemon.json << 'EOF'\n{\n    "runtimes": {\n        "nvidia": {\n            "path": "/usr/bin/nvidia-container-runtime",\n            "runtimeArgs": []\n        }\n    }\n}\nEOF`} />
          <p className="text-text-muted text-xs mt-2">Then go to <strong className="text-text-secondary">Settings → Docker</strong>, toggle Docker off and back on, and try again.</p>
        </Step>

        <Step num={6} title="Apply and pair">
          <p className="text-text-muted text-xs mb-2">Click <strong className="text-text-secondary">Apply</strong>. Once the container starts, open the worker's Config UI:</p>
          <CodeBlock code="http://unraid-ip:4000" />
          <p className="text-text-muted text-xs mt-2 mb-2">Then click <strong className="text-text-secondary">Pair Worker</strong> on this page to get a 6-digit code and enter it in the Config UI under <strong className="text-text-secondary">Server Pairing</strong>. The worker will appear here within 30 seconds of pairing.</p>
          <Note>
            Once paired, the worker token is stored in <code className="text-indigo-300">/mnt/user/appdata/mediaman-worker/worker-config.json</code> on your Unraid server. It survives <strong>Check for Updates → Apply Update</strong> as long as the <code className="text-indigo-300">/workspace</code> path is mapped correctly above.
          </Note>
        </Step>
      </div>
    </div>
  );
}

function SynologyInstructions() {
  const compose = `services:
  mediaman-worker:
    image: ${IMAGE_CPU}
    container_name: mediaman-worker
    restart: unless-stopped
    ports:
      - "4000:4000"
    volumes:
      - ./config:/workspace
    environment:
      WORKER_NAME: synology-worker
      SERVER_URL:  ""          # Leave blank for auto-discovery
      REDIS_URL:   ""          # Leave blank for auto-discovery
      HAS_GPU:     "false"
      MAX_CONCURRENT: "2"`;

  return (
    <div className="space-y-6">
      <PlatformHeader
        logo={<SynologyLogo />}
        title="Synology Container Manager"
        description="Uses the CPU image — lightweight, works on any Synology NAS model. Hardware encoding is not available on NAS hardware."
      />

      <div className="space-y-5">
        <Step num={1} title="Open Container Manager">
          <p className="text-text-muted text-xs">In DSM, open <strong className="text-text-secondary">Container Manager</strong> from the main menu. If it's not installed, get it from Package Center.</p>
        </Step>

        <Step num={2} title="Create a new project">
          <p className="text-text-muted text-xs mb-2">Go to <strong className="text-text-secondary">Project → Create</strong>. Give it a name like <strong className="text-text-secondary">mediaman-worker</strong> and choose a path on your NAS.</p>
        </Step>

        <Step num={3} title="Paste the compose configuration">
          <p className="text-text-muted text-xs mb-2">Paste this into the compose editor:</p>
          <CodeBlock code={compose} lang="yaml" />
        </Step>

        <Step num={4} title="Build and start">
          <p className="text-text-muted text-xs mb-2">Click <strong className="text-text-secondary">Next → Done</strong>. Container Manager will pull the image and start the worker.</p>
        </Step>

        <Step num={5} title="Verify">
          <p className="text-text-muted text-xs mb-2">Open the worker config UI to confirm it connected:</p>
          <CodeBlock code="http://synology-ip:4000" />
        </Step>
      </div>

      <Note>
        The worker auto-discovers the MediaMan server via multicast. If it doesn't connect within 60 seconds, open the config UI and enter the Server URL and Redis URL manually.
      </Note>
    </div>
  );
}

function LinuxInstructions() {
  const onelinerCpu = `curl -fsSL ${INSTALL_URL} | sh`;
  const onelinerGpu = `HAS_GPU=true curl -fsSL ${INSTALL_URL} | sh`;
  const manualCpu = `docker run -d \\
  --name mediaman-worker \\
  --restart unless-stopped \\
  -p 4000:4000 \\
  -v mediaman-worker-config:/workspace \\
  -e WORKER_NAME=my-worker \\
  ${IMAGE_CPU}`;
  const manualGpu = `docker run -d \\
  --name mediaman-worker \\
  --restart unless-stopped \\
  -p 4000:4000 --gpus all \\
  -v mediaman-worker-config:/workspace \\
  -e WORKER_NAME=my-worker \\
  -e HAS_GPU=true \\
  ${IMAGE_GPU}`;

  return (
    <div className="space-y-6">
      <PlatformHeader
        logo={<LinuxLogo />}
        title="Any Linux Machine"
        description="Runs on any machine with Docker installed — desktop PCs, laptops, dedicated servers, VMs. GPU encoding supported with NVIDIA."
      />

      <div className="space-y-5">
        <Step num={1} title="Install Docker (if needed)">
          <CodeBlock code="curl -fsSL https://get.docker.com | sh" />
        </Step>

        <Step num={2} title="Run the one-liner installer">
          <p className="text-text-muted text-xs mb-2">CPU only:</p>
          <CodeBlock code={onelinerCpu} />
          <p className="text-text-muted text-xs mt-3 mb-2">With NVIDIA GPU:</p>
          <CodeBlock code={onelinerGpu} />
          <p className="text-text-muted text-xs mt-2">The script pulls the image, starts the container, and prints the config UI URL.</p>
        </Step>

        <Step num={3} title="Verify">
          <p className="text-text-muted text-xs mb-2">Check the worker is running:</p>
          <CodeBlock code="docker logs -f mediaman-worker" />
          <p className="text-text-muted text-xs mt-2 mb-1">Or open the config UI:</p>
          <CodeBlock code="http://machine-ip:4000" />
        </Step>
      </div>

      <Divider label="Manual docker run commands" />

      <div className="space-y-3">
        <p className="text-text-muted text-xs font-medium">CPU:</p>
        <CodeBlock code={manualCpu} />
        <p className="text-text-muted text-xs font-medium mt-2">GPU (requires NVIDIA Container Toolkit):</p>
        <CodeBlock code={manualGpu} />
      </div>

      <Note>
        For GPU support, install the NVIDIA Container Toolkit first:{' '}
        <code className="text-indigo-300 text-xs">apt install nvidia-container-toolkit</code> then restart Docker.
      </Note>
    </div>
  );
}

function ComposeInstructions() {
  const compose = `services:

  # CPU worker — works on any machine
  mediaman-worker:
    image: ${IMAGE_CPU}
    container_name: mediaman-worker
    restart: unless-stopped
    ports:
      - "4000:4000"
    volumes:
      - worker-config:/workspace
    environment:
      WORKER_NAME:    \${WORKER_NAME:-my-worker}
      SERVER_URL:     \${SERVER_URL:-}
      REDIS_URL:      \${REDIS_URL:-}
      HAS_GPU:        "false"
      MAX_CONCURRENT: \${MAX_CONCURRENT:-2}

  # GPU worker (run with: docker compose --profile gpu up -d)
  mediaman-worker-gpu:
    image: ${IMAGE_GPU}
    container_name: mediaman-worker-gpu
    profiles: [gpu]
    restart: unless-stopped
    ports:
      - "4000:4000"
    volumes:
      - worker-config:/workspace
    environment:
      WORKER_NAME:    \${WORKER_NAME:-my-worker}
      SERVER_URL:     \${SERVER_URL:-}
      REDIS_URL:      \${REDIS_URL:-}
      HAS_GPU:        "true"
      MAX_CONCURRENT: \${MAX_CONCURRENT:-2}
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu]

volumes:
  worker-config:`;

  const envFile = `WORKER_NAME=living-room-pc
MAX_CONCURRENT=4
# SERVER_URL=http://192.168.1.116:3001   # uncomment if auto-discovery fails
# REDIS_URL=redis://192.168.1.116:6379`;

  return (
    <div className="space-y-6">
      <PlatformHeader
        logo={<DockerLogo />}
        title="Docker Compose"
        description="Recommended for production deployments. Supports both CPU and GPU profiles from a single file."
      />

      <div className="space-y-5">
        <Step num={1} title="Save the compose file">
          <p className="text-text-muted text-xs mb-2">Save this as <strong className="text-text-secondary">docker-compose.yml</strong> on the target machine:</p>
          <CodeBlock code={compose} lang="yaml" />
        </Step>

        <Step num={2} title="Create a .env file (optional)">
          <p className="text-text-muted text-xs mb-2">Customise the worker without editing the compose file:</p>
          <CodeBlock code={envFile} lang="env" />
        </Step>

        <Step num={3} title="Start the worker">
          <p className="text-text-muted text-xs mb-2">CPU:</p>
          <CodeBlock code="docker compose up -d" />
          <p className="text-text-muted text-xs mt-3 mb-2">GPU (NVIDIA):</p>
          <CodeBlock code="docker compose --profile gpu up -d" />
        </Step>

        <Step num={4} title="Manage">
          <div className="space-y-1.5">
            <CodeBlock code="docker compose logs -f          # stream logs" />
            <CodeBlock code="docker compose pull && docker compose up -d   # update image" />
            <CodeBlock code="docker compose down             # stop" />
          </div>
        </Step>
      </div>

      <Note>
        The <code className="text-indigo-300 text-xs">worker-config</code> named volume persists settings between updates.
        When you run <code className="text-indigo-300 text-xs">docker compose pull</code>, the worker reconnects automatically after restart.
      </Note>
    </div>
  );
}

// ── Shared UI sub-components ─────────────────────────────────────────────────

function PlatformHeader({ logo, title, description }) {
  return (
    <div className="flex items-start gap-3 pb-4 border-b border-border">
      <div className="w-10 h-10 rounded-xl overflow-hidden flex-shrink-0">{logo}</div>
      <div>
        <h3 className="text-text-primary font-semibold text-sm">{title}</h3>
        <p className="text-text-muted text-xs mt-0.5 leading-relaxed">{description}</p>
      </div>
    </div>
  );
}

function Step({ num, title, children }) {
  return (
    <div className="flex gap-3">
      <div className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
        {num}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-text-primary text-sm font-medium mb-2">{title}</p>
        {children}
      </div>
    </div>
  );
}

function CodeBlock({ code }) {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="relative group">
      <pre className="bg-black/50 border border-border/60 rounded-lg px-4 py-3 text-xs font-mono text-indigo-200 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
        {code}
      </pre>
      <button
        onClick={copy}
        className="absolute top-2 right-2 p-1.5 rounded bg-surface-700/80 hover:bg-surface-600 text-text-muted hover:text-text-primary opacity-0 group-hover:opacity-100 transition-all"
        title="Copy"
      >
        {copied ? <Check size={11} className="text-green-400" /> : <Copy size={11} />}
      </button>
    </div>
  );
}

function SettingRow({ label, value, note }) {
  return (
    <div className="flex items-start gap-2 text-xs">
      <code className="text-indigo-300 font-mono flex-shrink-0 w-36">{label}</code>
      <code className="text-text-secondary font-mono flex-shrink-0">{value}</code>
      {note && <span className="text-text-muted">— {note}</span>}
    </div>
  );
}

function Divider({ label }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 h-px bg-border" />
      <span className="text-text-muted text-xs">{label}</span>
      <div className="flex-1 h-px bg-border" />
    </div>
  );
}

function Note({ children }) {
  return (
    <div className="flex items-start gap-2 bg-indigo-500/10 border border-indigo-500/20 rounded-lg px-3 py-2.5 text-xs text-indigo-200">
      <span className="flex-shrink-0 mt-0.5">ℹ</span>
      <span>{children}</span>
    </div>
  );
}

// ── Platform logos ────────────────────────────────────────────────────────────

function UnraidLogo() {
  return (
    <svg viewBox="0 0 24 24" className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
      <rect width="24" height="24" fill="#0D0D0D"/>
      <path fill="#FF6600" d="M11.406 8.528h1.17v6.926h-1.17zM1.17 15.454H0V8.528h1.17zm4.534.828h1.17v2.645h-1.17zm-2.86-2.969h1.169v4.282h-1.17zm5.703 0h1.17v4.282h-1.17zM22.83 8.528H24v6.926h-1.17zm-4.534-.81h-1.17V5.073h1.17zm2.86 2.95h-1.169V6.406h1.17zm-5.72 0h-1.17V6.406h1.17z"/>
    </svg>
  );
}

function SynologyLogo() {
  return (
    <svg viewBox="0 0 24 24" className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
      <rect width="24" height="24" fill="#1C3D6E"/>
      <path fill="white" d="M13.44 8.927l-.889.37.056.117a.623.623 0 0 1 .212-.054c.05 0 .093.017.126.046.033.028.058.081.072.16.015.08.022.29.022.634v2.736c0 .189-.013.316-.042.381a.295.295 0 0 1-.118.142c-.053.031-.147.045-.286.045v.12h1.481v-.12c-.154 0-.261-.017-.32-.048a.29.29 0 0 1-.126-.142c-.026-.06-.04-.187-.04-.378V8.927zm-11.722.34c-.33 0-.608.05-.84.147-.233.1-.411.246-.534.436a1.083 1.083 0 0 0-.185.612c0 .338.131.627.393.864.184.167.507.309.968.422.358.091.587.153.688.191a.7.7 0 0 1 .31.183c.058.07.088.158.088.259 0 .155-.07.291-.21.41-.142.116-.35.176-.628.176-.262 0-.47-.066-.625-.197-.154-.132-.255-.339-.307-.619L0 12.23c.056.48.228.845.517 1.096.289.252.704.378 1.244.378.371 0 .68-.054.93-.156a1.263 1.263 0 0 0 .781-1.169 1.29 1.29 0 0 0-.171-.684 1.203 1.203 0 0 0-.472-.437c-.2-.107-.508-.21-.927-.31-.418-.098-.683-.193-.79-.286a.326.326 0 0 1 .009-.524c.14-.105.336-.156.586-.156.24 0 .422.049.542.145.122.097.199.256.237.471l.864-.028c-.013-.395-.154-.71-.425-.949-.271-.235-.674-.353-1.208-.353zm21.808.33a.475.475 0 1 0-.002.95.475.475 0 0 0 .002-.95zm0 .072a.4.4 0 0 1 .401.403c0 .116-.05.22-.128.294l-.086-.135a.396.396 0 0 0-.065-.078.212.212 0 0 0-.048-.03.2.2 0 0 0 .127-.057.144.144 0 0 0 .043-.109.178.178 0 0 0-.025-.091.125.125 0 0 0-.067-.055.309.309 0 0 0-.123-.02h-.266v.606h.08v-.268h.091c.02 0 .036.001.045.003.013.004.025.007.036.014.013.01.024.023.04.043.015.019.035.049.059.083l.08.125h.043a.396.396 0 0 1-.237.08.405.405 0 0 1-.404-.405c0-.224.18-.403.404-.403zm-.157.191h.191c.044 0 .077.01.097.027a.089.089 0 0 1 .03.07.09.09 0 0 1-.016.055.076.076 0 0 1-.047.035.196.196 0 0 1-.085.013h-.17zm-15.037.6c-.41 0-.752.17-1.023.514v-.455h-.754v3.105h.814v-1.401c0-.348.022-.583.063-.713a.583.583 0 0 1 .234-.306.666.666 0 0 1 .385-.118c.11 0 .208.028.287.082.08.054.135.13.17.229.037.099.054.314.054.646v1.581h.816V11.7a2.54 2.54 0 0 0-.046-.55.925.925 0 0 0-.16-.343.83.83 0 0 0-.341-.25 1.285 1.285 0 0 0-.499-.097zm2.65 0a1.7 1.7 0 0 0-.826.2 1.39 1.39 0 0 0-.571.586 1.684 1.684 0 0 0-.202.793c0 .356.068.657.202.904.134.25.33.438.588.566.259.129.53.194.814.194.46 0 .841-.156 1.144-.463.303-.31.455-.698.455-1.167 0-.465-.15-.85-.451-1.156-.3-.305-.683-.457-1.154-.457zm7.315.05c-.351 0-.64.108-.865.323a1.02 1.02 0 0 0-.336.77c0 .194.05.371.147.534.1.162.24.285.423.379-.223.187-.366.335-.429.44a.55.55 0 0 0-.092.271c0 .068.024.13.071.184.046.056.127.116.24.187a9.626 9.626 0 0 0-.329.355c-.113.145-.19.253-.226.336a.41.41 0 0 0-.034.157c0 .12.081.232.246.343.291.19.649.284 1.071.284.55 0 .996-.16 1.337-.477.232-.216.35-.45.35-.694a.613.613 0 0 0-.183-.45.838.838 0 0 0-.49-.227 8.478 8.478 0 0 0-.878-.053 4.257 4.257 0 0 1-.46-.027c-.105-.015-.177-.04-.212-.075-.038-.037-.056-.072-.056-.112a.37.37 0 0 1 .05-.159.868.868 0 0 1 .186-.221c.156.049.309.07.459.07.36 0 .648-.1.864-.301a.956.956 0 0 0 .323-.722c0-.247-.062-.45-.187-.61h.394c.097 0 .15-.002.167-.01a.056.056 0 0 0 .035-.025.289.289 0 0 0 .018-.12.214.214 0 0 0-.02-.105.083.083 0 0 0-.033-.028.83.83 0 0 0-.166-.008h-.639a1.307 1.307 0 0 0-.746-.21zm-2.752 0c-.252 0-.49.065-.714.194a1.437 1.437 0 0 0-.546.61 1.816 1.816 0 0 0-.205.825c0 .381.114.724.34 1.03a1.29 1.29 0 0 0 1.09.543c.28 0 .532-.07.76-.211.23-.14.409-.35.54-.627.13-.276.194-.55.194-.821 0-.385-.118-.725-.354-1.022a1.344 1.344 0 0 0-1.105-.522zm-12.182.009l1.174 3.113a1.193 1.193 0 0 1-.21.431c-.09.112-.23.167-.419.167-.102 0-.218-.013-.344-.04l.067.645c.152.033.307.052.464.052.155 0 .294-.019.418-.052a1.04 1.04 0 0 0 .31-.138.862.862 0 0 0 .224-.234 2.2 2.2 0 0 0 .205-.414l.199-.545 1.085-2.985h-.844l-.722 2.204-.74-2.204zm16.631.078v.122a.84.84 0 0 1 .245.091c.035.029.08.08.136.157.072.102.125.186.158.255l1.088 2.275-.213.526c-.079.194-.158.326-.236.393-.08.068-.15.104-.217.104a.878.878 0 0 1-.167-.05.924.924 0 0 0-.3-.07c-.105 0-.19.025-.25.084a.286.286 0 0 0-.092.22c0 .098.042.183.126.257a.457.457 0 0 0 .322.112c.18 0 .366-.072.56-.223.193-.15.35-.37.469-.664l1.226-3.014a1.6 1.6 0 0 1 .113-.254.55.55 0 0 1 .145-.146.473.473 0 0 1 .188-.053v-.122h-.978v.122c.093 0 .16.008.197.023a.172.172 0 0 1 .083.057.146.146 0 0 1 .023.087c0 .091-.019.18-.056.271l-.675 1.671-.737-1.53c-.074-.15-.11-.268-.11-.356a.21.21 0 0 1 .074-.16.346.346 0 0 1 .224-.063h.068v-.122zm-1.753.08c.175 0 .316.074.43.217.15.196.224.466.224.815 0 .265-.053.46-.16.584a.516.516 0 0 1-.41.188.528.528 0 0 1-.43-.216c-.149-.19-.223-.458-.223-.802 0-.268.054-.461.163-.59a.515.515 0 0 1 .406-.197zm-2.798.054c.242 0 .44.102.598.312.23.308.346.727.346 1.263 0 .429-.07.73-.209.905a.646.646 0 0 1-.528.264c-.286 0-.516-.161-.691-.477-.174-.32-.263-.695-.263-1.135 0-.272.037-.493.11-.669a.731.731 0 0 1 .285-.361.667.667 0 0 1 .352-.102zm-4.463.395c.216 0 .396.084.543.247.144.162.216.397.216.703 0 .311-.072.55-.216.712a.695.695 0 0 1-.543.248.695.695 0 0 1-.542-.248c-.147-.161-.22-.398-.22-.708 0-.308.073-.545.22-.707a.704.704 0 0 1 .542-.247zm6.66 2.498c.265.036.647.065 1.142.08.34.007.566.034.68.083.113.048.17.13.17.241 0 .157-.094.304-.282.442-.19.138-.48.208-.874.208-.414 0-.732-.07-.951-.204-.128-.078-.19-.168-.19-.277 0-.078.024-.169.076-.26a1.51 1.51 0 0 1 .228-.313z"/>
    </svg>
  );
}

function LinuxLogo() {
  return (
    <svg viewBox="0 0 1195 1195" className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
      <rect width="1195" height="1195" fill="#F5F0FF"/>
      <path fill="#1A1A1A" d="M537.19 308q-6.286.571-8.857 6t-4.857 5.429q-2.857.571-2.857-2.857 0-6.857 10.857-8.571h5.714zm49.714 8q-2.286.571-6.57-3.714t-10-2.571q13.713-6.286 18.285 1.143 1.714 3.429-1.714 5.143zm-200.57 244q-2.287-.571-3.43 1.714t-2.57 7.143-3.144 7.714-5.714 7.429q-4 5.714-.57 6.857 2.285.571 7.142-4t7.143-10.286q.571-1.714 1.143-4t1.143-3.429.857-2.571.286-2.286v-1.714l-.57-1.429-1.715-1.143zm488.57 205.143q0-10.286-31.429-24 2.286-8.571 4.286-15.714t2.857-14.857 1.714-12.286.286-12.857-.57-11.143-2-12.571-2.287-11.714-2.857-14.286-3.143-15.143q-5.714-27.429-26.857-58.857t-41.143-42.857q13.714 11.429 32.571 47.429 49.714 92.571 30.857 158.857-6.286 22.857-28.57 24-17.715 2.286-22-10.571t-4.572-47.714-6.57-61.143q-5.144-22.286-11.144-39.429t-11.143-26-8.857-14-7.429-8.571-4.286-4q-8-35.429-17.714-58.857t-16.857-32-13.429-18.857-8.57-22.857q-2.287-12 3.428-30.571t2.571-28.286-25.429-14.286q-8.57-1.714-25.429-10.286t-20.286-9.143q-4.57-.571-6.286-14.857t4.571-29.143 20.571-15.429q21.143-1.714 29.143 17.143t2.286 33.143q-6.286 10.857-1.143 15.143t17.143.286q7.43-2.286 7.43-20.571v-21.143q-2.858-17.143-7.715-28.571t-12-17.429-13.429-8.571-15.429-4.286q-61.143 4.571-50.857 76.571 0 8.571-.57 8.571-5.144-5.143-16.858-6t-18.857.286-8.857-2.857q.571-32.571-9.143-51.429t-25.714-19.429q-15.429-.571-23.714 15.714t-9.429 34q-.57 8.571 2 21.143t7.43 21.429 8.856 7.714q5.714-1.714 9.143-8 2.286-5.143-4-4.571-4 0-8.857-8.286t-5.429-19.143q-.57-12.571 5.143-21.143t19.43-8q9.713 0 15.428 12t5.43 22.286-.858 12.571q-12.57 8.571-17.714 16.571-4.57 6.857-15.714 13.429t-11.714 7.143q-7.429 8-8.857 15.429t4.286 10.286q8 4.571 14.286 11.143t9.143 10.857 10.571 7.429 20.286 3.714q26.857 1.143 58.286-8.571 1.143-.571 13.143-4t19.714-6 16.857-7.429 12-10q5.143-8 11.43-4.571 2.856 1.714 3.713 4.857t-1.714 6.857-9.429 5.429q-11.429 3.429-32.286 12.286t-26 11.143q-25.143 10.857-40 13.143-14.286 2.857-45.143-1.143-5.714-1.143-5.143 1.143t9.714 10.857q14.286 13.143 38.286 12.571 9.714-.571 20.571-4t20.571-8 19.143-10 17.143-9.714 14-6.857 10-1.429 4.857 6.286q0 1.143-.57 2.571t-2.287 2.857-3.429 2.571-4.857 2.857-5.143 2.571-5.714 2.857-5.429 2.571q-16 8-38.57 25.143t-38 24.571-28 .571q-12-6.286-36-41.714-12.572-17.714-14.287-12.571-.57 1.714-.57 5.714 0 14.286-8.572 32.286t-16.857 31.714-12 33.143 6.571 36q-13.143 3.429-35.714 51.429t-27.143 80.571q-1.143 10.286-.857 39.429t-3.143 33.714q-4.57 13.714-16.57 1.714-18.287-17.714-20.572-53.714-1.143-16 2.286-32 2.286-10.857-.57-10.286L341.763 668q-20.57 37.143 5.714 94.857 2.857 6.857 14.286 16t13.714 11.429q11.43 13.143 59.43 51.714t53.142 43.714q9.143 8.571 10 21.714t-8 24.571-26 13.143q4.571 8.571 16.571 25.429t16 30.857 4 40.286q26.286-13.714 4-52.571-2.286-4.571-6-9.143t-5.429-6.857-1.143-3.429q1.714-2.857 7.43-5.429t11.428 1.429q26.286 29.714 94.857 20.571 76-8.571 101.143-49.714 13.143-21.714 19.43-17.143 6.856 3.429 5.713 29.714-.57 14.286-13.143 52.571-5.143 13.143-3.429 21.429t13.714 8.857q1.714-10.857 8.286-44t7.714-51.429q1.143-12-3.714-42t-4.286-55.429 13.143-40.286q8.571-10.286 29.143-10.286.571-21.143 19.714-30.286t41.43-6 34.285 12.857zM516.047 292.572q1.714-9.714-1.429-17.143t-6.57-8.571q-5.144-1.143-5.144 4 1.143 2.857 2.857 3.429 5.714 0 4 8.571-1.714 11.429 4.571 11.429 1.714 0 1.714-1.714zm239.43 112.571q-1.144-4.571-3.715-6.571t-7.429-2.857-8.286-3.143q-2.857-1.714-5.429-4.571t-4-4.571-3.143-3.714-2.286-2.286-2.286.857q-8 9.143 4 24.857t22.286 18q5.143.571 8.286-4.571t2-11.429zM653.761 283.429q0-6.286-2.857-11.143t-6.286-7.143-5.143-1.714q-8 .571-4 4l2.286 1.143q8 2.286 10.286 17.714 0 1.714 4.571-1.143zm30.857-133.143q0-1.143-1.429-2.857t-5.143-4-5.429-3.429q-8.57-8.571-13.714-8.571-5.143.571-6.57 4.286t-.572 7.429-.286 7.143q-.57 2.286-3.429 6t-3.429 5.143 1.714 4.857q2.286 1.714 4.571 0t6.286-5.143 8.571-5.143q.571-.571 5.143-.571t8.571-1.143 5.143-4zm322.857 766.286q11.43 6.857 17.714 14t6.857 13.714-1.429 12.857-8.857 12.571-13.429 11.143-17.143 10.571-18 9.429-18.286 8.857-15.429 7.429q-21.714 10.857-48.857 32t-43.143 36.571q-9.714 9.143-38.857 11.143t-50.857-8.286q-10.286-5.143-16.857-13.429t-9.429-14.571-12.57-11.143-26.858-5.429q-25.143-.571-74.286-.571-10.857 0-32.57.857t-33.144 1.429q-25.143.571-45.429 8.571t-30.57 17.143-24.858 16.286-30.57 6.571q-16.572-.571-63.43-17.714T273.76 1052q-10.857-2.286-29.143-5.429t-28.57-5.143-22.572-5.429-19.143-8.286-9.714-11.143q-5.714-13.143 4-38t10.286-31.143q.571-9.143-2.286-22.857t-5.714-24.286-2.57-20.857 6-15.429q8-6.857 32.57-8t34.286-6.857q17.143-10.286 24-20t6.857-29.143q12 41.714-18.286 60.571-18.286 11.429-47.429 8.571-19.429-1.714-24.57 5.714-7.43 8.571 2.856 32.571 1.143 3.429 4.571 10.286t4.857 10.286 2.571 9.714.571 12.571q0 8.571-9.714 28t-8 27.429q1.714 9.714 21.143 14.857 11.43 3.429 48.286 10.571t56.857 11.714q13.714 3.429 42.286 12.571t47.143 13.143 31.714 2.286q24.571-3.429 36.857-16t13.143-27.429-4.286-33.429-10.857-29.714-11.429-20.857q-69.143-108.571-96.57-138.286-38.858-42.286-64.572-22.857-6.286 5.143-8.57-8.571-1.715-9.143-1.144-21.714.571-16.571 5.714-29.714t13.714-26.857 12.571-24q4.571-12 15.143-41.143t16.857-44.571 17.143-34.857 22.286-30.857q62.857-81.714 70.857-111.429-6.857-64-9.143-177.143-1.143-51.429 13.714-86.571t60.571-59.714q22.286-12 59.43-12 30.285-.571 60.57 7.714t50.857 23.714q32.571 24 52.286 69.429t16.857 84.286q-2.857 54.286 17.143 122.286 19.43 64.571 76 124.571 31.43 33.714 56.857 93.143t34 109.143q4.571 28 2.857 48.286t-6.857 31.714-11.429 12.571q-5.714 1.143-13.429 10.857t-15.429 20.286-23.143 19.143-34.857 8q-10.286-.571-18-2.857t-12.857-7.714-7.714-8.857-6.57-11.714-5.144-11.143q-12.57-21.143-23.429-17.143t-16 28 4 55.429q11.43 40 .571 111.429-5.714 37.143 10.286 57.429t41.714 18.857 48.571-20.286q33.714-28 51.143-38t59.143-24.286q30.286-10.286 44-20.857t10.571-19.714-14.286-16.286-29.429-13.429q-18.857-6.286-28.286-27.429t-8.57-41.429 8.856-27.143q.571 17.714 4.571 32.286t8.286 23.143 11.714 16.286 12 10.857 12.286 7.429 9.43 5.429z"/>
    </svg>
  );
}

function DockerLogo() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" className="w-full h-full">
      <rect width="128" height="128" fill="#ffffff"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#3A4D54" d="M73.8 50.8h11.3v11.5h5.7c2.6 0 5.3-.5 7.8-1.3 1.2-.4 2.6-1 3.8-1.7-1.6-2.1-2.4-4.7-2.6-7.3-.3-3.5.4-8.1 2.8-10.8l1.2-1.4 1.4 1.1c3.6 2.9 6.5 6.8 7.1 11.4 4.3-1.3 9.3-1 13.1 1.2l1.5.9-.8 1.6c-3.2 6.2-9.9 8.2-16.4 7.8-9.8 24.3-31 35.8-56.8 35.8-13.3 0-25.5-5-32.5-16.8l-.1-.2-1-2.1c-2.4-5.2-3.1-10.9-2.6-16.6l.2-1.7h9.6V50.8h11.3V39.6h22.5V28.3h13.5v22.5z"/>
      <path fill="#00AADA" d="M110.4 55.1c.8-5.9-3.6-10.5-6.4-12.7-3.1 3.6-3.6 13.2 1.3 17.2-2.8 2.4-8.5 4.7-14.5 4.7H18.6c-.6 6.2.5 11.9 3 16.8l.8 1.5c.5.9 1.1 1.7 1.7 2.6 3 .2 5.7.3 8.2.2 4.9-.1 8.9-.7 12-1.7.5-.2.9.1 1.1.5.2.5-.1.9-.5 1.1-.4.1-.8.3-1.3.4-2.4.7-5 1.1-8.3 1.3h-.6c-1.3.1-2.7.1-4.2.1-1.6 0-3.1 0-4.9-.1 6 6.8 15.4 10.8 27.2 10.8 25 0 46.2-11.1 55.5-35.9 6.7.7 13.1-1 16-6.7-4.5-2.7-10.5-1.8-13.9-.1z"/>
      <path fill="#28B8EB" d="M110.4 55.1c.8-5.9-3.6-10.5-6.4-12.7-3.1 3.6-3.6 13.2 1.3 17.2-2.8 2.4-8.5 4.7-14.5 4.7h-68c-.3 9.5 3.2 16.7 9.5 21 4.9-.1 8.9-.7 12-1.7.5-.2.9.1 1.1.5.2.5-.1.9-.5 1.1-.4.1-.8.3-1.3.4-2.4.7-5.2 1.2-8.5 1.4l-.1-.1c8.5 4.4 20.8 4.3 35-1.1 15.8-6.1 30.6-17.7 40.9-30.9-.2.1-.4.1-.5.2z"/>
      <path fill="#028BB8" d="M18.7 71.8c.4 3.3 1.4 6.4 2.9 9.3l.8 1.5c.5.9 1.1 1.7 1.7 2.6 3 .2 5.7.3 8.2.2 4.9-.1 8.9-.7 12-1.7.5-.2.9.1 1.1.5.2.5-.1.9-.5 1.1-.4.1-.8.3-1.3.4-2.4.7-5.2 1.2-8.5 1.4h-.4c-1.3.1-2.7.1-4.1.1-1.6 0-3.2 0-4.9-.1 6 6.8 15.5 10.8 27.3 10.8 21.4 0 40-8.1 50.8-26H18.7v-.1z"/>
      <path fill="#019BC6" d="M23.5 71.8c1.3 5.8 4.3 10.4 8.8 13.5 4.9-.1 8.9-.7 12-1.7.5-.2.9.1 1.1.5.2.5-.1.9-.5 1.1-.4.1-.8.3-1.3.4-2.4.7-5.2 1.2-8.6 1.4 8.5 4.4 20.8 4.3 34.9-1.1 8.5-3.3 16.8-8.2 24.2-14.1H23.5z"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#00ACD3" d="M28.4 52.7h9.8v9.8h-9.8v-9.8zm.8.8h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm3-12h9.8v9.8h-9.8v-9.8zm.9.8h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1z"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#23C2EE" d="M39.6 52.7h9.8v9.8h-9.8v-9.8zm.9.8h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1z"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#00ACD3" d="M50.9 52.7h9.8v9.8h-9.8v-9.8zm.8.8h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1z"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#23C2EE" d="M50.9 41.5h9.8v9.8h-9.8v-9.8zm.8.8h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm3.1 10.4H72v9.8h-9.8v-9.8zm.8.8h.8v8.1H63v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1z"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#00ACD3" d="M62.2 41.5H72v9.8h-9.8v-9.8zm.8.8h.8v8.1H63v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1z"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#23C2EE" d="M62.2 30.2H72V40h-9.8v-9.8zm.8.8h.8v8.1H63V31zm1.5 0h.8v8.1h-.8V31zm1.4 0h.8v8.1h-.8V31zm1.5 0h.8v8.1h-.8V31zm1.5 0h.8v8.1h-.8V31zm1.5 0h.8v8.1h-.8V31z"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#00ACD3" d="M73.5 52.7h9.8v9.8h-9.8v-9.8zm.8.8h.8v8.1h-.8v-8.1zm1.4 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1zm1.5 0h.8v8.1h-.8v-8.1z"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#D4EEF1" d="M48.8 78.3c1.5 0 2.7 1.2 2.7 2.7 0 1.5-1.2 2.7-2.7 2.7-1.5 0-2.7-1.2-2.7-2.7 0-1.5 1.2-2.7 2.7-2.7"/>
      <path fillRule="evenodd" clipRule="evenodd" fill="#3A4D54" d="M48.8 79.1c.2 0 .5 0 .7.1-.2.1-.4.4-.4.7 0 .4.4.8.8.8.3 0 .6-.2.7-.4.1.2.1.5.1.7 0 1.1-.9 1.9-1.9 1.9-1.1 0-1.9-.9-1.9-1.9 0-1 .8-1.9 1.9-1.9M1.1 72.8h125.4c-2.7-.7-8.6-1.6-7.7-5.2-5 5.7-16.9 4-20 1.2-3.4 4.9-23 3-24.3-.8-4.2 5-17.3 5-21.5 0-1.4 3.8-21 5.7-24.3.8-3 2.8-15 4.5-20-1.2 1.1 3.5-4.9 4.5-7.6 5.2"/>
      <path fill="#BFDBE0" d="M56 97.8c-6.7-3.2-10.3-7.5-12.4-12.2-2.5.7-5.5 1.2-8.9 1.4-1.3.1-2.7.1-4.1.1-1.7 0-3.4 0-5.2-.1 6 6 13.6 10.7 27.5 10.8H56z"/>
      <path fill="#D4EEF1" d="M46.1 89.9c-.9-1.3-1.8-2.8-2.5-4.3-2.5.7-5.5 1.2-8.9 1.4 2.3 1.2 5.7 2.4 11.4 2.9z"/>
    </svg>
  );
}

// ── Worker card ───────────────────────────────────────────────────────────────

function WorkerCard({ worker, onCommand, onRemove }) {
  const [confirmStop, setConfirmStop] = useState(false);
  const [concurrency, setConcurrency] = useState(worker.max_concurrent);

  const isOffline = worker.status === 'offline';
  const isPaused  = worker.status === 'paused';
  const isBusy    = worker.status === 'busy';
  const isOnline  = !isOffline;

  function adjustConcurrency(delta) {
    const next = Math.max(1, Math.min(16, concurrency + delta));
    setConcurrency(next);
    onCommand('set-concurrency', next);
  }

  return (
    <div className={cn(
      'bg-surface-800 border rounded-xl p-5 flex flex-col gap-4',
      isOffline ? 'border-border/40 opacity-60' : isPaused ? 'border-amber-500/30' : 'border-border'
    )}>
      {/* Header */}
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2.5">
          <div className={cn(
            'w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0',
            isPaused ? 'bg-amber-500/20' : isOnline ? 'bg-indigo-500/20' : 'bg-surface-700'
          )}>
            <Server size={18} className={isPaused ? 'text-amber-400' : isOnline ? 'text-indigo-400' : 'text-text-muted'} />
          </div>
          <div className="min-w-0">
            <p className="text-text-primary font-medium text-sm truncate">{worker.name || worker.id.slice(0, 8)}</p>
            <p className="text-text-muted text-xs truncate">{worker.host || 'Unknown host'}</p>
          </div>
        </div>
        <StatusBadge status={worker.status} />
      </div>

      {/* Info pills */}
      <div className="grid grid-cols-2 gap-2">
        <InfoPill icon={<Cpu size={12} />} label={worker.has_gpu ? 'GPU + CUDA' : 'CPU Only'} highlight={worker.has_gpu} />
        <InfoPill icon={<Activity size={12} />} label={`${worker.max_concurrent} concurrent`} />
      </div>

      {/* Active job */}
      {isBusy && worker.current_job && (
        <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-lg px-3 py-2">
          <p className="text-indigo-300 text-xs">
            <span className="font-medium">Active: </span>
            <span className="font-mono">{worker.current_job.slice(0, 24)}…</span>
          </p>
        </div>
      )}

      {/* Concurrency control */}
      {isOnline && (
        <div className="flex items-center justify-between bg-surface-700/50 rounded-lg px-3 py-2">
          <span className="text-text-muted text-xs">Max jobs</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => adjustConcurrency(-1)}
              disabled={concurrency <= 1}
              className="w-6 h-6 rounded flex items-center justify-center bg-surface-600 hover:bg-surface-500 disabled:opacity-30 text-text-secondary"
            >
              <Minus size={11} />
            </button>
            <span className="text-text-primary text-sm font-mono w-4 text-center">{concurrency}</span>
            <button
              onClick={() => adjustConcurrency(1)}
              disabled={concurrency >= 16}
              className="w-6 h-6 rounded flex items-center justify-center bg-surface-600 hover:bg-surface-500 disabled:opacity-30 text-text-secondary"
            >
              <Plus size={11} />
            </button>
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="flex items-center gap-2 flex-wrap">
        {isOnline && !isPaused && (
          <button onClick={() => onCommand('pause')} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 rounded-lg text-xs font-medium transition-colors">
            <Pause size={11} /> Pause
          </button>
        )}
        {isPaused && (
          <button onClick={() => onCommand('resume')} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-green-500/15 hover:bg-green-500/25 text-green-400 rounded-lg text-xs font-medium transition-colors">
            <Play size={11} /> Resume
          </button>
        )}
        {isOnline && (
          confirmStop ? (
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-text-muted">Stop?</span>
              <button onClick={() => { onCommand('stop'); setConfirmStop(false); }} className="px-2 py-1 bg-red-600 hover:bg-red-500 text-white rounded text-xs font-medium">Yes</button>
              <button onClick={() => setConfirmStop(false)} className="px-2 py-1 text-text-muted hover:text-text-primary rounded text-xs">No</button>
            </div>
          ) : (
            <button onClick={() => setConfirmStop(true)} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-red-500/15 hover:bg-red-500/25 text-red-400 rounded-lg text-xs font-medium transition-colors">
              <Square size={11} /> Stop
            </button>
          )
        )}
        {worker.control_url && /^https?:\/\//i.test(worker.control_url) && (
          <a href={worker.control_url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface-700 hover:bg-surface-600 text-text-secondary rounded-lg text-xs font-medium transition-colors">
            <ExternalLink size={11} /> Config UI
          </a>
        )}
        {isOffline && (
          <button onClick={onRemove} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-surface-700 hover:bg-red-500/15 text-text-muted hover:text-red-400 rounded-lg text-xs font-medium transition-colors ml-auto">
            <Trash2 size={11} /> Remove
          </button>
        )}
      </div>

      <p className="text-text-muted text-xs">Last seen: {timeAgo(worker.last_heartbeat)}</p>
    </div>
  );
}

function StatusBadge({ status }) {
  const configs = {
    online:  { label: 'Online',  cls: 'bg-green-500/20 text-green-300 border-green-500/30' },
    busy:    { label: 'Busy',    cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' },
    paused:  { label: 'Paused',  cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
    offline: { label: 'Offline', cls: 'bg-surface-700 text-text-muted border-border' }
  };
  const { label, cls } = configs[status] || configs.offline;
  return <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium border flex-shrink-0', cls)}>{label}</span>;
}

function InfoPill({ icon, label, highlight }) {
  return (
    <div className={cn('flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs', highlight ? 'bg-amber-500/10 text-amber-400' : 'bg-surface-700 text-text-secondary')}>
      {icon}<span>{label}</span>
    </div>
  );
}
