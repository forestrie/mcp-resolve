/**
 * `grantLeafInputs` (a committed grant's entry-digest, protocol ADR-0072
 * D3), cross-checked against the verifier's own `verifyGrantReceipt` over the SAME
 * bundled golden fixtures `test/core/compose.test.ts` and
 * `@forestrie/mcp-verify`'s `src/node/demo.ts` use. `src/node/fixtures.ts`
 * is not part of the verifier's published exports (only `"."` and
 * `"./server"` are), so the small amount of fixture-rebuilding it does is
 * reproduced in `test/core/grant-fixture.ts` rather than imported — same
 * reproduction as `test/core/compose.test.ts`, not imported from there
 * either.
 *
 * The COSE-branch describe blocks below read
 * `test/fixtures/synthetic/grant-cose/grant.cose` — the verifier's frozen
 * conformance grant (same grant `grant-fixture.ts` rebuilds),
 * wrapped as a Forestrie-Grant COSE Sign1 and signed with a PUBLISHED
 * TEST-ONLY key. See that directory's PROVENANCE.md for why it exists and
 * what is fabricated.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodeCoseSign1,
  encodeCoseSign1Raw,
  verifyCoseSign1,
} from "@forestrie/encoding";
import {
  recomputeReceiptPeak,
  verifyGrantReceipt,
  type TrustRoot,
} from "@forestrie/mcp-verify";
import { GrantLeafInputError, grantLeafInputs } from "../../src/core/index.js";
import {
  RECEIPT,
  goldenCommittedGrant,
  knownAccumulatorSnapshot,
} from "./grant-fixture.js";
import { generate } from "../fixtures/synthetic/grant-cose/generate.mjs";

describe("grantLeafInputs — cross-check against the verifier", () => {
  it("derives an entry-digest that makes the verifier's own verifyGrantReceipt pass at a known-accumulator built from the recomputed peak, and fail when the peak is tampered", async () => {
    const receipt = RECEIPT();
    const committedGrant = goldenCommittedGrant();

    const { entryDigest } = await grantLeafInputs(committedGrant);
    const { peak } = await recomputeReceiptPeak({
      receiptCbor: receipt,
      entryDigest,
    });

    const trust: TrustRoot = {
      root: "known-accumulator",
      accumulator: knownAccumulatorSnapshot(peak, receipt),
    };
    const ok = await verifyGrantReceipt({
      receipt,
      committedGrant,
      trust,
    });
    expect(ok.ok).toBe(true);

    const tamperedPeak = new Uint8Array(peak);
    const lastIndex = tamperedPeak.length - 1;
    tamperedPeak[lastIndex] = (tamperedPeak[lastIndex] ?? 0) ^ 0xff;
    const tamperedTrust: TrustRoot = {
      root: "known-accumulator",
      accumulator: knownAccumulatorSnapshot(tamperedPeak, receipt),
    };
    const bad = await verifyGrantReceipt({
      receipt,
      committedGrant,
      trust: tamperedTrust,
    });
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe("peak_not_in_known_accumulator");
  });

  it("the raw payload and the COSE-wrapped grant give the same entry-digest", async () => {
    const fromRaw = await grantLeafInputs(goldenCommittedGrant());
    const fromCose = await grantLeafInputs(readGrantCoseFixture());
    expect(fromCose.entryDigest).toEqual(fromRaw.entryDigest);
  });
});

describe("grantLeafInputs — unprotected header key order", () => {
  it("a transparent grant whose unprotected keys are out of canonical order (-65538 before 394) gives the same entry-digest", async () => {
    // The unprotected header is not committed (ADR-0072 D2, ADR-0077), so a
    // holder attaching receipts with a generic COSE library may write it in
    // any order; receipt-verify's decoder accepts that.
    const canonical = readGrantCoseFixture();
    // 84 | 43 a10126 | a1 3a00010001 5898 <152 bytes> | payload, signature
    const protectedEnd = 5;
    expect(canonical[protectedEnd]).toBe(0xa1);
    const label = [0x3a, 0x00, 0x01, 0x00, 0x01];
    const embeddedStart = protectedEnd + 1 + label.length;
    const embeddedEnd = embeddedStart + 2 + 152;
    const reordered = new Uint8Array([
      ...canonical.subarray(0, protectedEnd),
      0xa2,
      ...canonical.subarray(protectedEnd + 1, embeddedEnd),
      0x19,
      0x01,
      0x8a,
      0x80,
      ...canonical.subarray(embeddedEnd),
    ]);

    const fromCanonical = await grantLeafInputs(canonical);
    const fromReordered = await grantLeafInputs(reordered);
    expect(fromReordered.entryDigest).toEqual(fromCanonical.entryDigest);
  });
});

describe("grantLeafInputs — raw grant payloads the protocol refuses", () => {
  // ADR-0076 and the fixed widths (log-authority-and-grants.md section 2.1):
  // a verifier refuses these with grant_payload_mismatch, so a raw grant
  // must not be given the entry-digest of its zero-padded twin.
  const { rows } = JSON.parse(
    readFileSync(
      `${new URL("../fixtures/protocol/", import.meta.url).pathname}grant-payload-rejects.json`,
      "utf8",
    ),
  ) as { rows: { name: string; grant_payload_hex: string }[] };

  it.each(rows.map((r) => [r.name, r] as const))(
    "%s is refused",
    async (_name, row) => {
      await expect(
        grantLeafInputs(
          new Uint8Array(Buffer.from(row.grant_payload_hex, "hex")),
        ),
      ).rejects.toBeInstanceOf(GrantLeafInputError);
    },
  );
});

describe("grantLeafInputs — undecodable committedGrant", () => {
  it("throws undecodable with a non-empty detail", async () => {
    let caught: unknown;
    try {
      await grantLeafInputs(new Uint8Array([1, 2]));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(GrantLeafInputError);
    const err = caught as GrantLeafInputError;
    expect(err.kind).toBe("undecodable");
    expect(err.detail).toBeTruthy();
  });
});

/**
 * Forestrie-Grant COSE Sign1 unprotected header label for the grant's
 * payload-form fields, defined locally as in
 * `test/fixtures/synthetic/grant-cose/generate.mjs`. The idtimestamp label
 * -65537 is retired (ADR-0072 D5).
 */
const HEADER_FORESTRIE_GRANT_V0 = -65538;

/** The unprotected label of a transparent statement's receipts. */
const HEADER_RECEIPTS = 394;

const GRANT_COSE_DIR = new URL(
  "../fixtures/synthetic/grant-cose/",
  import.meta.url,
).pathname;

/** The grant as its owner signed it, before registration: its unprotected
 *  header holds only the -65538 fields. */
function readGrantCoseFixture(): Uint8Array {
  return new Uint8Array(readFileSync(`${GRANT_COSE_DIR}grant.cose`));
}

/**
 * `cose` as a transparent grant: `receipt` attached as the one receipt at
 * 394 (log-authority-and-grants.md section 2.3), as a holder attaches the
 * receipt the log returns. The unprotected header is not signed, so the
 * signature still verifies.
 */
function withReceiptAt394(cose: Uint8Array, receipt: Uint8Array): Uint8Array {
  const decoded = decodeCoseSign1(cose);
  if (!decoded) throw new Error("test setup: grant.cose failed to decode");
  const unprotected = new Map(decoded.unprotected as Map<number, unknown>);
  unprotected.set(HEADER_RECEIPTS, [receipt]);
  return encodeCoseSign1Raw(
    decoded.protectedBstr,
    unprotected,
    decoded.payloadBstr,
    decoded.signature,
  );
}

type TestKeyJwk = JsonWebKey & { warning: string };

function readTestKeyJwk(): TestKeyJwk {
  return JSON.parse(
    readFileSync(`${GRANT_COSE_DIR}test-key.json`, "utf8"),
  ) as TestKeyJwk;
}

async function importTestPublicKey(jwk: TestKeyJwk): Promise<CryptoKey> {
  const { warning: _warning, d: _d, ...pub } = jwk;
  return crypto.subtle.importKey(
    "jwk",
    { ...pub, key_ops: ["verify"] },
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
}

describe("grantLeafInputs — COSE branch (synthetic, honestly-signed fixture)", () => {
  it("the committed grant.cose signature verifies under the committed test key", async () => {
    const coseBytes = readGrantCoseFixture();
    const jwk = readTestKeyJwk();
    expect(jwk.warning).toMatch(/TEST ONLY/);
    const publicKey = await importTestPublicKey(jwk);
    const ok = await verifyCoseSign1(coseBytes, publicKey);
    expect(ok).toBe(true);
  });

  it("cross-check against the verifier: verifyGrantReceipt passes with committedGrant: grantCose carrying its receipt at 394, fails when the peak is tampered", async () => {
    const receipt = RECEIPT();
    const committedGrant = withReceiptAt394(readGrantCoseFixture(), receipt);

    const { entryDigest } = await grantLeafInputs(committedGrant);
    const { peak } = await recomputeReceiptPeak({
      receiptCbor: receipt,
      entryDigest,
    });

    const trust: TrustRoot = {
      root: "known-accumulator",
      accumulator: knownAccumulatorSnapshot(peak, receipt),
    };
    const ok = await verifyGrantReceipt({
      receipt,
      committedGrant,
      trust,
    });
    expect(ok.ok).toBe(true);

    const tamperedPeak = new Uint8Array(peak);
    const lastIndex = tamperedPeak.length - 1;
    tamperedPeak[lastIndex] = (tamperedPeak[lastIndex] ?? 0) ^ 0xff;
    const tamperedTrust: TrustRoot = {
      root: "known-accumulator",
      accumulator: knownAccumulatorSnapshot(tamperedPeak, receipt),
    };
    const bad = await verifyGrantReceipt({
      receipt,
      committedGrant,
      trust: tamperedTrust,
    });
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe("peak_not_in_known_accumulator");
  });

  it("grant.cose as signed, with no receipt at 394, is refused by the verifier with receipt_count", async () => {
    // A transparent grant carries exactly one receipt at 394, and a grant
    // verifier refuses any other count, an absent 394 included
    // (log-authority-and-grants.md section 2.3).
    const receipt = RECEIPT();
    const { entryDigest } = await grantLeafInputs(readGrantCoseFixture());
    const { peak } = await recomputeReceiptPeak({
      receiptCbor: receipt,
      entryDigest,
    });
    const result = await verifyGrantReceipt({
      receipt,
      committedGrant: readGrantCoseFixture(),
      trust: {
        root: "known-accumulator",
        accumulator: knownAccumulatorSnapshot(peak, receipt),
      },
    });
    expect(result).toMatchObject({
      ok: false,
      stage: "binding",
      reason: "receipt_count",
    });
  });

  it("a copy with one byte of the embedded grant changed is refused by the COSE decoder (undecodable)", async () => {
    const coseBytes = readGrantCoseFixture();
    const decoded = decodeCoseSign1(coseBytes);
    if (!decoded) throw new Error("test setup: grant.cose failed to decode");
    const unprotected = decoded.unprotected as Map<number, unknown>;
    const embedded = unprotected.get(HEADER_FORESTRIE_GRANT_V0);
    if (!(embedded instanceof Uint8Array)) {
      throw new Error("test setup: embedded grant CBOR missing");
    }
    const tamperedEmbedded = new Uint8Array(embedded);
    const lastIndex = tamperedEmbedded.length - 1;
    tamperedEmbedded[lastIndex] = (tamperedEmbedded[lastIndex] ?? 0) ^ 0xff;

    const tamperedUnprotected = new Map(unprotected);
    tamperedUnprotected.set(HEADER_FORESTRIE_GRANT_V0, tamperedEmbedded);
    // The inner hash in the payload no longer matches the (tampered)
    // embedded fields, so decodeForestrieGrantCose rejects it. A
    // Signed-Statement-shaped input is not retried as a raw payload, so the
    // failure is the COSE codec's own, as GrantLeafInputError's contract says.
    const tampered = encodeCoseSign1Raw(
      decoded.protectedBstr,
      tamperedUnprotected,
      decoded.payloadBstr,
      decoded.signature,
    );

    let caught: unknown;
    try {
      await grantLeafInputs(tampered);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(GrantLeafInputError);
    expect((caught as GrantLeafInputError).kind).toBe("undecodable");
  });

  it("drift: regenerating into a temp dir with the committed test key reproduces the protected header, unprotected header and payload, and the regenerated signature verifies", async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "mcp-resolve-grant-cose-"));
    try {
      const committedKeyBytes = readFileSync(`${GRANT_COSE_DIR}test-key.json`);
      writeFileSync(path.join(tmp, "test-key.json"), committedKeyBytes);

      const regenerated = await generate(tmp);

      const committedCose = readGrantCoseFixture();
      const committedDecoded = decodeCoseSign1(committedCose);
      if (!committedDecoded) {
        throw new Error("test setup: committed grant.cose failed to decode");
      }
      const regeneratedDecoded = decodeCoseSign1(regenerated.coseBytes);
      if (!regeneratedDecoded) {
        throw new Error("regenerated grant.cose failed to decode");
      }

      expect(Buffer.from(regeneratedDecoded.protectedBstr)).toEqual(
        Buffer.from(committedDecoded.protectedBstr),
      );
      expect(Buffer.from(regeneratedDecoded.payloadBstr)).toEqual(
        Buffer.from(committedDecoded.payloadBstr),
      );
      const committedUnprotected = committedDecoded.unprotected as Map<
        number,
        unknown
      >;
      const regeneratedUnprotected = regeneratedDecoded.unprotected as Map<
        number,
        unknown
      >;
      for (const label of [HEADER_FORESTRIE_GRANT_V0]) {
        const committedValue = committedUnprotected.get(label);
        const regeneratedValue = regeneratedUnprotected.get(label);
        expect(committedValue).toBeInstanceOf(Uint8Array);
        expect(regeneratedValue).toBeInstanceOf(Uint8Array);
        expect(Buffer.from(regeneratedValue as Uint8Array)).toEqual(
          Buffer.from(committedValue as Uint8Array),
        );
      }

      // Signature bytes are NOT compared — ES256 signing is randomized, so
      // a fresh regeneration signs different signature bytes over the same
      // Sig_structure. Instead, the regenerated signature must itself
      // verify under the same (committed, reused) test key.
      const jwk = readTestKeyJwk();
      const publicKey = await importTestPublicKey(jwk);
      const ok = await verifyCoseSign1(regenerated.coseBytes, publicKey);
      expect(ok).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
