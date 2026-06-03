import { createHash } from "crypto";

/**
 * Amadeus WS-Security Double-SHA1 PasswordDigest:
 *   base64( SHA1( nonce || timestamp || SHA1(password) ) )
 *
 * Exported for testing — production code uses it via AmadeusClient.
 */
export function computePasswordDigest(
  password: string,
  nonce: Buffer,
  timestamp: string
): string {
  const sha1Password = createHash("sha1").update(password).digest();
  return createHash("sha1")
    .update(Buffer.concat([nonce, Buffer.from(timestamp), sha1Password]))
    .digest("base64");
}

/** Escape the five XML metacharacters so interpolated config values can't break the envelope. */
export function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (c) => XML_ENTITIES[c]);
}

const XML_ENTITIES: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  "'": "&apos;",
  '"': "&quot;",
};
