import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertZeroPatches } from "../src/cli.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, "..", "bin", "create.mjs");

test("end-to-end scaffold verifies pinned tarball, zero patches, .env, and installs within its time budget", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-create-e2e-"));
  const target = path.join(root, "smoke-store");
  const skipInstall = process.env.DINKUS_CREATE_E2E_NO_INSTALL === "1";

  try {
    const args = [BIN_PATH, target, "--yes", "--payments", "both"];
    if (skipInstall) args.push("--no-install");

    const started = Date.now();
    const res = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 90000 });
    const elapsedSec = (Date.now() - started) / 1000;

    assert.equal(
      res.status,
      0,
      `CLI failed (exit ${res.status}):\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`,
    );
    const budgetSec = Number(process.env.DINKUS_CREATE_E2E_BUDGET_SEC || 90);
    assert.ok(
      elapsedSec < budgetSec,
      `Expected scaffold under ${budgetSec}s budget, took ${elapsedSec.toFixed(1)}s`,
    );

    assertZeroPatches(target);
    assert.ok(fs.existsSync(path.join(target, "package.json")));
    assert.ok(fs.existsSync(path.join(target, "pnpm-lock.yaml")));
    assert.ok(fs.existsSync(path.join(target, "astro.config.mjs")));
    assert.ok(fs.existsSync(path.join(target, "seed", "seed.json")));
    assert.ok(fs.existsSync(path.join(target, ".env")));
    assert.ok(!fs.existsSync(path.join(target, ".grilltrack")), ".grilltrack must be stripped");
    assert.ok(!fs.existsSync(path.join(target, ".github")), ".github must be stripped");

    const pkg = JSON.parse(fs.readFileSync(path.join(target, "package.json"), "utf8"));
    assert.equal(pkg.name, "smoke-store");
    assert.equal(pkg.scripts?.dev, "astro dev");
    assert.equal(pkg.scripts?.deploy, "node scripts/deploy.mjs");
    for (const dep of ["@dinkuskit/commerce", "@dinkuskit/payments", "@dinkuskit/email", "@dinkuskit/courier"]) {
      assert.ok(pkg.dependencies?.[dep], `scaffolded package.json must pin ${dep}`);
    }

    assert.match(res.stderr, /^Note: --payments is deprecated[^\n]*$/m);
    assert.doesNotMatch(res.stdout + res.stderr, /emdash_enc_v1_/, "the key must never be printed");

    const envText = fs.readFileSync(path.join(target, ".env"), "utf8");
    assert.match(envText, /EMDASH_SITE_URL=http:\/\/127\.0\.0\.1:4321/);
    assert.match(envText, /^EMDASH_ENCRYPTION_KEY=emdash_enc_v1_[A-Za-z0-9_-]{43}$/m);
    assert.doesNotMatch(envText, /STRIPE|AUTHNET/);
    assert.equal(fs.statSync(path.join(target, ".env")).mode & 0o777, 0o600);

    if (!skipInstall) {
      assert.ok(fs.existsSync(path.join(target, "node_modules")), "node_modules must be installed");
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
