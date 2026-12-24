# Agent Contract

Public CLI `@dinkuskit/create` (`npm create @dinkuskit@latest`) — zero-dependency scaffolder for zero-patch, sandboxed EmDash + DinkusKit commerce stores. Treat every committed byte as public. Org direction and contribution rules: https://github.com/dinkuskit/.github.

## Verify first

Requires Node `>=24.15.0 <25` (`.nvmrc`: `24.22.0`) and `pnpm` `11.x` for E2E:

```sh
npm run build
npm test
npm run test:e2e    # set DINKUS_CREATE_E2E_NO_INSTALL=1 to skip pnpm install
npm pack --dry-run
```

## Hard boundaries & traps

- **Pinned template integrity**: `src/template-pin.mjs` (`TEMPLATE_PIN`) pins one immutable `dinkuskit/template-store` commit SHA and tarball SHA-256. Never bypass SHA-256 or unsafe tar-path verification.
- **Zero-patch & strip list**: `assertZeroPatches` must reject `patches/`, `patchedDependencies`, and `emdash`/`patch-package` lifecycle hooks. `STRIP_TOP_LEVEL_PATHS` strips internal governance dirs (including template `AGENTS.md`) from scaffolded stores.
- **`.env` key hygiene**: `writeEnvFile` writes mode `0600`, preserves valid `EMDASH_ENCRYPTION_KEY`, and never prints the key to stdout/stderr. Put nothing else in it: the template reads `EMDASH_SITE_URL` and `DINKUS_STOREFRONT_PROFILE` from `.env`, and a fixed address breaks the first admin's passkey. E2E proves the passkey on a running store.
- **Zero runtime deps & compat**: Keep zero `dependencies` in `package.json`; keep deprecated `--payments` accepted with a stderr note.

## Gates

Automated review is evidence, not merge authority. Never publish to npm, push release tags, deploy, or merge without explicit owner approval.
