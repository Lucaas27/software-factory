export default {
  extends: ["@commitlint/config-conventional"],
  // Dependabot's commit bodies carry long lines (release notes, metadata) that fail body-max-line-length.
  // The PR title is still checked in CI.
  ignores: [(message) => /Signed-off-by: dependabot\[bot\]/.test(message)],
};
