/**
 * Compose logic over already-fetched bytes: run the verifier's own core
 * (`verifyReceipt` / `verifyGrantReceipt`) and append the honesty rule's
 * courier diagnostics. This package has NO
 * verification arithmetic of its own — every field but `diagnostics` and
 * `courier` is the verifier's object, untouched.
 */
import {
  recomputeReceiptPeak,
  summarize,
  verifyGrantReceipt,
  verifyReceipt,
  type TrustRoot,
  type VerifyResult,
} from "@forestrie/mcp-verify";
import { statementEntryDigest } from "@forestrie/receipt-verify";
import { COURIER } from "./version.js";
import type { CourierDiagnostic, FetchedVerifyResult } from "./result.js";

export type VerifyFetchedInput = {
  receipt: Uint8Array;
  /** Where the root came from: bytes the caller supplied, an accumulator
   *  this call read from the chain's latest `logState`,
   *  or a checkpoint this call selected from published
   *  `CheckpointPublished` history because the latest state no longer
   *  held the receipt's peak. */
  rootProvenance: "supplied" | "chain-read" | "chain-read-history";
} & (
  | {
      kind: "payload";
      /** The Signed Statement exactly as registered; its entry-digest (the
       *  data-hash of the strict envelope, ADR-0072 D2) is the leaf's. */
      statement: Uint8Array;
      trust: TrustRoot;
    }
  | {
      kind: "grant";
      /** Forestrie-Grant COSE Sign1, or raw grant payload CBOR. */
      committedGrant: Uint8Array;
      trust: TrustRoot;
    }
);

const RECEIPT_FETCHED_FROM_OPERATOR: CourierDiagnostic = {
  code: "receipt_fetched_from_operator",
  message:
    "the receipt bytes were fetched from the operator's API in this call",
};

const ROOT_READ_FROM_CHAIN: CourierDiagnostic = {
  code: "root_read_from_chain",
  message:
    "the accumulator was read from the chain in this call, at the caller's RPC URL",
};

/** Fixed wording, quoted in docs/what-fetching-proves.md. Appended
 *  alongside `root_read_from_chain` — never instead of it — when the root
 *  came from a checkpoint selected out of published history rather than
 *  the latest `logState`. */
const ROOT_READ_FROM_CHAIN_HISTORY: CourierDiagnostic = {
  code: "root_read_from_chain_history",
  message:
    "the accumulator was selected from published checkpoint history in this call, at the caller's RPC URL",
};

/** Fixed wording, quoted in docs/what-fetching-proves.md. Appended when a
 *  supplied `genesis` root fails at `delegation_invalid`. The verifier's
 *  own offline walk under that root resolves a single delegation hop from
 *  the forest root; a receipt from a grandchild log (the verifier's own
 *  publications log is one) cannot be resolved that way, whatever the
 *  receipt says. Worded as the walk's limitation, never as a finding
 *  about the receipt — the same receipt verifies under `known-log-key`
 *  or `known-accumulator`. */
const GENESIS_ROOT_REACHES_DIRECT_DELEGATES_ONLY: CourierDiagnostic = {
  code: "genesis_root_reaches_direct_delegates_only",
  message:
    "the genesis root's offline walk resolves one delegation hop from the forest root; this receipt's log is not a direct delegate, so its certificate could not be resolved under that root — a limitation of the walk, not a finding about the receipt; verify it under known-log-key (the log owner's key) or known-accumulator (a chain read) instead",
};

/**
 * Run the verifier's `verifyReceipt` / `verifyGrantReceipt` and return its
 * result unaltered except for `diagnostics` (the verifier's, followed by
 * `receipt_fetched_from_operator` always, `root_read_from_chain` for
 * either chain-read root, `root_read_from_chain_history` additionally
 * when the root was selected from history, and
 * `genesis_root_reaches_direct_delegates_only` when a supplied `genesis`
 * root failed at `delegation_invalid`) and `courier` (this package's
 * identity, alongside the verifier's).
 */
export async function verifyFetched(
  input: VerifyFetchedInput,
): Promise<FetchedVerifyResult> {
  const result: VerifyResult =
    input.kind === "payload"
      ? await verifyReceipt({
          receipt: input.receipt,
          statement: input.statement,
          trust: input.trust,
        })
      : await verifyGrantReceipt({
          receipt: input.receipt,
          committedGrant: input.committedGrant,
          trust: input.trust,
        });

  const isChainRead =
    input.rootProvenance === "chain-read" ||
    input.rootProvenance === "chain-read-history";
  const genesisWalkStopped =
    input.trust.root === "genesis" &&
    result.ok === false &&
    result.reason === "delegation_invalid";
  const diagnostics: FetchedVerifyResult["diagnostics"] = [
    ...result.diagnostics,
    RECEIPT_FETCHED_FROM_OPERATOR,
    ...(isChainRead ? [ROOT_READ_FROM_CHAIN] : []),
    ...(input.rootProvenance === "chain-read-history"
      ? [ROOT_READ_FROM_CHAIN_HISTORY]
      : []),
    ...(genesisWalkStopped
      ? [GENESIS_ROOT_REACHES_DIRECT_DELEGATES_ONLY]
      : []),
  ];

  return { ...result, diagnostics, courier: COURIER };
}

/**
 * Whether a `verifyFetched` result failed specifically because the
 * receipt's recomputed peak is not among the accumulator's peaks —
 * `@forestrie/receipt-verify`'s `known-accumulator.js` `stage: "signature",
 * reason: "peak_not_in_known_accumulator"` (surfaced unaltered through
 * `@forestrie/mcp-verify`'s `VerifyResult.reason`) — as opposed to any
 * other failure. This is the one case the history fallback applies to; every
 * other failure (a bad signature, a stale snapshot, a malformed receipt)
 * is returned as is, with no history scan.
 */
export function isPeakNotInKnownAccumulator(result: {
  ok: boolean;
  reason?: string;
}): boolean {
  return (
    result.ok === false && result.reason === "peak_not_in_known_accumulator"
  );
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * `fetch_accumulator`'s `forReceipt` check: recompute the receipt's MMR peak
 * from its real leaf inputs via the verifier's own `recomputeReceiptPeak`.
 * No verification arithmetic of its own: the peak recompute and the
 * entry-digest derivation are both the verifier stack's, never
 * reimplemented here. `kind: "statement"` derives the entry-digest from the
 * Signed Statement as registered (`@forestrie/receipt-verify`'s
 * `statementEntryDigest`); `kind: "grant"` takes it already derived, see
 * `grant-leaf.ts`'s `grantLeafInputs`, which mirrors the verifier's private
 * COSE-vs-raw-grant decode dispatch. The idtimestamp and MMR index come
 * from the receipt (ADR-0072 D1).
 */
export async function recomputePeakForReceipt(
  input:
    | {
        kind: "payload";
        receipt: Uint8Array;
        statement: Uint8Array;
      }
    | {
        kind: "grant";
        receipt: Uint8Array;
        entryDigest: Uint8Array;
      },
): Promise<Uint8Array> {
  const entryDigest =
    input.kind === "payload"
      ? await statementEntryDigest(input.statement)
      : input.entryDigest;
  const { peak } = await recomputeReceiptPeak({
    receiptCbor: input.receipt,
    entryDigest,
  });
  return peak;
}

/** Is `peak` one of `accumulator`'s peaks? Pure byte comparison —
 *  "compare the recomputed peak to every peak", over a peak recomputed
 *  once by `recomputePeakForReceipt` and compared against as many
 *  candidate accumulators as the history scan needs. */
export function peakHeldIn(
  peak: Uint8Array,
  accumulator: Uint8Array[],
): boolean {
  return accumulator.some((p) => bytesEqual(p, peak));
}

/**
 * The text summary: the provenance line, then the verifier's own
 * `summarize()` output, unaltered.
 */
export function summarizeFetched(
  verb: string,
  result: FetchedVerifyResult,
  provenanceLine: string,
): string {
  // `summarize` only reads ok/stage/reason/root/questions (verify-shared.ts)
  // — none of which `diagnostics` or `courier` touch — so a VerifyResult
  // is reconstructed from those fields rather than widening-casting
  // `result` itself past its widened `diagnostics` type.
  const verifierResult: VerifyResult = {
    ok: result.ok,
    root: result.root,
    stage: result.stage,
    ...(result.reason !== undefined ? { reason: result.reason } : {}),
    stages: result.stages,
    ...(result.anchor !== undefined ? { anchor: result.anchor } : {}),
    questions: result.questions,
    diagnostics: [],
    verifier: result.verifier,
  };
  return `${provenanceLine}\n${summarize(verb, verifierResult)}`;
}
