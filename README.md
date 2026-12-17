# `@dinkuskit/create`

Scaffold a zero-patch, sandboxed **EmDash + DinkusKit** commerce store in 60 seconds.

```bash
npm create @dinkuskit@latest my-store
cd my-store
pnpm dev:fresh
```

Then open **`http://127.0.0.1:4321`** (storefront with seeded demo products) and **`http://127.0.0.1:4321/_emdash/admin`**.

## Why DinkusKit

- **Zero EmDash monkey-patches:** Runs true sandboxed EmDash Registry plugins (`@dinkuskit/commerce`, `@dinkuskit/payments`, `@dinkuskit/ship`) via workerd/Miniflare — no `patches/` or `emdash` dist patching.
- **Modular & multi-processor:** Stripe + Authorize.net ready (boots locally with zero API keys).
- **Reproducible pin:** Every `@dinkuskit/create` release embeds an exact `dinkuskit/template-store` commit SHA and verifies the tarball's SHA-256 before extraction.

## CLI Options

```text
npm create @dinkuskit@latest [directory] [options]

  -y, --yes                         Accept defaults without prompting
  --no-install                      Skip pnpm install
  --payments <stripe|authnet|both>  Seed local .env placeholders (default: both)
  -v, --version                     Print version
  -h, --help                        Show help
```

## Requirements

- **Node.js `>=24.15.0 <25`** (pinned `.nvmrc`: `24.22.0`)
- **`pnpm` `11.x`** (`corepack enable` or `npm i -g pnpm`)

## Links

- Website & docs: https://dinkuskit.com
- Core plugins: [`@dinkuskit/commerce`](https://www.npmjs.com/package/@dinkuskit/commerce) · [`@dinkuskit/payments`](https://www.npmjs.com/package/@dinkuskit/payments) · [`@dinkuskit/ship`](https://www.npmjs.com/package/@dinkuskit/ship)
- Store template: https://github.com/dinkuskit/template-store
