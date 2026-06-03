#!/usr/bin/env node

/**
 * Codegen script for Amadeus SOAP Client.
 *
 * This script runs wsdl-tsclient to generate base types and then:
 * 1. Post-processes the output to fix Windows casing collisions.
 * 2. Removes duplicate exports created by wsdl-tsclient.
 * 3. Generates a TypedAmadeusClient wrapper for a better dev experience.
 */

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const OPERATIONS = [
  ["flightInfo", "AirFlightInfo", "AirFlightInfoReply"],
  ["retrieveSeatMap", "AirRetrieveSeatMap", "AirRetrieveSeatMapReply"],
  ["sellFromRecommendation", "AirSellFromRecommendation", "AirSellFromRecommendationReply"],
  ["issueTicket", "DocIssuanceIssueTicket", "DocIssuanceIssueTicketReply"],
  ["createFormOfPayment", "FopCreateFormOfPayment", "FopCreateFormOfPaymentReply"],
  ["checkRules", "FareCheckRules", "FareCheckRulesReply"],
  ["getFareFamilyDescription", "FareGetFareFamilyDescription", "FareGetFareFamilyDescriptionReply"],
  ["informativeBestPricingWithoutPnr", "FareInformativeBestPricingWithoutPnr", "FareInformativeBestPricingWithoutPnrReply"],
  ["informativePricingWithoutPnr", "FareInformativePricingWithoutPnr", "FareInformativePricingWithoutPnrReply"],
  ["masterPricerCalendar", "FareMasterPricerCalendar", "FareMasterPricerCalendarReply"],
  ["masterPricerSearch", "FareMasterPricerTravelBoardSearch", "FareMasterPricerTravelBoardSearchReply"],
  ["pricePnrWithBookingClass", "FarePricePnrWithBookingClass", "FarePricePnrWithBookingClassReply"],
  ["priceUpsellWithoutPnr", "FarePriceUpsellWithoutPnr", "FarePriceUpsellWithoutPnrReply"],
  ["getMiniRulesFromRec", "MiniRuleGetFromRec", "MiniRuleGetFromRecReply"],
  ["pnrAddMultiElements", "PnrAddMultiElements", "PnrReply"],
  ["pnrCancel", "PnrCancel", "PnrReply1"],
  ["pnrRetrieve", "PnrRetrieve", "PnrReply2"],
  ["pnrList", "PnrRetrieve1", "PnrList"],
  ["listDeactivatedProfiles", "ProfileListDeactivatedProfiles", "ProfileListDeactivatedProfilesReply"],
  ["queueCountTotal", "QueueCountTotal", "QueueCountTotalReply"],
  ["queueList", "QueueList", "QueueListReply"],
  ["queueMoveItem", "QueueMoveItem", "QueueMoveItemReply"],
  ["queuePlacePnr", "QueuePlacePnr", "QueuePlacePnrReply"],
  ["queueRemoveItem", "QueueRemoveItem", "QueueRemoveItemReply"],
  ["signOut", "SecuritySignOut", "SecuritySignOutReply"],
  ["ticketCancelDocument", "TicketCancelDocument", "TicketCancelDocumentReply"],
  ["ticketCreateTstFromPricing", "TicketCreateTstFromPricing", "TicketCreateTstFromPricingReply"],
  ["ticketDisplayTst", "TicketDisplayTst", "TicketDisplayTstReply"],
  ["ticketProcessEDoc", "TicketProcessEDoc", "TicketProcessEDocReply"],
];

function parseArgs(argv) {
  const args = {
    wsdl: "",
    out: "./src/amadeus-types",
    clientImport: "",
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--wsdl")               args.wsdl = argv[++i];
    else if (a === "--out")           args.out = argv[++i];
    else if (a === "--client-import") args.clientImport = argv[++i];
    else if (a === "-h" || a === "--help") {
      process.stdout.write(USAGE);
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${a}`);
      process.stderr.write(USAGE);
      process.exit(1);
    }
  }
  return args;
}

const USAGE = `Usage:
  amadeus-codegen --wsdl <path> [--out <dir>] [--client-import <module>]

  --wsdl           Path to the Metis Technical WSDL (required)
  --out            Output directory (default: ./src/amadeus-types)
  --client-import  Module specifier the generated wrapper uses to import
                   AmadeusClient / AmadeusConfig / SessionState.
                   Default: "amadeus-soap-client" when installed from npm,
                   "../index.js" when run from the source repo.
`;

/** Decide which module specifier the generated wrapper should use to import
 *  AmadeusClient / AmadeusConfig / SessionState from.
 *
 *  - When this script lives under a `node_modules/` tree (i.e. a consumer
 *    installed `amadeus-soap-client` and invoked us via npx / package bin),
 *    use the package name. Consumers do NOT have a local `AmadeusClient.ts`
 *    file to import relatively from.
 *  - When this script runs from the source repo (dogfooding), use a relative
 *    path to `src/index.js` so that local `tsx` / `tsc` resolves it without
 *    needing a self-referential node_modules entry. Assumes `--out` is left
 *    at its default `./src/amadeus-types`; pass `--client-import` if you
 *    override `--out`. */
function defaultClientImport() {
  const inNodeModules = __dirname.split(path.sep).includes("node_modules");
  return inNodeModules ? "amadeus-soap-client" : "../index.js";
}

/** Find the most recently produced wsdl-tsclient service directory under `outDir`.
 *  wsdl-tsclient emits a `client.ts` file in each service dir — we use that as a marker. */
function findServiceDir(outDir) {
  if (!fs.existsSync(outDir)) return null;
  const candidates = fs.readdirSync(outDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .map((name) => {
      const clientPath = path.join(outDir, name, "client.ts");
      if (!fs.existsSync(clientPath)) return null;
      return { name, mtimeMs: fs.statSync(clientPath).mtimeMs };
    })
    .filter(Boolean)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  if (candidates.length === 0) return null;
  return candidates[0].name;
}

function generateTypedClient(serviceDir, clientImport) {
  const methods = OPERATIONS.map(([wrapper, input, reply]) => `
  ${wrapper}(params: types.${input}): Promise<types.${reply}> {
    return this.client.${wrapper}<types.${reply}, types.${input}>(params);
  }`).join("\n");

  return `// Generated by amadeus-codegen — do not edit.
// Regenerate with: npx amadeus-codegen --wsdl <path> --out <dir>

import {
  AmadeusClient,
  type AmadeusConfig,
  type SessionState,
} from "${clientImport}";
import type * as types from "./${serviceDir}";

/** Typed wrapper around AmadeusClient — methods carry concrete types
 *  derived from your WSDL, so callers don't need to specify generics. */
export class TypedAmadeusClient {
  private constructor(private readonly client: AmadeusClient) {}

  static async create(config: AmadeusConfig): Promise<TypedAmadeusClient> {
    return new TypedAmadeusClient(await AmadeusClient.create(config));
  }

  /** Underlying generic client — use for operations not covered here. */
  get raw(): AmadeusClient { return this.client; }

  get lastRequest():  string | undefined { return this.client.lastRequest;  }
  get lastResponse(): string | undefined { return this.client.lastResponse; }

  beginSession(): void {
    this.client.beginSession();
  }

  endSession(): void {
    this.client.endSession();
  }

  get session(): SessionState | undefined {
    return this.client.session;
  }

  get sessionStatus(): string {
    return this.client.sessionStatus;
  }
${methods}
}
`;
}

function postProcessWindows(outDir) {
  const indexFile = path.join(outDir, "aws", "index.ts");
  if (!fs.existsSync(indexFile)) return;

  // 1. Fix casing collisions caused by Windows overwriting files
  const replacements = [
    { bad: "CodeshareDetails1", good: "CodeShareDetails1" },
    { bad: "CodeshareDetails", good: "CodeShareDetails" },
    { bad: "CityPair", good: "Citypair" },
    { bad: "FareRouteGrp", good: "FarerouteGrp" },
    { bad: "OffPointDetails1", good: "OffpointDetails1" },
    { bad: "OffPointDetails", good: "OffpointDetails" },
  ];

  function replaceInFile(filePath) {
    if (!fs.existsSync(filePath)) return;
    let content = fs.readFileSync(filePath, "utf8");
    let changed = false;
    for (const { bad, good } of replacements) {
      const regex = new RegExp(`\\b${bad}\\b`, "g");
      if (regex.test(content)) {
        content = content.replace(regex, good);
        changed = true;
      }
    }
    if (changed) fs.writeFileSync(filePath, content, "utf8");
  }

  // Apply to all files in definitions and index
  const defDir = path.join(outDir, "aws", "definitions");
  if (fs.existsSync(defDir)) {
    for (const file of fs.readdirSync(defDir)) {
      replaceInFile(path.join(defDir, file));
    }
  }
  replaceInFile(indexFile);

  // 2. Remove Duplicate exports in index.ts
  let indexContent = fs.readFileSync(indexFile, "utf8");
  const seenExports = new Set();
  const lines = indexContent.split("\n");
  const newLines = lines.filter((line) => {
    const match = line.match(/^export\s+{\s*([^}]+)\s*}\s+from/);
    if (match) {
      const name = match[1].trim();
      if (seenExports.has(name)) return false;
      seenExports.add(name);
    } else if (line.includes("export * from")) {
      const matchStar = line.match(/^export\s+\*\s+from\s+["']\.\/definitions\/([^"']+)["'];/);
      if (matchStar) {
        const name = matchStar[1].trim();
        if (seenExports.has(name)) return false;
        seenExports.add(name);
      }
    }
    return true;
  });
  fs.writeFileSync(indexFile, newLines.join("\n"), "utf8");
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.wsdl) {
    process.stderr.write("Error: --wsdl <path> is required.\n\n");
    process.stderr.write(USAGE);
    process.exit(1);
  }
  if (!fs.existsSync(args.wsdl)) {
    console.error(`Error: WSDL not found at ${args.wsdl}`);
    process.exit(1);
  }

  if (!args.clientImport) {
    args.clientImport = defaultClientImport();
  }

  fs.mkdirSync(args.out, { recursive: true });

  console.log(`Generating SOAP bindings from ${args.wsdl} → ${args.out}`);
  const result = spawnSync("npx", [
    "wsdl-tsclient", args.wsdl,
    "-o", args.out,
    "--attributesKey=$attributes"
  ], {
    stdio: "inherit",
    shell: true,
  });
  if (result.status !== 0) {
    console.error("wsdl-tsclient failed. Is it installed?");
    console.error("  npm:  npm install --save-dev wsdl-tsclient");
    console.error("  pnpm: pnpm add -D wsdl-tsclient");
    console.error("  yarn: yarn add -D wsdl-tsclient");
    process.exit(result.status || 1);
  }

  postProcessWindows(args.out);

  const serviceDir = findServiceDir(args.out);
  if (!serviceDir) {
    console.error(`Error: no service directory with client.ts found under ${args.out}.`);
    process.exit(1);
  }

  const typedClientPath = path.join(args.out, "typed-client.ts");
  fs.writeFileSync(typedClientPath, generateTypedClient(serviceDir, args.clientImport), "utf8");
  console.log(`Generated typed wrapper → ${typedClientPath}`);
  console.log(`Service namespace:        ${serviceDir}`);
  console.log("\nUse it:");
  console.log(`  import { TypedAmadeusClient } from "${path.relative(process.cwd(), args.out).replace(/\\/g, "/") || "."}/typed-client";`);
}

if (require.main === module) {
  main();
}

module.exports = { generateTypedClient, OPERATIONS };
