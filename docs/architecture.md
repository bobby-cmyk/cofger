# Cofger architecture and user flow

This document describes the current implementation of Cofger, a mobile-first coffee journal. It covers the production stack, the local development setup, and the path from sign-in through logging a brew.

## Technology stack

| Area | Technology | Responsibility |
| --- | --- | --- |
| Frontend | React 19, TypeScript, CSS | Responsive journal UI, forms, record details, and client-side state |
| Build and development | Vite, TypeScript, Oxlint | Frontend bundling, local development server, type checks, and linting |
| Icons and export | lucide-react, JSZip | UI icons and generating a ZIP containing CSV exports |
| Hosting and API | Cloudflare Pages and Pages Functions | Serves the built frontend and handles same-origin JSON API requests |
| Database | Cloudflare D1 (SQLite) | Stores account/authentication records and each user's journal |
| Email | Resend | Sends production passwordless sign-in links |

## Production architecture

```mermaid
flowchart LR
    U[User on mobile or desktop] -->|HTTPS| P[Cloudflare Pages]
    P -->|Static assets from dist| B[React application]
    B <-->|JSON requests to /api| F[Pages Functions API]
    F <-->|D1 binding| D[(Cloudflare D1)]
    F -->|Send sign-in email| R[Resend]
    R -->|One-time sign-in link| U
```

The browser renders the React application and calls the Pages Functions API on the same origin. The Functions API uses the D1 binding configured in `wrangler.jsonc`; the browser does not connect to D1 directly.

The API stores account, magic-link, session, and rate-limit data in dedicated D1 tables. Journal content is stored as one JSON document per user in `journals.data_json`. The document contains coffee bags, water, recipes, gear, gear profiles, brews, preferences, and last-used selections.

Authentication uses passwordless email links. Link tokens and session tokens are stored in D1 as SHA-256 hashes. A successful verification creates an HttpOnly, SameSite=Lax session cookie. Sign-in links expire after 15 minutes and are single-use; sessions expire after 30 days. Production link delivery uses Resend. Users can delete their account from Settings; this removes their journal, account, sessions, magic links, and login request records.

Legacy local journal data is associated with a signed-in account when that account already has a cloud journal. A local copy marked for another account is preserved but is not offered for import.

## Local development architecture

```mermaid
flowchart LR
    B[Browser] -->|Frontend| V[Vite on 127.0.0.1:5173]
    B -->|/api requests| V
    V -->|Proxy /api| W[Wrangler Pages dev on 127.0.0.1:8788]
    W -->|Pages Functions| F[Local API runtime]
    F -->|DB binding| D[(Local D1 emulator)]
    W -. Local-only auth bypass .-> F
```

`npm run dev` builds the app, starts Wrangler Pages dev, and starts Vite. Vite serves the frontend and proxies `/api` requests to Wrangler. The local D1 emulator persists its state under `.wrangler/`. Local development enables a sign-in bypass, so it does not send email; production does not use this bypass.

## User flow

```mermaid
flowchart TD
    A[Open Cofger] --> B{Existing session?}
    B -->|Yes| E[Load journal from API]
    B -->|No| C[Enter email]
    C --> D[Request sign-in link]
    D --> R[Resend emails one-time link]
    R --> G[Open link]
    G --> H[Verify token and create session]
    H --> E
    E --> I{Cloud journal exists?}
    I -->|Yes| J[Open journal]
    I -->|No, local data exists| K{Import local data or start fresh?}
    I -->|No local data| L[Create empty journal]
    K -->|Import| M[Save selected journal to cloud]
    K -->|Start fresh| L
    L --> J
    M --> J
    J --> N[Complete brew setup]
    N --> O[Log brews and review coffee history]
    O --> P[Export CSVs or update settings]
    P --> Q[Save and sign out]
```

### First-time brew setup

The Brew setup checklist guides a new user through:

1. Add at least one brewer, kettle, grinder, and scale.
2. Create a gear profile with one saved item of each type.
3. Add a recipe.
4. Add water.
5. Add a coffee bag.

The form prevents brewing without a coffee bag, water, recipe, and gear profile. A profile requires one saved brewer, kettle, grinder, and scale.

### Logging and managing brews

1. Open a coffee bag and choose **Log brew**.
2. Select water, recipe, and gear profile. A new brew defaults to the selections on the chronologically latest brew, or the first available option when there is no matching recent selection. Editing an older brew does not change these defaults unless its brew date becomes the latest.
3. Record dose, water amount, temperature, drawdown, grind setting, tasting notes, comments, rating, and next steps. Temperature is stored in Celsius and converted for the selected display preference.
4. Save the brew. Journal changes are sent to the API after a short debounce. The latest-dated brew determines the “Last used” recipe/profile and the selections for a new brew.
5. Revisit coffee bags and brew details to review history, or edit and delete records from their detail views.

Brews link to their recipe and gear profile rather than storing snapshots. Editing a recipe or profile therefore changes how older brews that reference it are displayed.

Users can also manage water, recipes, gear, gear profiles, currency, and temperature preference, and view the email associated with their account. Settings also provides permanent account deletion. The CSV export is generated in the browser as a ZIP with separate files for coffee bags, water, recipes, gear, gear profiles, brews, and preference settings.

## Current scope

The current data model and UI cover home coffee equipment, ingredients, recipes, and brews. Cafe tasting records, maps, and spending/liking analytics are not part of the current implementation.
