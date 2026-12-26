# `@dinkuskit/create`

Scaffold a zero-patch, sandboxed **EmDash + DinkusKit** commerce store.

```bash
npm create @dinkuskit@latest my-store
cd my-store
pnpm dev
```

Then open `http://localhost:4321/_emdash/admin` and [create the first admin](#create-the-first-admin). Commerce, Payments, and Email are installed from npm and mounted in EmDash's sandbox by default — no GitHub cloning or plugin builds on first start.

You need Node.js 24 and pnpm ([exact versions](#requirements)). For scripts and CI, see [Interactive or scripted](#interactive-or-scripted). These steps are for `0.2.0` and newer; `npm create @dinkuskit@latest -- --version` shows which version you get.

## Create the first admin

1. Run `pnpm dev` and leave it running.
2. Open `http://localhost:4321/_emdash/admin`. If `pnpm dev` shows another port in its `Local` line, use that one.
3. Name your site and choose **Sample content** or **Empty site**, then enter your email and name.
4. Choose **Create passkey**. The passkey is how you sign in; there is no password.
5. Choose **Open the dashboard**. You are now the store's Administrator.

**Always use `localhost`.** On some computers `pnpm dev` also prints `127.0.0.1` links. Browsers refuse to make your admin passkey there, and the page says `Security error. Make sure you're on a secure connection.` Open the same page on `localhost` and go through setup again; there is nothing to reset.

**Leave `EMDASH_SITE_URL` out of `.env`.** It ties the passkey to that one address, so setup on `localhost` fails with the same error. Since `0.2.0` the generated `.env` holds only `EMDASH_ENCRYPTION_KEY`. Your live address goes in `wrangler.jsonc` instead ([Deploying to Cloudflare](#deploying-to-cloudflare)).

While you work locally:

- `pnpm dev` keeps your local database (`.artifacts/dev`) between runs. Use it day to day.
- `pnpm dev:reset` clears `.artifacts/dev`, including the admin account, so you go through setup again.
- To try the store with demo products, run `pnpm dev:reset`, then `DINKUS_STOREFRONT_PROFILE=proof pnpm dev`.
- The `Dev bypass` link that `pnpm dev` prints signs you in as a local test admin without a passkey. It also marks setup as done, so run `pnpm dev:reset` before you create your own account.

## Deploying to Cloudflare

The live store starts fresh, with its own database and its own first admin. The account, products, and settings you made locally stay on your computer.

Before the first deploy:

- **Workers Paid required:** Sandboxed EmDash plugins use Cloudflare Worker Loader and exceed the Free plan bundle limit.
- **Settle the address first:** A passkey made on one address does not work on another. By default the store opens on `workers.dev`. To use your own domain, which must be in the same Cloudflare account, edit `wrangler.jsonc` before you create the live admin: add `"routes": [{ "pattern": "shop.example.com", "custom_domain": true }]`, and add `"EMDASH_SITE_URL": "https://shop.example.com"` to the existing `vars`.
- **Order emails:** The default `workers.dev` hostname cannot send email. Connect a custom domain with Cloudflare Email Sending or configure SMTP in Email settings to send order notifications.

Then, in the store's folder:

```bash
pnpm exec wrangler login     # sign in to Cloudflare
pnpm run deploy --dry-run    # show the account, address, and new resources; change nothing
pnpm run deploy              # not `pnpm deploy`, which is a different pnpm command
```

1. **Confirm the resources.** The first deploy asks before it creates a D1 database, an R2 bucket, and a KV namespace, and saves their IDs in `wrangler.jsonc`.
2. **Create the live admin.** The deploy ends with a one-time setup link. Paste it into your browser and go through the same setup as before; until your account exists, nobody can open the live admin without that link. It is shown only in a terminal, never in CI, so run the first deploy yourself. If you lose the link, `pnpm run deploy` makes a new one.
3. **Commit `wrangler.jsonc`.** The next deploy needs it to find your store's data, and it holds no secrets. The CLI does not set up Git, so run `git init` if you have not yet.

To publish later changes, run `pnpm run deploy` again. Checkout stays closed until you save your own Stripe or Authorize.net keys in **Store > Payment settings**; see `docs/DEPLOY.md` in your store.

## Your encryption key

The new store's `.env` holds a generated `EMDASH_ENCRYPTION_KEY`, which encrypts the secrets you save in EmDash's settings. The file is readable by your user only, git ignores it, and the key is never printed. Back it up: if you lose the key, those saved secrets cannot be read and must be entered again. The first deploy copies the key to your Worker, and later deploys never replace it.

## Why DinkusKit

- **Zero EmDash monkey-patches:** Runs true sandboxed EmDash plugins (`@dinkuskit/commerce`, `@dinkuskit/payments`, `@dinkuskit/email`, plus optional `@dinkuskit/ship`) via workerd/Miniflare — no `patches/` or `emdash` dist patching.
- **Modular & multi-processor:** Direct merchant Stripe + Authorize.net ready (starts locally with no payment keys, and `.env` needs none).
- **Reproducible starter:** Every `@dinkuskit/create` release carries your store's files inside the npm package, packed from one `dinkuskit/template-store` commit. The CLI verifies their SHA-256 before it writes anything, and prints the starter's version and digest.

## Interactive or scripted

The CLI asks one question, the folder name, and only when you run it in a terminal without one. The folder must be new or empty.

| Command | What happens |
| --- | --- |
| `npm create @dinkuskit@latest` | Asks `Store directory (my-dinkus-store):`. Press Enter for the default. |
| `npm create @dinkuskit@latest my-store` | Asks nothing. |
| `npm create @dinkuskit@latest -- --yes` | Asks nothing and uses `my-dinkus-store`. |
| `npm create @dinkuskit@latest my-store -- --no-install` | Skips `pnpm install`. Run `pnpm install --frozen-lockfile` in the store before `pnpm dev`. |

Without a terminal, as in CI, it asks nothing and uses the folder you name, or `my-dinkus-store`. An empty folder name (`""`) is refused. If it fails, it exits with code 1. The next-step `cd` line quotes the folder when the name has spaces or shell characters.

The first time, npm itself may ask `Ok to proceed? (y)` before it downloads the CLI. To answer that in advance, run `npm create --yes @dinkuskit@latest my-store`.

## CLI Options

```text
npm create @dinkuskit@latest [directory] -- [options]

  -y, --yes                         Accept defaults without prompting
  --no-install                      Skip pnpm install
  -v, --version                     Print version
  -h, --help                        Show help
```

Keep the `--`: npm takes options written before it for itself. If you write `--no-install` there, npm 11 ignores it and still installs, and npm 12 stops with `Unknown cli flag`.

`--payments` is deprecated and does nothing. Commands that still pass it print a note and continue.

## Troubleshooting

These are the errors you are most likely to see. The CLI prints each one after `Error:`.

| Message | What to do |
| --- | --- |
| `Node.js >=24.15.0 <25 is required (found v…)` | Switch to Node 24, for example with `nvm install 24`, and run the same command again. |
| `pnpm (…) is required.` | Run `npm i -g pnpm` or `corepack enable`, then the same command again. Nothing was written yet. |
| `pnpm install --frozen-lockfile failed with exit code …` | pnpm's own error is just above. Your store and its `.env` are already in place, so do not scaffold again: fix the cause, then run `pnpm install --frozen-lockfile` in the store. |
| `Target directory is not empty: …` | Choose a new folder name or clear the folder. If an earlier run stopped at `pnpm install`, keep the folder and follow the row above. |
| `Target path exists and is not a directory: …` | A file already has that name. Choose another. |
| `Starter archive SHA-256 mismatch: expected …, got …. Nothing was written.` | The starter shipped inside this package does not match its manifest, so nothing was written. Reinstall `@dinkuskit/create` (or clear npm's cache) and try again. If it keeps happening, [open an issue](https://github.com/dinkuskit/create/issues). |
| `Unknown option: …` | Use only the [options above](#cli-options). |
| `Unexpected positional argument: …` | Give one folder name, and put quotes around a name with spaces. |

## Requirements

- **Node.js `>=24.15.0 <25`** (pinned `.nvmrc`: `24.22.0`)
- **`pnpm` `11.x`** (`corepack enable` or `npm i -g pnpm`). pnpm 12 also works: inside the store it switches to the `11.x` version the store pins.

## Links

- Website & docs: https://dinkuskit.com
- Core plugins: [`@dinkuskit/commerce`](https://www.npmjs.com/package/@dinkuskit/commerce) · [`@dinkuskit/payments`](https://www.npmjs.com/package/@dinkuskit/payments) · [`@dinkuskit/email`](https://www.npmjs.com/package/@dinkuskit/email) · [`@dinkuskit/ship`](https://www.npmjs.com/package/@dinkuskit/ship)
- Store template: https://github.com/dinkuskit/template-store
