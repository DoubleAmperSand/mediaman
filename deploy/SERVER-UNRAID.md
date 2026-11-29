# Installing the MediaMan server on Unraid

The server image is built by GitHub Actions (`.github/workflows/server-image.yml`) on every
push to `main` that touches `server/`, `client/` or the `Dockerfile`, and published as
`ghcr.io/doubleampersand/mediaman:latest` — the same way the worker image is.

This guide moves an existing install (the dev server) to Unraid without losing the library,
settings, history or paired workers, and without interrupting any encode.

---

## 0. Check the image is published

On GitHub, open the repo's **Actions** tab and confirm the latest **Publish Server Image**
run is green. Then open your profile → **Packages** → `mediaman`:

- **Public** (like `mediaman-worker`): nothing more to do.
- **Private**: either make it public (*Package settings → Change visibility*), or on the
  Unraid terminal run `docker login ghcr.io -u DoubleAmperSand` with a GitHub token that has
  `read:packages`.

## 1. Prepare Unraid (no downtime)

1. **Nvidia Driver** plugin (Apps → search "Nvidia Driver"). Install, reboot if asked, and
   note the GPU is listed on its settings page.
2. **The media share.** Your media lives on the NAS (`//192.168.1.5/Media`). Install
   **Unassigned Devices** (+ Unassigned Devices Plus), then *Main → Unassigned Devices →
   Add Remote SMB/NFS Share* → server `192.168.1.5`, share `Media`, the same account the dev
   server uses. Mount it and tick **Auto mount**. It appears at
   `/mnt/remotes/192.168.1.5_Media`. Check from the Unraid terminal:
   `ls /mnt/remotes/192.168.1.5_Media` should list `Movies`, `Sports`, `TV`.
3. **Folders:**
   ```bash
   mkdir -p /mnt/user/appdata/mediaman /mnt/cache/mediaman-work
   ```
   The scratch folder holds a full copy of each film while it encodes (encode mode is
   *local copy*), so it belongs on the cache SSD. No cache pool? Use any fast disk with
   ~150 GB free.
4. **The template.** The repo is private, so Unraid can't fetch the template by URL. Copy the
   contents of `deploy/unraid/mediaman.xml` to
   `/boot/config/plugins/dockerMan/templates-user/my-MediaMan.xml` (e.g. paste it into
   `nano` on the Unraid terminal). Don't start anything yet.

## 2. Switch over

The old and new servers must **never run at the same time**: they share the Redis queue, so
both would take jobs and both would poll Radarr/Sonarr.

1. **Jobs → Pause queue** in the old UI. Wait until the banner says everything that was
   running has finished (0 running). Nothing is cut off, nothing half-written.
2. **Stop the old server** (in the dev container: `supervisorctl stop mediaman-server`).
3. **Copy the database** — with the old server stopped, so the copy is consistent:
   `server/data/mediaflow.db` → `/mnt/user/appdata/mediaman/mediaflow.db`. If
   `mediaflow.db-wal` / `mediaflow.db-shm` exist beside it, copy those too (or ask Claude to
   produce a single-file snapshot first). This carries over libraries, settings,
   Radarr/Sonarr/Plex keys, users, the worker secret and encode history.
4. **Docker → Add Container → Template: MediaMan.** Check:
   - **Media** = `/mnt/remotes/192.168.1.5_Media` (container side must stay `/Media`)
   - **App data** = `/mnt/user/appdata/mediaman`
   - **Encode scratch** = `/mnt/cache/mediaman-work`
   - **REDIS_URL** = `redis://192.168.1.36:6379`
   - **JWT_SECRET** = a new long random string (`openssl rand -hex 32`). You'll just log in
     again. (Reusing the old one from `server/.env` keeps existing sessions.)
   - **ADMIN_USERNAME / PASSWORD** — leave blank; your users come with the database.
   - **TZ** — your time zone, e.g. `Pacific/Auckland` (blank = UTC, as the dev server ran).
   - **Extra Parameters** already contains `--runtime=nvidia`.
5. **Apply**, then open the container's log. You want to see:
   - `Redis connected: redis://192.168.1.36:6379`
   - `MediaMan server running on http://localhost:8080`
   - no `[FATAL]` lines
6. Open `http://<unraid-ip>:9052`, log in, and check:
   - **Library** shows files (open one — if it says missing, the Media mapping is wrong)
   - **Settings → Services** → *Test* on Radarr, Sonarr and Plex
   - **Jobs** shows the paused banner with your waiting jobs
7. **Point the NAS worker at the new server.** Its `SERVER_URL` must become
   `http://<unraid-ip>:9052` — in the worker's config page (`http://192.168.1.5:4000`) or its
   `.env`, then restart the worker. **Workers** should show it online. Keep
   `SERVER_MEDIA_PATH=/Media`.
8. **Jobs → Resume queue.** Watch the first encode finish on both the server and the NAS.

## 3. After the move

- **Updates:** Docker tab → *Check for updates* → *Apply update*. Pause the queue first and
  wait for running jobs to finish: updating restarts the container and kills its encodes.
- **The dev install** must not come back on the same Redis — if the dev container restarts,
  supervisor starts it again. Point its `REDIS_URL` at a separate Redis database (e.g.
  `redis://192.168.1.36:6379/1`) so it has its own empty queue, and keep its own database
  copy for development.
- **Backups:** `/mnt/user/appdata/mediaman` holds everything. Include it in your appdata
  backup (stop the container or use the plugin's stop-start option so the DB copy is clean).

## Rollback

Stop the Unraid container, set the NAS worker's `SERVER_URL` back, and start the old server.
Anything done on the new server since the move (encodes recorded, settings changed) stays in
its database only.
