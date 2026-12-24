import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

/** The least a starter can hold and still be shipped. */
export const STORE_FILES = [
  { name: ".gitignore", data: ".env\n" },
  { name: ".nvmrc", data: "24.22.0\n" },
  {
    name: "package.json",
    data: JSON.stringify({
      name: "@dinkuskit/template-store",
      packageManager: "pnpm@11.9.0",
      dependencies: { emdash: "1.7.1" },
    }),
  },
  { name: "pnpm-lock.yaml", data: "lockfileVersion: '9.0'\n" },
];

/** A gzipped tar made by hand, so that it can hold entries no `tar` program would pack. */
export function packEntries(entries) {
  const blocks = entries.flatMap(({ name, data = "", type = "0", mode = 0o644, link = "", magic = "ustar\x0000", prefix = "" }) => {
    const body = Buffer.from(data);
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write(mode.toString(8).padStart(7, "0"), 100);
    header.write(body.length.toString(8).padStart(11, "0"), 124);
    header.write(type, 156);
    header.write(link, 157);
    header.write(magic, 257);
    header.write(prefix, 345);
    return [header, body, Buffer.alloc(-body.length & 511)];
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

/** Fills a directory like the package's own `starter/`. The manifest matches the archive, except where it is told not to. */
export function writeStarter(dir, entries = STORE_FILES, manifest = {}) {
  const archive = packEntries(entries);
  const files = entries.filter(({ type = "0" }) => type === "0");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "starter.tar.gz"), archive);
  fs.writeFileSync(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      sourceRepository: "dinkuskit/template-store",
      sourceCommit: "0123456789abcdef0123456789abcdef01234567",
      starterVersion: "1.2.3",
      sha256: crypto.createHash("sha256").update(archive).digest("hex"),
      fileCount: files.length,
      unpackedBytes: files.reduce((total, { data = "" }) => total + Buffer.byteLength(data), 0),
      expectedPnpm: "11.9.0",
      emdashVersion: "1.7.1",
      ...manifest,
    }),
  );
  return dir;
}
