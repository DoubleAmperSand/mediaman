# MediaMan server on Unraid

The image `ghcr.io/doubleampersand/mediaman:latest` is built by GitHub Actions on every push to
`main`. It contains everything: FFmpeg with NVENC, the job queue (Redis), the web UI. On first
start it creates its own database, session key and queue password inside the app-data folder.

## Fresh install

1. *(NVIDIA GPU)* **Apps → Nvidia Driver** → install, reboot if asked.
2. **Add the template.** Save [`unraid/mediaman.xml`](unraid/mediaman.xml) as
   `/boot/config/plugins/dockerMan/templates-user/my-MediaMan.xml`
   (once the repo is in Community Applications, just search Apps for **MediaMan** instead).
3. **Docker → Add Container → Template: MediaMan.** Set:
   - **Media**: your media folder, e.g. `/mnt/user/Media`. Media on another machine? Mount the share
     with **Unassigned Devices** (Main → Add Remote SMB/NFS Share, tick *Auto mount*) and use its
     `/mnt/remotes/...` folder.
   - *(NVIDIA GPU)* switch to **Advanced View** and put `--runtime=nvidia` in **Extra Parameters**.

   Leave everything else as it is.
4. **Apply.** Unraid creates the folders; nothing else to make by hand.
5. **Open the Web UI**, create your admin account, and follow **Getting started** on the
   Dashboard (add a library under `/Media`, scan, check the GPU).

### Adding workers

Install **MediaMan Worker** on the other machine, open its Config UI (`http://worker-ip:4000`),
enter `http://<unraid-ip>:9052` as the server URL, then pair it with a code from **Workers →
Pair Worker**. Pairing hands it the job-queue address and password and the media path; nothing
else to type.

## Moving an existing install here

For a MediaMan that's already running elsewhere (like the dev server), keep its database and its
existing Redis so the library, settings, history, paired workers and queued jobs all carry over.

1. **Prepare** (no downtime): steps 1–2 of the fresh install, and mount the media share.
2. **Pause** — old UI → **Jobs → Pause queue**. Wait for "0 running": nothing is cut off.
3. **Stop the old server**, then take a clean copy of its database (`mediaflow.db`; ask Claude to
   make a single-file snapshot, since the live copy is split across `-wal`/`-shm` files).
4. **Add the container** (fresh-install step 3), and in Advanced View also set:
   - **REDIS_URL** = the Redis the old server used (e.g. `redis://192.168.1.36:6379`), so the
     queued jobs and the workers' connection stay as they are;
   - remove the **Job queue port** mapping (not used with your own Redis, and it would clash with
     the built-in queue, which this setup doesn't run).
   - **Media** must give the same paths the library was scanned with: the old library stored
     `/Media/Movies/...`, so the share's root (holding `Movies`, `TV`) maps to `/Media`.
5. **Apply**, then **stop** the container, copy the snapshot to
   `/mnt/user/appdata/mediaman/mediaflow.db`, and **start** it again.
6. Open the Web UI and sign in with your existing account. Check a file in **Library** opens
   (if it says missing, the Media mapping is wrong) and test **Settings → Services**.
7. **Point workers here**: in each worker's Config UI change the server URL to
   `http://<unraid-ip>:9052` and save. **Workers** should show them online.
8. **Jobs → Resume queue.**

Never run the old and new servers at the same time on the same Redis: both would take jobs and
both would poll Radarr/Sonarr. Give the old one its own Redis database (e.g. `.../6379/1`) or
keep it stopped.

## Updating

Pause the queue and wait for running jobs to finish (an update restarts the container, which
stops its encodes), then **Docker → Check for updates → Apply update**, then Resume.

## Backups

Everything lives in `/mnt/user/appdata/mediaman`: database, settings, the built-in queue's data.
The `work` folder inside it is scratch space and doesn't need backing up.
