// Pinned dinkuskit/template-store snapshot verified by SHA-256 before extraction.
// Every @dinkuskit/create release maps to one tested, zero-patch template commit.
export const TEMPLATE_PIN = Object.freeze({
  repository: "dinkuskit/template-store",
  commit: "a5f631b06f3bdb68e492e3d369361d575a1a1b18",
  tarballUrl:
    "https://codeload.github.com/dinkuskit/template-store/tar.gz/a5f631b06f3bdb68e492e3d369361d575a1a1b18",
  sha256: "aaacb97be4e519f2680c7458672a06d5104f41050ced807f9015380c4282166b",
  expectedPnpm: "11.9.0",
});

// Internal development/governance paths stripped when scaffolding a user's store.
export const STRIP_TOP_LEVEL_PATHS = Object.freeze([
  ".claude",
  ".github",
  ".grilltrack",
  ".stitch",
  "AGENTS.md",
  "FEATURE_MAP.md",
  "design.md",
  "proof",
  "skills",
]);
