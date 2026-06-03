import { randomBytes, randomUUID } from "crypto";
import {
  createClientAsync as soapCreateClientAsync,
  Client as SoapClient,
} from "soap";
import { resolve } from "path";
import { computePasswordDigest, escapeXml } from "./security.js";
import { AmadeusConfig, AmadeusError, SessionState } from "./types.js";

const BASE = "http://webservices.amadeus.com";
const DEFAULT_TIMEOUT_MS = 30_000;
const WSA_NS = "http://www.w3.org/2005/08/addressing";
const WSSE_NS =
  "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd";
const WSU_NS =
  "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd";
const AWSSE_NS = "http://xml.amadeus.com/2010/06/Session_v3";
const AMASEC_NS = "http://xml.amadeus.com/2010/06/Security_v1";

type SessionStatus = "none" | "start" | "series" | "end";

const OPERATIONS = {
  airFlightInfo: {
    action: `${BASE}/FLIREQ_07_1_1A`,
    method: "Air_FlightInfoAsync",
  },
  airRetrieveSeatMap: {
    action: `${BASE}/SMPREQ_17_1_1A`,
    method: "Air_RetrieveSeatMapAsync",
  },
  airSellFromRecommendation: {
    action: `${BASE}/ITAREQ_05_2_IA`,
    method: "Air_SellFromRecommendationAsync",
  },
  docIssuanceIssueTicket: {
    action: `${BASE}/TTKTIQ_15_1_1A`,
    method: "DocIssuance_IssueTicketAsync",
  },
  fopCreateFormOfPayment: {
    action: `${BASE}/TFOPCQ_19_2_1A`,
    method: "FOP_CreateFormOfPaymentAsync",
  },
  fareCheckRules: {
    action: `${BASE}/FARQNQ_07_1_1A`,
    method: "Fare_CheckRulesAsync",
  },
  fareGetFareFamilyDescription: {
    action: `${BASE}/TFQFRQ_18_1_1A`,
    method: "Fare_GetFareFamilyDescriptionAsync",
  },
  fareInformativeBestPricingWithoutPnr: {
    action: `${BASE}/TIBNRQ_23_1_1A`,
    method: "Fare_InformativeBestPricingWithoutPNRAsync",
  },
  fareInformativePricingWithoutPnr: {
    action: `${BASE}/TIPNRQ_24_3_1A`,
    method: "Fare_InformativePricingWithoutPNRAsync",
  },
  fareMasterPricerCalendar: {
    action: `${BASE}/FMPCAQ_20_2_1A`,
    method: "Fare_MasterPricerCalendarAsync",
  },
  fareMasterPricerTravelBoardSearch: {
    action: `${BASE}/FMPTBQ_24_6_1A`,
    method: "Fare_MasterPricerTravelBoardSearchAsync",
  },
  farePricePnrWithBookingClass: {
    action: `${BASE}/TPCBRQ_24_3_1A`,
    method: "Fare_PricePNRWithBookingClassAsync",
  },
  farePriceUpsellWithoutPnr: {
    action: `${BASE}/TIUNRQ_23_1_1A`,
    method: "Fare_PriceUpsellWithoutPNRAsync",
  },
  miniRuleGetFromRec: {
    action: `${BASE}/TMRXRQ_23_1_1A`,
    method: "MiniRule_GetFromRecAsync",
  },
  pnrAddMultiElements: {
    action: `${BASE}/PNRADD_22_1_1A`,
    method: "PNR_AddMultiElementsAsync",
  },
  pnrCancel: { action: `${BASE}/PNRXCL_22_1_1A`, method: "PNR_CancelAsync" },
  pnrRetrieve: {
    action: `${BASE}/PNRRET_21_1_1A`,
    method: "PNR_RetrieveAsync",
  },
  pnrList: { action: `${BASE}/PNRRET_21_1_1A`, method: "PNR_Retrieve2Async" },
  profileListDeactivatedProfiles: {
    action: `${BASE}/FUDREQ_01_1_1A`,
    method: "Profile_ListDeactivatedProfilesAsync",
  },
  queueCountTotal: {
    action: `${BASE}/QCSDRQ_19_1_1A`,
    method: "Queue_CountTotalAsync",
  },
  queueList: { action: `${BASE}/QDQLRQ_11_1_1A`, method: "Queue_ListAsync" },
  queueMoveItem: {
    action: `${BASE}/QUQMUQ_03_1_1A`,
    method: "Queue_MoveItemAsync",
  },
  queuePlacePnr: {
    action: `${BASE}/QUQPCQ_03_1_1A`,
    method: "Queue_PlacePNRAsync",
  },
  queueRemoveItem: {
    action: `${BASE}/QUQMDQ_03_1_1A`,
    method: "Queue_RemoveItemAsync",
  },
  securitySignOut: {
    action: `${BASE}/VLSSOQ_04_1_1A`,
    method: "Security_SignOutAsync",
  },
  ticketCancelDocument: {
    action: `${BASE}/TRCANQ_14_1_1A`,
    method: "Ticket_CancelDocumentAsync",
  },
  ticketCreateTstFromPricing: {
    action: `${BASE}/TAUTCQ_04_1_1A`,
    method: "Ticket_CreateTSTFromPricingAsync",
  },
  ticketDisplayTst: {
    action: `${BASE}/TTSTRQ_15_1_1A`,
    method: "Ticket_DisplayTSTAsync",
  },
  ticketProcessEDoc: {
    action: `${BASE}/TATREQ_23_1_1A`,
    method: "Ticket_ProcessEDocAsync",
  },
} as const;

const REQUIRED_FIELDS = [
  "username",
  "password",
  "officeId",
  "endpoint",
  "wsdlPath",
] as const;

export class AmadeusClient {
  private serialQueue: Promise<unknown> = Promise.resolve();
  private _session?: SessionState;
  private _sessionStatus: SessionStatus = "none";

  private constructor(
    private readonly client: SoapClient,
    private readonly config: AmadeusConfig,
  ) {
    const wsdl = (this.client as any).wsdl;
    const wsaDecl = `xmlns:wsa="${WSA_NS}"`;
    if (
      typeof wsdl?.xmlnsInEnvelope === "string" &&
      !wsdl.xmlnsInEnvelope.includes(wsaDecl)
    ) {
      wsdl.xmlnsInEnvelope += ` ${wsaDecl}`;
    }
  }

  get session(): SessionState | undefined {
    return this._session;
  }
  get sessionStatus(): SessionStatus {
    return this._sessionStatus;
  }

  private static readonly wsdlCache = new Map<string, any>();

  static async create(config: AmadeusConfig): Promise<AmadeusClient> {
    const trimmedConfig: AmadeusConfig = {
      ...config,
      username: config.username?.trim(),
      password: config.password?.trim(),
      officeId: config.officeId?.trim(),
      endpoint: config.endpoint?.trim(),
      wsdlPath: config.wsdlPath?.trim(),
    };

    const missing = REQUIRED_FIELDS.filter((k) => !trimmedConfig[k]);
    if (missing.length) {
      throw new AmadeusError(
        `AmadeusConfig is missing required fields: ${missing.join(", ")}`,
      );
    }

    const options = {
      forceItemsEnumerable: true,
      attributesKey: "$attributes",
      ignoredNamespaces: {
        namespaces: ["targetNamespace", "typedNamespace"],
        override: true,
      },
      endpoint: trimmedConfig.endpoint,
      attributes: {
        "xmlns:wsa": WSA_NS,
        "xmlns:awsse": AWSSE_NS,
        "xmlns:amasec": AMASEC_NS,
      },
    };

    const cacheKey = `${resolve(trimmedConfig.wsdlPath)}|${trimmedConfig.endpoint}`;
    let client: SoapClient;

    const cached = AmadeusClient.wsdlCache.get(cacheKey);
    if (cached) {
      client = new SoapClient(cached, trimmedConfig.endpoint, options);
    } else {
      client = await soapCreateClientAsync(trimmedConfig.wsdlPath, options);
      AmadeusClient.wsdlCache.set(cacheKey, (client as any).wsdl);
    }

    return new AmadeusClient(client, trimmedConfig);
  }

  beginSession(): void {
    this._sessionStatus = "start";
  }
  endSession(): void {
    if (this._sessionStatus !== "none") this._sessionStatus = "end";
  }

  // ── Methods ──────────────────────────────────────────────────────────────
  flightInfo<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.airFlightInfo, params);
  }
  retrieveSeatMap<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.airRetrieveSeatMap, params);
  }
  sellFromRecommendation<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.airSellFromRecommendation, params);
  }
  issueTicket<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.docIssuanceIssueTicket, params);
  }
  createFormOfPayment<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.fopCreateFormOfPayment, params);
  }
  checkRules<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.fareCheckRules, params);
  }
  getFareFamilyDescription<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.fareGetFareFamilyDescription, params);
  }
  informativeBestPricingWithoutPnr<R = unknown, P = unknown>(
    params: P,
  ): Promise<R> {
    return this.invoke<R, P>(
      OPERATIONS.fareInformativeBestPricingWithoutPnr,
      params,
    );
  }
  informativePricingWithoutPnr<R = unknown, P = unknown>(
    params: P,
  ): Promise<R> {
    return this.invoke<R, P>(
      OPERATIONS.fareInformativePricingWithoutPnr,
      params,
    );
  }
  masterPricerCalendar<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.fareMasterPricerCalendar, params);
  }
  masterPricerSearch<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(
      OPERATIONS.fareMasterPricerTravelBoardSearch,
      params,
    );
  }
  pricePnrWithBookingClass<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.farePricePnrWithBookingClass, params);
  }
  priceUpsellWithoutPnr<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.farePriceUpsellWithoutPnr, params);
  }
  getMiniRulesFromRec<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.miniRuleGetFromRec, params);
  }
  pnrAddMultiElements<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.pnrAddMultiElements, params);
  }
  pnrCancel<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.pnrCancel, params);
  }
  pnrRetrieve<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.pnrRetrieve, params);
  }
  pnrList<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.pnrList, params);
  }
  listDeactivatedProfiles<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.profileListDeactivatedProfiles, params);
  }
  queueCountTotal<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.queueCountTotal, params);
  }
  queueList<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.queueList, params);
  }
  queueMoveItem<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.queueMoveItem, params);
  }
  queuePlacePnr<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.queuePlacePnr, params);
  }
  queueRemoveItem<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.queueRemoveItem, params);
  }
  signOut<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.securitySignOut, params);
  }
  ticketCancelDocument<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.ticketCancelDocument, params);
  }
  ticketCreateTstFromPricing<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.ticketCreateTstFromPricing, params);
  }
  ticketDisplayTst<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.ticketDisplayTst, params);
  }
  ticketProcessEDoc<R = unknown, P = unknown>(params: P): Promise<R> {
    return this.invoke<R, P>(OPERATIONS.ticketProcessEDoc, params);
  }

  get lastRequest(): string | undefined {
    return this.client.lastRequest;
  }
  get lastResponse(): string | undefined {
    return this.client.lastResponse;
  }

  invokeRaw<R = unknown, P = unknown>(
    action: string,
    methodName: string,
    params: P,
  ): Promise<R> {
    return this.invoke<R, P>({ action, method: methodName }, params);
  }

  private invoke<R, P>(
    op: { action: string; method: string },
    params: P,
  ): Promise<R> {
    return this.call<R>(op.action, op.method, params);
  }

  private async call<R>(
    action: string,
    method: string,
    params: unknown,
  ): Promise<R> {
    const previous = this.serialQueue;
    let release!: () => void;
    this.serialQueue = new Promise<void>((r) => {
      release = r;
    });
    await previous.catch(() => {});

    const fn = (this.client as any)[method];
    if (typeof fn !== "function") {
      release();
      throw new AmadeusError(
        `SOAP method "${method}" not found on client — check WSDL bindings`,
      );
    }

    try {
      this.setupHeaders(action);
      const timeoutMs = this.config.timeout ?? DEFAULT_TIMEOUT_MS;

      const invocation = new Promise<{ result: R; soapHeader: any }>(
        (resolve, reject) => {
          fn.call(
            this.client,
            params,
            (err: unknown, res: R, _raw: string, header: any) => {
              if (err) reject(err);
              else resolve({ result: res, soapHeader: header });
            },
          );
        },
      );

      const { result, soapHeader } = await this.withTimeout(
        invocation,
        timeoutMs,
        method,
      );

      this.updateSessionFromResponse(soapHeader);
      return result;
    } catch (err) {
      if (err instanceof AmadeusError) throw err;
      throw AmadeusError.fromSoapFault(
        err,
        this.client.lastResponse,
        this.client.lastRequest,
      );
    } finally {
      release();
    }
  }

  private updateSessionFromResponse(soapHeader: any): void {
    if (this._sessionStatus === "none") return;

    const session = soapHeader?.Session ?? soapHeader?.["awsse:Session"];
    const wasEnd = this._sessionStatus === "end";

    if (!session) {
      if (wasEnd) {
        this._session = undefined;
        this._sessionStatus = "none";
      }
      return;
    }

    const sessionId = extractText(
      session.SessionId ?? session["awsse:SessionId"],
    );
    const securityToken = extractText(
      session.SecurityToken ?? session["awsse:SecurityToken"],
    );
    const sequenceRaw = extractText(
      session.SequenceNumber ?? session["awsse:SequenceNumber"],
    );

    if (
      sessionId === undefined ||
      securityToken === undefined ||
      sequenceRaw === undefined
    ) {
      throw new AmadeusError(
        "Malformed awsse:Session header — missing SessionId, SecurityToken, or SequenceNumber",
      );
    }

    const sequenceNumber = Number.parseInt(sequenceRaw, 10);
    if (!Number.isFinite(sequenceNumber)) {
      throw new AmadeusError(
        `Invalid awsse:SequenceNumber in response: ${sequenceRaw}`,
      );
    }

    this._session = {
      sessionId: sessionId.trim(),
      securityToken: securityToken.trim(),
      sequenceNumber,
    };

    if (this._sessionStatus === "start") {
      this._sessionStatus = "series";
    } else if (wasEnd) {
      this._session = undefined;
      this._sessionStatus = "none";
    }
  }

  private withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    methodName: string,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = setTimeout(() => {
        reject(
          new AmadeusError(
            `SOAP call timeout after ${timeoutMs}ms for ${methodName}`,
          ),
        );
      }, timeoutMs);
      promise.then(resolve, reject).finally(() => clearTimeout(id));
    });
  }

  private setupHeaders(action: string): void {
    const nonce = randomBytes(16);
    const timestamp = new Date().toISOString();
    const encodedNonce = nonce.toString("base64");
    const passwordDigest = computePasswordDigest(
      this.config.password,
      nonce,
      timestamp,
    );

    const endpoint = escapeXml(this.config.endpoint.trim());
    const username = escapeXml(this.config.username.trim());
    const officeId = escapeXml(this.config.officeId.trim());
    const agentDutyCode = escapeXml(this.config.agentDutyCode ?? "SU");
    const requestorType = escapeXml(this.config.requestorType ?? "U");
    const posType = escapeXml(this.config.posType ?? "1");
    const escapedAction = escapeXml(action.trim());

    this.client.clearSoapHeaders();

    const statusCode =
      this._sessionStatus === "series"
        ? "InSeries"
        : this._sessionStatus === "end"
          ? "End"
          : "Start";

    const msgId = `urn:uuid:${randomUUID()}`;

    // 1. Addressing (Always present)
    let header = `<wsa:MessageID xmlns:wsa="${WSA_NS}">${msgId}</wsa:MessageID>`;
    header += `<wsa:Action>${escapedAction}</wsa:Action>`;
    header += `<wsa:To>${endpoint}</wsa:To>`;

    if (this._session && this._session.sessionId) {
      // 2. Session (Stateful)
      const sid = escapeXml(this._session.sessionId);
      const tok = escapeXml(this._session.securityToken);
      const seq = escapeXml(String(this._session.sequenceNumber));
      header += `<awsse:Session xmlns:awsse="${AWSSE_NS}" TransactionStatusCode="${statusCode}">`;
      header += `<awsse:SessionId>${sid}</awsse:SessionId>`;
      header += `<awsse:SequenceNumber>${seq}</awsse:SequenceNumber>`;
      header += `<awsse:SecurityToken>${tok}</awsse:SecurityToken>`;
      header += `</awsse:Session>`;
    } else {
      // 2. Session (Start/Stateless)
      header += `<awsse:Session xmlns:awsse="${AWSSE_NS}" TransactionStatusCode="${statusCode}"/>`;

      // 3. HostedUser
      header += `<AMA_SecurityHostedUser xmlns="${AMASEC_NS}">`;
      header += `<UserID AgentDutyCode="${agentDutyCode}" RequestorType="${requestorType}" PseudoCityCode="${officeId}" POS_Type="${posType}"/>`;
      header += `</AMA_SecurityHostedUser>`;

      // 4. Security
      header += `<wsse:Security xmlns:wsse="${WSSE_NS}">`;
      header += `<wsse:UsernameToken xmlns:wsu="${WSU_NS}" wsu:Id="UsernameToken-1">`;
      header += `<wsse:Username>${username}</wsse:Username>`;
      header += `<wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${encodedNonce}</wsse:Nonce>`;
      header += `<wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${passwordDigest}</wsse:Password>`;
      header += `<wsu:Created>${timestamp}</wsu:Created>`;
      header += `</wsse:UsernameToken>`;
      header += `</wsse:Security>`;
    }

    this.client.addSoapHeader(header);
  }
}

function extractText(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (typeof v._text === "string") return v._text;
    if (typeof v.$value === "string") return v.$value;
    if (typeof v._text === "number" || typeof v._text === "boolean") {
      return String(v._text);
    }
    if (typeof v.$value === "number" || typeof v.$value === "boolean") {
      return String(v.$value);
    }
  }
  return undefined;
}
