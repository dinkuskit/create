import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { scaffoldStore } from "../src/cli.mjs";
import { openStarter, readArchive, readStarter, STARTER_DIR, writeEntries } from "../src/starter.mjs";
import { packEntries, STORE_FILES, writeStarter } from "./fake-starter.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SILENT = { stdout: { write() {} }, stderr: { write() {} } };

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-starter-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function runScript(name, args, env = {}) {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts", name), ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}
const importStarter = (...args) => runScript("import-starter-artifact.mjs", args);

test("the embedded starter carries a store's dotfiles and lockfile, and none of the template's internal paths", () => {
  const { manifest, archive } = readStarter();
  const entries = openStarter({ manifest, archive });
  // A real `tar` finds the same files, so the reader here misses none. A release may name them `./file`.
  const { stdout } = spawnSync("tar", ["-tzf", path.join(STARTER_DIR, "starter.tar.gz")], { encoding: "utf8" });
  const listed = stdout.split("\n").map((name) => name.replace(/^\.\//, "")).filter(Boolean);
  assert.deepEqual(entries.map((entry) => `${entry.path}${entry.directory ? "/" : ""}`), listed);

  const topLevel = new Set(entries.map((entry) => entry.path.split("/")[0]));
  for (const file of [".gitignore", ".nvmrc", "package.json", "pnpm-lock.yaml"]) assert.ok(topLevel.has(file), file);
  for (const internal of ["AGENTS.md", "FEATURE_MAP.md", "design.md", "proof", "skills"]) assert.ok(!topLevel.has(internal), internal);
  assert.deepEqual([...topLevel].filter((name) => name.startsWith(".")).sort(), [".gitignore", ".nvmrc"]);

  assert.deepEqual(Object.keys(manifest), [
    "sourceRepository", "sourceCommit", "starterVersion", "sha256", "fileCount", "unpackedBytes", "expectedPnpm", "emdashVersion",
  ]);
});

test("the embedded starter passes a named { email, name } sender for Cloudflare Email Sending", async (t) => {
  const { manifest, archive } = readStarter();
  const entries = openStarter({ manifest, archive });
  const sender = entries.find((entry) => !entry.directory && entry.path === "src/features/store-email/sender.mjs");
  assert.ok(sender, "embedded starter must include src/features/store-email/sender.mjs");

  const dir = tempDir(t);
  const senderPath = path.join(dir, "sender.mjs");
  fs.writeFileSync(senderPath, sender.data);
  const { storeCloudflareEmail, storeEmailFrom } = await import(pathToFileURL(senderPath).href);

  const defaultFrom = storeEmailFrom({}, "https://shop.example.com");
  assert.equal(defaultFrom, "orders@shop.example.com");
  const defaultPlugin = storeCloudflareEmail(defaultFrom);
  assert.equal(defaultPlugin.id, "cloudflare-email");
  assert.deepEqual(defaultPlugin.options.from, {
    email: "orders@shop.example.com",
    name: "shop.example.com",
  });

  const customFrom = storeEmailFrom({ DINKUS_EMAIL_FROM: "hello@brand.test" }, "https://shop.example.com");
  assert.equal(customFrom, "hello@brand.test");
  assert.deepEqual(storeCloudflareEmail(customFrom).options.from, {
    email: "hello@brand.test",
    name: "brand.test",
  });
});

test("the embedded starter has zero github: pins and ships Store Worker InventoryPool + admin wiring", () => {
  const { manifest, archive } = readStarter();
  const entries = openStarter({ manifest, archive });
  const files = new Map(entries.filter((entry) => !entry.directory).map((entry) => [entry.path, entry.data.toString("utf8")]));

  const pkg = JSON.parse(files.get("package.json"));
  for (const section of ["dependencies", "devDependencies", "optionalDependencies"]) {
    for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
      assert.doesNotMatch(spec, /(?:^github:|github\.com)/i, `${section}.${name} must come from npm, not GitHub (${spec})`);
    }
  }
  for (const dep of ["@dinkuskit/commerce", "@dinkuskit/courier", "@dinkuskit/email", "@dinkuskit/host", "@dinkuskit/inventory", "@dinkuskit/payments"]) {
    assert.match(pkg.dependencies?.[dep] ?? "", /^\^?\d+\.\d+\.\d+/, `${dep} must be pinned to a published npm release`);
  }
  assert.doesNotMatch(files.get("pnpm-lock.yaml"), /codeload\.github\.com/, "pnpm-lock.yaml must have zero GitHub tarball pins");

  assert.match(files.get("src/worker.ts") ?? "", /export\s*\{[^}]*\bInventoryPool\b/, "src/worker.ts must export InventoryPool");
  assert.match(files.get("wrangler.jsonc") ?? "", /"INVENTORY_POOL"/, "wrangler.jsonc must bind INVENTORY_POOL");
  assert.match(files.get("wrangler.jsonc") ?? "", /"new_sqlite_classes":\s*\[\s*"InventoryPool"\s*\]/, "wrangler.jsonc must declare InventoryPool SQLite DO migration");
  for (const required of [
    "src/features/store-host/inventory.ts",
    "src/admin/inventory/page.astro",
    "src/admin/inventory/InventoryWorkbench.tsx",
    "src/admin/inventory/api.ts",
    "src/admin/inventory/auth.ts",
  ]) {
    assert.ok(files.has(required), `embedded starter must include ${required}`);
  }
});

test("an archive that holds a link or a device, or that could write outside the store, is refused before anything is written", async (t) => {
  const root = tempDir(t);
  const outside = path.join(root, "outside.txt");
  const cases = {
    "parent path": [{ name: "../outside.txt", data: "x" }, /unsafe/],
    "nested parent path": [{ name: "src/../../outside.txt", data: "x" }, /unsafe/],
    "parent path in the prefix": [{ prefix: "..", name: "outside.txt", data: "x" }, /unsafe/],
    "absolute path": [{ name: outside, data: "x" }, /unsafe/],
    "backslashes, a separator on Windows": [{ name: "..\\outside.txt", data: "x" }, /unsafe/],
    "hard link": [{ name: "link", type: "1", link: ".gitignore" }, /not a file or directory: link/],
    "symbolic link": [{ name: "link", type: "2", link: "/etc/hosts" }, /not a file or directory: link/],
    "character device": [{ name: "tty", type: "3" }, /not a file or directory/],
    "named pipe": [{ name: "pipe", type: "6" }, /not a file or directory/],
    "long name that the reader does not follow": [{ name: "././@LongLink", type: "L", data: "../outside.txt" }, /not a file or directory/],
    "repeated path": [{ name: ".nvmrc", data: "x" }, /repeated/],
    "path that differs only in case": [{ name: "PNPM-lock.yaml", data: "x" }, /repeated/],
  };
  for (const [name, [entry, error]] of Object.entries(cases)) {
    const target = path.join(root, "store");
    // First, so that a repeated path meets the store's own file after it, whichever of the two has the capitals.
    const starterDir = writeStarter(path.join(root, "starter"), [entry, ...STORE_FILES]);
    await assert.rejects(scaffoldStore({ targetDir: target, noInstall: true, starterDir }, SILENT), error, name);
    assert.deepEqual(fs.readdirSync(root), ["starter"], name);
  }
});

test("a starter that does not match its manifest is refused before anything is written", async (t) => {
  const root = tempDir(t);
  const cases = [
    [{ sha256: "0".repeat(64) }, /SHA-256 mismatch: expected 0{64}, got [0-9a-f]{64}/],
    [{ sha256: undefined }, /SHA-256 mismatch/],
    [{ fileCount: 3 }, /holds 4 files .* lists 3 /],
    [{ unpackedBytes: 1 }, /but its manifest lists 4 \(1 bytes\)/],
  ];
  for (const [manifest, error] of cases) {
    const starterDir = writeStarter(path.join(root, "starter"), STORE_FILES, manifest);
    await assert.rejects(scaffoldStore({ targetDir: path.join(root, "store"), noInstall: true, starterDir }, SILENT), error);
    assert.deepEqual(fs.readdirSync(root), ["starter"]);
  }
});

test("the reader takes what git archive and GNU tar write, and refuses a damaged tar", (t) => {
  const archive = packEntries([
    { name: "pax_global_header", type: "g", data: "52 comment=0123456789abcdef0123456789abcdef01234567\n" },
    { name: "./", type: "5" },
    { name: "./bin/", type: "5" },
    { name: "./bin/run", data: "#!/bin/sh\n", mode: 0o755 },
    { prefix: "src/pages", name: "index.astro", data: "x".repeat(513) },
    // GNU tar marks its headers differently and keeps other data where POSIX puts the prefix.
    { name: "README.md", data: "", magic: "ustar  \0", prefix: "14000000000" },
  ]);
  const entries = readArchive(archive);
  assert.deepEqual(entries.map((entry) => entry.path), ["bin", "bin/run", "src/pages/index.astro", "README.md"]);

  const dir = tempDir(t);
  writeEntries(entries, dir);
  assert.equal(fs.readFileSync(path.join(dir, "src/pages/index.astro"), "utf8"), "x".repeat(513));
  assert.ok(fs.statSync(path.join(dir, "bin/run")).mode & 0o100, "bin/run must stay executable");
  assert.equal(fs.statSync(path.join(dir, "README.md")).mode & 0o111, 0);
  assert.throws(() => writeEntries(entries, dir), /EEXIST/, "a file already there must not be overwritten");

  assert.throws(() => readArchive(packEntries([{ name: "a", magic: "" }])), /not a complete tar/);
  const cutOff = gzipSync(gunzipSync(packEntries([{ name: "a", data: "x".repeat(600) }])).subarray(0, 1024));
  assert.throws(() => readArchive(cutOff), /not a complete tar/);
});

test("a starter with patches is refused, and nothing is installed", async (t) => {
  const root = tempDir(t);
  const patched = { name: "pnpm-workspace.yaml", data: "patchedDependencies:\n  emdash@1.7.1: fixes/a.patch\n" };
  const starterDir = writeStarter(path.join(root, "starter"), [...STORE_FILES, patched]);
  const store = path.join(root, "store");
  await assert.rejects(scaffoldStore({ targetDir: store, noInstall: true, starterDir }, SILENT), /Zero-patch violation: pnpm-workspace/);
  assert.equal(fs.existsSync(path.join(store, ".env")), false);
});

/** A small copy of the template repository: a store, its internal files, and an edit that is not committed. */
function templateCheckout(dir) {
  const files = {
    ...Object.fromEntries(STORE_FILES.map(({ name, data }) => [name, data])),
    "bin/verify": "#!/bin/sh\n",
    "scripts/deploy.mjs": "",
    "src/pages/products/[id].astro": "<h1>Product</h1>\n",
    [`src/${"nested/".repeat(16)}page.astro`]: "deep\n",
    "tests/workflows/deploy.test.mjs": "",
    // Internal, so none of these may reach a merchant.
    ".github/workflows/ci.yml": "",
    "AGENTS.md": "",
    "new-internal-notes.md": "",
    "proof/shot.png": "",
    "scripts/agent-skills": "",
    "scripts/grilltrack": "",
    "scripts/review-comment-admission.mjs": "",
    "skills/a/SKILL.md": "",
    "tests/workflows/review-comment-admission.test.mjs": "",
    "tests/workflows/review-comment-dispatch.test.mjs": "",
  };
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), data);
  }
  fs.chmodSync(path.join(dir, "bin/verify"), 0o755);
  const git = (...args) => {
    const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" };
    const run = spawnSync("git", ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { encoding: "utf8", env });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "--message", "store");
  fs.writeFileSync(path.join(dir, "README.md"), "not committed\n");
  return { commit: git("rev-parse", "HEAD").trim(), git };
}

test("the import script packs only a commit's merchant files, and packing it again gives the same archive", (t) => {
  const root = tempDir(t);
  const checkout = path.join(root, "template-store");
  const { commit, git } = templateCheckout(checkout);
  const pack = (dir, source = commit, env = {}) =>
    runScript("import-starter-artifact.mjs", ["--checkout", checkout, "--commit", source, "--version", "1.2.3-beta.1", "--dir", dir], env);

  const first = path.join(root, "first");
  const run = pack(first);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "", "`npm pack --json` owns stdout");
  assert.match(run.stderr, /^Starter 1\.2\.3-beta\.1 imported: 9 files, /m);
  assert.deepEqual(/^Left out of the store: (.*)$/m.exec(run.stderr)[1].split(", ").sort(), [
    ".github",
    "AGENTS.md",
    "new-internal-notes.md",
    "proof",
    "scripts/agent-skills",
    "scripts/grilltrack",
    "scripts/review-comment-admission.mjs",
    "skills",
    "tests/workflows/review-comment-admission.test.mjs",
    "tests/workflows/review-comment-dispatch.test.mjs",
  ]);
  const { manifest, archive } = readStarter(first);
  const files = openStarter({ manifest, archive }).filter((entry) => !entry.directory);
  assert.deepEqual(files.map((entry) => entry.path).sort(), [
    ".gitignore",
    ".nvmrc",
    "bin/verify",
    "package.json",
    "pnpm-lock.yaml",
    "scripts/deploy.mjs",
    `src/${"nested/".repeat(16)}page.astro`,
    "src/pages/products/[id].astro",
    "tests/workflows/deploy.test.mjs",
  ]);
  assert.deepEqual(files.filter((entry) => entry.executable).map((entry) => entry.path), ["bin/verify"]);
  const { sha256, unpackedBytes, ...described } = manifest;
  assert.deepEqual(described, {
    sourceRepository: "dinkuskit/template-store",
    sourceCommit: commit,
    starterVersion: "1.2.3-beta.1",
    fileCount: 9,
    expectedPnpm: "11.9.0",
    emdashVersion: "1.7.1",
  });
  assert.equal(importStarter("--check", "--dir", first).status, 0);
  assert.equal(git("status", "--porcelain"), "?? README.md\n", "the checkout is only read");

  // By an abbreviation or an annotated tag, and with someone's own line-ending setting, it is still that commit.
  git("tag", "--annotate", "--message", "release", "v1.2.3");
  const gitConfig = path.join(root, "gitconfig");
  fs.writeFileSync(gitConfig, "[core]\n\tautocrlf = true\n");
  for (const source of [commit, commit.slice(0, 8), git("rev-parse", "v1.2.3").trim()]) {
    const again = path.join(root, "again");
    const repeat = pack(again, source, { GIT_CONFIG_GLOBAL: gitConfig });
    assert.equal(repeat.status, 0, repeat.stderr);
    assert.deepEqual(readStarter(again), { manifest, archive }, source);
  }

  // A refused import leaves the last good starter in place.
  const tree = pack(first, git("rev-parse", "HEAD^{tree}").trim());
  assert.equal(tree.status, 1);
  assert.match(tree.stderr, /^Error: git failed: /m);
  fs.writeFileSync(path.join(checkout, ".gitattributes"), "scripts/deploy.mjs export-ignore\n");
  git("add", ".gitattributes");
  git("commit", "--quiet", "--message", "attributes");
  const skipped = pack(first, "HEAD");
  assert.equal(skipped.status, 1);
  assert.match(skipped.stderr, /^Error: git archive skipped scripts\/deploy\.mjs\.$/m);
  assert.deepEqual(readStarter(first), { manifest, archive });
});

test("the import script packs starter/ at the archive root when the template keeps its store in a subtree", (t) => {
  const root = tempDir(t);
  const checkout = path.join(root, "template-store");
  const files = {
    // Monorepo root files must never enter the merchant archive.
    "package.json": JSON.stringify({ name: "@dinkuskit/template-store", private: true }),
    "pnpm-workspace.yaml": "packages:\n  - apps/*\n",
    "AGENTS.md": "# Internal\n",
    "apps/demo/index.ts": "export {};\n",
    ...Object.fromEntries(STORE_FILES.map(({ name, data }) => [`starter/${name}`, data])),
    "starter/src/features/store-email/sender.mjs": "export const ok = true;\n",
    "starter/scripts/agent-skills": "internal\n",
  };
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(checkout, name)), { recursive: true });
    fs.writeFileSync(path.join(checkout, name), data);
  }
  const git = (...args) => {
    const env = {
      PATH: process.env.PATH,
      GIT_CONFIG_GLOBAL: os.devNull,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_DATE: "2025-01-02T03:04:05Z",
      GIT_COMMITTER_DATE: "2025-01-02T03:04:05Z",
    };
    const run = spawnSync("git", ["-C", checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "--message", "subtree store");
  const commit = git("rev-parse", "HEAD").trim();

  const first = path.join(root, "first");
  const second = path.join(root, "second");
  for (const outDir of [first, second]) {
    const run = runScript("import-starter-artifact.mjs", [
      "--checkout", checkout, "--commit", commit, "--version", "0.1.0", "--dir", outDir,
    ]);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(/^Left out of the store: (.*)$/m.exec(run.stderr)[1].split(", ").sort(), [
      "AGENTS.md",
      "apps",
      "package.json",
      "pnpm-workspace.yaml",
      "starter/scripts/agent-skills",
    ]);
  }
  const imported = readStarter(first);
  assert.equal(imported.manifest.sourceCommit, commit);
  assert.equal(Number.parseInt(gunzipSync(imported.archive).toString("utf8", 136, 148).trim(), 8), 1735787045);
  assert.deepEqual(readStarter(second), imported, "subtree packing must be deterministic");
  const paths = openStarter(imported).filter((entry) => !entry.directory).map((entry) => entry.path).sort();
  assert.deepEqual(paths, [".gitignore", ".nvmrc", "package.json", "pnpm-lock.yaml", "src/features/store-email/sender.mjs"]);
});

test("npm run build and npm pack refuse a starter that must not ship", (t) => {
  const dir = path.join(tempDir(t), "starter");
  const without = (name) => STORE_FILES.filter((entry) => entry.name !== name);
  const withPackage = (pkg) => [...without("package.json"), {
    name: "package.json",
    data: JSON.stringify({ packageManager: "pnpm@11.9.0", dependencies: { emdash: "1.7.1" }, ...pkg }),
  }];
  const cases = [
    [STORE_FILES, { sha256: "0".repeat(64) }, /SHA-256 mismatch/],
    [STORE_FILES, { sourceRepository: "someone/else" }, /sourceRepository "someone\/else"/],
    [STORE_FILES, { sourceCommit: "main" }, /full commit SHA/],
    [STORE_FILES, { starterVersion: "latest" }, /Starter version must look like/],
    [STORE_FILES, { expectedPnpm: "10.0.0" }, /expectedPnpm "10\.0\.0", but it should be "11\.9\.0"/],
    [STORE_FILES, { emdashVersion: undefined }, /emdashVersion "undefined", but it should be "1\.7\.1"/],
    ...STORE_FILES.map(({ name }) => [without(name), {}, new RegExp(`is missing ${name.replace(".", "\\.")}`)]),
    [[...STORE_FILES, { name: "AGENTS.md" }], {}, /not a merchant's: AGENTS\.md$/m],
    [[...STORE_FILES, { name: ".github/", type: "5" }], {}, /not a merchant's: \.github$/m],
    [[...STORE_FILES, { name: "scripts/agent-skills" }], {}, /not a merchant's: scripts\/agent-skills$/m],
    [withPackage({ packageManager: "npm@11.0.0" }), {}, /must pin a pnpm packageManager/],
    [withPackage({ dependencies: {} }), {}, /depend on emdash/],
    [withPackage({ pnpm: { patchedDependencies: { emdash: "a.patch" } } }), {}, /Zero-patch violation/],
    [[...STORE_FILES, { name: "pnpm-workspace.yaml", data: "patchedDependencies:\n  a: b\n" }], {}, /Zero-patch violation/],
    [[...STORE_FILES, { name: "link", type: "2", link: "/etc/hosts" }], {}, /not a file or directory/],
  ];
  for (const [entries, manifest, error] of cases) {
    writeStarter(dir, entries, manifest);
    const run = importStarter("--check", "--dir", dir);
    assert.equal(run.status, 1, String(error));
    assert.match(run.stderr, error);
  }
  writeStarter(dir);
  assert.equal(importStarter("--check", "--dir", dir).status, 0);
  assert.match(importStarter().stderr, /^Error: Pass --release, /);
});

test("--release takes only a stable release whose manifest names its own version and commit", (t) => {
  const root = tempDir(t);
  const [bin, release, dir] = ["bin", "release", "starter"].map((name) => path.join(root, name));
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"), `#!/bin/sh
echo "$*" >> "${root}/gh.log"
case "$1 $2" in
  "release view") cat "${release}/view.json" ;;
  "api repos/dinkuskit/template-store/commits/tags/v1.2.3") cat "${release}/commit.json" ;;
  "release download") for last; do :; done; cp "${release}/starter.tar.gz" "${release}/manifest.json" "$last" ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const importRelease = (tag, { view = {}, sha = commit, manifest = {}, files = STORE_FILES } = {}) => {
    writeStarter(release, files, manifest);
    fs.writeFileSync(path.join(release, "view.json"), JSON.stringify({ isDraft: false, isPrerelease: false, ...view }));
    fs.writeFileSync(path.join(release, "commit.json"), JSON.stringify({ sha }));
    return runScript("import-starter-artifact.mjs", ["--release", tag, "--dir", dir], {
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    });
  };

  // A field this package does not know is left out of the embedded manifest.
  const run = importRelease("v1.2.3", { manifest: { builtBy: "ci" } });
  assert.equal(run.status, 0, run.stderr);
  const embedded = readStarter(dir);
  assert.deepEqual(embedded.archive, fs.readFileSync(path.join(release, "starter.tar.gz")), "the released bytes, unchanged");
  assert.equal(embedded.manifest.starterVersion, "1.2.3");
  assert.equal(embedded.manifest.builtBy, undefined);
  assert.ok(fs.readFileSync(path.join(root, "gh.log"), "utf8").trim().split("\n").every((call) => call.includes("dinkuskit/template-store")));

  const refused = [
    ["v1.2.3-beta.1", {}, /not a stable release tag/],
    ["main", {}, /not a stable release tag/],
    ["v1.2.3; echo", {}, /not a stable release tag/],
    ["v1.2.3", { view: { isDraft: true } }, /draft or a prerelease/],
    ["v1.2.3", { view: { isPrerelease: true } }, /draft or a prerelease/],
    ["v1.2.3", { sha: "f".repeat(40) }, /but the tag is at f{40}/],
    ["v1.2.3", { manifest: { starterVersion: "1.2.2" } }, /is for 1\.2\.2 at/],
    ["v1.2.3", { manifest: { sha256: "0".repeat(64) } }, /SHA-256 mismatch/],
    ["v9.9.9", {}, /gh failed: unexpected/],
  ];
  for (const [tag, options, error] of refused) {
    const refusal = importRelease(tag, { ...options, files: [...STORE_FILES, { name: "README.md", data: "another starter\n" }] });
    assert.equal(refusal.status, 1, String(error));
    assert.match(refusal.stderr, error);
    assert.deepEqual(readStarter(dir), embedded, "a refused release must leave the embedded starter alone");
  }
});

test("the freshness alert names every stable starter that has not shipped, once one is over 24 hours old", (t) => {
  const root = tempDir(t);
  const release = (tag, hoursAgo, fields = {}) => ({
    tag_name: tag,
    html_url: `https://github.com/dinkuskit/template-store/releases/tag/${tag}`,
    draft: false,
    prerelease: false,
    published_at: new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString(),
    assets: [{ name: "manifest.json" }, { name: "starter.tar.gz", digest: `sha256:${tag}` }],
    ...fields,
  });
  const alert = (starterVersion, releases, sha256 = `v${starterVersion}`) => {
    const [manifest, list] = ["manifest.json", "releases.json"].map((name) => path.join(root, name));
    fs.writeFileSync(manifest, JSON.stringify({ starterVersion, sha256 }));
    fs.writeFileSync(list, JSON.stringify(releases));
    const run = runScript("starter-freshness.mjs", [manifest, list]);
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  const named = (text) => [...text.matchAll(/^- \[(v[\d.]+)\]/gm)].map(([, tag]) => tag);

  assert.equal(alert("1.0.0", []), "", "no release yet");
  assert.equal(alert("1.0.0", [release("v1.0.0", 900)]), "", "the embedded one");
  assert.equal(alert("1.10.0", [release("v1.9.0", 900)]), "", "an older one, compared as numbers");
  assert.equal(alert("1.0.0", [release("v1.0.1", 23)]), "", "not 24 hours yet");
  assert.deepEqual(named(alert("1.0.0", [release("v1.0.1", 25)])), ["v1.0.1"]);
  assert.deepEqual(named(alert("0.0.0-a5f631b0", [release("v0.0.0", 25)])), ["v0.0.0"], "a plain commit is older than its release");

  // Frequent releases must not put the alert off, and it says which one to sync.
  const busy = alert("1.0.0", [release("v1.1.1", 1), release("v1.1.0", 30), release("v1.0.0", 900)]);
  assert.deepEqual(named(busy), ["v1.1.0", "v1.1.1"]);
  assert.match(busy, /To ship v1\.1\.1, run the \*\*Sync starter artifact\*\* workflow/);

  for (const notStable of [{ draft: true, published_at: null }, { prerelease: true }, { tag_name: "v2.0.0-beta.1" }, { tag_name: "nightly" }, { assets: [] }]) {
    const releases = [release("v2.0.0", 900, notStable), release("v1.0.1", 30)];
    assert.deepEqual(named(alert("1.0.0", releases)), ["v1.0.1"], JSON.stringify(notStable));
    assert.equal(alert("1.0.0", releases.slice(0, 1)), "", JSON.stringify(notStable));
  }

  assert.deepEqual(named(alert("1.0.0", [release("v1.0.0", 900)], "other")), ["v1.0.0"], "an archive replaced after it shipped");
  const undigested = release("v1.0.0", 900, { assets: [{ name: "starter.tar.gz", digest: null }] });
  assert.equal(alert("1.0.0", [undigested]), "");
});
