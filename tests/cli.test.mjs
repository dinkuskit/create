import assert from "node:assert/strict";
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
  shellQuote,
  toPackageSlug,
  writeEnvFile,
} from "../src/cli.mjs";
import { writeStarter } from "./fake-starter.mjs";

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

test("parseArgs rejects an explicit empty directory and still defaults when the argument is omitted", () => {
  assert.throws(() => parseArgs([""]), /cannot be empty/);
  assert.throws(() => parseArgs(["   "]), /cannot be empty/);
  assert.equal(parseArgs([]).targetDir, null);
  assert.equal(parseArgs(["--yes"]).targetDir, null);
});

test("shellQuote wraps names with spaces or shell characters and preserves native Windows paths", () => {
  assert.equal(shellQuote("my-store", "darwin"), "my-store");
  assert.equal(shellQuote("stores/shop", "linux"), "stores/shop");
  assert.equal(shellQuote("Bad Name!", "darwin"), "'Bad Name!'");
  assert.equal(shellQuote("it's", "linux"), `'it'\\''s'`);
  assert.equal(shellQuote("stores\\shop", "win32"), "stores\\shop");
  assert.equal(shellQuote("C:\\stores\\shop", "win32"), "C:\\stores\\shop");
  assert.equal(shellQuote("stores\\Bad Name!", "win32"), '"stores\\Bad Name!"');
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

test("renderEnvFile sets nothing: a site address breaks passkey setup, and the proof profile makes a demo store", () => {
  assert.deepEqual({ ...parseEnv(renderEnvFile()) }, {});
});

test("npm run build syntax-checks every shipped file and verifies the starter, and packing runs it", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const { build, prepack } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts;
  const shipped = ["bin", "src"].flatMap((dir) => fs.readdirSync(path.join(root, dir)).map((file) => `${dir}/${file}`));
  // One command per file: `node --check` reads only its first argument.
  const expected = [...shipped.map((file) => `node --check ${file}`), "node scripts/import-starter-artifact.mjs --check"];
  assert.deepEqual(build.split(" && ").sort(), expected.sort());
  assert.equal(prepack, "npm run build");
});

test("package-lock.json carries the package version", () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8"));
  assert.equal(read("package-lock.json").version, read("package.json").version);
  assert.equal(read("package-lock.json").packages[""].version, read("package.json").version);
});

test("the help puts options after --, where npm hands them on", () => {
  assert.match(formatHelp(), /npm create @dinkuskit@latest \[directory\] -- \[options\]/);
  assert.match(formatHelp(), /npm create @dinkuskit@latest my-store -- --no-install/);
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
  const starterDir = writeStarter(path.join(root, "starter"));
  const { sha256 } = JSON.parse(fs.readFileSync(path.join(starterDir, "manifest.json"), "utf8"));
  const output = { out: "", err: "" };
  const io = {
    stdin: {},
    stdout: { write: (text) => { output.out += text; } },
    stderr: { write: (text) => { output.err += text; } },
  };
  try {
    const target = path.join(root, "store");
    await scaffoldStore({ targetDir: target, noInstall: true, starterDir }, io);
    const env = fs.readFileSync(path.join(target, ".env"), "utf8");
    assert.match(parseEnv(env).EMDASH_ENCRYPTION_KEY, KEY);
    assert.equal(fs.statSync(path.join(target, ".env")).mode & 0o777, 0o600);
    assert.doesNotMatch(output.out + output.err, /emdash_enc_v1_/);
    assert.match(output.out, /Encryption key: created in \.env/);
    assert.ok(output.out.startsWith(`Unpacking starter 1.2.3 (dinkuskit/template-store@01234567)...\n  SHA-256 verified: ${sha256}\n`), output.out);
    assert.match(output.out, /^ {2}Starter: 1\.2\.3 \(dinkuskit\/template-store@01234567\)$/m);
    assert.match(output.out, /^ {2}pnpm dev$/m);
    assert.match(output.out, /`Local` address.*\nUse localhost, not the 127\.0\.0\.1 link/);
    assert.doesNotMatch(output.out, /dev:fresh/, "the template's dev:fresh resets nothing and serves an address passkeys refuse");
    assert.match(output.out, /^ {2}pnpm run deploy\b.*Workers Paid/m);
    assert.match(output.out, /Order emails need your own domain.*SMTP/i);
    assert.equal(output.err, "");

    // The store is there already, so this run stops at that check, after the note.
    await assert.rejects(main([target, "--yes", "--no-install", "--payments", "both"], io), /not empty/);
    assert.match(output.err, /^Note: --payments is deprecated[^\n]*\n$/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** Runs `fn` with only the given scripts on PATH. */
async function withPath(scripts, fn) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-path-"));
  for (const [name, body] of Object.entries(scripts)) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  }
  const saved = process.env.PATH;
  process.env.PATH = bin;
  try {
    return await fn();
  } finally {
    process.env.PATH = saved;
    fs.rmSync(bin, { recursive: true, force: true });
  }
}

test("a missing pnpm stops the run before anything is written, so the same command can be repeated", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-nopnpm-"));
  const starterDir = writeStarter(path.join(root, "starter"));
  const target = path.join(root, "store");
  let out = "";
  const io = { stdout: { write: (text) => { out += text; } }, stderr: { write() {} } };
  try {
    await withPath({}, () => assert.rejects(scaffoldStore({ targetDir: target, starterDir }, io), /pnpm \(11\.9\.0\) is required/));
    assert.equal(fs.existsSync(target), false);
    assert.equal(out, "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("with pnpm only through corepack, the next steps first put pnpm on PATH", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-steps-"));
  const starterDir = writeStarter(path.join(root, "starter"));
  const corepack = 'if [ "$2" = "--version" ]; then echo 11.9.0; fi';
  const nextSteps = async (scripts, name) => {
    let out = "";
    const io = { stdout: { write: (text) => { out += text; } }, stderr: { write() {} } };
    await withPath(scripts, () => scaffoldStore({ targetDir: path.join(root, name), starterDir }, io));
    return out;
  };
  try {
    assert.match(await nextSteps({ corepack }, "a"), /^ {2}cd .*\n {2}corepack enable\b.*\n {2}pnpm dev$/m);
    const spaced = await nextSteps({ corepack, pnpm: "echo 11.9.0" }, "Bad Name!");
    assert.match(spaced, /^ {2}cd '.*Bad Name!'$/m);
    assert.doesNotMatch(await nextSteps({ corepack, pnpm: "echo 11.9.0" }, "b"), /corepack/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a failed install still leaves the starter's version and digest on screen", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-failed-"));
  const starterDir = writeStarter(path.join(root, "starter"));
  const { sha256 } = JSON.parse(fs.readFileSync(path.join(starterDir, "manifest.json"), "utf8"));
  let out = "";
  const io = { stdout: { write: (text) => { out += text; } }, stderr: { write() {} } };
  try {
    const pnpm = 'if [ "$1" = "--version" ]; then echo 11.9.0; else exit 3; fi';
    await withPath({ pnpm }, () => assert.rejects(scaffoldStore({ targetDir: path.join(root, "store"), starterDir }, io), /exit code 3/));
    assert.match(out, /starter 1\.2\.3 /);
    assert.ok(out.includes(sha256), out);
    assert.doesNotMatch(out, /Ready in/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("assertZeroPatches rejects patches/ and patchedDependencies, wherever pnpm reads them, and emdash postinstall", () => {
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

    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "ok-store" }));
    for (const file of ["pnpm-workspace.yaml", "pnpm-lock.yaml"]) {
      for (const key of ["patchedDependencies:", '"patchedDependencies" :']) {
        fs.writeFileSync(path.join(dir, file), `packages: []\n${key}\n  emdash@1.7.1: fixes/a.patch\n`);
        assert.throws(() => assertZeroPatches(dir), new RegExp(`${file} declares patchedDependencies`));
      }
      fs.writeFileSync(path.join(dir, file), "packages: [] # no patchedDependencies: here\n");
      assert.doesNotThrow(() => assertZeroPatches(dir));
    }

    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "bad", scripts: { postinstall: "node patch-emdash.js" } }),
    );
    assert.throws(() => assertZeroPatches(dir), /lifecycle script/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scaffoldStore refuses a target directory that is not empty", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-nonempty-"));
  try {
    fs.writeFileSync(path.join(dir, "existing.txt"), "keep");
    await assert.rejects(
      () => scaffoldStore({ targetDir: dir, noInstall: true }),
      /not empty/,
    );
    assert.deepEqual(fs.readdirSync(dir), ["existing.txt"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
