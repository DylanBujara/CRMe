# CRMe — instructions for Claude Code

CRMe is a personal CRM that looks like the iPhone Messages app. The owner is **not technical** and edits this
project only through Claude Code. Explain what you changed in plain language, avoid jargon, and always leave the
app in a working, deployed-ready state.

## What the app does
- **Top half** (`src/pages/index.astro`, `renderOrbit`): an SVG "solar system". "Me" in the center, then rings for
  **family** (inner), **inner circle** (middle), **friends** (outer). Each person's outline color shows how recently
  the owner logged an update (green = fresh, yellow = due, red = overdue — cadence in `RING_CADENCE_DAYS`,
  `src/lib/db.ts`). 🎂 = birthday within 7 days. Blue dot = unread bot message.
- **Bottom half**: a Messages-style conversation list. One thread per person + a general "CRMe" thread
  (`contact_id IS NULL`). Tapping a person on the circle or a row opens the chat screen.
- **AI bot** (`src/lib/ai.ts`): Claude replies via the Anthropic SDK with a JSON reply (structured outputs) that also
  extracts notes, profile updates (birthday, interests), new contacts and "caught up with" people.
  `src/pages/api/chat.ts` saves those to the database.
- **Nudges** (`src/lib/nudges.ts`): once per day, when the app opens, the bot posts up to 3 check-in questions
  (birthdays first, then people most overdue). Uses Claude if a key is set, otherwise template messages.
- **Login**: a single password (`APP_PASSWORD` secret) — `src/middleware.ts`, `src/lib/auth.ts`. If the secret is
  not set, the app is open to anyone with the link.

## Tech stack
- Astro 7 (server output) + `@astrojs/cloudflare` adapter → runs on **Cloudflare Workers** (worker name `crme`).
- **Cloudflare D1** (SQLite) database `crme-db`, id `5ccfaac8-d81e-4baa-a6ff-74b158f5552a`, binding `env.DB`.
  Access bindings/secrets with `import { env } from "cloudflare:workers"`.
- No UI framework: plain HTML/CSS + a `<script>` in `index.astro`. iOS look via CSS variables in
  `src/styles/global.css` (light + dark mode).
- Model: `MODEL` constant in `src/lib/ai.ts` (`claude-opus-5-5`, effort `low`). Server-side refusal fallback is on.

## Files
```
src/pages/index.astro          the whole app UI (circle, list, chat, person sheet) + client script
src/pages/login.astro          password page
src/pages/api/*                JSON endpoints (state, chat, nudges, contacts, notes, threads, login, logout)
src/lib/db.ts                  all database queries + birthday/staleness helpers
src/lib/ai.ts                  Claude prompts and JSON schemas
src/lib/nudges.ts              daily check-in logic
migrations/NNNN_name.sql       database schema changes (append-only)
wrangler.jsonc                 Cloudflare config (D1 binding)
```

## Commands
- `npm run build` — must pass before every commit.
- `npm run check` — TypeScript/Astro type check; must report 0 errors.
- Local test: `npx wrangler d1 migrations apply crme-db --local`, then `npx wrangler dev --port 8787`
  (AI replies are stubbed unless a `.dev.vars` file has `ANTHROPIC_API_KEY=...`; never commit `.dev.vars`).
  Use Playwright (pre-installed) to screenshot `http://localhost:8787` at iPhone size to verify UI changes.

## Deploying
Cloudflare **Workers Builds** is connected to the GitHub repo: every push to `main` builds and deploys automatically
(build: `npm run build`, deploy: `npx wrangler deploy`). Pushes to other branches create preview versions.
So "shipping" a change = get it onto `main` (commit on a branch → open a PR → merge, when the owner asks).

## Database changes (important)
1. Add a NEW file `migrations/000N_description.sql` (never edit an old migration).
2. Apply it to production. Preferred: the Cloudflare MCP tool `d1_database_query` with database id above, running
   the SQL, then record it so wrangler stays in sync:
   `INSERT INTO d1_migrations (name) VALUES ('000N_description.sql');`
   Alternative (needs `CLOUDFLARE_API_TOKEN`): `npm run db:migrate`.
3. Apply locally too (`npm run db:migrate:local`) before testing.
Never drop tables or delete owner data without explicit confirmation — this is their real personal data.

## Secrets (set by the owner in the Cloudflare dashboard, never in code)
Workers & Pages → `crme` → Settings → Variables and Secrets:
- `ANTHROPIC_API_KEY` — from console.anthropic.com
- `APP_PASSWORD` — the app login password
When you add a new secret, also add it to the `Cloudflare.Env` interface in `src/env.d.ts`.

## Conventions
- Keep it simple: no new frameworks or dependencies unless clearly needed.
- Keep the iPhone Messages look and feel (SF font stack, blue bubbles for the owner, grey for the bot).
- Must work well on a phone (it is primarily used on an iPhone, can be added to the home screen).
- Escape any user text inserted into HTML with `esc()` in the client script.
