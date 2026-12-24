import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test, { after, before } from "node:test";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
// `/tmp` itself: os.tmpdir() may be inside a runner's workspace.
const root = fs.realpathSync(fs.mkdtempSync("/tmp/dinkuskit-scaffold-proof-"));
const inRoot = (...parts) => path.join(root, ...parts);
const installed = inRoot("cli", "node_modules", "@dinkuskit", "create");
const readManifest = () => JSON.parse(fs.readFileSync(path.join(installed, "starter", "manifest.json"), "utf8"));
const digestOf = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// Loaded into the CLI and every Node process below it. Records each connection opened and each program started, by any
// path, and refuses the connections unless the test allows the network.
const TRAP = `
import childProcess, { ChildProcess } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const record = (event) => {
  const line = JSON.stringify({ pid: process.pid, by: process.argv[1] ?? "node", ...event });
  fs.appendFileSync(process.env.TRAP_LOG, line + "\\n");
};

const { connect } = net.Socket.prototype;
net.Socket.prototype.connect = function (...args) {
  const [target, second] = args.flat();
  const host = typeof target === "object" ? target.host ?? target.path : second;
  record({ host });
  if (process.env.NETWORK !== "allowed") throw new Error("refused by the test: " + host);
  return connect.apply(this, args);
};

// Every asynchronous way to start a program ends in this method.
const { spawn } = ChildProcess.prototype;
ChildProcess.prototype.spawn = function (options) {
  record({ started: options.args });
  return spawn.call(this, options);
};
for (const name of ["execFileSync", "execSync", "spawnSync"]) {
  const start = childProcess[name];
  childProcess[name] = (command, ...rest) => {
    record({ started: [command, ...(Array.isArray(rest[0]) ? rest[0] : [])] });
    return start(command, ...rest);
  };
}
syncBuiltinESMExports();
`;

/** Runs a program with nothing of this machine's but its tools: an empty home, and so a fresh pnpm store. */
function run(command, args, { cwd = inRoot("work"), network = "refused" } = {}) {
  const [gitLog, trapLog] = ["git.log", "trap.log"].map((name) => inRoot(name));
  for (const log of [gitLog, trapLog]) fs.writeFileSync(log, "");
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    timeout: 300000,
    env: {
      PATH: [inRoot("bin"), process.env.PATH].join(path.delimiter),
      HOME: inRoot("home"),
      TMPDIR: inRoot("tmp"),
      GITHUB_TOKEN: "",
      GH_TOKEN: "",
      COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
      NODE_OPTIONS: `--import=${pathToFileURL(inRoot("trap.mjs"))}`,
      NETWORK: network,
      TRAP_LOG: trapLog,
      GIT_LOG: gitLog,
    },
  });
  const lines = (log) => fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
  const events = lines(trapLog).map((line) => JSON.parse(line));
  return {
    status: result.status,
    stdout: result.stdout,
    output: `${result.stdout}${result.stderr}`,
    // What the program did itself, apart from what the programs it started did.
    own: events.filter(({ pid }) => pid === result.pid).map(({ host, started }) => host ?? started.join(" ")),
    connections: events.filter(({ host }) => host),
    // By name, which finds the failing `git` first on PATH, or by its own path.
    git: [...lines(gitLog), ...events.filter(({ started }) => path.basename(started?.[0] ?? "") === "git")],
  };
}
const createStore = (args, options) => run(inRoot("cli", "node_modules", ".bin", "create-dinkuskit"), args, options);

/** Every file below `dir`, by its path, with its bytes and whether its owner can run it. */
function readTree(dir) {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
  return new Map(files.map((entry) => {
    const file = path.join(entry.parentPath, entry.name);
    return [path.relative(dir, file), { sha256: digestOf(file), executable: (fs.statSync(file).mode & 0o100) !== 0 }];
  }));
}

before(() => {
  // A repository or a workspace above the store would change what git and pnpm do in it.
  for (let dir = root; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    for (const marker of [".git", "package.json", "pnpm-workspace.yaml", "node_modules"]) {
      assert.ok(!fs.existsSync(path.join(dir, marker)), `${path.join(dir, marker)} would affect this test`);
    }
  }
  for (const dir of ["bin", "cli", "home", "tmp", "work"]) fs.mkdirSync(inRoot(dir));
  fs.writeFileSync(inRoot("trap.mjs"), TRAP);
  fs.writeFileSync(inRoot("bin", "git"), '#!/bin/sh\necho "git $*" >> "$GIT_LOG"\nexit 128\n', { mode: 0o755 });

  const pack = spawnSync("npm", ["pack", "--json", "--pack-destination", root], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(pack.status, 0, pack.stderr);
  const [{ filename }] = JSON.parse(pack.stdout);
  const install = run("npm", ["install", "--prefix", inRoot("cli"), "--offline", "--no-audit", "--no-fund", inRoot(filename)]);
  assert.equal(install.status, 0, install.output);
});

after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

test("the traps catch git, any other program, and a download, so an empty record means there were none", () => {
  const git = run("git", ["clone", "https://github.com/dinkuskit/template-store"]);
  assert.equal(git.status, 128);
  assert.deepEqual(git.git, ["git clone https://github.com/dinkuskit/template-store"]);

  // Started as the CLI is, so that its own doings are told apart from its children's the same way.
  const script = inRoot("bin", "trapped.mjs");
  fs.writeFileSync(script, `#!/usr/bin/env node
import { execFile, spawnSync } from "node:child_process";
spawnSync("/usr/bin/git", ["--version"]);
execFile("curl", ["--version"], () => {});
await fetch("https://codeload.github.com/");
`, { mode: 0o755 });
  const trapped = run(script, []);
  assert.notEqual(trapped.status, 0);
  assert.deepEqual(trapped.own, ["/usr/bin/git --version", "curl --version", "codeload.github.com"]);
  assert.equal(trapped.git.length, 1);
});

test("the packed CLI creates the store from its own archive: no connection, no git, no other program", () => {
  const manifest = readManifest();
  const archive = path.join(installed, "starter", "starter.tar.gz");
  assert.deepEqual(manifest, JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "starter", "manifest.json"), "utf8")));
  assert.equal(digestOf(archive), manifest.sha256);

  const scaffold = createStore(["offline-store", "--yes", "--no-install"]);
  assert.equal(scaffold.status, 0, scaffold.output);
  assert.deepEqual(scaffold.own, []);
  assert.deepEqual(scaffold.git, []);
  assert.ok(scaffold.stdout.includes(`starter ${manifest.starterVersion} (dinkuskit/template-store@`), scaffold.stdout);
  assert.ok(scaffold.stdout.includes(`SHA-256 verified: ${manifest.sha256}`), scaffold.stdout);

  const store = inRoot("work", "offline-store");
  const env = path.join(store, ".env");
  const key = parseEnv(fs.readFileSync(env, "utf8"));
  assert.deepEqual(Object.keys(key), ["EMDASH_ENCRYPTION_KEY"]);
  assert.match(key.EMDASH_ENCRYPTION_KEY, /^emdash_enc_v1_[A-Za-z0-9_-]{43}$/);
  assert.equal(fs.statSync(env).mode & 0o777, 0o600);
  assert.doesNotMatch(scaffold.output, /emdash_enc_v1_/, "the key must never be printed");

  // Every file is as a real `tar` unpacks it. The CLI adds only .env, and changes only the name in package.json.
  fs.mkdirSync(inRoot("expected"));
  assert.equal(spawnSync("tar", ["-xzf", archive, "-C", inRoot("expected")]).status, 0);
  const [files, expected] = [readTree(store), readTree(inRoot("expected"))];
  assert.equal(expected.size, manifest.fileCount);
  for (const file of [".gitignore", ".nvmrc", "pnpm-lock.yaml"]) assert.ok(files.has(file), `${file} must survive npm pack`);
  const [pkg, expectedPkg] = [store, inRoot("expected")].map((dir) => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")));
  assert.deepEqual(pkg, { ...expectedPkg, name: "offline-store" });
  assert.ok(files.delete(".env") && files.delete("package.json") && expected.delete("package.json"));
  assert.deepEqual(files, expected);
});

test("a damaged package stops before it writes anything", () => {
  const archive = path.join(installed, "starter", "starter.tar.gz");
  const manifest = path.join(installed, "starter", "manifest.json");
  const originals = new Map([archive, manifest].map((file) => [file, fs.readFileSync(file)]));
  const flipped = Buffer.from(originals.get(archive));
  flipped[flipped.length >> 1] ^= 1;
  const damage = {
    "one changed bit": [archive, flipped],
    "a cut-off archive": [archive, originals.get(archive).subarray(0, -1)],
    "another digest in the manifest": [manifest, JSON.stringify({ ...readManifest(), sha256: "0".repeat(64) })],
    "no digest in the manifest": [manifest, "{}"],
  };
  const untouched = fs.readdirSync(inRoot("work"));
  for (const [name, [file, bytes]] of Object.entries(damage)) {
    fs.writeFileSync(file, bytes);
    const scaffold = createStore(["damaged-store", "--yes", "--no-install"]);
    fs.writeFileSync(file, originals.get(file));
    assert.equal(scaffold.status, 1, name);
    assert.match(scaffold.output, /^Error: Starter archive SHA-256 mismatch: /, name);
    assert.equal(scaffold.stdout, "", name);
    assert.deepEqual(fs.readdirSync(inRoot("work")), untouched, name);
  }
});

test("the store installs into a fresh pnpm store without git", {
  skip: process.env.DINKUS_CREATE_E2E_NO_INSTALL === "1" && "DINKUS_CREATE_E2E_NO_INSTALL=1",
}, (t) => {
  const scaffold = createStore(["store", "--yes"], { network: "allowed" });
  assert.equal(scaffold.status, 0, scaffold.output);
  assert.deepEqual(scaffold.git, []);
  const store = inRoot("work", "store");
  const { storeDir } = JSON.parse(fs.readFileSync(path.join(store, "node_modules", ".modules.yaml"), "utf8"));
  assert.ok(storeDir.startsWith(inRoot("home")), `${storeDir} is not a fresh store`);
  const others = scaffold.own.filter((event) => !/^(corepack )?pnpm (--version|install --frozen-lockfile)$/.test(event));
  assert.deepEqual(others, [], "the CLI itself only starts pnpm");

  // `pnpm install` does reach GitHub, for two of the starter's own dependencies: @dinkuskit/inventory, which is not on
  // npm, and the prebuilt binary better-sqlite3 downloads. Anything beyond those fails here.
  const lockfile = fs.readFileSync(path.join(store, "pnpm-lock.yaml"), "utf8");
  const pinned = new Set([...lockfile.matchAll(/codeload\.github\.com\/([^/]+\/[^/]+)\//g)].map(([, repo]) => repo));
  assert.deepEqual([...pinned].filter((repo) => repo !== "dinkuskit/inventory"), []);
  const github = scaffold.connections.filter(({ host }) => /(^|\.)github(usercontent)?\.com$/.test(host));
  const unexpected = github.filter(({ by, host }) =>
    !by.includes("/prebuild-install/") && !(host === "codeload.github.com" && /\/pnpm(\.[cm]?js)?$/.test(by)));
  assert.deepEqual(unexpected, []);
  t.diagnostic(`pnpm install connected to GitHub: ${github.map(({ host }) => host).join(", ") || "never"}`);
});
