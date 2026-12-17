// Pinned dinkuskit/template-store snapshot verified by SHA-256 before extraction.
// Every @dinkuskit/create release maps to one tested, zero-patch template commit.
export const TEMPLATE_PIN = Object.freeze({
  repository: "dinkuskit/template-store",
  commit: "5e8719969809e05da6862da36d04d0ff8bfbbcc2",
  tarballUrl:
    "https://codeload.github.com/dinkuskit/template-store/tar.gz/5e8719969809e05da6862da36d04d0ff8bfbbcc2",
  sha256: "5bfffcc6263609dd7056c9386741597277226a5d7da08bc422d6fcc2aa5502f5",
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
