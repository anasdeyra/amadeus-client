import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClient } from "../helpers/create-test-client";
import { FareMasterPricerTravelBoardSearch } from "../../src/amadeus-types/aws";

/**
 * Integration test for Amadeus Session Lifecycle.
 * This test hits the real Amadeus API endpoint configured in .env.
 * It verifies that the TypedAmadeusClient correctly manages session state,
 * sequence numbers, and transitions.
 */
test("Amadeus Session Lifecycle Integration", async (t) => {
  const client = await createTestClient();

  // Ensure we start from a clean state
  assert.equal(client.sessionStatus, "none");
  assert.equal(client.session, undefined);

  await t.test("Start session with MasterPricerSearch", async () => {
    client.beginSession();
    assert.equal(client.sessionStatus, "start");

    // Perform a minimal search to trigger the Start transition
    await client.masterPricerSearch({
      numberOfUnit: {
        unitNumberDetail: [
          { numberOfUnits: "1", typeOfUnit: "PX" },
          { numberOfUnits: "2", typeOfUnit: "PX" },
        ],
      },
      paxReference: [{ ptc: ["ADT"], traveller: [{ ref: "1" }] }],
      itinerary: [
        {
          requestedSegmentRef: { segRef: "1" },
          departureLocalization: {
            departurePoint: { locationId: "LHR" },
          },
          arrivalLocalization: {
            arrivalPointDetails: { locationId: "CDG" },
          },
          timeDetails: {
            firstDateTimeDetail: { date: "251226" },
          },
        },
      ],
    });

    // After a successful Start response, status should move to 'series'
    assert.equal(
      client.sessionStatus,
      "series",
      "Status should transition to series",
    );
    assert.ok(client.session, "Session state should be populated");
    assert.ok(client.session?.sessionId, "SessionId should be present");
    assert.ok(client.session?.securityToken, "SecurityToken should be present");
    assert.equal(
      client.session?.sequenceNumber,
      1,
      "Initial sequence number should be 1",
    );

    console.log(`  ✓ Session started: ${client.session?.sessionId}`);
  });

  await t.test("Continue session (InSeries)", async () => {
    const prevSession = { ...client.session! };

    // Perform another search in the same session
    const masterPriceQuery: FareMasterPricerTravelBoardSearch = {
      numberOfUnit: {
        unitNumberDetail: [
          {
            numberOfUnits: "1",
            typeOfUnit: "PX",
          },
        ],
      },
      paxReference: [
        {
          ptc: ["ADT"],
          traveller: [{ ref: "1" }],
        },
      ],
      itinerary: [
        {
          requestedSegmentRef: { segRef: "1" },
          departureLocalization: {
            departurePoint: { locationId: "CDG" },
          },
          arrivalLocalization: {
            arrivalPointDetails: { locationId: "LHR" },
          },
          timeDetails: {
            firstDateTimeDetail: { date: "261226" },
          },
        },
      ],
    };
    await client.masterPricerSearch(masterPriceQuery);

    assert.equal(client.sessionStatus, "series", "Status should remain series");
    assert.equal(
      client.session?.sessionId,
      prevSession.sessionId,
      "SessionId must remain identical",
    );
    assert.equal(
      client.session?.sequenceNumber,
      prevSession.sequenceNumber + 1,
      "Sequence number must increment",
    );

    console.log(
      `  ✓ Session continued (Seq: ${client.session?.sequenceNumber})`,
    );
  });

  await t.test("End session (End)", async () => {
    client.endSession();
    assert.equal(client.sessionStatus, "end");

    // Signing out to close the session
    await client.signOut({});

    assert.equal(
      client.sessionStatus,
      "none",
      "Status should revert to none after End",
    );
    assert.equal(client.session, undefined, "Session state should be cleared");

    console.log("  ✓ Session ended successfully");
  });
});
