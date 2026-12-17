# Self-host

Guide to **run your own instance** of the Foxhole Discord bot (Discord + MongoDB).

Public instance / support: [discord.gg/bjkzG9YsX5](https://discord.gg/bjkzG9YsX5) · source: [GitHub](https://github.com/Jokod/discord-bot-foxhole).

| Topic | Link |
|-------|------|
| Docs index | [README.md](README.md) |
| Commands (usage) | [USAGE.md](USAGE.md) |
| Version migrations | [MIGRATION.md](MIGRATION.md) |
| Tests | [TESTING.md](TESTING.md) |
| Privacy | [PRIVACY_POLICY.md](../PRIVACY_POLICY.md) |
| Contributing | [CONTRIBUTING.md](../CONTRIBUTING.md) |

---

## Prerequisites

- **Node.js ≥ 24** (LTS) — see `.nvmrc` *(not required if you use Docker)*
- **MongoDB** (local or Atlas)
- A Discord bot application ([Developer Portal](https://discord.com/developers/applications)) with a token
- Optional: **Docker** + Compose for the published image

---

## Installation

### Docker (recommended for self-host)

**Full package = [`compose.yaml`](../compose.yaml) + [`.env`](../.env.dist).**  
Use Compose if you want the bot, optional local MongoDB, and optional dashboard in one project. Pulling only the GHCR image is **not** enough for that stack.

Each git tag push builds and publishes **one app image** to GHCR: `ghcr.io/jokod/foxbot:<version>` (also `:latest`, `:<major>.<minor>`, `:<major>` on stable releases). Package must be **public**, or run `docker login ghcr.io` before pull.

| What you get | How |
|--------------|-----|
| Image alone (`docker pull ghcr.io/jokod/foxbot`) | FoxBot **code** only (bot + dashboard). **No** MongoDB. You must supply your own `MONGODB_URL`. |
| **[`compose.yaml`](../compose.yaml)** (recommended) | Orchestrates services: `discord-bot` always; `mongo` with profile `with-mongo`; `dashboard` with profile `dashboard`. Pulls `foxbot` from GHCR and `mongo:7` when needed. |

```bash
git clone https://github.com/Jokod/discord-bot-foxhole.git
cd discord-bot-foxhole
cp .env.dist .env
# edit .env — TOKEN, CLIENT_ID, MONGODB_*
docker compose up -d
```

Pin a release: set `FOXBOT_IMAGE_TAG` in `.env` to a [published tag](https://github.com/Jokod/discord-bot-foxhole/pkgs/container/foxbot) (or leave unset for `latest`).  
Upgrade: bump the tag → `docker compose pull && docker compose up -d`.  
Local build: `docker compose up -d --build`.

#### MongoDB options

| Option | What to do |
|--------|------------|
| **Atlas / external Mongo** (recommended in prod) | Set `MONGODB_URL` / `MONGODB_NAME` in `.env`. `docker compose up -d` starts the bot only. |
| **Local Mongo via Compose** | Set `MONGO_ROOT_USERNAME` / `MONGO_ROOT_PASSWORD`, point `MONGODB_URL` at the `mongo` service, enable the profile (below). |

Local Mongo example in `.env`:

```bash
MONGO_ROOT_USERNAME=foxbot
MONGO_ROOT_PASSWORD=change-me
MONGODB_URL=mongodb://foxbot:change-me@mongo:27017/?authSource=admin
MONGODB_NAME=foxhole-bot
COMPOSE_PROFILES=with-mongo
```

Without `MONGO_ROOT_USERNAME` / `MONGO_ROOT_PASSWORD` the local Mongo starts **without authentication**. Compose publishes it on `127.0.0.1:27017` only (`MONGO_PUBLISH` to change); the bot and dashboard reach it through the internal Compose networks.

Then: `docker compose up -d` (or `docker compose --profile with-mongo up -d`). Compose pulls **both** `ghcr.io/jokod/foxbot` and `mongo:7` (override with `MONGO_IMAGE`).

**CPU without AVX** (common on NAS / older Intel — `Illegal instruction` / “requires AVX”): official **MongoDB 5+ will not run**. Prefer **Atlas**. For local only, pin the last official image without AVX:

```bash
MONGO_IMAGE=mongo:4.4
```

Then recreate the volume (`docker compose down` → `docker volume rm foxbot-mongo-data` → `docker compose up -d`).
**Complete local stack** (bot + Mongo + dashboard on localhost):

```bash
COMPOSE_PROFILES=with-mongo,dashboard
```

Dashboard URL: http://127.0.0.1:3847 (loopback only by default; set `DASHBOARD_PUBLISH=3847` to publish it on the LAN — see [Dashboard](#dashboard-stats-localhost)).

### From source (Node)

```bash
git clone https://github.com/Jokod/discord-bot-foxhole.git
cd discord-bot-foxhole
npm install
cp .env.dist .env
```

Edit `.env` (see [Environment variables](#environment-variables)), then:

```bash
npm run start    # production
npm run dev      # development (node --watch)
```

### Discord invite

Scopes: **`bot`** + **`applications.commands`**.

```
https://discord.com/api/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=328565091392&scope=bot%20applications.commands
```

Included permissions : **View Channel**, **Send Messages**, **Embed Links** (link previews only — Components V2 boards do not need it), **Read Message History**, **Manage Messages**, **Create Public Threads** + **Send Messages in Threads**.

After invite: run **`/setup`** once (language + faction; optional `logs`, default **false**).

---

## Environment variables

Reference: [`.env.dist`](../.env.dist).

| Variable | Required | Role |
|----------|----------|------|
| `TOKEN` | yes | Discord bot token |
| `CLIENT_ID` | yes | Application ID |
| `MONGODB_URL` | yes | Mongo URI |
| `MONGODB_NAME` | yes | Database name |
| `TEST_GUILD_ID` | recommended in `dev` | Test guild |
| `APP_ENV` | yes | `dev` or `prod` |
| `TZ` | no | Timezone (e.g. `Europe/Paris`) |
| `APP_VERSION` | no | Version shown in startup logs and compared with the latest release by the dashboard. Set automatically in the published image from the git tag; outside Docker it falls back to `git describe --tags`, then `dev` |
| `LANGUAGE` | no | Language of console logs and operator alerts: `en` (default), `fr`, `es`, `ru`, `zh-cn` (POSIX values such as `fr_FR.UTF-8` also work). Server messages follow each guild's own language |
| `ALERT_WEBHOOK_URL` | no | Discord webhook (private channel) that receives operator alerts: MongoDB down > 30 s or unreachable at startup, unhandled rejections (except Discord API errors), crashes. Unset = logs only |
| `BLOCKED_GUILD_IDS` | no | Comma-separated guild IDs the bot must leave / refuse (env blocklist; not removable from the dashboard UI) |
| `GITHUB_URL` | no | Shown in `/about` |
| `GITHUB_ISSUES_URL` | no | Issues link override (default `GITHUB_URL/issues/new`) |
| `DISCORD_INVITE_URL` | no | Support invite + Follow Announcements text in `/about` |

### `APP_ENV`

| Value | Slash behaviour |
|-------|-----------------|
| `prod` | **Global** command registration at startup |
| `dev` | **Guild** registration (`TEST_GUILD_ID`) — faster iteration |

In `dev`, old **global** commands may still appear: clear them in the Developer Portal or wait for propagation.

---

## Data and responsibility

- All data stays in **your** MongoDB (plus optional host log files under `var/logs/`).
- On guild leave / blocklist / orphan at boot: cleanup deletes that guild’s boards, lines, ops, notifications, tracked messages, stockpiles, and `Server` config; `Stats.left_at` is set. Statistics may include the server owner Discord ID.
- The bot does not archive general chat; see [PRIVACY_POLICY.md](../PRIVACY_POLICY.md).

---

## Migration / upgrade

Before any major version bump:

1. **Backup** MongoDB  
2. Follow **[MIGRATION.md](MIGRATION.md)** (scripts, collections, checklist)  
3. Deploy code → **restart**  
4. Check slash commands (re-registered at boot)

Example **→ 1.0.0**: `node scripts/migrate-v2.js --dry-run` then `node scripts/migrate-v2.js`, then recreate boards with `/order` (no automatic `/logistics` / `/material` → order conversion).

Routine **1.0.x** patches: usually no Mongo script — deploy + restart (see [MIGRATION.md](MIGRATION.md#patch--minor-upgrades-10x)).

---

## Day-to-day operations

| Action | Command / note |
|--------|----------------|
| Start (Node) | `npm run start` |
| Start (Docker) | `make docker-up` (or `docker compose up -d`) |
| Dashboard (Docker) | `make docker-dashboard` → http://127.0.0.1:3847 |
| Restart | Restart the process / container → resync open boards + stockpile lists + slash |
| Logs (Docker) | `make docker-logs` |
| New war (wipe game data) | `/server reset` (Manage Server) — preview, then **Confirm** / **Cancel** buttons |
| Order Logs threads | `/setup logs` or `/server logs` |
| Stats dashboard (local) | See [Dashboard](#dashboard-stats-localhost) |
| Dump MongoDB | `make mongo-dump` (`MONGO_ENV_FILE=.env.prod`, `MONGO_DUMP_DIR=var/mongo-dump`; uses local `mongodump` or Docker `mongo:7`, override with `MONGO_TOOLS_IMAGE`) |
| Restore dump | `make mongo-restore` (latest under `var/mongo-dump/`, or `MONGO_RESTORE_DIR=…`) |

### GitHub releases → Discord (optional)

To post **releases** in an Announcements channel: Discord webhook + **`/github`** URL suffix, GitHub **Releases** event. In an Announcements channel, **Publish** the message so servers that **Follow** receive it.

---

## Dashboard (stats, localhost)

Small dashboard (KPIs, charts, guild list, Discord contacts, materials catalog) that reads **your** MongoDB.  
**By default Compose publishes port `3847` on `127.0.0.1` only.** Set `DASHBOARD_PUBLISH=3847` to open it on all interfaces (not recommended without HTTPS). The dashboard speaks **plain HTTP only** (single port, no HTTPS listener): terminate TLS in a reverse proxy (see below) and do not expose the raw port on the public internet.

Protected by **login**. First seed creates `admin` / `admin` (`isDefault`), or `admin` with `DASHBOARD_ADMIN_PASSWORD` when set (then the account is not `isDefault`; min. 10 chars). Data APIs stay locked until **you** change the password in **Settings → Account** — the server never rotates credentials and never logs passwords. Stored hashed in MongoDB (`dashboard_auth`).

The dashboard is a **standalone npm project** under [`.dashboard/`](../.dashboard/): Node backend (`server.js`) + Vue 3 frontend (`web/`, built to `dist/`). Chart.js, fonts, and Swagger UI come from npm — no CDN copies.

| | |
|--|--|
| Code | [`.dashboard/`](../.dashboard/) — backend in `lib/`, frontend in `web/`, build output in `dist/` |
| URL | `http://127.0.0.1:3847` |
| Env | Same file as the bot (`TOKEN`, `MONGODB_*`) + optional `DASHBOARD_*` |
| Login | `admin` / `admin` until changed in Profile |

### Start

```bash
# Install + build frontend (once, or after pulling UI changes)
cd .dashboard && npm install && npm run build

# Node / Makefile (default env file = .env.prod)
make dashboard-start DASHBOARD_ENV_FILE=.env

# or
DASHBOARD_ENV_FILE=.env npm run dashboard

# Dev: backend + Vite HMR (two terminals)
cd .dashboard && npm run dev          # :3847
cd .dashboard && npm run web:dev      # :5173 → proxies /api to :3847

# Docker (localhost only on the host)
docker compose --profile dashboard up -d
```

| Make target | Effect |
|-------------|--------|
| `make dashboard-start` | Start in background |
| `make dashboard-stop` | Stop |
| `make dashboard-restart` | Restart |
| `make dashboard-status` | Status / pid |
| `make dashboard-open` | Open browser |
| `make dashboard-logs` | Tail logs |

Optional overrides: `DASHBOARD_SUMMARY_TTL_MS=10000` (cache of the stats summary shared by the UI and `/api/public/data`; `0` disables it), `DASHBOARD_PORT=3847`, `DASHBOARD_ENV_FILE=.env`, `DASHBOARD_HOST=127.0.0.1` (Compose sets `0.0.0.0` in the container and publishes `127.0.0.1:3847` on a **separate** Compose network from the bot). UI languages: **en / es / fr / ru / zh-CN** (same as the bot) — selector in the user menu.

### Reverse proxy (nginx, Caddy, Traefik, …)

The dashboard stays on **localhost** by default. Auth allows an optional reverse proxy to `127.0.0.1:3847` (do **not** publish the Docker port on `0.0.0.0`).

1. Start the dashboard (`docker compose --profile dashboard up -d` or `make dashboard-start`).
2. Set the password **before** opening the proxy: either `DASHBOARD_ADMIN_PASSWORD` in `.env` on the very first start, or sign in with `admin` / `admin` **from the local network** and change it in Profile (unlocks data APIs). The seeded `admin` / `admin` account is **refused from non-private addresses**, and refused for everyone when `DASHBOARD_PUBLIC_ORIGIN` is set without `DASHBOARD_TRUST_PROXY=1` (the proxy address hides the real client).
3. In `.env`:
   - `DASHBOARD_PUBLIC_ORIGIN=https://stats.your-domain` (required so CSRF Origin matches the public host; also enables `Secure` cookies when the URL is `https://…`)
   - `DASHBOARD_TRUST_PROXY=1` if the proxy sets `X-Forwarded-For` (login rate-limit uses the real client IP; `X-Forwarded-Host` is never trusted)
   - Optional: `DASHBOARD_COOKIE_SECURE=1` (redundant when `PUBLIC_ORIGIN` is `https://…`; use `=0` to force off)
4. Proxy `https://stats.your-domain` → `http://127.0.0.1:3847`.
5. Restart the dashboard so env changes apply, then open the public URL.

### Contents

- Overview: activity, joins/leaves, sizes, top commands / servers  
- Commands: global breakdown, filter to servers  
- Servers: search, filters, sort, detail drawer (language, faction, stats)  
- **Server admin actions** (drawer): leave, blacklist, unblacklist, broadcast — each with a short explanation and a confirmation modal (`CONFIRM` for leave / blacklist / unblacklist)  
- **Blacklisted servers**: list from Mongo `blocked_guilds` ∪ `BLOCKED_GUILD_IDS`; unblacklist only for Mongo (or `both`); env-only IDs stay until you edit the env  
- Contacts: Discord owners + creators of ops / stockpiles / boards (resolved via `TOKEN`)  
- **Materials**: full catalogue from `data/materials/` with search, category / subcategory / faction filters, grid or table view; icons served from `assets/icons/materials/` (emoji fallback); **wiki sync** panel (dry-run by default, async jobs)  
- Product: order boards, languages, factions, notifications, ops  

#### Wiki sync (Materials tab)

Preview or apply catalogue updates from [foxhole.wiki.gg](https://foxhole.wiki.gg). CLI (`npm run wiki:sync-materials`) is unchanged for CI/manual runs.

| Variable | Role |
|----------|------|
| `WIKI_SYNC_WRITE=1` | Allow non-dry-run from dashboard |
| `DASHBOARD_WIKI_SYNC=1` | Enable dashboard wiki-sync API (opt-in) |
| `WIKI_SYNC_COOLDOWN_MS` | Min delay between job starts (default 5 min) |
| `WIKI_SYNC_WRITE_COOLDOWN_MS` | Min delay between writes (default 15 min) |
| `WIKI_SYNC_MAX_RUNS_PER_HOUR` | Quota per session (default 6) |
| `WIKI_SYNC_MIN_INTERVAL_MS` / `WIKI_SYNC_MAX_REQUESTS_PER_RUN` | Wiki API rate limit (CLI + dashboard) |

Mount `data/materials/` and `assets/icons/materials/` read-write if you want dashboard writes (Compose volume or bind mount).

#### Public API (opt-in)

See [API.md](API.md). Enable with `DASHBOARD_API=1` + `DASHBOARD_API_JWT_SECRET` + scope flags. JWT tokens are created in **Profile**, not in `.env`.

The Contacts tab calls the Discord API (`TOKEN`): owners of guilds **where the bot is still present**, and username resolution. `owner_id` is also stored on `Stats` at join / ready / leave so it remains after departure. Broadcast / leave / blacklist need a valid `TOKEN` as well (Discord REST).

### Exposing the dashboard on the Internet

Optional. The dashboard is only as safe as the layer in front of it:

1. **HTTPS reverse proxy only** — never publish port 3847 directly (`DASHBOARD_PUBLISH` stays on `127.0.0.1`). The dashboard has no TLS of its own.
2. In `.env`: `DASHBOARD_PUBLIC_ORIGIN=https://…`, `DASHBOARD_TRUST_PROXY=1` (your proxy must **overwrite** `X-Forwarded-For`, not forward the client's), and a strong `DASHBOARD_ADMIN_PASSWORD` (or change the default one locally first).
3. Leave the optional features off unless needed: `DASHBOARD_API*`, `DASHBOARD_WIKI_SYNC`, `WIKI_SYNC_WRITE`. Use a fresh `DASHBOARD_API_JWT_SECRET` (`openssl rand -hex 32`) if you enable the API.
4. Check the startup log: lines prefixed `[dashboard] SECURITY:` flag a public origin that is not `https://`, a missing `DASHBOARD_TRUST_PROXY`, or a default account still active.
5. Mongo must not be reachable from the Internet (Atlas with an IP allowlist, or the loopback-only Compose Mongo).

### Security

- Login required (session cookie HttpOnly, SameSite=Strict). Default `admin` / `admin` — **you** must change it in Profile (min. 10 chars) before data APIs work. Set `DASHBOARD_ADMIN_PASSWORD` (min. 10 chars) before the first start to skip the default account; it is only read when no credentials exist yet. No automatic password rotation; passwords are never written to logs.
- Credentials stored in MongoDB collection `dashboard_auth` as **scrypt hash + salt** (never plaintext). Sessions are in-memory (container/process restart = re-login): 12 h sliding expiry, 7 days maximum, 50 concurrent sessions at most (oldest evicted).
- Login rate-limited: 8 attempts / 15 min per client IP, and 50 failures / 15 min across **all** clients (then every login returns 429 until the window ends — stops distributed brute force; existing sessions keep working). CSRF requires `Origin` on POSTs (real client loopback exempt, judged on the proxy-forwarded address when `DASHBOARD_TRUST_PROXY=1`); sessions cleared on password change; CSP + security headers; slow-client timeouts (headers 15 s, request 30 s).
- The seeded `admin` / `admin` account only works from loopback / private (RFC 1918, link-local, ULA) addresses, so an exposed dashboard never accepts it from the Internet.
- Default bind **127.0.0.1** (`DASHBOARD_HOST`). Docker publishes `127.0.0.1:3847` on the host only and isolates the dashboard Compose network from the bot — use a reverse proxy for remote access.
- Behind HTTPS: `DASHBOARD_PUBLIC_ORIGIN=https://…` (`Secure` cookie and `Strict-Transport-Security` header sent automatically; `DASHBOARD_COOKIE_SECURE=0` turns both off) and usually `DASHBOARD_TRUST_PROXY=1`. Browsers then refuse plain HTTP on that host for a year (HSTS).
- Same secrets as the bot: do not commit `.env` / `.env.*` (except `.env.dist`).

---

## Wiki sync (materials)

JSON under `data/materials/` feeds **Add** on `/order` boards. Item icons for the dashboard live under `assets/icons/materials/` (committed PNGs + `manifest.json`). The dashboard does **not** call the wiki at runtime — refresh icons with the sync script and commit the files.

| npm script | Effect |
|------------|--------|
| `npm run wiki:sync-materials` | Update descriptions / factions for existing entries |
| `npm run wiki:sync-materials:dry` | Dry-run |
| `npm run wiki:sync-materials:add-missing` | Import missing wiki pages |
| `npm run wiki:sync-materials:add-missing:and-sync` | Import + full sync |
| `npm run wiki:sync-icons` | Download item icons from wiki into `assets/icons/materials/` |
| `npm run wiki:sync-icons:dry` | Dry-run icon sync |
| `npm run wiki:sync-icons:force` | Re-download all icons |

Icon downloads are maintainer-only (not used by the dashboard at runtime). The sync script only accepts `https://foxhole.wiki.gg/images/…`, checks raster magic bytes (PNG/JPEG/GIF/WebP), caps size (~512 KiB), and rejects path traversal in filenames. Served icons are static files under `assets/icons/materials/` with CSP `img-src 'self'`.

Source: [foxhole.wiki.gg](https://foxhole.wiki.gg). Prefer the script / routing under `scripts/lib/wiki-sync/` over large manual edits.

---

## Tests (before deploy)

```bash
npm test
npm run test:ci      # npm ci dashboard, lint, i18n + version parity, dashboard build + Vitest, Jest 100% coverage (same as CI)
npm run i18n:check
```

CI: [`.github/workflows/integration.yaml`](../.github/workflows/integration.yaml).  
Docker image on tag: [`.github/workflows/docker.yaml`](../.github/workflows/docker.yaml) runs the same quality gates first, then builds/pushes `ghcr.io/jokod/foxbot`.

---

## Quick troubleshooting

| Problem | Hint |
|---------|------|
| Missing / stale slash commands | Restart in `prod`; wait a few minutes; check invite scopes |
| Bot silent | Token, `Guilds` intent (no privileged intents needed), channel permissions, `/setup` done |
| Order board not updating / `Missing Access` | FoxBot role in that channel (+ parent category): View Channel, Send Messages, Read Message History, Manage Messages (see [USAGE.md](USAGE.md#orders-production--front-transfer--scrap)) |
| Mongo error | `MONGODB_URL` / `MONGODB_NAME`, Atlas network |
| Missing Logs threads | `logs:true` + Create Public Threads + Send Messages in Threads |
| Empty `/about` | Set `GITHUB_URL` / `DISCORD_INVITE_URL` |
| Dashboard won’t start | Check `DASHBOARD_ENV_FILE` (often `.env`), `MONGODB_*` / `TOKEN`; logs: `make dashboard-logs` |
| Can’t unlock stats | Still on default password — change it in Profile (min. 10 chars) |
| Contacts without usernames | Invalid or expired `TOKEN` in the dashboard env file |

Community support (not your clan prod): [discord.gg/bjkzG9YsX5](https://discord.gg/bjkzG9YsX5).
