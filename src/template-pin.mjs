// Pinned dinkuskit/template-store snapshot verified by SHA-256 before extraction.
// Every @dinkuskit/create release maps to one tested, zero-patch template commit.
export const TEMPLATE_PIN = Object.freeze({
  repository: "dinkuskit/template-store",
  commit: "d8afc616d2b8a2596018e297ccc5ee36f3ec774c",
  tarballUrl:
    "https://codeload.github.com/dinkuskit/template-store/tar.gz/d8afc616d2b8a2596018e297ccc5ee36f3ec774c",
  sha256: "c3bfb8a7eaca58083833d4acc6895964d98edfca9e6ab919269ef2a4a1463523",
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
