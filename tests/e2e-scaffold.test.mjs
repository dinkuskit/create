import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseEnv, stripVTControlCharacters } from "node:util";
import { assertZeroPatches } from "../src/cli.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The CLI as npm would install it: from the packed tarball, so a file missing from it fails here. */
function packedBin(root) {
  const pack = spawnSync("npm", ["pack", "--json", "--pack-destination", root], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(pack.status, 0, pack.stderr);
  const [{ filename }] = JSON.parse(pack.stdout);
  assert.equal(spawnSync("tar", ["-xzf", path.join(root, filename), "-C", root]).status, 0);
  return path.join(root, "package", "bin", "create.mjs");
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "localhost", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/**
 * Starts the store as its owner does and asks EmDash for the first admin's passkey options. A browser refuses them
 * unless they name the host the owner opened, and then nobody can make an admin account.
 */
async function assertPasskeySetup(target) {
  const port = await freePort();
  // Astro runs its dev server in the background when it sees a coding agent; keep it in this process group.
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      !/^(CLAUDE|CODEX|CURSOR|GEMINI|ANTIGRAVITY|AI_AGENT|AGENT)/.test(name) && !["EMDASH_SITE_URL", "SITE_URL", "DINKUS_STOREFRONT_PROFILE"].includes(name))),
    ASTRO_DEV_BACKGROUND: "0",
  };
  const dev = spawn("pnpm", ["dev", "--port", String(port)], { cwd: target, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise((resolve) => dev.once("close", resolve));
  let log = "";
  for (const stream of [dev.stdout, dev.stderr]) stream.on("data", (chunk) => { log += chunk; });
  const post = async (route, body) => {
    const response = await fetch(`${origin}/_emdash/api/setup${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    const text = await response.text();
    assert.equal(response.status, 200, `${route || "/"}: ${text}\n${log}`);
    return JSON.parse(text).data;
  };
  let origin;
  try {
    for (const deadline = Date.now() + 60000; !origin; await new Promise((resolve) => setTimeout(resolve, 250))) {
      assert.ok(Date.now() < deadline && dev.exitCode === null, `pnpm dev did not start:\n${log}`);
      // The `Local` line, which the CLI tells the owner to open. EmDash also prints a link by IP address.
      origin = stripVTControlCharacters(log).match(/Local\s+(http:\/\/[^/\s]+)/)?.[1];
    }
    assert.equal(new URL(origin).port, String(port));
    const home = await (await fetch(origin, { signal: AbortSignal.timeout(60000) })).text();
    assert.doesNotMatch(home, /Demo \/ Test Store/, "a new store must not start as the demo");
    await post("", { title: "Example Outfitters", includeContent: false });
    const { options } = await post("/admin", { email: "owner@example.com", name: "Owner" });
    assert.equal(options.rp.id, new URL(origin).hostname, "the passkey must belong to the address the owner opens");
    assert.equal(options.rp.id, "localhost", "browsers refuse a passkey for an IP address");
    assert.doesNotMatch(log, /emdash_enc_v1_/, "the key must never be printed");
  } finally {
    try { process.kill(-dev.pid, "SIGTERM"); } catch { /* already gone */ }
    await exited;
  }
}

test("end-to-end scaffold verifies the embedded starter, zero patches, .env, installs within its time budget, and lets the owner make an admin", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dinkus-create-e2e-"));
  const target = path.join(root, "smoke-store");
  const skipInstall = process.env.DINKUS_CREATE_E2E_NO_INSTALL === "1";

  try {
    const args = [packedBin(root), target, "--yes", "--payments", "both"];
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
    assert.ok(!fs.existsSync(path.join(target, ".grilltrack")), ".grilltrack must stay out");
    assert.ok(!fs.existsSync(path.join(target, ".github")), ".github must stay out");

    const pkg = JSON.parse(fs.readFileSync(path.join(target, "package.json"), "utf8"));
    assert.equal(pkg.name, "smoke-store");
    assert.equal(pkg.scripts?.dev, "astro dev");
    assert.equal(pkg.scripts?.deploy, "node scripts/deploy.mjs");
    for (const dep of ["@dinkuskit/commerce", "@dinkuskit/payments", "@dinkuskit/email", "@dinkuskit/courier", "@dinkuskit/host", "@dinkuskit/inventory"]) {
      assert.match(pkg.dependencies?.[dep] ?? "", /^\^?\d+\.\d+\.\d+/, `scaffolded package.json must pin published ${dep}`);
    }

    assert.match(res.stderr, /^Note: --payments is deprecated[^\n]*$/m);
    assert.doesNotMatch(res.stdout + res.stderr, /emdash_enc_v1_/, "the key must never be printed");

    const env = parseEnv(fs.readFileSync(path.join(target, ".env"), "utf8"));
    assert.deepEqual(Object.keys(env), ["EMDASH_ENCRYPTION_KEY"]);
    assert.match(env.EMDASH_ENCRYPTION_KEY, /^emdash_enc_v1_[A-Za-z0-9_-]{43}$/);
    assert.equal(fs.statSync(path.join(target, ".env")).mode & 0o777, 0o600);

    if (!skipInstall) {
      assert.ok(fs.existsSync(path.join(target, "node_modules")), "node_modules must be installed");
      await assertPasskeySetup(target);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
