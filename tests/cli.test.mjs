import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  assertZeroPatches,
  checkNodeVersion,
  parseArgs,
  renderEnvFile,
  scaffoldStore,
  toPackageSlug,
} from "../src/cli.mjs";

test("parseArgs parses flags and positional target", () => {
  const parsed = parseArgs(["my-shop", "--yes", "--no-install", "--payments", "authnet"]);
  assert.equal(parsed.targetDir, "my-shop");
  assert.equal(parsed.yes, true);
  assert.equal(parsed.noInstall, true);
  assert.equal(parsed.payments, "authnet");
});

test("parseArgs rejects invalid payments value and unknown flags", () => {
  assert.throws(() => parseArgs(["--payments", "paypal"]), /Invalid --payments/);
  assert.throws(() => parseArgs(["--unknown-flag"]), /Unknown option/);
});

test("checkNodeVersion enforces >=24.15.0 <25", () => {
  assert.doesNotThrow(() => checkNodeVersion("24.15.0"));
  assert.doesNotThrow(() => checkNodeVersion("24.22.1"));
  assert.throws(() => checkNodeVersion("22.14.0"), /Node\.js >=24\.15\.0 <25/);
  assert.throws(() => checkNodeVersion("24.14.9"), /Node\.js >=24\.15\.0 <25/);
  assert.throws(() => checkNodeVersion("25.0.0"), /Node\.js >=24\.15\.0 <25/);
});

test("toPackageSlug normalizes arbitrary folder names", () => {
  assert.equal(toPackageSlug("/tmp/My Cool Store!"), "my-cool-store");
  assert.equal(toPackageSlug("/tmp/---"), "my-dinkus-store");
});

test("renderEnvFile includes requested payment placeholders", () => {
  const stripeOnly = renderEnvFile({ payments: "stripe" });
  assert.match(stripeOnly, /STRIPE_SECRET_KEY/);
  assert.doesNotMatch(stripeOnly, /AUTHNET_API_LOGIN_ID/);

  const authnetOnly = renderEnvFile({ payments: "authnet" });
  assert.match(authnetOnly, /AUTHNET_API_LOGIN_ID/);
  assert.doesNotMatch(authnetOnly, /STRIPE_SECRET_KEY/);

  const both = renderEnvFile({ payments: "both" });
  assert.match(both, /STRIPE_SECRET_KEY/);
  assert.match(both, /AUTHNET_API_LOGIN_ID/);
  assert.match(both, /DINKUS_STOREFRONT_PROFILE=proof/);
});

test("assertZeroPatches rejects patches/ and patchedDependencies and emdash postinstall", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-zp-"));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "ok-store", scripts: { dev: "astro dev" } }),
    );
    assert.doesNotThrow(() => assertZeroPatches(dir));

    fs.mkdirSync(path.join(dir, "patches"));
    assert.throws(() => assertZeroPatches(dir), /patches\//);
    fs.rmSync(path.join(dir, "patches"), { recursive: true });

    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "bad", pnpm: { patchedDependencies: { emdash: "patches/a.patch" } } }),
    );
    assert.throws(() => assertZeroPatches(dir), /patchedDependencies/);

    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "bad", scripts: { postinstall: "node patch-emdash.js" } }),
    );
    assert.throws(() => assertZeroPatches(dir), /lifecycle script/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scaffoldStore refuses non-empty target directory and bad SHA-256", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-nonempty-"));
  try {
    fs.writeFileSync(path.join(dir, "existing.txt"), "keep");
    await assert.rejects(
      () => scaffoldStore({ targetDir: dir, payments: "both", noInstall: true }),
      /not empty/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const badTar = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-badsha-"));
  const target = path.join(badTar, "store");
  const fakeTgz = path.join(badTar, "fake.tar.gz");
  fs.writeFileSync(fakeTgz, "not-the-pinned-tarball");
  try {
    await assert.rejects(
      () =>
        scaffoldStore({
          targetDir: target,
          payments: "both",
          noInstall: true,
          tarballPath: fakeTgz,
        }),
      /SHA-256 mismatch/,
    );
  } finally {
    fs.rmSync(badTar, { recursive: true, force: true });
  }
});
