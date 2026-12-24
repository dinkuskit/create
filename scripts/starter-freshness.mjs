// Prints an alert, in Markdown, when a stable starter release has gone more than 24 hours without being embedded here.
// Prints nothing otherwise. .github/workflows/starter-freshness.yml keeps one issue in step with it.
//
//   gh api "repos/dinkuskit/template-store/releases?per_page=100" > releases.json
//   node scripts/starter-freshness.mjs starter/manifest.json releases.json
import fs from "node:fs";

const DAY_MS = 24 * 60 * 60 * 1000;
const [embedded, releases] = process.argv.slice(2).map((file) => JSON.parse(fs.readFileSync(file, "utf8")));

/** Negative, zero, or positive, as `a` is older than, equal to, or newer than `b`. A prerelease is older than its release. */
function compareVersions(a, b) {
  const [left, right] = [a, b].map((version) => {
    const [, major, minor, patch, prerelease] = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(version);
    return [major, minor, patch, prerelease ? 0 : 1].map(Number);
  });
  const at = left.findIndex((part, index) => part !== right[index]);
  return at === -1 ? 0 : left[at] - right[at];
}

const waiting = releases
  .filter((release) => !release.draft && !release.prerelease && /^v\d+\.\d+\.\d+$/.test(release.tag_name))
  .map((release) => ({
    version: release.tag_name.slice(1),
    url: release.html_url,
    publishedAt: Date.parse(release.published_at),
    archive: release.assets.find((asset) => asset.name === "starter.tar.gz"),
  }))
  // A release without the archive is not a starter release.
  .filter(({ archive }) => archive)
  .filter(({ version, archive }) => {
    const order = compareVersions(version, embedded.starterVersion);
    // GitHub reports each asset's digest, so an archive replaced under the embedded version shows up too.
    return order > 0 || (order === 0 && archive.digest && archive.digest !== `sha256:${embedded.sha256}`);
  })
  .sort((a, b) => compareVersions(a.version, b.version));

// Any of them, not only the latest: frequent releases must not keep putting the alert off.
if (waiting.some(({ publishedAt }) => Date.now() - publishedAt > DAY_MS)) {
  const latest = waiting.at(-1).version;
  process.stdout.write(
    [
      `\`@dinkuskit/create\` ships starter ${embedded.starterVersion} (SHA-256 \`${embedded.sha256}\`). These stable starter releases have not reached it, at least one for more than 24 hours:`,
      "",
      ...waiting.map(
        ({ version, url, publishedAt }) => `- [v${version}](${url}), released ${new Date(publishedAt).toISOString()}`,
      ),
      "",
      `To ship v${latest}, run the **Sync starter artifact** workflow with that tag, then review and merge the pull request it opens. New stores get it with the next npm release.`,
      "",
    ].join("\n"),
  );
}
