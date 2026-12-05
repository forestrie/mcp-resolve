/**
 * A committed grant's entry-digest: the value `recomputeReceiptPeak` needs
 * for a grant receipt (protocol ADR-0072 D3: a grant's entry-digest is the
 * inner hash of its packed fields), derived without any verification
 * arithmetic of this package's own: only the COSE-vs-raw-grant decode
 * dispatch, mirrored because `@forestrie/mcp-verify` keeps it private. The
 * idtimestamp is read from the receipt (D1), so no entry id is taken.
 *
 * No `node:*` here: this module is reachable from `src/core/index.ts`,
 * which the browser-safety gate bundles for `platform: "browser"`.
 */
import {
  decodeForestrieGrantCose,
  grantCommitmentHashFromGrant,
} from "@forestrie/receipt-verify";
import { decodeGrantPayload, type Grant } from "@forestrie/encoding";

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
 * Mirrors `@forestrie/mcp-verify`'s `decodeCommittedGrant`
 * (`src/core/verify-grant-receipt.ts`), which is not exported: a Signed
 * Statement shape goes to `decodeForestrieGrantCose` and stays there (its
 * refusal is surfaced, not retried as a raw payload), anything else is read
 * as raw grant payload CBOR.
 *
 * `test/core/grant-leaf.test.ts` pins this to the verifier's own
 * `verifyGrantReceipt`, so a change in the verifier's dispatch is a red
 * test, not a silent drift. Delete this copy if the verifier ever exports
 * its own.
 */
async function decodeCommittedGrant(bytes: Uint8Array): Promise<Grant> {
  if (looksLikeSignedStatement(bytes)) {
    try {
      return (await decodeForestrieGrantCose(bytes)).grant;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new GrantLeafInputError(
        `committedGrant is a Forestrie-Grant COSE Sign1 but failed to decode: ${detail}`,
        detail,
      );
    }
  }
  try {
    return decodeGrantPayload(bytes);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GrantLeafInputError(
      `committedGrant is neither a Forestrie-Grant COSE Sign1 nor a raw grant payload: ${detail}`,
      detail,
    );
  }
}

/**
 * The grant leaf's entry-digest: the verifier's own
 * `grantCommitmentHashFromGrant(grant)`, over a grant decoded by the
 * dispatch above.
 */
export async function grantLeafInputs(
  committedGrant: Uint8Array,
): Promise<{ entryDigest: Uint8Array }> {
  const grant = await decodeCommittedGrant(committedGrant);
  return { entryDigest: await grantCommitmentHashFromGrant(grant) };
}
