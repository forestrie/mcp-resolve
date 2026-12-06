/**
 * A committed grant's entry-digest: the value `recomputeReceiptPeak` needs
 * for a grant receipt (protocol ADR-0072 D3: a grant's entry-digest is the
 * inner hash of its packed fields), derived without any verification
 * arithmetic of this package's own: only the COSE-vs-raw-grant dispatch,
 * which `@forestrie/mcp-verify` keeps private. The idtimestamp is read from
 * the receipt (D1), so no entry id is taken.
 *
 * The dispatch is the verifier's own rule (`looksLikeRawGrantPayload` in
 * mcp-verify's `src/core/verify-grant-receipt.ts`): a first byte of CBOR
 * major type 5, a map, is a raw grant payload, and anything else goes to
 * the COSE decoder. Neither package decodes the whole item to choose, so
 * a transparent grant whose unprotected keys are out of order (the header
 * is not committed, ADR-0072 D4, ADR-0077) is a COSE grant to both, and a
 * Sign1 whose head is not in shortest form is refused by the COSE decoder
 * in both. `test/core/grant-leaf.test.ts` runs both packages over those
 * bytes and asserts the same path and verdict.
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

/** Is the top-level CBOR item a map (major type 5)? A raw grant payload
 *  always is, and a Forestrie-Grant COSE Sign1, tagged or not, never is.
 *  Only the first byte is read, as mcp-verify reads it, so the two
 *  packages send every input down the same path. */
function looksLikeRawGrantPayload(bytes: Uint8Array): boolean {
  const first = bytes[0];
  return first !== undefined && first >> 5 === 5;
}

/**
 * The grant leaf's entry-digest. Anything but a CBOR map goes to
 * `decodeForestrieGrantCose` and stays there (its refusal is surfaced, not
 * retried as a raw payload); a map is raw grant payload CBOR and is
 * hashed by receipt-verify's `grantFieldsInnerHash`, which refuses what
 * every verifier refuses (the fixed field widths, and a log id whose high
 * 16 bytes are not zero, protocol ADR-0076), where decoding to a `Grant`
 * would pad or truncate it into a valid twin.
 */
export async function grantLeafInputs(
  committedGrant: Uint8Array,
): Promise<{ entryDigest: Uint8Array }> {
  if (!looksLikeRawGrantPayload(committedGrant)) {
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
