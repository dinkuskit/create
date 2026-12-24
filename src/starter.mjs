import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

// The store template every release ships: starter.tar.gz, packed from one dinkuskit/template-store commit, and
// manifest.json, which describes it. scripts/import-starter-artifact.mjs writes both.
export const STARTER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "starter");

const BLOCK = 512;

export function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export function readStarter(dir = STARTER_DIR) {
  return {
    manifest: JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")),
    archive: fs.readFileSync(path.join(dir, "starter.tar.gz")),
  };
}

/**
 * The files and directories in a gzipped tar. Read here rather than by a `tar` program, so that the bytes checked are
 * the bytes written. Refuses anything else, such as a link or a device, and any path that could leave the store.
 */
export function readArchive(archive) {
  const tar = gunzipSync(archive);
  const entries = [];
  const seen = new Set();
  for (let at = 0; at < tar.length && tar[at] !== 0; ) {
    const header = tar.subarray(at, at + BLOCK);
    const field = (start, length) => header.toString("utf8", start, start + length).split("\0", 1)[0];
    const octal = field(124, 12).trim();
    const size = Number.parseInt(octal, 8);
    const start = at + BLOCK;
    if (field(257, 5) !== "ustar" || !/^[0-7]+$/.test(octal) || start + size > tar.length) {
      throw new Error("Starter archive is not a complete tar file.");
    }
    at = start + Math.ceil(size / BLOCK) * BLOCK;

    const type = field(156, 1);
    if (type === "g") continue; // `git archive` records its commit in this header.
    // Only a POSIX header has a path prefix. GNU tar, whose mark is "ustar  ", keeps other data there.
    const prefix = field(257, 6) === "ustar" ? field(345, 155) : "";
    const name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    if (type !== "0" && type !== "5") {
      throw new Error(`Refusing starter archive entry that is not a file or directory: ${name}`);
    }
    if (/^\/|\\|(?:^|\/)\.\.(?:\/|$)/.test(name)) {
      throw new Error(`Refusing unsafe starter archive path: ${name}`);
    }
    const file = path.posix.normalize(name).replace(/\/$/, "");
    if (file === ".") continue; // The store's own directory.
    // Compared without case, because macOS and Windows would write both names to one file.
    if (seen.has(file.toLowerCase())) {
      throw new Error(`Refusing repeated starter archive path: ${name}`);
    }
    seen.add(file.toLowerCase());
    entries.push({
      path: file,
      directory: type === "5",
      executable: (Number.parseInt(field(100, 8), 8) & 0o100) !== 0,
      data: tar.subarray(start, start + size),
    });
  }
  return entries;
}

export function measureEntries(entries) {
  const files = entries.filter((entry) => !entry.directory);
  return {
    fileCount: files.length,
    unpackedBytes: files.reduce((total, { data }) => total + data.length, 0),
  };
}

/** The archive's entries, once its digest and then its contents match the manifest. */
export function openStarter({ manifest, archive }) {
  const digest = sha256(archive);
  if (digest !== manifest.sha256) {
    throw new Error(`Starter archive SHA-256 mismatch: expected ${manifest.sha256}, got ${digest}. Nothing was written.`);
  }
  const entries = readArchive(archive);
  const { fileCount, unpackedBytes } = measureEntries(entries);
  if (fileCount !== manifest.fileCount || unpackedBytes !== manifest.unpackedBytes) {
    throw new Error(
      `Starter archive holds ${fileCount} files (${unpackedBytes} bytes), but its manifest lists ${manifest.fileCount} (${manifest.unpackedBytes} bytes).`,
    );
  }
  return entries;
}

/** Writes the entries into an empty directory. A file already there is an error; it is never overwritten. */
export function writeEntries(entries, targetDir) {
  for (const entry of entries) {
    const dest = path.join(targetDir, entry.path);
    fs.mkdirSync(entry.directory ? dest : path.dirname(dest), { recursive: true });
    if (!entry.directory) {
      fs.writeFileSync(dest, entry.data, { flag: "wx", mode: entry.executable ? 0o755 : 0o644 });
    }
  }
}
