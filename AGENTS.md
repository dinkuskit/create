# Agent Contract

Public CLI `@dinkuskit/create` (`npm create @dinkuskit@latest`) — zero-dependency scaffolder for zero-patch, sandboxed EmDash + DinkusKit commerce stores. Treat every committed byte as public. Org direction and contribution rules: https://github.com/dinkuskit/.github.

## Verify first

Requires Node `>=24.15.0 <25` (`.nvmrc`: `24.22.0`) and `pnpm` `11.x` for E2E:

```sh
npm run build                 # also verifies starter/ against its manifest
npm test
npm run test:scaffold-proof   # the packed CLI outside any repo, with git and the network trapped
npm run test:e2e              # DINKUS_CREATE_E2E_NO_INSTALL=1 skips pnpm install in these last two
npm pack --dry-run
```

## Hard boundaries & traps

- **Embedded starter integrity**: `starter/starter.tar.gz` holds the store's files from one `dinkuskit/template-store` commit, and `starter/manifest.json` describes it. Change them only with `scripts/import-starter-artifact.mjs`. `npm run build`, `prepack`, and the CLI each verify the SHA-256, and the CLI refuses links and unsafe paths before it writes anything. Never bypass those checks, and never make the CLI download the store or run `git`.
- **Zero-patch & merchant files**: `assertZeroPatches` must reject `patches/`, `patchedDependencies`, and `emdash`/`patch-package` lifecycle hooks. `MERCHANT_PATHS` in the import script lists what a store is made of. The template's internal paths, its own `AGENTS.md` included, never enter the archive, so nothing is stripped at run time.
- **Starter releases**: the Sync starter artifact workflow opens a PR from a stable template-store release that has `starter.tar.gz` and `manifest.json` as assets. It never merges or publishes.
- **`.env` key hygiene**: `writeEnvFile` writes mode `0600`, preserves valid `EMDASH_ENCRYPTION_KEY`, and never prints the key to stdout/stderr. Put nothing else in it: the template reads `EMDASH_SITE_URL` and `DINKUS_STOREFRONT_PROFILE` from `.env`, and a fixed address breaks the first admin's passkey. E2E proves the passkey on a running store.
- **Zero runtime deps & compat**: Keep zero `dependencies` in `package.json`; keep deprecated `--payments` accepted with a stderr note.

## Gates

Automated review is evidence, not merge authority. Never publish to npm, push release tags, deploy, or merge without explicit owner approval.
