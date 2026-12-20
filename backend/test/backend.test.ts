/**
 * Backend tests. Run with `npm test`. No network and no .env needed.
 */

import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { buildEddsa, buildPoseidon } from "circomlibjs";
import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { DOMAIN_CREDENTIAL } from "../src/constants.js";
import { FIELD_ORDER, Issuer } from "../src/crypto.js";
import { ageInYears, normaliseDate } from "../src/dates.js";
import { DojahProvider } from "../src/providers/dojah.js";
import { MockProvider } from "../src/providers/mock.js";
import { ProviderUnavailableError } from "../src/providers/types.js";
import { validateVerifyRequest } from "../src/validation.js";

const PRIVATE_KEY = Buffer.alloc(32, 7);
const PEPPER = Buffer.alloc(32, 9);
const TODAY = new Date("2026-11-12T12:00:00Z");

let issuer: Issuer;
before(async () => {
  issuer = await Issuer.create(PRIVATE_KEY, PEPPER);
});

describe("dates", () => {
  it("normalises the formats providers return", () => {
    assert.equal(normaliseDate("1997-05-16"), "1997-05-16");
    assert.equal(normaliseDate("1997-05-16T00:00:00"), "1997-05-16");
    assert.equal(normaliseDate("16-May-1997"), "1997-05-16");
    assert.equal(normaliseDate("5-jan-2001"), "2001-01-05");
  });

  it("rejects anything unreadable or impossible", () => {
    for (const bad of ["", "16/05/1997", "1997-02-31", "31-Foo-1997", undefined, { status: true }, 19970516]) {
      assert.equal(normaliseDate(bad), null);
    }
  });

  it("computes age around the birthday", () => {
    assert.equal(ageInYears("2008-11-12", TODAY), 18); // birthday today
    assert.equal(ageInYears("2008-11-13", TODAY), 17); // birthday tomorrow
    assert.equal(ageInYears("1990-01-01", TODAY), 36);
  });
});

describe("validation", () => {
  const good = { idType: "NIN", idNumber: "70123456789", dob: "1990-01-01" };

  it("accepts a well-formed request and trims the id", () => {
    const result = validateVerifyRequest({ ...good, idNumber: " 70123456789 " }, TODAY);
    assert.deepEqual(result, {
      ok: true,
      claim: { idType: "NIN", idNumber: "70123456789", dateOfBirth: "1990-01-01" },
    });
  });

  it("rejects bad input", () => {
    const cases: unknown[] = [
      null,
      "text",
      [],
      {},
      { ...good, idType: "PASSPORT" },
      { ...good, idType: "toString" }, // inherited property name must not pass
      { ...good, idNumber: "7012345" },
      { ...good, idNumber: "7012345678a" },
      { ...good, idNumber: 70123456789 },
      { ...good, dob: "01-01-1990" },
      { ...good, dob: "1990-02-31" },
      { ...good, dob: "2026-11-12" }, // today is not in the past
      { ...good, dob: "1899-12-31" },
    ];
    for (const body of cases) {
      assert.equal(validateVerifyRequest(body, TODAY).ok, false, JSON.stringify(body));
    }
  });
});

describe("issuer", () => {
  it("produces a signature that verifies over the circuit's message", async () => {
    const eddsa = await buildEddsa();
    const poseidon = await buildPoseidon();
    const credential = issuer.issue("NIN", "70123456789", 36, 1_800_000_000);

    // Rebuild the message exactly as the circuit does.
    const message = poseidon([
      DOMAIN_CREDENTIAL,
      BigInt(credential.idHash),
      BigInt(credential.idType),
      BigInt(credential.age),
      BigInt(credential.issuedAt),
    ]);
    const signature = {
      R8: [eddsa.F.e(BigInt(credential.signature.R8x)), eddsa.F.e(BigInt(credential.signature.R8y))],
      S: BigInt(credential.signature.S),
    };
    const publicKey = [eddsa.F.e(BigInt(credential.issuer.Ax)), eddsa.F.e(BigInt(credential.issuer.Ay))];

    assert.equal(eddsa.verifyPoseidon(message, signature, publicKey), true);
    assert.equal(credential.idType, 1);
    assert.equal(credential.issuedAt, 1_800_000_000);
    assert.ok(BigInt(credential.idHash) < FIELD_ORDER);

    // The signature covers the issue time: the same signature must not verify
    // for a later one, or a holder could age a credential forward.
    const later = poseidon([
      DOMAIN_CREDENTIAL,
      BigInt(credential.idHash),
      BigInt(credential.idType),
      BigInt(credential.age),
      BigInt(credential.issuedAt + 86_400),
    ]);
    assert.equal(eddsa.verifyPoseidon(later, signature, publicKey), false);
  });

  it("gives one id one hash, and different inputs different hashes", async () => {
    const same = issuer.hashId("NIN", "70123456789");
    assert.equal(issuer.hashId("NIN", "70123456789"), same);
    assert.notEqual(issuer.hashId("BVN", "70123456789"), same);
    assert.notEqual(issuer.hashId("NIN", "70123456780"), same);

    const otherPepper = await Issuer.create(PRIVATE_KEY, Buffer.alloc(32, 1));
    assert.notEqual(otherPepper.hashId("NIN", "70123456789"), same);
  });

  it("refuses ages the circuit cannot accept", () => {
    const at = 1_800_000_000;
    assert.throws(() => issuer.issue("NIN", "70123456789", 17, at));
    assert.throws(() => issuer.issue("NIN", "70123456789", 256, at));
    assert.throws(() => issuer.issue("NIN", "70123456789", 20.5, at));
    assert.throws(() => issuer.issue("NIN", "123", 30, at));
    assert.throws(() => issuer.issue("NIN", "70123456789", 30, 0));
    assert.throws(() => issuer.issue("NIN", "70123456789", 30, 1.5));
  });
});

describe("config", () => {
  const base = {
    ISSUER_PRIVATE_KEY: "07".repeat(32),
    ID_HASH_PEPPER: "09".repeat(32),
    IDENTITY_PROVIDER: "mock",
  };

  it("loads a valid environment", () => {
    const config = loadConfig(base);
    assert.equal(config.port, 3001);
    assert.equal(config.provider, "mock");
    assert.equal(config.corsOrigins, "*");
  });

  it("refuses the mock provider in production", () => {
    assert.throws(() => loadConfig({ ...base, NODE_ENV: "production" }), /mock/);
  });

  it("requires Dojah keys when Dojah is selected, and well-formed secrets", () => {
    assert.throws(() => loadConfig({ ...base, IDENTITY_PROVIDER: "dojah" }), /DOJAH_APP_ID/);
    assert.throws(() => loadConfig({ ...base, ISSUER_PRIVATE_KEY: "abc" }), /64 hex/);
    assert.throws(() => loadConfig({ ...base, ID_HASH_PEPPER: undefined }), /ID_HASH_PEPPER/);
  });
});

describe("Dojah provider", () => {
  /** Builds a provider whose network call returns a canned response. */
  function providerReturning(status: number, body: unknown, seen: { url?: string; headers?: any } = {}) {
    const fakeFetch = (async (url: any, init: any) => {
      seen.url = String(url);
      seen.headers = init.headers;
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
    return new DojahProvider("https://sandbox.dojah.io", "app", "secret", fakeFetch);
  }
  const nin = { idType: "NIN" as const, idNumber: "70123456789", dateOfBirth: "1982-01-01" };
  const bvn = { idType: "BVN" as const, idNumber: "22222222222", dateOfBirth: "1997-05-16" };

  it("confirms an NIN whose record matches the claimed date of birth", async () => {
    const seen: { url?: string; headers?: any } = {};
    const provider = providerReturning(200, { entity: { date_of_birth: "1982-01-01" } }, seen);
    assert.deepEqual(await provider.confirm(nin), { confirmed: true, dateOfBirth: "1982-01-01" });
    assert.equal(seen.url, "https://sandbox.dojah.io/api/v1/kyc/nin?nin=70123456789");
    assert.deepEqual(seen.headers, { AppId: "app", Authorization: "secret" });
  });

  it("reads the older `birthdate` field too", async () => {
    const provider = providerReturning(200, { entity: { birthdate: "01-Jan-1982" } });
    assert.deepEqual(await provider.confirm(nin), { confirmed: true, dateOfBirth: "1982-01-01" });
  });

  it("reports a date of birth mismatch and a missing record", async () => {
    assert.deepEqual(
      await providerReturning(200, { entity: { date_of_birth: "1982-01-02" } }).confirm(nin),
      { confirmed: false, reason: "dob_mismatch" },
    );
    assert.deepEqual(await providerReturning(404, { error: "not found" }).confirm(nin), {
      confirmed: false,
      reason: "not_found",
    });
    assert.deepEqual(await providerReturning(200, { entity: null }).confirm(nin), {
      confirmed: false,
      reason: "not_found",
    });
  });

  it("fails closed when Dojah cannot answer", async () => {
    for (const status of [401, 402, 424, 429, 500]) {
      await assert.rejects(providerReturning(status, {}).confirm(nin), ProviderUnavailableError);
    }
    // A record with no readable date must not be treated as a match.
    await assert.rejects(providerReturning(200, { entity: {} }).confirm(nin), ProviderUnavailableError);
  });

  it("validates a BVN by its match flag", async () => {
    const seen: { url?: string } = {};
    const ok = providerReturning(200, { entity: { bvn: "22222222222", date_of_birth: { status: true } } }, seen);
    assert.deepEqual(await ok.confirm(bvn), { confirmed: true, dateOfBirth: "1997-05-16" });
    assert.equal(seen.url, "https://sandbox.dojah.io/api/v1/kyc/bvn?bvn=22222222222&dob=1997-05-16");

    const mismatch = providerReturning(200, { entity: { date_of_birth: { status: false } } });
    assert.deepEqual(await mismatch.confirm(bvn), { confirmed: false, reason: "dob_mismatch" });

    const unknownBvn = providerReturning(200, { entity: { bvn: { value: "2*****", status: false } } });
    assert.deepEqual(await unknownBvn.confirm(bvn), { confirmed: false, reason: "not_found" });

    // No flag at all: neither confirmed nor denied.
    const noFlag = providerReturning(200, { entity: { bvn: { value: "2*****", status: true } } });
    await assert.rejects(noFlag.confirm(bvn), ProviderUnavailableError);
  });
});

describe("HTTP API", () => {
  const app = () =>
    createApp({ issuer, provider: new MockProvider(), rateLimitPerMinute: 1000, now: () => TODAY });
  const good = { idType: "NIN", idNumber: "70123456789", dob: "1990-01-01" };

  it("reports health and the issuer key", async () => {
    const health = await request(app()).get("/health");
    assert.deepEqual(health.body, { status: "ok", provider: "mock" });

    const key = await request(app()).get("/api/issuer");
    assert.deepEqual(key.body.publicKey, issuer.publicKey);
  });

  it("returns a credential that contains no id number", async () => {
    const response = await request(app()).post("/api/verify").send(good);
    assert.equal(response.status, 200);
    const credential = response.body.credential;
    assert.equal(credential.age, 36);
    assert.equal(credential.idType, 1);
    assert.equal(credential.idHash, issuer.hashId("NIN", "70123456789").toString());
    assert.equal(JSON.stringify(response.body).includes("70123456789"), false);
  });

  it("stamps each credential with the time of the check", async () => {
    // A later request is a later check, so it gets a later time. This is what
    // lets the program insist on a fresh provider lookup for every renewal.
    let clock = TODAY;
    const timed = createApp({
      issuer,
      provider: new MockProvider(),
      rateLimitPerMinute: 1000,
      now: () => clock,
    });

    const first = await request(timed).post("/api/verify").send(good);
    clock = new Date(TODAY.getTime() + 90 * 60_000);
    const second = await request(timed).post("/api/verify").send(good);

    assert.equal(first.body.credential.issuedAt, Math.floor(TODAY.getTime() / 1000));
    assert.equal(second.body.credential.issuedAt - first.body.credential.issuedAt, 90 * 60);
    // Same person, same hash: re-checking never creates a second identity.
    assert.equal(first.body.credential.idHash, second.body.credential.idHash);
  });

  it("gives the same answer for an unknown id and a wrong date of birth", async () => {
    const unknown = await request(app()).post("/api/verify").send({ ...good, idNumber: "00123456789" });
    const wrongDob = await request(app()).post("/api/verify").send({ ...good, dob: "1900-01-01" });
    assert.equal(unknown.status, 422);
    assert.deepEqual(unknown.body, wrongDob.body);
    assert.equal(unknown.body.error, "identity_not_confirmed");
  });

  it("turns away minors, bad requests and unknown routes", async () => {
    const minor = await request(app()).post("/api/verify").send({ ...good, dob: "2010-06-01" });
    assert.equal(minor.status, 422);
    assert.equal(minor.body.error, "not_eligible");

    const invalid = await request(app()).post("/api/verify").send({ idType: "NIN" });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error, "invalid_request");

    const malformed = await request(app())
      .post("/api/verify")
      .set("Content-Type", "application/json")
      .send("{not json");
    assert.equal(malformed.status, 400);

    assert.equal((await request(app()).get("/nope")).status, 404);
  });

  it("answers 503 when the provider is down, and rate-limits repeat callers", async () => {
    const down = createApp({
      issuer,
      provider: { name: "down", confirm: async () => { throw new ProviderUnavailableError("down"); } },
      rateLimitPerMinute: 2,
      now: () => TODAY,
    });
    assert.equal((await request(down).post("/api/verify").send(good)).status, 503);
    assert.equal((await request(down).post("/api/verify").send(good)).status, 503);
    assert.equal((await request(down).post("/api/verify").send(good)).status, 429);
  });
});
