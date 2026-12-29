// Writes and verifies the store template this package ships: starter/starter.tar.gz and starter/manifest.json.
//
//   node scripts/import-starter-artifact.mjs --release vX.Y.Z
//       Takes both files from a stable dinkuskit/template-store release. Needs the `gh` CLI.
//   node scripts/import-starter-artifact.mjs --checkout <dir> --commit <sha> --version <version>
//       Packs one commit of a local template-store checkout, which it only reads.
//   node scripts/import-starter-artifact.mjs --check
//       Verifies the two files. `npm run build` runs this, and so does every `npm pack`.
//
// A release carries starter.tar.gz and manifest.json as assets. The archive's root is the store's root, and it holds
// only plain files and directories, as `git archive` writes them. An import that fails changes nothing.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { assertZeroPatches } from "../src/cli.mjs";
import {
  measureEntries,
  openStarter,
  readArchive,
  readStarter,
  sha256,
  STARTER_DIR,
  writeEntries,
} from "../src/starter.mjs";

const SOURCE_REPOSITORY = "dinkuskit/template-store";

// What a merchant's store is made of. Anything else at the template's top level is internal to its repository, and a
// new path stays out until it is approved here.
const MERCHANT_PATHS = new Set([
  ".gitignore",
  ".nvmrc",
  "LICENSE",
  "README.md",
  "astro.config.mjs",
  "astro.playground.config.mjs",
  "bin",
  "docs",
  "emdash-env.d.ts",
  "package.json",
  "packages",
  "playwright.config.ts",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "public",
  "scripts",
  "seed",
  "src",
  "tests",
  "tsconfig.json",
  "vitest.config.ts",
  "wrangler.jsonc",
  "wrangler.playground.jsonc",
]);
// The template repository's own automation, kept beside the store's scripts and tests. No store file uses it.
const REPOSITORY_AUTOMATION =
  /^(?:scripts\/(?:agent-skills|grilltrack|[^/]+-comment-admission\.mjs)|tests\/workflows\/[^/]+-comment-(?:admission|dispatch)\.test\.mjs)$/;
// .gitignore keeps a merchant's .env out of git. npm would drop it if the store's files were packed one by one.
const REQUIRED_FILES = [".gitignore", ".nvmrc", "package.json", "pnpm-lock.yaml"];

function isMerchantPath(file) {
  return MERCHANT_PATHS.has(file.split("/", 1)[0]) && !REPOSITORY_AUTOMATION.test(file);
}

function run(command, args) {
  const result = spawnSync(command, args, { maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) {
    throw new Error(`${command} failed: ${result.error?.message ?? result.stderr.toString().trim()}`);
  }
  return result.stdout;
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dinkuskit-starter-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The manifest an archive must have. Everything but its source is read from the archive itself. */
function describeArchive(archive, { sourceCommit, starterVersion }) {
  if (!/^[0-9a-f]{40}$/.test(sourceCommit)) {
    throw new Error(`Starter source must be a full commit SHA, not "${sourceCommit}".`);
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(starterVersion)) {
    throw new Error(`Starter version must look like 1.2.3 or 1.2.3-beta.1, not "${starterVersion}".`);
  }
  const entries = readArchive(archive);
  const files = new Map(entries.filter((entry) => !entry.directory).map((entry) => [entry.path, entry.data]));
  const missing = REQUIRED_FILES.filter((file) => !files.has(file));
  if (missing.length > 0) throw new Error(`Starter archive is missing ${missing.join(", ")}.`);

  const pkg = JSON.parse(files.get("package.json"));
  const expectedPnpm = /^pnpm@(\d+\.\d+\.\d+)/.exec(pkg.packageManager)?.[1];
  const emdashVersion = pkg.dependencies?.emdash;
  if (!expectedPnpm || !emdashVersion) {
    throw new Error("Starter package.json must pin a pnpm packageManager and depend on emdash.");
  }
  return {
    sourceRepository: SOURCE_REPOSITORY,
    sourceCommit,
    starterVersion,
    sha256: sha256(archive),
    ...measureEntries(entries),
    expectedPnpm,
    emdashVersion,
  };
}

/**
 * Packs a commit's merchant files, and reports what it leaves out, in case a store needs one of those by now. The same
 * commit gives the same tar: its own time, fixed modes, and no line-ending conversion. The compression around it, and so
 * the archive's digest, can differ between Node builds.
 */
function packCommit({ checkout, commit, version }) {
  const settings = ["--literal-pathspecs", "-c", "tar.umask=0022", "-c", "core.autocrlf=false"];
  const git = (...args) => run("git", ["-C", checkout, ...settings, ...args]);
  const sourceCommit = git("rev-parse", "--verify", `${commit}^{commit}`).toString().trim();
  const rootFiles = git("ls-tree", "-r", "-z", "--name-only", sourceCommit).toString().split("\0").filter(Boolean);
  // template-store moved the merchant store into starter/; keep root support for older commits and tests.
  const subtree = rootFiles.includes("starter/package.json");
  const tree = subtree ? `${sourceCommit}:starter` : sourceCommit;
  const all = subtree ? git("ls-tree", "-r", "-z", "--name-only", tree).toString().split("\0").filter(Boolean) : rootFiles;
  const files = all.filter(isMerchantPath);
  if (files.length === 0) throw new Error(`${commit} has none of the store's files.`);
  const leftOut = [
    ...(subtree ? rootFiles.filter((file) => !file.startsWith("starter/")).map((file) => file.split("/", 1)[0]) : []),
    ...all.filter((file) => !isMerchantPath(file)).map((file) => {
      const topLevel = file.split("/", 1)[0];
      const rel = MERCHANT_PATHS.has(topLevel) ? file : topLevel;
      return subtree ? `starter/${rel}` : rel;
    }),
  ];
  process.stderr.write(`Left out of the store: ${[...new Set(leftOut)].join(", ") || "nothing"}\n`);
  // git archive uses current time when given a tree-ish (<commit>:starter) instead of a commit; pin committer time.
  const archiveArgs = subtree
    ? ["archive", "--format=tar", `--mtime=${git("show", "-s", "--format=%ct", sourceCommit).toString().trim()}`, tree]
    : ["archive", "--format=tar", sourceCommit];
  const archive = gzipSync(git(...archiveArgs, "--", ...files), { level: 9 });
  // `git archive` skips a file that .gitattributes marks export-ignore, and does not say so.
  const packed = new Set(readArchive(archive).map((entry) => entry.path));
  const skipped = files.filter((file) => !packed.has(file));
  if (skipped.length > 0) throw new Error(`git archive skipped ${skipped.join(", ")}.`);
  return { archive, manifest: describeArchive(archive, { sourceCommit, starterVersion: version }) };
}

/** Downloads a release's two assets, whose manifest must name the release's own version and commit. */
function downloadRelease(tag) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`"${tag}" is not a stable release tag (vX.Y.Z).`);
  const repo = ["--repo", SOURCE_REPOSITORY];
  const { isDraft, isPrerelease } = JSON.parse(
    run("gh", ["release", "view", tag, ...repo, "--json", "isDraft,isPrerelease"]),
  );
  if (isDraft || isPrerelease) throw new Error(`${tag} is a draft or a prerelease.`);
  const commit = JSON.parse(run("gh", ["api", `repos/${SOURCE_REPOSITORY}/commits/tags/${tag}`])).sha;
  return withTempDir((dir) => {
    run("gh", ["release", "download", tag, ...repo, "--pattern", "starter.tar.gz", "--pattern", "manifest.json", "--dir", dir]);
    const { manifest, archive } = readStarter(dir);
    if (manifest.starterVersion !== tag.slice(1) || manifest.sourceCommit !== commit) {
      throw new Error(
        `The manifest in ${tag} is for ${manifest.starterVersion} at ${manifest.sourceCommit}, but the tag is at ${commit}.`,
      );
    }
    return { manifest, archive };
  });
}

/** Refuses a starter this package must not ship. Returns its manifest, with the known fields only. */
function verifyStarter({ manifest, archive }) {
  const entries = openStarter({ manifest, archive });
  const expected = describeArchive(archive, manifest);
  for (const [name, value] of Object.entries(expected)) {
    if (manifest[name] !== value) {
      throw new Error(`Starter manifest has ${name} "${manifest[name]}", but it should be "${value}".`);
    }
  }
  const internal = entries.map((entry) => entry.path).filter((file) => !isMerchantPath(file));
  if (internal.length > 0) {
    throw new Error(`Starter archive holds paths that are not a merchant's: ${internal.join(", ")}`);
  }
  withTempDir((dir) => {
    writeEntries(entries, dir);
    assertZeroPatches(dir);
  });
  return expected;
}

function main() {
  const { values } = parseArgs({
    options: {
      check: { type: "boolean" },
      release: { type: "string" },
      checkout: { type: "string" },
      commit: { type: "string" },
      version: { type: "string" },
      dir: { type: "string", default: STARTER_DIR },
    },
  });
  let starter;
  if (values.check) {
    starter = readStarter(values.dir);
  } else if (values.release) {
    starter = downloadRelease(values.release);
  } else if (values.checkout && values.commit && values.version) {
    starter = packCommit(values);
  } else {
    throw new Error("Pass --release, or --checkout with --commit and --version, or --check.");
  }

  const manifest = verifyStarter(starter);
  if (!values.check) {
    fs.mkdirSync(values.dir, { recursive: true });
    fs.writeFileSync(path.join(values.dir, "starter.tar.gz"), starter.archive);
    fs.writeFileSync(path.join(values.dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  // On stderr, because `npm pack --json` runs the check and owns stdout.
  process.stderr.write(
    `Starter ${manifest.starterVersion} ${values.check ? "verified" : "imported"}: ${manifest.fileCount} files, ${manifest.unpackedBytes} bytes, SHA-256 ${manifest.sha256}\n`,
  );
}

try {
  main();
} catch (err) {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
}
