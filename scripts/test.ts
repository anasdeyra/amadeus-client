import { spawnSync } from "node:child_process";
import { globSync } from "glob";

const isIntegration = process.argv.includes("--integration");

// Unit tests sit directly under tests/. Integration tests sit under tests/integration/.
// Integration tests require live Amadeus credentials in .env and the generated
// SOAP bindings under src/amadeus-types/ — they are intentionally excluded from
// `npm test` so that `prepublishOnly` never hits the live API.
const pattern = isIntegration
  ? "tests/integration/**/*.test.ts"
  : "tests/*.test.ts";

const testFiles = globSync(pattern, { posix: true });

if (testFiles.length === 0) {
  console.error(`No test files matched pattern: ${pattern}`);
  process.exit(1);
}

console.log(
  `Running ${testFiles.length} ${isIntegration ? "integration" : "unit"} test file(s)...`,
);

const result = spawnSync("npx", ["tsx", "--test", ...testFiles], {
  stdio: "inherit",
  shell: true,
});

process.exit(result.status ?? 1);
