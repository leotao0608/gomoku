# Deploying to a server (milestone 7f)

The app runs on one small Linux server (a DigitalOcean Droplet: Toronto, Basic Regular, 1 vCPU / 2 GB,
Ubuntu 24.04) with docker compose. The server never builds anything: on every push to `main` that
passes CI, the `publish` job builds the three images and pushes them to GitHub's container registry
(ghcr.io). The server downloads them.

```
internet --443--> caddy --> frontend (Nuxt) --/api--> backend (NestJS) --/move--> ai (FastAPI + model)
```

| File | What it is |
|---|---|
| `compose.yaml` | the four containers on the server (Caddy + the three app images) |
| `Caddyfile` | Caddy: HTTPS certificate, compression, security headers, forwards to the website |
| `.env.example` | the server's settings; copy to `.env` on the server |
| `setup-server.sh` | one-time setup of a fresh server (user, firewall, updates, swap, Docker, SSH) |

Commands below marked **laptop** run in PowerShell in the `gomoku` folder; **server** ones after
`ssh gomoku@SERVER_IP`. Replace `SERVER_IP` with the Droplet's IPv4 address.

## 1. Set up the server (once)

**laptop**: copy the script over and run it as root (the Droplet was created with your SSH key):

```powershell
scp deploy/setup-server.sh root@SERVER_IP:/root/
ssh root@SERVER_IP "bash /root/setup-server.sh"
```

Then, in a new window, check that the normal user works (root can't log in any more):

```powershell
ssh gomoku@SERVER_IP
```

If you ever lock yourself out: DigitalOcean's web console (Droplet -> Access) still works.

## 2. Let the server download the images (once)

The repository is private, so its images are too. The server logs in to ghcr.io with a token that can
only **read** packages:

1. GitHub -> Settings -> Developer settings -> Personal access tokens -> **Tokens (classic)** ->
   Generate new token (classic). (ghcr.io only accepts classic tokens.)
2. Note: `gomoku server pulls images`. Expiration: e.g. 1 year. Scope: **only `read:packages`**.
3. Copy the token (GitHub shows it once).
4. **server**: `docker login ghcr.io -u leotao0608` and paste the token at the `Password:` prompt
   (nothing is shown while pasting). Docker saves it in `~/.docker/config.json` on the server.

## 3. Start the app (once)

**laptop**: copy the three files to the server:

```powershell
scp deploy/compose.yaml deploy/Caddyfile deploy/.env.example gomoku@SERVER_IP:gomoku/
```

**server**:

```bash
cd ~/gomoku
cp .env.example .env
nano .env                  # SITE_ADDRESS: the IP with dashes + .sslip.io, e.g. 159-203-1-2.sslip.io
docker compose pull        # download the images (~1 GB the first time)
docker compose up -d       # start; Caddy gets the HTTPS certificate within a minute
docker compose ps          # all four "Up", the app ones "(healthy)"
```

Open `https://<SITE_ADDRESS>` in a browser. To check it from the laptop the way CI does:

```powershell
node tools/smoke_test.mjs https://SITE_ADDRESS
```

## Updating to the newest version

After a push to `main` and a green CI run (including `publish`), **server**:

```bash
cd ~/gomoku
docker compose pull && docker compose up -d   # only containers with a new image are restarted
docker image prune -f                         # delete the old images (they fill the disk otherwise)
```

If `compose.yaml` or `Caddyfile` changed, copy them over again first (step 3's `scp`).

To go back to an older version: in `.env` set `TAG=sha-<the full commit hash>`, then the same two
commands. `TAG=latest` returns to the newest.

## Looking at it

```bash
docker compose ps                    # running? healthy?
docker compose logs -f caddy         # every request; certificate problems show here
docker compose logs --tail 100 backend
docker stats --no-stream             # memory and CPU per container
free -h                              # memory and swap of the whole server
```

## Load test (how many players at once?)

The rate limit would stop a load test (it plays many games from one address), so turn it off for the
test only. **server**: add `RATE_LIMITS=off` to `.env`, `docker compose up -d`. **laptop**:

```powershell
node tools/load_test.mjs --site https://SITE_ADDRESS --games 1
node tools/load_test.mjs --site https://SITE_ADDRESS --games 3
```

Then remove `RATE_LIMITS=off` and `docker compose up -d` again. If moves are too slow: resize the
Droplet to 2 vCPUs (DigitalOcean: Droplet -> Resize -> CPU and RAM only) and set `AI_WORKERS=2`.

## What protects it

- SSH: key only (with your passphrase), no root login, fail2ban.
- Firewall: only 22, 80, 443 are open; the AI and the backend aren't reachable from outside at all.
- Rate limit per IP in the backend (429 when exceeded): `backend/src/rate-limit.ts`.
- Automatic security updates, with a reboot at night when needed; containers restart by themselves.
- Logs are capped at 30 MB per container.
- DigitalOcean billing alert (e.g. at $15) and a monitoring alert on outbound bandwidth: set them in
  the DigitalOcean control panel.
