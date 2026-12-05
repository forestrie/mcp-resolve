/**
 * A committed grant's entry-digest: the value `recomputeReceiptPeak` needs
 * for a grant receipt (protocol ADR-0072 D3: a grant's entry-digest is the
 * inner hash of its packed fields), derived without any verification
 * arithmetic of this package's own: only the COSE-vs-raw-grant dispatch,
 * which `@forestrie/mcp-verify` keeps private. The idtimestamp is read from
 * the receipt (D1), so no entry id is taken.
 *
 * The dispatch is NOT pinned to the verifier's. `looksLikeSignedStatement`
 * reads only the outer heads, so a transparent grant whose unprotected
 * keys are out of order is hashed here; mcp-verify 0.9.0's own check
 * decodes the whole item deterministically and sends that grant down its
 * raw path, where `verifyGrantReceipt` refuses it. The two agree again
 * only once mcp-verify takes the same outer-head check.
 *
 * No `node:*` here: this module is reachable from `src/core/index.ts`,
 * which the browser-safety gate bundles for `platform: "browser"`.
 */
import {
  decodeForestrieGrantCose,
  grantCommitmentHashFromGrant,
  grantFieldsInnerHash,
} from "@forestrie/receipt-verify";

/** Thrown by `grantLeafInputs` for a `committedGrant` it cannot derive an
 *  entry-digest from. `detail` is the decoder's own error message, so
 *  `src/node/tools.ts` can quote it inline in its own problem message. */
export class GrantLeafInputError extends Error {
  readonly kind = "undecodable" as const;
  readonly detail: string;

  constructor(message: string, detail: string) {
    super(message);
    this.name = "GrantLeafInputError";
    this.detail = detail;
  }
}

/** Does the top-level CBOR item have a Signed Statement's shape: an
 *  optional tag 18, then a 4-element array head? Decided from the outer
 *  heads only, not by decoding the whole item deterministically: the
 *  unprotected header is not committed (ADR-0072 D2, ADR-0077), so its key
 *  order is not ours to refuse. A raw grant payload is always a CBOR map,
 *  so this tells the two apart. */
function looksLikeSignedStatement(bytes: Uint8Array): boolean {
  const head = bytes[0] === 0xd2 ? 1 : 0;
  return bytes[head] === 0x84;
}

/**
 * The grant leaf's entry-digest. A Signed Statement shape goes to
 * `decodeForestrieGrantCose` and stays there (its refusal is surfaced, not
 * retried as a raw payload); anything else is raw grant payload CBOR and is
 * hashed by receipt-verify's `grantFieldsInnerHash`, which refuses what
 * every verifier refuses (the fixed field widths, and a log id whose high
 * 16 bytes are not zero, protocol ADR-0076), where decoding to a `Grant`
 * would pad or truncate it into a valid twin.
 */
export async function grantLeafInputs(
  committedGrant: Uint8Array,
): Promise<{ entryDigest: Uint8Array }> {
  if (looksLikeSignedStatement(committedGrant)) {
    try {
      const { grant } = await decodeForestrieGrantCose(committedGrant);
      return { entryDigest: await grantCommitmentHashFromGrant(grant) };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new GrantLeafInputError(
        `committedGrant is a Forestrie-Grant COSE Sign1 but failed to decode: ${detail}`,
        detail,
      );
    }
  }
  try {
    return { entryDigest: await grantFieldsInnerHash(committedGrant) };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GrantLeafInputError(
      `committedGrant is neither a Forestrie-Grant COSE Sign1 nor a raw grant payload: ${detail}`,
      detail,
    );
  }
}
