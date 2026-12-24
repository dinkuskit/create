import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseEnv } from "node:util";
import {
  assertZeroPatches,
  checkNodeVersion,
  formatHelp,
  generateEncryptionKey,
  main,
  parseArgs,
  renderEnvFile,
  scaffoldStore,
  toPackageSlug,
  writeEnvFile,
} from "../src/cli.mjs";

test("parseArgs parses flags and positional target", () => {
  const parsed = parseArgs(["my-shop", "--yes", "--no-install"]);
  assert.equal(parsed.targetDir, "my-shop");
  assert.equal(parsed.yes, true);
  assert.equal(parsed.noInstall, true);
  assert.equal(parsed.paymentsFlag, false);
});

test("parseArgs rejects unknown flags", () => {
  assert.throws(() => parseArgs(["--unknown-flag"]), /Unknown option/);
});

test("parseArgs still accepts the deprecated --payments, with or without its old value", () => {
  for (const flag of [["--payments", "stripe"], ["--payments", "authnet"], ["--payments", "both"], ["--payments=both"], ["--payments=paypal"], ["--payments"]]) {
    const parsed = parseArgs([...flag, "my-shop", "--yes"]);
    assert.equal(parsed.targetDir, "my-shop", flag.join(" "));
    assert.equal(parsed.yes, true);
    assert.equal(parsed.paymentsFlag, true);
  }
  assert.doesNotMatch(formatHelp(), /payments/);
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

test("renderEnvFile has the local settings and no payment placeholders", () => {
  const env = renderEnvFile();
  assert.match(env, /^EMDASH_SITE_URL=http:\/\/127\.0\.0\.1:4321$/m);
  assert.match(env, /^DINKUS_STOREFRONT_PROFILE=proof$/m);
  assert.doesNotMatch(env, /STRIPE|AUTHNET/);
});

const KEY = /^emdash_enc_v1_[A-Za-z0-9_-]{43}$/;
function envDir(content, mode = 0o644) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-env-"));
  const file = path.join(dir, ".env");
  if (content !== undefined) {
    fs.writeFileSync(file, content);
    fs.chmodSync(file, mode);
  }
  return {
    dir,
    read: () => fs.readFileSync(file, "utf8"),
    mode: () => fs.statSync(file).mode & 0o777,
    done: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("generateEncryptionKey makes EmDash's format: 32 random bytes in canonical base64url", () => {
  const key = generateEncryptionKey();
  assert.match(key, KEY);
  const body = key.slice("emdash_enc_v1_".length);
  assert.equal(Buffer.from(body, "base64url").length, 32);
  assert.equal(Buffer.from(body, "base64url").toString("base64url"), body);
  assert.notEqual(generateEncryptionKey(), key);
});

test("writeEnvFile creates an owner-only .env with one key", () => {
  const env = envDir();
  try {
    assert.equal(writeEnvFile(env.dir), "created");
    assert.equal(env.mode(), 0o600);
    assert.match(parseEnv(env.read()).EMDASH_ENCRYPTION_KEY, KEY);
    assert.equal(env.read().match(/EMDASH_ENCRYPTION_KEY=/g).length, 1);
    const first = env.read();
    assert.equal(writeEnvFile(env.dir), "kept");
    assert.equal(env.read(), first);
  } finally {
    env.done();
  }
});

test("writeEnvFile keeps a key EmDash would load, in any spelling dotenv reads, and closes the file", () => {
  const [one, two] = [generateEncryptionKey(), generateEncryptionKey()];
  for (const line of [`EMDASH_ENCRYPTION_KEY=${one}`, `EMDASH_ENCRYPTION_KEY="${one}"`, `export EMDASH_ENCRYPTION_KEY=${one}`, `EMDASH_ENCRYPTION_KEY=${one},${two}`]) {
    const env = envDir(`OTHER=1\n${line}\n`);
    try {
      assert.equal(writeEnvFile(env.dir), "kept");
      assert.equal(env.read(), `OTHER=1\n${line}\n`);
      assert.equal(env.mode(), 0o600);
    } finally {
      env.done();
    }
  }
});

test("writeEnvFile replaces an empty or unusable key and keeps every other line", () => {
  // 43 characters whose last one carries stray bits: EmDash refuses it.
  const nonCanonical = `emdash_enc_v1_${"A".repeat(42)}B`;
  for (const value of ["", "replace_me", "emdash_enc_v1_short", nonCanonical, `${generateEncryptionKey()},broken`]) {
    const env = envDir(`BEFORE=1\nEMDASH_ENCRYPTION_KEY=${value}\nAFTER=2`);
    try {
      assert.equal(writeEnvFile(env.dir), "created", value);
      const { EMDASH_ENCRYPTION_KEY: key, ...rest } = parseEnv(env.read());
      assert.match(key, KEY);
      assert.deepEqual({ ...rest }, { BEFORE: "1", AFTER: "2" });
      assert.equal(env.read().match(/EMDASH_ENCRYPTION_KEY=/g).length, 1);
      assert.equal(env.mode(), 0o600);
    } finally {
      env.done();
    }
  }
});

test("a scaffold never prints the key, and --payments adds one note and changes nothing else", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-main-"));
  const template = path.join(root, "template-store");
  fs.mkdirSync(template);
  fs.writeFileSync(path.join(template, "package.json"), JSON.stringify({ name: "template-store" }));
  const tarballPath = path.join(root, "template.tar.gz");
  assert.equal(spawnSync("tar", ["-czf", tarballPath, "-C", root, "template-store"]).status, 0);
  const output = { out: "", err: "" };
  const io = {
    stdin: {},
    stdout: { write: (text) => { output.out += text; } },
    stderr: { write: (text) => { output.err += text; } },
  };
  try {
    const target = path.join(root, "store");
    await scaffoldStore({ targetDir: target, noInstall: true, tarballPath, skipShaCheck: true }, io);
    const env = fs.readFileSync(path.join(target, ".env"), "utf8");
    assert.match(parseEnv(env).EMDASH_ENCRYPTION_KEY, KEY);
    assert.equal(fs.statSync(path.join(target, ".env")).mode & 0o777, 0o600);
    assert.doesNotMatch(output.out + output.err, /emdash_enc_v1_/);
    assert.match(output.out, /Encryption key: created in \.env/);
    assert.match(output.out, /^ {2}pnpm dev$/m);
    assert.match(output.out, /^ {2}pnpm run deploy\b.*Workers Paid/m);
    assert.match(output.out, /Order emails need your own domain.*SMTP/i);
    assert.equal(output.err, "");

    // The template here is not the pinned one, so the run stops at the SHA check, after the note.
    await assert.rejects(main([path.join(root, "old"), "--yes", "--no-install", "--payments", "both", "--tarball", tarballPath], io), /SHA-256 mismatch/);
    assert.match(output.err, /^Note: --payments is deprecated[^\n]*\n$/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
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
      () => scaffoldStore({ targetDir: dir, noInstall: true }),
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
          noInstall: true,
          tarballPath: fakeTgz,
        }),
      /SHA-256 mismatch/,
    );
  } finally {
    fs.rmSync(badTar, { recursive: true, force: true });
  }
});
