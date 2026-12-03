# Contributing

Thank you for your interest in contributing to the Discord Bot for Foxhole! This document explains how to set up the project locally and how to submit quality contributions.

---

## Table of Contents

- [Getting Started](#getting-started)
- [Project Structure](#project-structure)
- [Development Workflow](#development-workflow)
- [Adding a Slash Command](#adding-a-slash-command)
- [Adding a Button Interaction](#adding-a-button-interaction)
- [Adding Materials](#adding-materials)
- [Adding a Translation Key](#adding-a-translation-key)
- [Tests](#tests)
- [Code Style](#code-style)
- [Submitting a Pull Request](#submitting-a-pull-request)

---

## Getting Started

### Prerequisites

- Node.js v24.x (LTS) or higher
- MongoDB (local or [MongoDB Atlas](https://www.mongodb.com/atlas))
- A Discord bot token from the [Discord Developer Portal](https://discord.com/developers/applications)

Full self-host guide (env, migrations, wiki, ops, dashboard): [docs/SELF-HOST.md](docs/SELF-HOST.md).

### Installation

```bash
git clone https://github.com/Jokod/discord-bot-foxhole.git
cd discord-bot-foxhole
npm install
cp .env.dist .env
```

Edit `.env` and fill in the required values:

| Variable | Description |
|----------|-------------|
| `TOKEN` | Your Discord bot token |
| `CLIENT_ID` | Your Discord application ID |
| `MONGODB_URL` | MongoDB connection string |
| `MONGODB_NAME` | Database name (e.g. `foxhole-bot`) |
| `TEST_GUILD_ID` | Your test server ID |
| `APP_ENV` | `dev` for development, `prod` for production |

### Start the bot

```bash
npm run dev     # Development (auto-reload with node --watch)
npm run start   # Production
```

Dashboard (optional): `cd .dashboard && npm install && npm run build`, then `npm run dashboard` from the root. For frontend work, `npm run dev` + `npm run web:dev` in `.dashboard/` (the dev scripts set `DASHBOARD_DEV_ORIGINS=1` so the Vite origin passes the CSRF check; never set it in production).

---

## Project Structure

```
.
├── bot.js                      # Entry point
├── events/                     # Discord event handlers
├── interactions/
│   ├── autocomplete/           # Autocomplete handlers
│   ├── buttons/                # Button interaction handlers
│   ├── embeds/                 # Components V2 message builders (boards, lists)
│   ├── modals/                 # Modal handlers
│   ├── select-menus/           # Select menu handlers
│   └── slash/                  # Slash command handlers
│       ├── misc/
│       ├── notification/
│       ├── operation/
│       ├── order/
│       ├── server/
│       └── stockpile/
├── services/                   # Domain services (e.g. order)
├── shared/                     # Shared helpers (customId, permissions, wizards)
├── data/
│   ├── models.js               # Re-exports Mongoose models from models/
│   ├── models/                 # Mongoose schemas (server, logistic, stats, …)
│   └── materials/              # Material JSON files by category (order catalog)
├── languages/                  # Translation files (en, es, fr, ru, zh-cn)
├── utils/                      # Shared utilities
├── messages/                   # Default error/fallback messages
├── scripts/                    # Maintenance scripts
│   ├── wiki-sync.js            # Unified wiki sync CLI
│   ├── sync-wiki-materials.js  # npm alias wrappers
│   ├── sync-wiki-material-icons.js
│   ├── migrate/                # DB migrations (+ lib/)
│   ├── tools/                  # i18n parity, mongo backup, coverage badge
│   └── lib/wiki-sync/          # Wiki sync pipeline
├── .dashboard/                 # Optional stats dashboard (self-host, own npm project)
│   ├── server.js               # Entry point
│   ├── lib/                    # auth, handlers, api/, wiki/
│   ├── docs/                   # OpenAPI spec + Swagger UI
│   ├── web/                    # Vue 3 + Vite frontend (sources)
│   ├── dist/                   # Frontend build output (npm run build)
│   └── i18n/
└── __tests__/                  # Unit tests (mirrors source structure)
```

---

## Development Workflow

1. **Fork** the repository and create a branch from `main`:
   ```bash
   git checkout -b feat/my-feature
   ```

2. Make your changes.

3. Run the linter and tests before committing:
   ```bash
   npm run lint
   npm test
   ```

4. Fix any lint errors (or auto-fix them with `npm run fix`).

5. Push your branch and open a Pull Request.

---

## Adding a Slash Command

1. Create a new file in the appropriate `interactions/slash/<category>/` folder.

2. Export an object with the following shape:

```js
const { SlashCommandBuilder, InteractionContextType } = require('discord.js');

module.exports = {
    init: true, // set to true if the command requires server initialization (/setup)

    data: new SlashCommandBuilder()
        .setName('my_command')
        .setContexts(InteractionContextType.Guild) // servers only; the bot never works in DMs
        .setDescription('Does something useful.'),

    async execute(interaction) {
        // your logic here
    },
};
```

3. The command is automatically loaded at startup — no manual registration needed.

4. If the command requires the server to be initialized (i.e. `/setup` must have been run), set `init: true`.

5. Commands that change server configuration must check `canManageServer(interaction)` from `utils/server-permissions.js` (Manage Server) and reply with `NO_PERMS`. Board and stockpile actions use `utils/order-permissions.js` and `utils/stockpile-permissions.js`. Guild-only commands set `setContexts(InteractionContextType.Guild)`, so handlers can rely on `interaction.guild` being set.

---

## Adding a Button Interaction

1. Create a new file in `interactions/buttons/<category>/`.

2. Export an object with the following shape:

```js
const { decode } = require('../../../shared/customId.js');

module.exports = {
    id: 'my_button_id', // must match the customId prefix (see shared/customId.js)

    async execute(interaction) {
        const parsed = decode(interaction.customId);
        // parsed.prefix === 'my_button_id', parsed.parts === ['…']
    },
};
```

3. Build IDs with `encode('my_button_id', part1, part2)` from `shared/customId.js` (format: `prefix|part1|part2`). Legacy `-` separators are still parsed for migration. For dynamic IDs (e.g. `stockpile_reset|42`), register the prefix as `id` and parse parts via `decode(interaction.customId)`.

4. If the interaction may take more than 3 seconds to process, call `await interaction.deferUpdate()` or `await interaction.deferReply()` at the start.

---

## Adding Materials

Materials are stored as JSON files in `data/materials/<category>/`. They feed the **Add** catalog on `/order` boards (not a live Foxhole inventory).

Each entry must follow this structure:

```json
{
  "faction": ["colonial", "warden"],
  "itemName": "Item Name",
  "itemDesc": "Item description",
  "itemCategory": "category"
}
```

- `faction` — use `["colonial"]`, `["warden"]`, or `["colonial", "warden"]` for shared items.
- Items within a file must be sorted **alphabetically** by `itemName`.
- Run `npm test` after adding items to validate the structure.

---

## Adding a Translation Key

All bot translation keys are defined in `languages/en.js` (the reference file). Every other language file must contain the same keys. Dashboard strings live in `.dashboard/i18n/en.json` and must stay in parity across `es` / `fr` / `ru` / `zh-CN`.

1. Add your key to `languages/en.js`:
   ```js
   MY_NEW_KEY: 'English text here',
   ```

2. Add the translated value to `languages/es.js`, `languages/fr.js`, `languages/ru.js`, and `languages/zh-cn.js`.

3. If the string is shown in the stats dashboard, add it to `.dashboard/i18n/*.json` as well.

### Dashboard public API

When adding a route under `/api/public/*`: set a `DASHBOARD_API_*` flag in `.env.dist`, document it in [docs/API.md](docs/API.md), update [`.dashboard/docs/openapi.json`](.dashboard/docs/openapi.json), and add tests under `__tests__/dashboard/api/`.

4. Use the key in code via the `Translate` helper:
   ```js
   const translations = new Translate(client, guildId);
   translations.translate('MY_NEW_KEY');
   // With parameters:
   translations.translate('MY_KEY_WITH_PARAM', { name: 'value' });
   ```

5. Run `npm run i18n:check`.

---

## Components V2 messages

Boards and lists are Components V2 messages (no `content` / `embeds`). Discord enforces **4000 text characters in total** across all text displays and **40 components** (nested included). Build payloads with `buildV2Payload` from `utils/componentsV2.js`: it throws `V2LimitError` instead of letting Discord reject the request. **Never truncate** user-visible text to fit — check capacity before adding (see `getOrderAddCapacity` in `interactions/embeds/orderBoard.js`) or switch to a more compact layout (see `stockpileList.js`).

---

## Tests

Unit tests live in `__tests__/` and mirror the source structure. The project uses **Jest**.

```bash
npm test                # Run all tests
npm run test:watch      # Watch mode
npm run test:coverage   # Coverage report
npm run test:ci         # dashboard install/build/Vitest + lint + i18n/version parity + Jest 100% coverage (same as CI)
npm run i18n:check      # en/es/fr/ru/zh-cn key parity
```

CI (`.github/workflows/integration.yaml`) runs lint, i18n and version parity, the dashboard build and Vitest, then Jest with a 100% global coverage threshold. New tests under `__tests__/` are picked up automatically.

Manual smoke after upgrades: checklist in [docs/MIGRATION.md](docs/MIGRATION.md).

When adding new features, please add or update the corresponding test file. Tests should mock all external dependencies (database, Discord API, translations) and test the handler logic in isolation.

---

## Code Style

The project uses **ESLint** with the configuration defined in `eslint.config.js`. Key conventions:

- Tabs for indentation.
- Single quotes for strings.
- Always use `async/await` over raw Promise chains.
- Handle interaction errors explicitly: check `interaction.replied` or `interaction.deferred` before calling `reply` or `followUp`.
- Do not leave `console.log` calls in production code; use `console.error` only for genuine errors.

Run the linter:

```bash
npm run lint    # Check
npm run fix     # Auto-fix
```

---

## Submitting a Pull Request

- Target the `main` branch.
- Keep your PR focused: one feature or fix per PR.
- Write a clear description of what the PR does and why.
- Make sure all tests pass and there are no lint errors.
- If your PR adds or changes user-facing behaviour, update the relevant section in `README.md` and [docs/USAGE.md](docs/USAGE.md) when needed.

We review all contributions and will provide feedback as soon as possible. Thank you!
