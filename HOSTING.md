# Hosting Cofger

Cofger (coffee logger) is designed to run on Cloudflare Pages with Pages Functions and D1. Resend sends passwordless sign-in emails.

## Before you start

You will need:

- A Cloudflare account with Workers and Pages enabled.
- A Resend account and a verified sending domain.
- The project available in a GitHub repository if you want Cloudflare to build and deploy automatically from Git.
- Node.js and npm if you plan to run the setup commands locally.

If you already created Cloudflare resources under the old name, these source changes do not rename them. For an existing `stillroom-db`, keep its current `database_id` and set `database_name` in `wrangler.jsonc` to its actual name; do not create an empty `cofger-db` and point to it unless you are intentionally migrating data. Do not delete the old database before verifying a backup. Rename or recreate the Pages project separately, then make sure `APP_ORIGIN` matches its deployed URL.

## 1. Create the D1 database

From the project directory, authenticate Wrangler and create the database:

```sh
npx wrangler login
npm run db:create
```

Wrangler prints a `database_id`. Replace the all-zero placeholder for `database_id` in `wrangler.jsonc` with that value. Keep the database name (`cofger-db`) and binding (`DB`).

Apply the initial schema to the remote database:

```sh
npm run db:migrate:remote
```

Commit the updated `wrangler.jsonc` to the repository before the first Pages deployment. The database ID is an identifier, not a credential; never put API keys or other secrets in this file.

## 2. Connect the repository to Cloudflare Pages

In the Cloudflare dashboard:

1. Open **Workers & Pages** and create a Pages application from your Git repository.
2. Select the repository and production branch.
3. Use the repository root as the root directory.
4. Set the build command to `npm run build` and the build output directory to `dist`.
5. Deploy the project.

The Pages Functions in `functions/` and the D1 binding in `wrangler.jsonc` provide the API and database connection. Keep that Wrangler configuration as the source of truth for the binding.

Alternatively, after creating the Pages project named `cofger`, you can deploy from the project directory with:

```sh
npm run deploy
```

## 3. Configure sign-in email

In the Resend dashboard, add a sending domain and complete its DNS verification. Create an API key for sending mail. Set the following in the Cloudflare Pages project under **Settings → Variables and Secrets** for the **Production** environment:

| Name | Type | Value |
| --- | --- | --- |
| `APP_ORIGIN` | Variable | The deployed site's exact HTTPS origin, for example `https://cofger.pages.dev` |
| `EMAIL_FROM` | Variable | A sender on the verified domain, for example `Cofger <hello@example.com>` |
| `RESEND_API_KEY` | Secret | The API key created in Resend |

Use the actual deployed origin without a path. If you add a custom domain later, update `APP_ORIGIN` to that domain's HTTPS origin and redeploy. Configure separate values for Preview deployments if you intend to test sign-in there.

Do not commit `RESEND_API_KEY`, `.dev.vars`, or real credentials. `.dev.vars` is gitignored; `.dev.vars.example` contains placeholders only. Production sign-in requires the Resend variables. The local development command enables a local-only sign-in bypass and does not send email.

## 4. Verify the deployment

After deployment:

1. Open the production URL and request a sign-in link using an email address you can access.
2. Follow the link and confirm the journal loads.
3. Add a test water entry and coffee bag, log a brew, refresh, and confirm the data persists.
4. Sign out and confirm a new sign-in is required to access the journal.
5. Check the Cloudflare Pages deployment logs and Resend email logs if sign-in or API requests fail.

The journal is stored in D1. Keep the database ID and migration files available for future deployments. When a later change adds a migration, apply it to the remote database before deploying code that depends on the new schema:

```sh
npm run db:migrate:remote
```

Cloudflare and Resend quotas and pricing can change. Check their current limits before relying on free-tier capacity for production use.
