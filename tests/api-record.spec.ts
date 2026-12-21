// Off-chain checks for records signed by api.predge.io (fixture saved from
// GET /v1/settlement-risk/2169995 on 2026-10-07).
import { expect } from "chai";
import { readFileSync } from "fs";
import { ApiRecord, REVOKED_API_KEYS_HEX, canonicalize, currentAttestation, timelineAttestations, verifyApiRecord } from "../scripts/api-record";
import { OPEN_DISPUTE_RISK_BPS, Status, polymarketKey, sha256, toUnix } from "../scripts/lib";

// The October examples are signed by the key revoked on 21 Oct 2026, so they are read explicitly as old records.
const verifyOld = (r: ApiRecord) => verifyApiRecord(r, REVOKED_API_KEYS_HEX[0], true);
const live = (): ApiRecord => JSON.parse(readFileSync("sdk/test/fixtures/api-settlement-risk-2169995-2026-12-21.json", "utf8"));
const fixture = (): ApiRecord => JSON.parse(readFileSync("examples/api-settlement-risk-2169995.json", "utf8"));

describe("api.predge.io signed record", () => {
  it("re-canonicalises the payload byte for byte", () => {
    const r = fixture();
    expect(canonicalize(r.attestation.payload)).to.eq(r.attestation.canonical);
  });

  it("verifies a live predge-attest-v2 record against the pinned key, and enforces the version", () => {
    const r = live();
    expect(r.attestation.version).to.eq("predge-attest-v2");
    expect(verifyApiRecord(r).evidenceHash.equals(sha256(Buffer.from(r.attestation.canonical, "utf8")))).to.eq(true);
    expect(() => verifyApiRecord({ ...r, attestation: { ...r.attestation, version: "predge-attest-v1" } })).to.throw(/signature/);
    expect(() => verifyApiRecord({ ...r, attestation: { ...r.attestation, version: "predge-attest-v3" } })).to.throw(/unsupported/);
  });

  it("rejects a record signed by the revoked key", () => {
    expect(() => verifyApiRecord(fixture())).to.throw(/revoked/);
  });

  it("verifies an old record when asked to and hashes the canonical bytes", () => {
    const r = fixture();
    const v = verifyOld(r);
    expect(v.evidenceHash.equals(sha256(Buffer.from(r.attestation.canonical, "utf8")))).to.eq(true);
  });

  it("rejects a tampered payload", () => {
    const r = fixture();
    r.attestation.payload.open_dispute = true;
    expect(() => verifyOld(r)).to.throw(/canonical/);
    const r2 = fixture();
    r2.attestation.canonical = r2.attestation.canonical.replace('"open_dispute":false', '"open_dispute":true');
    r2.attestation.payload.open_dispute = true;
    expect(() => verifyOld(r2)).to.throw(/signature/);
  });

  it("rejects a record signed by another key", () => {
    expect(() => verifyApiRecord(live(), "00".repeat(32))).to.throw(/pinned/);
  });

  it("maps the signed resolution path to DISPUTED, ESCALATED, SETTLED", () => {
    const v = verifyOld(fixture());
    const settledAt = toUnix("2026-06-04T00:34:19Z");
    const t = timelineAttestations(v, { settledAt });
    expect(t.map((a) => a.status)).to.deep.eq([Status.DISPUTED, Status.ESCALATED, Status.SETTLED]);
    expect(t[0].riskBps).to.eq(OPEN_DISPUTE_RISK_BPS);
    expect(t[2].riskBps).to.eq(0);
    expect(t[2].settledAt).to.eq(settledAt);
    expect(t[2].settledDifferently).to.eq(0); // disputed proposal "No", resolved "No"
    for (let i = 1; i < t.length; i++) expect(t[i].observedAt).to.be.greaterThan(t[i - 1].observedAt);
    expect(t[0].marketKey.equals(polymarketKey(v.payload.uma_question_id))).to.eq(true);
  });

  it("maps an open second dispute to ESCALATED", () => {
    const v = verifyOld(fixture());
    v.payload = { ...v.payload, resolved_on_chain: false, open_dispute: true, onchain_resolution: null };
    expect(currentAttestation(v).status).to.eq(Status.ESCALATED);
  });
});

describe("api.predge.io record for a market Jupiter Predict lists (POLY-1484949)", () => {
  it("verifies and maps two disputes to DISPUTED, ESCALATED, then SETTLED", () => {
    const r: ApiRecord = JSON.parse(readFileSync("examples/api-settlement-risk-1484949.json", "utf8"));
    const v = verifyOld(r);
    const t = timelineAttestations(v, { settledAt: toUnix("2026-04-05T06:13:09Z") });
    expect(t.map((a) => a.status)).to.deep.eq([Status.DISPUTED, Status.ESCALATED, Status.SETTLED]);
    expect(t[2].settledDifferently).to.eq(0);
  });
});
