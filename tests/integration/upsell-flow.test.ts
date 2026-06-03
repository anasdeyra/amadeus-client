/**
 * Integration test — full stateful flow against Amadeus test environment:
 *
 *   1. masterPricerSearch   (stateless)  → get flight recommendations
 *   2. priceUpsellWithoutPnr (Start)     → price the first recommendation with upsells
 *   3. getMiniRulesFromRec   (InSeries)  → fetch mini rules for the priced recs
 *   4. signOut               (End)       → close the session
 *
 * Requires a valid .env at project root with Amadeus credentials.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestClient } from "../helpers/create-test-client";

// ─── Utility: ensure value is always an array ────────────────────────────────
function toArray<T>(val: T | T[] | undefined): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

import {
  FareMasterPricerTravelBoardSearch,
  FareMasterPricerTravelBoardSearchReply,
  FarePriceUpsellWithoutPnr,
  MiniRuleGetFromRec,
  PassengersGroup2,
  SegmentGroup2,
} from "../../src/amadeus-types/aws";

type MasterPricerReply = FareMasterPricerTravelBoardSearchReply;
type GroupOfFlights = NonNullable<
  NonNullable<MasterPricerReply["flightIndex"]>[number]["groupOfFlights"]
>[number];

function buildUpsellQuery(
  searchReply: MasterPricerReply,
  recIndex = 0,
): FarePriceUpsellWithoutPnr {
  const recommendations = searchReply.recommendation || [];
  assert.ok(
    recommendations.length > recIndex,
    `Expected at least ${recIndex + 1} recommendations`,
  );
  const rec = recommendations[recIndex];

  // Resolve flight index (segment ref 1 = itinerary 1)
  const flightIndexes = searchReply.flightIndex || [];
  assert.ok(flightIndexes.length > 0, "Expected at least one flightIndex");
  const flightIdx = flightIndexes[0]; // One-way search has one flightIndex

  // Build a map of flight group ref → flights
  const groupOfFlightsArr = flightIdx.groupOfFlights || [];
  const flightGroupMap = new Map<string, GroupOfFlights>();
  for (const g of groupOfFlightsArr) {
    const proposals = g.propFlightGrDetail?.flightProposal || [];
    const refProposal = proposals.find((p) => !p.unitQualifier);
    if (refProposal && refProposal.ref) flightGroupMap.set(refProposal.ref, g);
  }

  // Extract the first segmentFlightRef S-qualifier ref to identify the flight group
  const segFlightRefs = rec.segmentFlightRef || [];
  const firstSegRef = segFlightRefs[0];
  const refDetails = firstSegRef?.referencingDetail || [];
  const sRef = refDetails.find((d) => d.refQualifier === "S");
  assert.ok(sRef && sRef.refNumber, "Expected S-qualifier in segmentFlightRef");

  const flightGroup = flightGroupMap.get(sRef.refNumber);
  assert.ok(
    flightGroup,
    `Flight group ref ${sRef.refNumber} not found in flightIndex`,
  );

  // Get booking classes from the first paxFareProduct
  const paxFareProducts = rec.paxFareProduct || [];
  const firstPaxFare = paxFareProducts[0];
  const fareDetailsArr = firstPaxFare?.fareDetails || [];

  // Collect booking classes across all fareDetails (one per segment)
  const bookingClasses: string[] = fareDetailsArr.flatMap((fd) => {
    const gofArr = toArray(fd.groupOfFares);
    return gofArr.map(
      (gof) => gof.productInformation?.cabinProduct?.[0]?.rbd || "Y",
    );
  });

  // Build segment groups from flight details
  const flightDetailsArr = toArray(flightGroup.flightDetails);
  const segmentGroups = flightDetailsArr.map((fd, idx) => {
    const fi = fd.flightInformation;
    const locations = toArray(fi?.location);
    const boardPoint = locations[0]?.locationId ?? "";
    const offPoint = locations[1]?.locationId ?? "";
    const bookingClass = bookingClasses[idx] ?? bookingClasses[0] ?? "Y";

    const segmentGroup: SegmentGroup2 = {
      segmentInformation: {
        flightDate: {
          departureDate: fi?.productDateTime?.dateOfDeparture || "",
          departureTime: fi?.productDateTime?.timeOfDeparture,
        },
        boardPointDetails: { trueLocationId: boardPoint },
        offpointDetails: { trueLocationId: offPoint },
        companyDetails: {
          marketingCompany: fi?.companyId?.marketingCarrier || "",
          operatingCompany: fi?.companyId?.operatingCarrier,
        },
        flightIdentification: {
          flightNumber: fi?.flightOrtrainNumber || "",
          bookingClass,
        },
        flightTypeDetails: { flightIndicator: ["1"] },
        itemNumber: String(idx + 1),
      },
    };

    return segmentGroup;
  });

  // Build passenger groups from the recommendation's paxFareProducts
  const passengersGroups = [];
  let groupQuantity = 1;
  for (const paxFare of paxFareProducts) {
    const paxRefs = toArray(paxFare.paxReference);
    const firstPaxRef = paxRefs[0];
    if (!firstPaxRef || !firstPaxRef.ptc) continue;

    const ptc = firstPaxRef.ptc[0];
    const travellers = [...toArray(firstPaxRef.traveller)];
    // Aggregate travellers across all paxReference entries for this fare product
    for (let i = 1; i < paxRefs.length; i++) {
      const nextTravellers = toArray(paxRefs[i].traveller);
      travellers.push(...nextTravellers);
    }

    const numUnits = String(travellers.length);
    const travellerDetails = travellers.map((t) => ({
      measurementValue: t.ref || "",
    }));

    // Map MasterPricer PTC to Upsell PTC
    let valueQualifier = ptc;
    if (ptc === "CNN") valueQualifier = "CHD";

    const group: PassengersGroup2 = {
      segmentRepetitionControl: {
        segmentControlDetails: [
          {
            quantity: String(groupQuantity),
            numberOfUnits: numUnits,
          },
        ],
      },
      travellersID: { travellerDetails },
      discountPtc: {
        valueQualifier,
        ...(ptc === "INF" ? { fareDetails: { qualifier: "766" } } : {}),
      },
    };

    passengersGroups.push(group);
    groupQuantity++;
  }

  // Validating carrier from recommendation
  const firstPaxDetail = paxFareProducts[0]?.paxFareDetail;
  const codeShareDetailsArr = toArray(firstPaxDetail?.codeShareDetails);
  const codeShareDetails = codeShareDetailsArr[0];
  const validatingCarrier = codeShareDetails?.company ?? "AF";

  return {
    passengersGroup: passengersGroups,
    segmentGroup: segmentGroups,
    pricingOptionGroup: [
      { pricingOptionKey: { pricingOptionKey: "RP" } },
      { pricingOptionKey: { pricingOptionKey: "RU" } },
      { pricingOptionKey: { pricingOptionKey: "RLO" } },
      {
        pricingOptionKey: { pricingOptionKey: "VC" },
        carrierInformation: {
          companyIdentification: { otherCompany: validatingCarrier },
        },
      },
    ],
  };
}

// ─── The actual test ─────────────────────────────────────────────────────────

test("Integration: MasterPricer → Upsell (Start) → MiniRule (InSeries) → SignOut (End)", async () => {
  const client = await createTestClient();

  // ── Step 1: MasterPricer (stateless) ───────────────────────────────────────
  console.log("\n  ▶ Step 1: Fare_MasterPricerTravelBoardSearch (stateless)");

  // Search: 1 ADT, MAD → MIA, date ~4 weeks out, AF marketing carrier
  const fourWeeksOut = new Date(Date.now() + 28 * 24 * 60 * 60 * 1000);
  const departureDate =
    String(fourWeeksOut.getDate()).padStart(2, "0") +
    String(fourWeeksOut.getMonth() + 1).padStart(2, "0") +
    String(fourWeeksOut.getFullYear()).slice(-2);

  const searchQuery: FareMasterPricerTravelBoardSearch = {
    numberOfUnit: {
      unitNumberDetail: [
        { numberOfUnits: "1", typeOfUnit: "PX" },
        { numberOfUnits: "200", typeOfUnit: "RC" },
      ],
    },
    paxReference: [
      {
        ptc: ["ADT"],
        traveller: [{ ref: "1" }],
      },
    ],
    fareOptions: {
      pricingTickInfo: {
        pricingTicketing: {
          priceType: ["ET", "RP", "TAC", "RU"],
        },
      },
    },
    travelFlightInfo: {
      companyIdentity: [
        {
          carrierQualifier: "M",
          carrierId: ["AF"],
        },
      ],
    },
    itinerary: [
      {
        requestedSegmentRef: { segRef: "1" },
        departureLocalization: {
          departurePoint: { locationId: "MAD" },
        },
        arrivalLocalization: {
          arrivalPointDetails: { locationId: "MIA" },
        },
        timeDetails: {
          firstDateTimeDetail: { date: departureDate },
        },
      },
    ],
  };

  const searchReply = await client.masterPricerSearch(searchQuery);

  assert.ok(searchReply, "masterPricerSearch should return a response");
  const recommendations = toArray(searchReply.recommendation);
  console.log(`    ✓ Got ${recommendations.length} recommendation(s)`);
  assert.ok(recommendations.length > 0, "Expected at least one recommendation");

  const flightIndexes = toArray(searchReply.flightIndex);
  console.log(`    ✓ Got ${flightIndexes.length} flight index(es)`);

  // ── Step 2: Fare_PriceUpsellWithoutPNR (Start session) ─────────────────────
  console.log("\n  ▶ Step 2: Fare_PriceUpsellWithoutPNR (session Start)");

  const upsellQuery = buildUpsellQuery(searchReply, 0);
  console.log(
    `    Built upsell query: ${upsellQuery.segmentGroup?.length ?? 0} segment(s), ` +
      `${upsellQuery.passengersGroup?.length ?? 0} pax group(s)`,
  );

  client.beginSession();
  const upsellReply = await client.priceUpsellWithoutPnr(upsellQuery);

  assert.ok(upsellReply, "priceUpsellWithoutPnr should return a response");
  console.log("    ✓ Upsell pricing succeeded");

  // ── Step 3: MiniRule_GetFromRec (InSeries) ─────────────────────────────────
  console.log("\n  ▶ Step 3: MiniRule_GetFromRec (session InSeries)");

  const miniRuleQuery: MiniRuleGetFromRec = {
    language: {
      languageQualifier: "1",
      languageDetails: { languageCode: "EN" },
    },
    groupRecords: [
      {
        recordID: {
          referenceType: "FUN",
          uniqueReference: "ALL",
        },
      },
    ],
  };

  const miniRuleReply = await client.getMiniRulesFromRec(miniRuleQuery);

  assert.ok(miniRuleReply, "getMiniRulesFromRec should return a response");
  console.log("    ✓ MiniRule fetched successfully");

  // ── Step 4: Security_SignOut (End session) ──────────────────────────────────
  console.log("\n  ▶ Step 4: Security_SignOut (session End)");

  client.endSession();
  const signOutReply = await client.signOut({});

  assert.ok(signOutReply, "signOut should return a response");

  // The sign out response should contain processStatus with statusCode "P"
  const processStatus = signOutReply.processStatus;
  if (processStatus?.statusCode) {
    assert.equal(
      processStatus.statusCode,
      "P",
      "Expected statusCode 'P' (processed)",
    );
    console.log("    ✓ Session signed out (statusCode: P)");
  } else {
    console.log(
      "    ✓ Session signed out (no processStatus in parsed response)",
    );
  }

  console.log("\n  ✅ Full flow completed successfully\n");
});
