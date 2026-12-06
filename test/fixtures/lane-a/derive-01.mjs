#!/usr/bin/env node
/**
 * Derive the draft -01 versions of the lane-A receipt, statement and key,
 * and substitute the receipt's peak in the chain fixtures that hold it.
 *
 * Why: the real lane-A capture is a draft -00 receipt, which cannot verify
 * under `@forestrie/receipt-verify` 4.x, and a -01 capture needs a lane that
 * runs -01. The tests exercise this package's orchestration (what it
 * fetches, in what order, with what diagnostics), not the arithmetic, so
 * they need SOME receipt that verifies and an accumulator that holds its
 * peak. This script builds the receipt at the real entry's coordinates
 * (mmr index 8, the real sibling, the real idtimestamp) from a PUBLISHED
 * TEST-ONLY key, with the real delegation certificate's claims re-signed
 * for a test sealer key, and replaces the one 32-byte peak the real
 * accumulator held at that position with the peak this receipt reaches.
 * Everything else in the chain fixtures (block numbers, hashes, sizes, the
 * other peaks, the event structure) is the real capture, byte for byte.
 *
 * Re-runnable: `derivation.json` records the peak currently in the chain
 * fixtures, and the run replaces it with the new one. ECDSA is randomised,
 * so every signature differs on every run, and so does the statement's
 * entry-digest, the leaf and the peak. Every manifest is refreshed.
 *
 * Usage: `node derive-01.mjs` from this directory's repo root.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  COSE_LABEL_VDS,
  VDS_MMR_CONSISTENCY,
  decodeCborDeterministic,
  encodeCborDeterministic,
  encodeSigStructure,
} from "@forestrie/encoding";
import { includedRootChecked, leafValue } from "@forestrie/merklelog";
import {
  encodeInclusionReceipt,
  encodeTsLeafData,
  statementEntryDigest,
} from "@forestrie/receipt-verify";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHAIN_DIR = path.join(HERE, "..", "chain");

const TEST_KEY_WARNING =
  "TEST ONLY. This private key is published in a public repository to " +
  "sign synthetic test fixtures. It must never be trusted, registered, or " +
  "used to sign anything else.";

const fromHex = (hex) => new Uint8Array(Buffer.from(hex, "hex"));
const toHex = (b) => Buffer.from(b).toString("hex");

/** Low-s for a 64-byte P-256 `r‖s` (the verifier refuses high-s). */
function toLowS(sig) {
  const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
  const s = BigInt(`0x${toHex(sig.slice(32))}`);
  if (s <= n / 2n) return sig;
  const out = sig.slice();
  out.set(fromHex((n - s).toString(16).padStart(64, "0")), 32);
  return out;
}

async function loadKeys() {
  const keyPath = path.join(HERE, "test-key.json");
  if (existsSync(keyPath)) {
    const saved = JSON.parse(readFileSync(keyPath, "utf8"));
    const imp = async (jwk) => {
      const { warning: _w, ...rest } = jwk;
      return crypto.subtle.importKey(
        "jwk",
        rest,
        { name: "ECDSA", namedCurve: "P-256" },
        true,
        ["sign"],
      );
    };
    return {
      saved,
      owner: await imp(saved.owner),
      sealer: await imp(saved.sealer),
    };
  }
  const gen = async () => {
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    return {
      key: pair.privateKey,
      jwk: {
        ...(await crypto.subtle.exportKey("jwk", pair.privateKey)),
        warning: TEST_KEY_WARNING,
      },
    };
  };
  const owner = await gen();
  const sealer = await gen();
  const saved = { owner: owner.jwk, sealer: sealer.jwk };
  writeFileSync(keyPath, `${JSON.stringify(saved, null, 2)}\n`);
  return { saved, owner: owner.key, sealer: sealer.key };
}

function xyOf(jwk) {
  const b64u = (s) => new Uint8Array(Buffer.from(s, "base64url"));
  return { x: b64u(jwk.x), y: b64u(jwk.y) };
}

async function sign(key, bytes) {
  return toLowS(
    new Uint8Array(
      await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, bytes),
    ),
  );
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function* walkJson(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) yield* walkJson(p);
    else if (name.endsWith(".json") && name !== "manifest.json") yield p;
  }
}

const d = JSON.parse(readFileSync(path.join(HERE, "derivation.json"), "utf8"));
const { saved, owner, sealer } = await loadKeys();

// The statement: a Signed Statement the -01 envelope admits, signed by the
// test owner key (the log owner of the real capture was the release key).
const protectedStatement = encodeCborDeterministic(
  new Map([
    [1, -7],
    [4, new TextEncoder().encode("lane-a-01")],
  ]),
);
const statementPayload = new TextEncoder().encode(
  '{"name":"@forestrie/mcp-verify","note":"synthetic -01 statement"}',
);
const statementSig = await sign(
  owner,
  encodeCborDeterministic(["Signature1", protectedStatement, new Uint8Array(0), statementPayload]),
);
const statementBody = encodeCborDeterministic([
  protectedStatement,
  new Map(),
  statementPayload,
  statementSig,
]);
const statement = new Uint8Array(statementBody.length + 1);
statement[0] = 0xd2;
statement.set(statementBody, 1);
const entryDigest = await statementEntryDigest(statement);

// The leaf at the real entry's coordinates, and the peak it reaches.
/** merklelog's `Hasher` over node:crypto SHA-256. */
class Sha256Hasher {
  #h = createHash("sha256");
  reset() {
    this.#h = createHash("sha256");
  }
  update(data) {
    this.#h.update(data);
  }
  digest() {
    return new Uint8Array(this.#h.copy().digest());
  }
}
const hasher = new Sha256Hasher();
const idtimestamp = BigInt(d.idtimestamp);
const mmrIndex = BigInt(d.mmrIndex);
const leaf = await leafValue(
  hasher,
  mmrIndex,
  encodeTsLeafData(idtimestamp),
  entryDigest,
);
const sibling = fromHex(d.siblingHex);
const peak = await includedRootChecked(hasher, mmrIndex, leaf, [sibling]);

// The delegation certificate: the real claims, the delegated key swapped
// for the test sealer's, signed by the test owner.
const sealerXy = xyOf(saved.sealer);
const claims = decodeCborDeterministic(fromHex(d.certPayloadHex));
claims.set(
  5,
  new Map([
    [1, 2],
    [-1, 1],
    [-2, sealerXy.x],
    [-3, sealerXy.y],
  ]),
);
const certPayload = encodeCborDeterministic(claims);
const certProtected = fromHex(d.certProtectedHex);
const certSig = await sign(
  owner,
  encodeSigStructure(certProtected, new Uint8Array(0), certPayload),
);
const cert = encodeCborDeterministic([
  certProtected,
  new Map(),
  certPayload,
  certSig,
]);

// The receipt: tag 18, {1: -7, 395: 3}, one proof, the certificate at 1000.
const receiptProtected = encodeCborDeterministic(
  new Map([
    [1, -7],
    [COSE_LABEL_VDS, VDS_MMR_CONSISTENCY],
  ]),
);
const receipt = encodeInclusionReceipt({
  protectedHeader: receiptProtected,
  extras: new Map([[1000, cert]]),
  proofs: [
    {
      mmrIndex,
      path: [sibling],
      tsLeafData: encodeTsLeafData(idtimestamp),
    },
  ],
  signature: await sign(
    sealer,
    encodeSigStructure(receiptProtected, new Uint8Array(0), peak),
  ),
});

const ownerXy = xyOf(saved.owner);
const logKeyXy = new Uint8Array(64);
logKeyXy.set(ownerXy.x, 0);
logKeyXy.set(ownerXy.y, 32);

writeFileSync(path.join(HERE, "receipt-self.cbor"), receipt);
writeFileSync(path.join(HERE, "statement.cose"), statement);
writeFileSync(
  path.join(HERE, "log-key.xy.b64"),
  Buffer.from(logKeyXy).toString("base64"),
);

// Substitute the peak in every chain fixture that holds it.
const newPeakHex = toHex(peak);
let replaced = 0;
for (const file of walkJson(CHAIN_DIR)) {
  const text = readFileSync(file, "utf8");
  const n = text.split(d.peakHex).length - 1;
  if (n === 0) continue;
  writeFileSync(file, text.split(d.peakHex).join(newPeakHex));
  replaced += n;
}
if (replaced === 0 && d.peakHex !== newPeakHex) {
  throw new Error(`peak ${d.peakHex} found in no chain fixture`);
}
d.peakHex = newPeakHex;
writeFileSync(
  path.join(HERE, "derivation.json"),
  `${JSON.stringify(d, null, 2)}\n`,
);

/** Refresh the sha256 a `manifest.json` records for each of `names`. */
function refreshManifest(dir, names) {
  const manifestPath = path.join(dir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  for (const name of names) {
    manifest.files[name] = sha256Hex(readFileSync(path.join(dir, name)));
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}
const changedIn = new Map();
for (const file of walkJson(CHAIN_DIR)) {
  if (!readFileSync(file, "utf8").includes(newPeakHex)) continue;
  const dir = path.dirname(file);
  changedIn.set(dir, [...(changedIn.get(dir) ?? []), path.basename(file)]);
}
for (const [dir, names] of changedIn)
  refreshManifest(dir, [...names, "PROVENANCE.md"]);
refreshManifest(HERE, [
  "receipt-self.cbor",
  "statement.cose",
  "log-key.xy.b64",
  "derivation.json",
  "derive-01.mjs",
  "test-key.json",
  "PROVENANCE.md",
]);

console.error(
  `derived receipt-self.cbor (${receipt.length} B), statement.cose, log-key.xy.b64; ` +
    `replaced the peak ${replaced} time(s) in chain/; ` +
    `statement sha256 ${sha256Hex(statement)}`,
);
