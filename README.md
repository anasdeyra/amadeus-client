# amadeus-soap-client

A TypeScript wrapper around the [`soap`](https://www.npmjs.com/package/soap) package that handles Amadeus Metis authentication for you:

- **WS-Addressing** (`MessageID`, `Action`, `To`) on every request
- **WS-Security** with Double-SHA1 `PasswordDigest`
- **AMA_SecurityHostedUser** header (configurable duty code / requestor type / POS type)
- Structured **`AmadeusError`** for SOAP faults
- **Serialized call queue** — concurrent calls on the same instance never corrupt shared header state
- Optional request **timeout**
- **XML-escaped** interpolation of every config value into the SOAP envelope

This package ships only the authentication wrapper. **It does not contain or redistribute the Amadeus Metis WSDL/XSD or any types derived from them.** You bring your own WSDL (obtained under your Amadeus integration agreement) and, optionally, generate TypeScript bindings from it locally.

## Installation

```bash
pnpm add amadeus-soap-client
```

## Usage

```typescript
import { AmadeusClient, AmadeusError } from "amadeus-soap-client";

const amadeus = await AmadeusClient.create({
  username: process.env.AMADEUS_USER!,
  password: process.env.AMADEUS_PASSWORD!,
  officeId: process.env.AMADEUS_OFFICE_ID!,
  endpoint: process.env.AMADEUS_ENDPOINT!,
  wsdlPath: "/path/to/your/Metis_Technical.wsdl",
  timeout: 30_000,
});

const reply = await amadeus.masterPricerSearch(query);
```

By default, method parameters are typed as `unknown` and replies as `unknown` — see the next section to add full types.

## Type-safe usage (recommended)

The package ships a `bin` codegen script that generates **both** the SOAP bindings **and** a `TypedAmadeusClient` wrapper with concrete-typed methods. Run it once after install — no per-call generics needed.

### 1. Install the codegen tool and generate the typed client

```bash
pnpm add -D wsdl-tsclient
npx amadeus-codegen --wsdl ./path/to/Metis_Technical.wsdl --out ./src/amadeus-types
```

This produces:

```
src/amadeus-types/
├── metisintegrationtst10technical/   # generated soap bindings (4,800+ types)
├── …other service dirs…
├── index.ts                          # re-exports for the namespaces
└── typed-client.ts                   # TypedAmadeusClient — fully typed
```

### 2. Use the typed client

```typescript
import { TypedAmadeusClient, AmadeusError } from "./amadeus-types/typed-client";

const amadeus = await TypedAmadeusClient.create({
  username: process.env.AMADEUS_USER!,
  password: process.env.AMADEUS_PASSWORD!,
  officeId: process.env.AMADEUS_OFFICE_ID!,
  endpoint: process.env.AMADEUS_ENDPOINT!,
  wsdlPath: "/path/to/your/Metis_Technical.wsdl",
});

// params and reply are concretely typed — full inference, no generics required
const reply = await amadeus.masterPricerSearch(query);
console.log(reply.recommendation?.length);
```

`AmadeusError` and `AmadeusConfig` import from `"amadeus-soap-client"` as before.

If you need an operation not covered by the typed wrapper, fall back to the generic client:

```typescript
const raw: AmadeusClient = amadeus.raw;
await raw.invokeRaw(
  "http://webservices.amadeus.com/<ACTION>",
  "Your_OperationAsync",
  params,
);
```

### Codegen CLI reference

```
amadeus-codegen --wsdl <path> [--out <dir>] [--client-import <module>]

  --wsdl           Path to the Metis Technical WSDL (required)
  --out            Output directory               (default: ./src/amadeus-types)
  --client-import  Module specifier the generated wrapper uses to import
                   AmadeusClient / AmadeusConfig / SessionState.
                   Default: "amadeus-soap-client" when running from an
                   installed package; "../index.js" when run from the source
                   repo. Pass this explicitly if you override --out or want
                   the wrapper to import from a custom location.
```

## Configuration

| Field           | Required | Default | Description                                    |
| --------------- | :------: | :-----: | ---------------------------------------------- |
| `username`      |    ✓     |    —    | Web-service user ID                            |
| `password`      |    ✓     |    —    | Web-service password                           |
| `officeId`      |    ✓     |    —    | Pseudo city code (e.g. `NCEPF3273`)            |
| `endpoint`      |    ✓     |    —    | Web-service URL                                |
| `wsdlPath`      |    ✓     |    —    | Local path to the Metis Technical WSDL         |
| `timeout`       |          | 30 000  | Per-request timeout, ms                        |
| `agentDutyCode` |          |  `SU`   | `AMA_SecurityHostedUser/UserID/@AgentDutyCode` |
| `requestorType` |          |   `U`   | `AMA_SecurityHostedUser/UserID/@RequestorType` |
| `posType`       |          |   `1`   | `AMA_SecurityHostedUser/UserID/@POS_Type`      |

## Available operations

```
Air:         flightInfo, retrieveSeatMap, sellFromRecommendation
DocIssuance: issueTicket
FOP:         createFormOfPayment
Fare:        checkRules, getFareFamilyDescription,
             informativeBestPricingWithoutPnr, informativePricingWithoutPnr,
             masterPricerCalendar, masterPricerSearch,
             pricePnrWithBookingClass, priceUpsellWithoutPnr
MiniRule:    getMiniRulesFromRec
PNR:         pnrAddMultiElements, pnrCancel, pnrRetrieve, pnrList
Profile:     listDeactivatedProfiles
Queue:       queueCountTotal, queueList, queueMoveItem,
             queuePlacePnr, queueRemoveItem
Security:    signOut
Ticket:      ticketCancelDocument, ticketCreateTstFromPricing,
             ticketDisplayTst, ticketProcessEDoc
```

For any operation not in this list — or when you'd rather dispatch by string — use the escape hatch:

```typescript
const reply = await amadeus.invokeRaw(
  "http://webservices.amadeus.com/<ACTION>",
  "Your_OperationAsync",
  params,
);
```

## Concurrency

The underlying `soap` client uses global header state. To prevent race conditions, `AmadeusClient` serializes all calls on a per-instance queue — concurrent invocations are processed one at a time in arrival order. For higher throughput, create multiple `AmadeusClient` instances.

## Error handling

All SOAP faults and transport errors are wrapped in `AmadeusError`:

```typescript
class AmadeusError extends Error {
  readonly faultCode?: string;
  readonly faultString?: string;
  readonly rawResponse?: string;
  readonly rawRequest?: string;
}
```

`rawRequest` and `rawResponse` carry the full SOAP envelopes — useful for
debugging, but the request envelope contains the WS-Security nonce + password
digest and any active session token. They are defined as **non-enumerable**, so
they never appear in `JSON.stringify(err)`, `util.inspect(err)`, or default
error reporters (Sentry, console.error). Read them explicitly via
`err.rawRequest` / `err.rawResponse` when you need them.

## Local development

This repo itself uses the same workflow as consumers — the soap client is **not committed**; it is regenerated from your local WSDL via `pnpm codegen`.

```bash
pnpm install
# Place the Amadeus WSDL files under ./wsdl/ (gitignored)
pnpm codegen           # regenerates src/amadeus-types/ from the WSDL
pnpm typecheck
pnpm test              # unit tests only — no network, no .env required
pnpm test:integration  # hits the real Amadeus test endpoint, needs .env + codegen
pnpm build
```

`prepublishOnly` runs `typecheck → test (unit) → build`. Integration tests are
intentionally excluded so publishing never hits the live API.

## License

[MIT](LICENSE)
