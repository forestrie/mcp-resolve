/**
 * Outward-facing text for the MCP adapter: the server `instructions` string
 * and the eight tool descriptions. The wording is deliberate: the
 * vocabulary is "trust roots" and "the four questions", and nothing here
 * ranks the roots. Change it on purpose, never in passing. The `supports` notes themselves live in
 * `src/core/provenance.ts` and are asserted verbatim by
 * `test/core/supports-table.test.ts`.
 */
import type { ToolName } from "../core/index.js";

export const INSTRUCTIONS = `@forestrie/mcp-resolve fetches the material @forestrie/mcp-verify verifies: a receipt, a genesis document, an accumulator snapshot, a registration status, a service configuration. It is a courier, not a verifier; the verifier runs in your process with no network, and this package exists so that installing the verifier never implies one.

Every result says where its bytes came from (provenance: fetched from a URL, read from a chain at an RPC URL, or supplied by you) and which of the four questions of the trust model they can support, under which trust root (supports). The four questions are sealing, split-view, append-authority and attribution; the four trust roots are genesis, known-log-key, known-accumulator and checkpoint-chain (forestrie/protocol spec/receipt-trust-model.md). The roots are not ordered: which one is right depends on what you hold, and a fetched copy changes what you hold. A fetch tool's supports row is usually empty: a receipt is the operator's claim until you verify it under a root you hold.

Inputs. Bytes are given as {b64: <standard base64>} (base64 is accepted as an alias) or {path: <a file the local server reads>}; a wrong shape is refused at the field, naming these. Log ids are accepted as a UUID or as 16/32-byte hex and sent to the operator in UUID form. baseUrl is any SCRAPI base URL; rpcUrl is your own chain access. Neither has a built-in default. If your MCP client sets FORESTRIE_BASE_URL or FORESTRIE_RPC_URL in the server's environment, those are used when a call omits the argument; they are your values, not this package's. Two public lanes exist as examples, not defaults: https://api-a.forest-2.forestrie.dev (service id canopy-dev-1) and https://api-b.forest-2.forestrie.dev (service id canopy-prod-1). The univocity contract address and chain id are properties of a forest, bound in its genesis document: fetch_accumulator and the chain path of verify_fetched_receipt take them from a genesis you hold, or explicitly, never from the operator and never from an environment variable.

verify_fetched_receipt fetches a receipt and verifies it under a root you supply as bytes (genesis, keyXy, accumulator or checkpoints) or under an accumulator read from the chain in the same call (root known-accumulator). It never uses a genesis fetched in the same call as the root: a genesis obtained from the operator at check time makes the operator the supplier of both the receipt and the root, which proves consistency with a document the operator chose to serve today and nothing more. fetch_genesis exists so you can obtain the document once, keep it, and pass it as bytes from then on. The verifier's own questions object is passed through unaltered; this package adds diagnostics saying where the bytes came from. not_answered_by_this_root is a real answer; show it.

The univocity contract keeps only a log's latest state. A receipt's inclusion proof leads to one peak, and later growth folds peaks together, so a receipt verified today under the latest state may not verify under it next month, not because anything is wrong but because its peak is now inside a bigger one. When that happens the chain path of verify_fetched_receipt and fetch_accumulator (given forReceipt) look back through the contract's CheckpointPublished events, within a budget you set (chain.history: fromBlock, maxBlocks, chunkBlocks), for the newest published checkpoint that still holds the peak, and verify under that; the result says so (root_read_from_chain_history) and reports how many requests the look-back cost. fetch_checkpoint_history returns those checkpoints as snapshots you can keep: a kept checkpoint answers split-view later, without another chain read, for any receipt whose peak it contains.

A forest whose root is a contract (a Safe) cannot have its delegation certificate checked by ecrecover, so offline verification needs the contract's own answer. fetch_ks256_attestation asks it, at one block, whether it accepts the receipt's certificate (ERC-1271 isValidSignature) and returns the answer as an attestation you pass to verify_receipt in @forestrie/mcp-verify as ks256Attestation. The chain read happens here; the verifier never makes it. The result is valid under the contract's signers at that block, nothing more, and anyone with RPC can re-run it.

Requests. Each call makes one request per URL and never polls: query_registration returns pending or the receipt location, and you decide whether to call it again. An HTTP 429 comes back as a structured problem with status 429 and retryAfterMs when the server said so, not as an error. Bytes are returned base64-encoded, and a receipt also comes decoded so you can read what you fetched without a second call.`;

/** The eight tool names, in registration order — the one list `server.ts`
 *  registers from and `cli.ts`'s `--help` prints, so the two cannot drift
 *  (they did: `--help` listed six for a release). `test/node/help.test.ts`
 *  asserts `--help` names exactly what `tools/list` returns. */
export const TOOL_NAMES = [
  "fetch_scitt_configuration",
  "query_registration",
  "fetch_receipt",
  "fetch_genesis",
  "fetch_accumulator",
  "fetch_checkpoint_history",
  "fetch_ks256_attestation",
  "verify_fetched_receipt",
] as const satisfies readonly ToolName[];

export const TOOL_TITLES: Record<ToolName, string> = {
  fetch_scitt_configuration: "Fetch SCITT configuration",
  query_registration: "Query registration status",
  fetch_receipt: "Fetch receipt",
  fetch_genesis: "Fetch genesis document",
  fetch_accumulator: "Fetch accumulator from chain",
  fetch_checkpoint_history: "Fetch checkpoint history from chain",
  fetch_ks256_attestation: "Fetch KS256 attestation from chain",
  verify_fetched_receipt: "Fetch and verify receipt",
};

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  fetch_scitt_configuration:
    "GET {baseUrl}/.well-known/scitt-configuration: the transparency service's self-description (service id, base URL, supported algorithms), returned as JSON. Provenance: fetched. Supports: none of the four questions; this is what the operator says about itself.",

  query_registration:
    "One GET of {baseUrl}/logs/{bootstrapLogId}/{logId}/entries/{entryDigest}, where entryDigest is the statement's entry-digest in hex (the data-hash of its strict COSE envelope, protocol ADR-0072 D2; the status id the registration answered with), not a hash of the raw bytes. Returns pending (with retryAfterMs when the server said so) or the receipt's URL, which includes the massif height, and the entry id. pending is the operator's answer for any entry-digest its sequencing index does not hold yet, including one that was never registered: the operator does not distinguish the two, so a retry only helps for a statement you know was submitted. receipt-available is the index's answer, not proof the receipt is written: fetch_receipt is the check, and a 404 there is not_found, never pending. Never polls: call again yourself if you want to. Provenance: fetched. Supports: none of the four questions; this is registration status.",

  fetch_receipt:
    "GET a receipt: either by receiptUrl (as returned by query_registration) or by {baseUrl, bootstrapLogId, logId, massifHeight, entryId}. Returns the receipt bytes base64-encoded, the verifier's decoding of them, and receiptLogId: the log the receipt's delegation certificate names, which is the operator's statement like the rest of the receipt. A 404 is the structured problem not_found carrying the operator's own title (for example 'Entry receipt not found (checkpoint missing)' for a wrong massif height); it is never reported as pending, because a receipt URL the operator holds nothing at does not fill in by waiting. Provenance: fetched. Supports: none on its own; a receipt is the operator's claim, so verify it under a trust root you hold (or use verify_fetched_receipt).",

  fetch_genesis:
    "GET {baseUrl}/api/forest/{logId}/genesis: the forest's genesis document as CBOR, base64-encoded, with what it carries decoded: the chain binding (univocity contract address, chain id, forest log id) and, for an ES256 forest, the bootstrap public key as bootstrapKeyXy (x‖y hex). Both are read from these bytes, so they stand exactly where the copy stands. For capture: obtain it once, keep it, and pass it as bytes from then on. A copy obtained at check time is not the genesis trust root as intended, and its chain binding and bootstrap key are likewise the operator's claim today; keep the copy from registration, or cross-check them against a source you trust independently. Provenance: fetched. Supports: sealing, as known-log-key with the key this copy carries.",

  fetch_accumulator:
    "Read the log's published accumulator from the univocity contract at your rpcUrl: eth_chainId, then eth_getBlockByNumber latest, then one eth_call logState(logId) at that block. The contract address and chain id come from a genesis you hold ({genesis, rpcUrl, logId}) or are given explicitly ({rpcUrl, univocity, logId, chainId?}); a chain id mismatch is reported as a problem before any call. Optionally pass forReceipt (the receipt bytes with the Signed Statement as registered, or the committed grant bytes with grant true; bytes base64): if later growth has buried that receipt's peak, so the latest state no longer holds it, the tool walks the contract's CheckpointPublished history backwards within the bounds you set in chain.history and returns the newest checkpoint that holds the peak, saying so in provenance.history; running out of range is a structured problem, history_scan_exhausted. Returns the snapshot CBOR the verifier's known-accumulator root consumes, base64-encoded, with size, block number and block hash. Provenance: chain-read. Supports: split-view under known-accumulator, against the chain rather than the operator; sealing and append-authority by inheritance from the contract's publish-time checks, not by a local signature check.",

  fetch_checkpoint_history:
    "Read the log's published checkpoints from the univocity contract's CheckpointPublished events at your rpcUrl, newest first, in windows of history.chunkBlocks (default 10000) walking back from the latest block to history.fromBlock, or for at most history.maxBlocks (default 200000): one eth_getLogs per window, never an unbounded scan. The contract address and chain id come from a genesis you hold or are given explicitly, as for fetch_accumulator. Returns each checkpoint's size, accumulator, block number, block hash and transaction hash, plus the same checkpoint as a known-accumulator snapshot (base64) you can keep and later pass to verify_fetched_receipt as supplied bytes; and scannedFrom, scannedTo and the number of requests made. For capture: the contract keeps only its latest state, and a receipt whose peak later growth has buried verifies only against a checkpoint that still holds that peak, so keep the ones you need. Provenance: chain-read. Supports: as fetch_accumulator, split-view under known-accumulator against the chain rather than the operator; sealing and append-authority by inheritance from the contract's publish-time checks, not by a local signature check.",

  fetch_ks256_attestation:
    "For a receipt whose delegation certificate is signed by a contract KS256 root (a Safe, say): ask the contract whether it accepts that certificate, and return the answer as an attestation @forestrie/mcp-verify can consume offline. Reads the chain at your rpcUrl (this tool does; mcp-verify never does): eth_chainId, eth_getBlockByNumber for your block (default latest), then eth_getCode at the root and one eth_call isValidSignature(digest, signature), where digest and signature come from the receipt's certificate. Both state reads are pinned by the block's hash (EIP-1898, requireCanonical), so the hash in the attestation is the state that was read. Give the receipt, and the root as root (0x 20-byte address) or as a genesis you hold (genesis; it supplies the root when root is absent, which must then be a KS256 bootstrap root, and always supplies the chain the RPC must be on; a chain id mismatch is a problem before any further call). Returns the attestation as canonical CBOR, base64-encoded, with its fields (chain id, root address, digest, signature hash, block number, block hash, magic). Pass it to verify_receipt in mcp-verify as ks256Attestation: it then attests the certificate valid under the contract's signers at block N, which is narrower than an EOA root's offline ecrecover check; anyone with RPC can re-run the call at that block to confirm or disprove it. Refuses, with a structured problem and never an attestation, when there is no contract code at the root (an EOA root verifies by ecrecover and needs none), when the call reverts, or when the return is anything but exactly one 32-byte word, 0x1626ba7e followed by 28 zero bytes (a short return, dirty padding, extra words or an echo of the call's own data are all refused); a malformed chain id, block or hash from the RPC is an rpc_error problem. With root given beside a genesis, root is the contract asked and the genesis supplies only the expected chain (provenance.binding is explicit, chainFrom held-genesis); binding is held-genesis only when the root came from the genesis. Provenance: chain-read. Supports: none of the four questions on its own; the attestation is evidence only once mcp-verify consumes it under a root you hold.",

  verify_fetched_receipt:
    "Fetch a receipt (as fetch_receipt) and verify it with @forestrie/mcp-verify's core under a trust root you supply as bytes (genesis, keyXy, accumulator, or checkpoints; each {b64} or {path}) or under an accumulator read from the chain in this call ({root: 'known-accumulator', chain: {genesis, rpcUrl, logId?} or {rpcUrl, univocity, logId?, chainId?}}). A genesis fetched in the same call is never the root. The result is the verifier's own: stages, the four questions (sealing, split-view, append-authority, attribution; not_answered_by_this_root is a real answer) and diagnostics, passed through unaltered, plus receipt_fetched_from_operator always and root_read_from_chain when the chain path was taken. If the latest chain state no longer holds the receipt's peak, the chain path walks CheckpointPublished history backwards within the bounds in chain.history (default 200000 blocks in windows of 10000, one eth_getLogs each) and verifies under the newest checkpoint that holds it, adding root_read_from_chain_history; running out of range is the structured problem history_scan_exhausted. The log read is the one you name, in chain.logId or in the receipt coordinates; if the receipt's delegation certificate names a different log, the result adds receipt_log_id_mismatch and the call still uses yours. If you name none, the call uses the certificate's log id and says so in provenance.logId, with source receipt-delegation-certificate. The statement as registered (or, with grant true, the committed grant) is required: the leaf's entry-digest is computed from it, and the idtimestamp is read from the receipt. The genesis root's offline walk resolves one delegation hop from the forest root: a receipt from a log further down the grant chain (the verifier's own publications log is a grandchild) fails under a supplied genesis with delegation_invalid, and the result adds genesis_root_reaches_direct_delegates_only to say that this is the walk's limit, not a finding about the receipt; verify such a receipt under known-log-key or known-accumulator.",
};

/**
 * The `history` input's `.describe()`. Lives ONLY on the chain union:
 * `chain.history` for `fetch_accumulator`,
 * `fetch_checkpoint_history` and `verify_fetched_receipt` — never a
 * top-level `history`.
 */
export const HISTORY_INPUT_DESCRIPTION =
  "Bounds for the CheckpointPublished scan: fromBlock (do not scan below this block), maxBlocks (stop after this many blocks; default 200000), chunkBlocks (blocks per eth_getLogs request; default 10000). The scan walks backwards from the latest block, newest window first, one request per window, and stops at the first checkpoint that holds the receipt's peak. Running out of range is a structured problem, code history_scan_exhausted, with scannedFrom, scannedTo and checkpointsSeen; it is not an error.";

/**
 * `fetch_accumulator.forReceipt`'s `.describe()` (1.5.10, verbatim, added
 * 2026-09-14).
 */
export const FOR_RECEIPT_INPUT_DESCRIPTION =
  "The receipt this snapshot must hold the peak of: receipt (bytes) with the Signed Statement as registered (bytes), or with grant true and statement set to the committed grant bytes. These are the leaf inputs the verifier needs to recompute the receipt's peak; nothing is verified here beyond that. With forReceipt the tool returns the latest state only if it holds the peak, and otherwise looks back through published checkpoint history within chain.history. Without forReceipt the tool returns the latest state.";
