# `@dinkuskit/create`

Scaffold a zero-patch, sandboxed **EmDash + DinkusKit** commerce store.

```bash
npm create @dinkuskit@latest my-store
cd my-store
pnpm dev
```

Open the `Local` address it prints (`http://localhost:4321`), then `/_emdash/admin` to set up the store. Use `localhost`, not the `127.0.0.1` link it also prints: browsers refuse to make your admin passkey there. Commerce, Payments, and Email are installed from npm and mounted in EmDash's sandbox by default — no GitHub cloning or plugin builds on first start.

- `pnpm dev` keeps your local database (`.artifacts/dev`) between runs. Use it day to day.
- `pnpm dev:reset` clears `.artifacts/dev`.
- To try the store with demo products, run `pnpm dev:reset`, then `DINKUS_STOREFRONT_PROFILE=proof pnpm dev`.
- `pnpm run deploy` (not `pnpm deploy`) provisions resources and deploys the store to your Cloudflare account.

## Deploying to Cloudflare

- **Workers Paid required:** Sandboxed EmDash plugins use Cloudflare Worker Loader and exceed the Free plan bundle limit.
- **Order emails:** The default `workers.dev` hostname cannot send email. Connect a custom domain with Cloudflare Email Sending or configure SMTP in Email settings to send order notifications.

## Your encryption key

The new store's `.env` holds a generated `EMDASH_ENCRYPTION_KEY`, which encrypts the secrets you save in EmDash's settings. The file is readable by your user only, git ignores it, and the key is never printed. Back it up: if you lose the key, those saved secrets cannot be read and must be entered again.

## Why DinkusKit

- **Zero EmDash monkey-patches:** Runs true sandboxed EmDash plugins (`@dinkuskit/commerce`, `@dinkuskit/payments`, `@dinkuskit/email`, plus optional `@dinkuskit/ship`) via workerd/Miniflare — no `patches/` or `emdash` dist patching.
- **Modular & multi-processor:** Direct merchant Stripe + Authorize.net ready (starts locally with no payment keys, and `.env` needs none).
- **Reproducible pin:** Every `@dinkuskit/create` release embeds an exact `dinkuskit/template-store` commit SHA and verifies the tarball's SHA-256 before extraction.

## CLI Options

```text
npm create @dinkuskit@latest [directory] -- [options]

  -y, --yes                         Accept defaults without prompting
  --no-install                      Skip pnpm install
  -v, --version                     Print version
  -h, --help                        Show help
```

Keep the `--`: npm takes options written before it for itself, so `--no-install` without it still installs.

`--payments` is deprecated and does nothing. Commands that still pass it print a note and continue.

## Requirements

- **Node.js `>=24.15.0 <25`** (pinned `.nvmrc`: `24.22.0`)
- **`pnpm` `11.x`** (`corepack enable` or `npm i -g pnpm`)

## Links

- Website & docs: https://dinkuskit.com
- Core plugins: [`@dinkuskit/commerce`](https://www.npmjs.com/package/@dinkuskit/commerce) · [`@dinkuskit/payments`](https://www.npmjs.com/package/@dinkuskit/payments) · [`@dinkuskit/email`](https://www.npmjs.com/package/@dinkuskit/email) · [`@dinkuskit/ship`](https://www.npmjs.com/package/@dinkuskit/ship)
- Store template: https://github.com/dinkuskit/template-store
