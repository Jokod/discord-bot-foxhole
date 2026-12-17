# Migrations

Upgrade guides for **self-host** instances. Always **backup MongoDB** before running a script.

Full ops guide (install, env, wiki): [SELF-HOST.md](SELF-HOST.md). Player usage: [USAGE.md](USAGE.md).

| From → to | Section |
|-----------|---------|
| Pre-1.0.0 (`/logistics` / `/material`) → **1.0.0** | [below](#release-100--changes-migration-and-validation) |
| **1.0.x → 1.1.0** | [Release 1.1.0](#release-110--components-v2-and-dashboard) |
| Patch / minor **1.0.x** | [Patch & minor upgrades](#patch--minor-upgrades-10x) |

---

# Patch & minor upgrades (1.0.x)

Most **1.0.x** releases need **no** `migrate-*.js` script.

**Self-host:** backup Mongo (recommended) → deploy the new tag/commit → **restart**. Docker: bump `FOXBOT_IMAGE_TAG` → `docker compose pull && docker compose up -d`.

From **1.0.5**: privileged intents are unused (`Guilds` only); you can drop obsolete `PREFIX` / `OWNER` from `.env`. Spanish (`es`) is available via `/setup` / `/server lang`.

Indexes declared in Mongoose (e.g. unique `{ guild_id, operation_id }` on operations) are applied at bot start. If an index build fails, inspect duplicate keys, clean them, then restart.

**Smoke after upgrade:** `/operation` · `/order` · `/stockpile` · `/notify` · `/server lang` on a test guild; confirm slash commands refreshed.

When a release **does** ship a Mongo script, it will be listed in this file with steps — until then, treat patch bumps as deploy + restart only.

---

# Release 1.1.0 — Components V2 and dashboard

No Mongo migration script. Backup, deploy, **restart**.

- **Node.js 24 (LTS):** the runtime baseline moves from Node 20 (end of life) to Node 24. The Docker image, CI, `.nvmrc` and `engines` are updated. Self-hosters without Docker must upgrade Node before pulling this release.
- **Components V2:** order boards and the stockpile list are re-rendered as Components V2 messages on bot startup (existing tracked messages are edited in place). Discord limits V2 messages to 4000 text characters in total and 40 components; FoxBot never truncates, so **Add** on a very full board is rejected with an ephemeral message (see [USAGE.md](USAGE.md#orders-production--front-transfer--scrap)).
- **Command access:** `/setup` and `/server lang|camp|logs|reset` now require **Manage Server** (`/server infos` stays open). `/setup`, `/server`, `/order`, `/stockpile`, `/notify` and `/operation` are available in servers only (hidden in DMs). If a role other than admins ran `/setup` or `/server` before, grant Manage Server or have an admin run it.
- **Permissions:** Embed Links is no longer required for boards. View Channel, Send Messages, Read Message History and Manage Messages in the board channel (and its parent category) are.
- **Dashboard:** now a standalone npm project with a Vue 3 frontend. Run `cd .dashboard && npm install && npm run build` before starting it. The Docker image already contains the build.
- **Public API (opt-in):** JWT API with `DASHBOARD_API*` flags, see [API.md](API.md). Disabled unless `DASHBOARD_API=1`.
- **Loopback by default (Docker):** Compose now publishes the dashboard on `127.0.0.1:3847` and Mongo (`with-mongo`) on `127.0.0.1:27017`. If you reach them from another host, set `DASHBOARD_PUBLISH=3847` / `MONGO_PUBLISH=27017` (behind HTTPS and a strong password only). `DASHBOARD_ADMIN_PASSWORD` seeds the first admin password instead of `admin` / `admin`; the default `admin` / `admin` account is now refused from public addresses (and everywhere when `DASHBOARD_PUBLIC_ORIGIN` is set without `DASHBOARD_TRUST_PROXY=1`), so change it from the local network first. HSTS is sent when `DASHBOARD_PUBLIC_ORIGIN` is `https://…`.
- **New optional env vars:** `DASHBOARD_SUMMARY_TTL_MS`, `DASHBOARD_DEV_ORIGINS` (frontend dev only), plus the `DASHBOARD_API_*` flags. Behind a reverse proxy keep `DASHBOARD_TRUST_PROXY=1` and `DASHBOARD_PUBLIC_ORIGIN`.

**Smoke after upgrade:** open an `/order` board and an `/stockpile` list (they render and update), add a line, check the logs for `[OrderBoard] syncAllOrderBoards done` (a following `Why N failed` line explains any failure, usually missing channel access; boards whose channel was deleted are removed and counted as `removed=N`, not as failures).

---

# Release 1.0.0 — changes, migration, and validation

## 0. Before / after for an existing production server

1.0.0 **does not convert** old logistics into orders. It is a **cut + purge**, then staff recreate useful boards.

| Data / UX (before 1.0.0) | After 1.0.0 upgrade |
|--------------------------|---------------------|
| Group logistics threads, `/logistics`, `/material` | **Deleted in DB** (`groups`, `materials`). Dead buttons if Discord messages remain. |
| `/stockpile` codes | **Kept**; `group_id` → `channel_id` if needed; list resyncs on ready. |
| In-progress `/operation` | **Kept** (same collection). |
| Slash stats keys `logistics` / `material` / … | Obsolete keys **cleaned**. |
| New logistics need | Recreate with **`/order create`** (prod, transfer, or scrap); optional OP link. |

**Who does what**

1. **Bot ops (self-host / official instance)**: backup → `migrate-v2.js` → deploy 1.0.0 → restart.  
2. **Each Discord server**: no DB action; after restart, slash commands change. Logistics leads **recreate** `/order` boards and **delete** old logistics / material messages still visible.  
3. **Nothing is auto-migrated** material requests → order (`quantityAsk`/`quantityGiven` ≠ board `current/target`).

```mermaid
flowchart LR
  Old["Before: /logistics + /material"]
  Migrate["migrate-v2.js purge DB"]
  Deploy["Deploy 1.0.0 + restart"]
  Recreate["Staff: /order create + clean messages"]
  Old --> Migrate --> Deploy --> Recreate
```

---

## 1. What changes (summary)

### Breaking

| Before | After |
|--------|--------|
| `/logistics`, `/material`, Group threads | **Removed** |
| Ask/given / assignee material requests | **Removed** |
| `Stockpile.group_id` | **`channel_id`** |
| `/create_operation`, `/notification`, `/foxhole` | **`/operation`**, **`/notify`**, merged into **`/war`** |

### New logistics core

| Item | Detail |
|------|--------|
| Slash | **`/order`** — `create` / `remove` (name chosen to avoid collision with `/stockpile`) |
| Board kinds | **Production** · **Front transfer** · **Scrap / farm** |
| Line | `current/target` + **priority** + auto **urgency** (URGENT / OK / LOW) |
| Interaction | **Select** a line → **-1 / +1 / +4 / +9 / Max** · Priority · Add · Correct · Close |
| Logs | Optional (`Server.logs`, default **false**) — **locked** Discord thread if enabled; purged on remove / `/server logs false` |
| OP link | Optional `operation` at create |
| Data | `OrderBoard` (`log_thread_id`, `selected_line_id`, …) / `OrderLine` (`priority`, …) |

### Unchanged (role)

- **`/operation`** — OP announce / lifecycle  
- **`/stockpile`** — depot codes  
- **`/notify`**, **`/war`**, setup / server / help  

---

## 2. Migration (self-host / instance)

Run **once** against the bot’s MongoDB (one DB = all guilds).

### Prerequisites

- Bot stopped (recommended)
- Same prod `.env` (`MONGODB_URL`, `MONGODB_NAME`)
- Ability to restart afterward

### 2.1 Backup

```bash
mongodump --uri="$MONGODB_URL/$MONGODB_NAME" --out="./backup-pre-1.0.0-$(date +%Y%m%d)"
```

### 2.2 Dry-run

```bash
node scripts/migrate-v2.js --dry-run
```

Steps:

1. **`purgeLogistics`** — drop `groups`; purge `materials`; defensive purge of `stocks` if present; obsolete tracked types; keep `stockpile_list` (+ `order_board:*` if already present)
2. **`migrateStockpileChannelId`** — `group_id` → `channel_id`
3. **`cleanupStats`** — dead slash keys

### MongoDB collections touched

For self-host operators: the script acts on **your** database (`MONGODB_NAME`). You do **not** need to drop collections by hand if you run `migrate-v2.js`.

| Collection | Script action |
|------------|---------------|
| **`materials`** | `deleteMany` — emptied (legacy `/material` docs) |
| **`stocks`** | `deleteMany` — defensive cleanup if an orphan collection exists (no shipped `/stock` slash) |
| **`groups`** | **`drop`** collection (legacy `/logistics`) |
| **`trackedmessages`** | **partial** delete: types that are not `stockpile_list` or `order_board:*`; **keeps** those |
| **`stockpiles`** | **kept** — `group_id` → `channel_id` only |
| **`operations`**, **`servers`**, **`notificationsubscriptions`** | **kept** |
| **`stats`** | **kept** — prune obsolete slash command keys |
| **`orderboards`**, **`orderlines`** | **untouched** (created in use after 1.0.0) |

Do **not** drop the whole DB. To inspect before apply: `node scripts/migrate-v2.js --dry-run` prints counters (`materialsDeleted`, `stocksDeleted`, `groupsDropped`, `trackedDeleted`, …).

### 2.3 Apply

```bash
node scripts/migrate-v2.js
```

### 2.4 Deploy 1.0.0 + restart

On `ready`:

- registers **`/order`** (Discord drops **`/logistics`** / **`/material`** when the command set is re-pushed)
- `syncAllOrderBoards` + `syncAllStockpileLists`

With `APP_ENV=dev`, only **guild** slash commands are pushed: clear leftover **global** Discord commands if old ones still appear.

### 2.5 Server staff (after restart)

- Manually delete old logistics / material messages still in channels (migrate does not delete Discord messages, only DB refs).
- Recreate useful boards: `/order create` …
- Tell users `/logistics` / `/material` are gone; use `/order`.

---

## 3. How to validate

### 3.1 Automated tests

```bash
npm test
```

Order coverage: models, services, embeds, slash, autocomplete, buttons, modals, sync, permissions, migrate helpers.

### 3.2 Manual smoke — Orders

- [ ] `/setup` / server with `logs:false` (default) → `/order create` **without** Logs thread
- [ ] `/server logs enabled:true` then new board → **Logs thread** created and **locked**
- [ ] `/server reset` → preview (+ war warning if active) → **Cancel** leaves data intact
- [ ] `/server reset` → preview → **Confirm** → wipe boards + stockpiles + operations (config/notifications intact); op messages with `channel_id` deleted
- [ ] Restart bot → slash `/order` / `/server reset` visible (re-register at boot)
- [ ] `/order create type:prod name:TestProd` → embed + select + buttons
- [ ] **Add** → target → line `0/N`; add log in thread (if logs on)
- [ ] Select a line → **-1 / +1 / +4 / +9 / Max**; checkmark when target reached; qty/max logs
- [ ] **Priority** cycle; urgency displayed
- [ ] **Correct** (current/target); **Close**
- [ ] **Front transfer** and **Scrap / farm** boards
- [ ] `operation:` link
- [ ] `/order remove` → message + logs thread (if any) + DB
- [ ] `/server logs enabled:false` → purge existing Logs threads

### 3.3 Manual smoke — Regression

- [ ] `/stockpile` add / list / manage / reset
- [ ] `/operation` create / start / finish / cancel
- [ ] `/notify`, `/war`
- [ ] `/logistics` / `/material` **absent**
- [ ] `/help` → order
- [ ] Ready logs: OrderBoard + StockpileList OK
- [ ] Bot permissions: Create Public Threads + Send Messages in Threads

### 3.4 Post-migration

- [ ] Backup kept until smoke OK
- [ ] migrate applied
- [ ] Bot restarted, slash up to date
- [ ] Old Discord messages cleaned in affected channels
- [ ] At least one test `/order` per active guild if needed
