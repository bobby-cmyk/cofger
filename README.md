# Cofger

Cofger means coffee logger: a minimal, mobile-first journal for recording coffee bags, water, recipes, gear setups, and home brews.

## Local development

Requirements: Node.js and npm.

From the project directory, install dependencies, create the local D1 schema, and start the app:

```sh
npm install
npm run db:migrate:local
npm run dev
```

Open `http://127.0.0.1:5173`. The Vite frontend proxies `/api` requests to the local Cloudflare Pages Functions runtime on port `8788`.

Local development uses Wrangler's D1 emulator, backed by a local SQLite database. Its state is kept in the ignored `.wrangler/` directory, separate from any Cloudflare database, and persists across app restarts. Removing `.wrangler/` deletes the local database.

Sign-in is bypassed only in the local Wrangler command: enter any valid email address to create a local session. No email is sent, and no Resend credentials are needed. Production sign-in still requires `RESEND_API_KEY`, `EMAIL_FROM`, and a verified sender. Press `Ctrl+C` in the terminal to stop the development servers.

## Cloudflare deployment

For a step-by-step setup, including D1 creation, Git-based Pages deployment, Resend configuration, and production checks, see [HOSTING.md](./HOSTING.md).

For the technology stack, architecture diagrams, and user flow, see [docs/architecture.md](./docs/architecture.md).

1. Authenticate Wrangler with `npx wrangler login`.
2. Create a D1 database with `npm run db:create`.
3. Replace the placeholder `database_id` in `wrangler.jsonc` with the ID returned by Cloudflare.
4. Apply the schema with `npm run db:migrate:remote`.
5. Create a Pages project named `cofger`, or connect this repository to a Pages project with build command `npm run build` and output directory `dist`.
6. In the Pages project settings, add `APP_ORIGIN` as the exact HTTPS origin for your deployed site, add `EMAIL_FROM` as a sender address verified with Resend, and add `RESEND_API_KEY` as a secret.
7. Deploy with `npm run deploy` or use the connected Pages build.

The Wrangler configuration binds the Pages Functions to D1. The API stores each user's journal as one JSON document in D1; authentication tokens and session tokens are stored only as SHA-256 hashes. Magic links expire after 15 minutes, are single-use, and create an HttpOnly, SameSite=Lax session cookie that expires after 30 days. Sign-in link requests are limited to three per email address per 15 minutes.

On first sign-in, if this browser has a local journal and the cloud account does not yet have one, Cofger asks whether to import it or start fresh. The browser copy is cleared only after the selected data is successfully saved to the cloud. If a cloud journal already exists, any unowned local copy is associated with that account; a copy marked for another account is preserved but not offered for import.

The current free tiers should cover a small personal journal: Cloudflare D1's Workers Free plan lists 5 million rows read per day, 100,000 rows written per day, and 5 GB of total storage; Resend Free lists 3,000 transactional emails per month with a 100-email daily limit. [Check current D1 limits](https://developers.cloudflare.com/d1/platform/pricing/) and [Resend pricing](https://resend.com/pricing), since quotas can change and requests stop working when free limits are reached.

## Journal features

- Track gear, profile, recipe, water, and coffee-bag setup progress before brewing.
- Manage water on its own tab, recorded by name or kind.
- View the signed-in email and set temperature units and journal currency in settings; new journals default to Celsius and SGD.
- Permanently delete the account and all associated journal and sign-in data from settings.
- Add coffee bags with generated, editable names; suggested origin, processing, varietal, and tasting-note options that still allow custom text; and derived cost per gram.
- Mark coffee bags finished or active with a toggle; finished bags are dimmed and cannot be used for new brews.
- Open a coffee bag to see its origin, process, varietals, storage, purchase details, and connected brew history.
- Add gear with optional purchase prices and dates; gear profiles record the brewer, kettle, grinder, and scale used.
- Create profiles by selecting one brewer, kettle, grinder, and scale from saved gear.
- Keep recipes independent from gear profiles, with descriptions and free-form brew instructions.
- Log a brew from a coffee bag, defaulting to selections from the chronologically latest brew when available.
- Track dose, water, temperature, drawdown, grind setting, tasting notes, rating, and next steps.
- Export the journal as a ZIP containing related CSV files.
