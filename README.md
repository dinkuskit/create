# `@dinkuskit/create`

Scaffold a zero-patch, sandboxed **EmDash + DinkusKit** commerce store.

```bash
npm create @dinkuskit@latest my-store
cd my-store
pnpm dev
```

Then open the address it prints, and `/_emdash/admin` to set up the store. The first start takes longer because it fetches and builds the store's plugins.

- `pnpm dev` keeps your local database (`.artifacts/dev`) between runs. Use it day to day.
- `pnpm dev:fresh` **deletes** that database and starts over with demo products. Use it only for a throwaway look.

## Your encryption key

The new store's `.env` holds a generated `EMDASH_ENCRYPTION_KEY`, which encrypts the secrets you save in EmDash's settings. The file is readable by your user only, git ignores it, and the key is never printed. Back it up: if you lose the key, those saved secrets cannot be read and must be entered again.

## Why DinkusKit

- **Zero EmDash monkey-patches:** Runs true sandboxed EmDash Registry plugins (`@dinkuskit/commerce`, `@dinkuskit/payments`, `@dinkuskit/ship`) via workerd/Miniflare — no `patches/` or `emdash` dist patching.
- **Modular & multi-processor:** Stripe + Authorize.net ready (starts locally with no payment keys, and `.env` needs none).
- **Reproducible pin:** Every `@dinkuskit/create` release embeds an exact `dinkuskit/template-store` commit SHA and verifies the tarball's SHA-256 before extraction.

## CLI Options

```text
npm create @dinkuskit@latest [directory] [options]

  -y, --yes                         Accept defaults without prompting
  --no-install                      Skip pnpm install
  -v, --version                     Print version
  -h, --help                        Show help
```

`--payments` is deprecated and does nothing. Commands that still pass it print a note and continue.

## Requirements

- **Node.js `>=24.15.0 <25`** (pinned `.nvmrc`: `24.22.0`)
- **`pnpm` `11.x`** (`corepack enable` or `npm i -g pnpm`)

## Links

- Website & docs: https://dinkuskit.com
- Core plugins: [`@dinkuskit/commerce`](https://www.npmjs.com/package/@dinkuskit/commerce) · [`@dinkuskit/payments`](https://www.npmjs.com/package/@dinkuskit/payments) · [`@dinkuskit/ship`](https://www.npmjs.com/package/@dinkuskit/ship)
- Store template: https://github.com/dinkuskit/template-store
