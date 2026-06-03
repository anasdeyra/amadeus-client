import { test } from "node:test";
import assert from "node:assert/strict";
import { AmadeusClient } from "../src/AmadeusClient";
import { AmadeusError } from "../src/types";

test("AmadeusClient.create rejects when required fields are missing", async () => {
  await assert.rejects(
    () =>
      AmadeusClient.create({
        username: "",
        password: "secret",
        officeId: "NCEPF3273",
        endpoint: "https://example.invalid/ws",
        wsdlPath: "/tmp/does-not-matter.wsdl",
      }),
    (err: unknown) => {
      assert.ok(err instanceof AmadeusError, "expected AmadeusError");
      assert.match((err as AmadeusError).message, /username/);
      return true;
    },
  );
});

test("AmadeusClient.create reports every missing field at once", async () => {
  await assert.rejects(
    () =>
      AmadeusClient.create({
        username: "  ",
        password: "  ",
        officeId: "NCEPF3273",
        endpoint: "",
        wsdlPath: "",
      }),
    (err: unknown) => {
      assert.ok(err instanceof AmadeusError);
      const msg = (err as AmadeusError).message;
      assert.match(msg, /username/);
      assert.match(msg, /password/);
      assert.match(msg, /endpoint/);
      assert.match(msg, /wsdlPath/);
      return true;
    },
  );
});
