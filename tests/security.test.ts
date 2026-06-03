import { test } from "node:test";
import assert from "node:assert/strict";
import { computePasswordDigest, escapeXml } from "../src/security";

const FIXED_NONCE = Buffer.from("0123456789abcdef", "utf8");
const FIXED_TIMESTAMP = "2024-01-01T00:00:00.000Z";

test("computePasswordDigest returns a 28-char base64 SHA1", () => {
  const digest = computePasswordDigest("secret", FIXED_NONCE, FIXED_TIMESTAMP);
  assert.equal(digest.length, 28);
  assert.match(digest, /^[A-Za-z0-9+/]+=*$/);
});

test("computePasswordDigest is deterministic for the same inputs", () => {
  const a = computePasswordDigest("secret", FIXED_NONCE, FIXED_TIMESTAMP);
  const b = computePasswordDigest("secret", FIXED_NONCE, FIXED_TIMESTAMP);
  assert.equal(a, b);
});

test("computePasswordDigest differs when any input changes", () => {
  const baseline = computePasswordDigest("secret", FIXED_NONCE, FIXED_TIMESTAMP);

  // Different password
  assert.notEqual(
    computePasswordDigest("different", FIXED_NONCE, FIXED_TIMESTAMP),
    baseline,
    "digest must change when password changes"
  );

  // Different nonce
  assert.notEqual(
    computePasswordDigest("secret", Buffer.from("fedcba9876543210", "utf8"), FIXED_TIMESTAMP),
    baseline,
    "digest must change when nonce changes"
  );

  // Different timestamp
  assert.notEqual(
    computePasswordDigest("secret", FIXED_NONCE, "2024-01-01T00:00:01.000Z"),
    baseline,
    "digest must change when timestamp changes"
  );
});

test("computePasswordDigest matches its locked-in expected value", () => {
  // Regression vector — if the algorithm or its inputs ever change, this fails.
  // Computed via base64(sha1(nonce || timestamp || sha1("secret"))).
  const digest = computePasswordDigest("secret", FIXED_NONCE, FIXED_TIMESTAMP);
  assert.equal(digest, "uaoqDvdrQTHZoFM4Dm5O/ckKIzw=");
});

test("escapeXml escapes the five XML metacharacters", () => {
  assert.equal(escapeXml("<"), "&lt;");
  assert.equal(escapeXml(">"), "&gt;");
  assert.equal(escapeXml("&"), "&amp;");
  assert.equal(escapeXml("'"), "&apos;");
  assert.equal(escapeXml('"'), "&quot;");
});

test("escapeXml preserves safe characters", () => {
  assert.equal(escapeXml("CDG"), "CDG");
  assert.equal(escapeXml("user_123"), "user_123");
  assert.equal(escapeXml(""), "");
});

test("escapeXml escapes mixed content", () => {
  assert.equal(
    escapeXml(`Smith & Co <test@example.com> "quoted"`),
    "Smith &amp; Co &lt;test@example.com&gt; &quot;quoted&quot;"
  );
});
