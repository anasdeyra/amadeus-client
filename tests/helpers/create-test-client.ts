import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { TypedAmadeusClient } from "../../src/amadeus-types/typed-client";
import type { AmadeusConfig } from "../../src/types";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Parse a minimal .env file (KEY=VALUE, supports # comments and quoted values).
 */
function parseEnv(filePath: string): Record<string, string> {
  const content = readFileSync(filePath, "utf-8");
  const env: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();
    // Strip surrounding quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

const ROOT = resolve(__dirname, "../..");

/**
 * Creates a real AmadeusClient from the project `.env` file.
 * Intended for integration tests only — requires valid credentials and network access.
 */
export async function createTestClient(): Promise<TypedAmadeusClient> {
  const env = parseEnv(resolve(ROOT, ".env"));

  const config: AmadeusConfig = {
    username: env.AMADEUS_USER,
    password: env.AMADEUS_PASSWORD,
    officeId: env.AMADEUS_OFFICE_ID,
    endpoint: env.AMADEUS_ENDPOINT,
    wsdlPath: env.AMADEUS_WSDL_PATH || resolve(ROOT, "wsdl/aws.wsdl"),
    timeout: 60_000,
  };

  const missing = (
    ["username", "password", "officeId", "endpoint"] as const
  ).filter((k) => !config[k]);
  if (missing.length) {
    throw new Error(
      `Missing env vars for integration test: ${missing.join(", ")}. ` +
        "Ensure .env has AMADEUS_USER, AMADEUS_PASSWORD, AMADEUS_OFFICE_ID, AMADEUS_ENDPOINT.",
    );
  }

  return TypedAmadeusClient.create(config);
}
