import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { AmadeusError } from "../src/types";

test("AmadeusError exposes faultCode / faultString / raw fields", () => {
  const err = new AmadeusError("boom", {
    faultCode: "Client",
    faultString: "Invalid request",
    rawRequest: "<soap:Envelope>request</soap:Envelope>",
    rawResponse: "<soap:Envelope>response</soap:Envelope>",
  });

  assert.equal(err.message, "boom");
  assert.equal(err.name, "AmadeusError");
  assert.equal(err.faultCode, "Client");
  assert.equal(err.faultString, "Invalid request");
  assert.equal(err.rawRequest, "<soap:Envelope>request</soap:Envelope>");
  assert.equal(err.rawResponse, "<soap:Envelope>response</soap:Envelope>");
});

test("AmadeusError does not leak raw fields via JSON.stringify", () => {
  const err = new AmadeusError("boom", {
    faultCode: "Client",
    faultString: "Invalid request",
    rawRequest: "SECRET-REQUEST-WITH-PASSWORD-DIGEST",
    rawResponse: "SECRET-RESPONSE-WITH-SESSION-TOKEN",
  });

  const json = JSON.stringify(err);
  assert.ok(!json.includes("SECRET-REQUEST"), "rawRequest leaked into JSON");
  assert.ok(!json.includes("SECRET-RESPONSE"), "rawResponse leaked into JSON");

  const parsed = JSON.parse(json);
  assert.equal(parsed.name, "AmadeusError");
  assert.equal(parsed.message, "boom");
  assert.equal(parsed.faultCode, "Client");
  assert.equal(parsed.faultString, "Invalid request");
  assert.equal(parsed.rawRequest, undefined);
  assert.equal(parsed.rawResponse, undefined);
});

test("AmadeusError does not leak raw fields via util.inspect default output", () => {
  const err = new AmadeusError("boom", {
    rawRequest: "SECRET-REQUEST",
    rawResponse: "SECRET-RESPONSE",
  });
  const dumped = inspect(err);
  assert.ok(!dumped.includes("SECRET-REQUEST"), "raw fields leaked to inspect");
  assert.ok(
    !dumped.includes("SECRET-RESPONSE"),
    "raw fields leaked to inspect",
  );
});

test("AmadeusError.fromSoapFault extracts faultcode / faultstring", () => {
  const fault = {
    root: {
      Envelope: {
        Body: {
          Fault: { faultcode: "Server", faultstring: "Internal error" },
        },
      },
    },
  };
  const err = AmadeusError.fromSoapFault(fault, "<response/>", "<request/>");
  assert.equal(err.faultCode, "Server");
  assert.equal(err.faultString, "Internal error");
  assert.equal(err.message, "Internal error");
  assert.equal(err.rawRequest, "<request/>");
  assert.equal(err.rawResponse, "<response/>");
});

test("AmadeusError.fromSoapFault returns the original AmadeusError unchanged", () => {
  const original = new AmadeusError("original");
  const result = AmadeusError.fromSoapFault(original);
  assert.equal(result, original);
});

test("AmadeusError.fromSoapFault falls back to message when no fault present", () => {
  const err = AmadeusError.fromSoapFault(new Error("transport blew up"));
  assert.equal(err.message, "transport blew up");
  assert.equal(err.faultCode, undefined);
});
