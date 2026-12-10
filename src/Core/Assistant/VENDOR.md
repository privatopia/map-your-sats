# Vendored: assistant tool mechanisms from Kassiber

The assistant's tool mechanisms are ported once from Kassiber's `crates/ai` and owned here from
now on. There is no upstream sync: fixes are made in this folder, not pulled from Kassiber
releases. No Kassiber names, logos or tax text appear in the product.

| Source                                                 | Commit     | Licence | Copyright                          |
| ------------------------------------------------------ | ---------- | ------- | ---------------------------------- |
| [Kassiber](https://github.com/bitcoinaustria/kassiber) | `7a0a2dbf` | MIT     | Copyright (c) 2026 Bitcoin Austria |

Kassiber was relicensed from AGPL-3.0 to MIT on 8 November 2026; only code at or after that
change is used. The full licence is in [`Kassiber.LICENSE.txt`](Kassiber.LICENSE.txt) and in
`THIRD_PARTY_NOTICES.md` (`npm run licenses`).

## What was ported from where

All upstream paths are relative to `crates/ai/src/` at commit `7a0a2dbf` unless written from `crates/`.

| Item                        | Upstream                                                                                        | Here                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Catalogue entry format      | `catalog.rs` (`ToolEntry`, `TOOL_BY_NAME`), `data/catalog.json`                                 | `tools/contracts.ts`: `AssistantToolDefinition`, `createAssistantToolCatalog`             |
| Consent class and decisions | `consent.rs` (`ONCE_ONLY_CONSENT`, timeout), `chat/turn.rs`                                     | `tools/contracts.ts`: `assistantConsentClass`, `AssistantConsentRecord`                   |
| Executor gate order         | `executor.rs`, `mutate.rs` (denial reasons)                                                     | `tools/contracts.ts`: `ASSISTANT_TOOL_GATES`, `ASSISTANT_TOOL_DENIAL_REASONS`             |
| Call and result shape       | `executor.rs` (`ParsedCall`, `_tool_result_denied`, remediation)                                | `tools/contracts.ts`: `AssistantToolCall`, `AssistantToolResult`                          |
| Undo hint                   | `undo.rs`                                                                                       | `tools/contracts.ts`: `AssistantUndoHint`                                                 |
| Plan and apply binding      | `import_runs.rs`, `chat_imports.rs` (digest, input version)                                     | `tools/contracts.ts`: `AssistantPlan`, `assistantPlanStaleness`                           |
| Receipt fields              | `provenance.rs` (`privacy_receipt`, `_record_ai_tool_usage`)                                    | `tools/contracts.ts`: `AssistantToolReceipt`, `recordAssistantToolUsage`                  |
| Chat turn record            | `chat/history.rs` (`Exchange`), finish reasons in `chat/turn.rs`                                | `tools/contracts.ts`: `AssistantChatTurn`                                                 |
| Failure record format       | `failures.rs` (`Failure`, `argument_keys`, `trace_id`)                                          | `tools/contracts.ts`: `AssistantToolFailure`, `assistantArgumentKeys`, `assistantTraceId` |
| Bounds                      | `validate.rs`, `consent.rs`, `failures.rs`, `chat/args.rs`                                      | `tools/contracts.ts`: the `MAX_*` constants marked as Kassiber's                          |
| Test cases                  | `failures.rs` tests (argument key paths, bounds)                                                | `tools/contracts.test.ts`                                                                 |
| Argument validation order   | `validate.rs` (`validate_value`, `validate_arguments`)                                          | `tools/executor.ts`: `validateAssistantSchemaValue`, `validateAssistantToolArguments`     |
| Executor gates and run      | `executor.rs` (`execute_read_only`), `mutate.rs` (`execute_mutating`)                           | `tools/executor.ts`: `createAssistantToolExecutor`                                        |
| Tool error mapping          | `executor.rs` (`tool_result_from_app_error`, `ERROR_DETAIL_CODES`)                              | `tools/executor.ts`: `AssistantToolError`, `ASSISTANT_TOOL_ERROR_DETAIL_CODES`            |
| Result floor                | `redact.rs` (`redact_ai_tool_result`); text rules from `crates/envelope/src/redaction/floor.rs` | `tools/executor.ts`: `assistantToolResultFloor`                                           |
| Failure store and readback  | `failures.rs` (`record`, `id_level`, `DETAIL_KEYS`, `Viewer`, `read_recent`, `for_ai`)          | `tools/failures.ts`                                                                       |
| Executor test cases         | `crates/ai/tests/fences.rs`, `validate.rs` order                                                | `tools/executor.test.ts`                                                                  |
| Failure test cases          | `failures.rs` tests                                                                             | `tools/failures.test.ts`                                                                  |

## What was adapted

- **Language and schemas.** Rust over Python-shaped JSON becomes TypeScript with zod schemas.
  The provider receives the JSON schema zod generates; parameters must be strict objects, as all
  of Kassiber's are.
- **Names.** Tool names drop the `ui.` prefix; the wire name replaces dots with underscores.
- **Areas and tiers.** Each entry adds its area and the tiers it may be offered on, and a
  projection per tier that keeps result fields by name. Kassiber's per-provider agent access
  (`full`, `restricted`) becomes the provider's tier.
- **Consent.** Every write and egress is consented per call. Kassiber's `auto` and
  `full_access` modes and "allow for this chat" are not ported. A consent binds the call id,
  the tool and the digest of the exact arguments; Kassiber binds the call id.
- **Plans.** A plan binds the workspace id, its session revision and the source file's SHA-256
  instead of Kassiber's book input version. The digest is SHA-256 over canonical JSON (sorted
  keys, compact), as Kassiber's. The model never sees a 64-hex digest: the executor shows a
  plan's digest as a handle (`P1`, `P2`, ...) and other reported digests as their first 16 hex
  digits, and maps a handle in a tool's `digestArguments` back to the digest after validation.
  A plan-bound apply's consent must carry the plan digest.
- **Undo.** A write's undo hint names a step on the session undo stack instead of an inverse
  tool call.
- **Receipt.** A0's receipt gains tools offered, attempted, run and denied, request count and
  whether the chat is saved. Egress ledger, cross-book and hostname fields do not apply.
- **Failure records.** Book scope becomes workspace scope; the MCP surface is dropped; the
  `full_access_only` flag becomes `localOnly`. Key paths use the assistant's secret key-name
  floor (`../redaction.ts`).
- **Executor.** One executor serves reads and writes; Kassiber's split by `kind_class` becomes
  the catalogue gate refusing writes and egress on the auto-read surface. The gate order is
  `ASSISTANT_TOOL_GATES`: the schema runs before the "may propose changes" setting and consent
  (Kassiber's write executor checks consent before the schema), so the user is never asked
  about a call that would fail validation. A chat or auto-read call without an advertised list
  is refused (Kassiber allowed a missing list, and its planned auto-reads skipped the check).
  Consent is asked through an injected queue and checked again in the executor, including the
  300-second timeout and cancellation; remote-tier reads need a read grant per chat, provider,
  tier and area (P2). After validation the tool's own zod schema runs too, and the tool gets
  the parsed arguments. The consent card shows exactly those arguments, unfiltered, and the
  consent digest is taken over them.
- **Result floor.** Values of secret-named fields (`../redaction.ts`) are blanked, `debug`
  fields dropped, and URLs, absolute local paths (home and system roots, `~`, drive letters,
  UNC shares), extended keys, WIF keys, descriptors, bearer tokens and `sk-` tokens in text
  replaced with `[removed]`; a smaller text rule set than Kassiber's envelope floor. Only the
  match is replaced, so text such as "Coffee / lunch / dinner" stays whole. The tier redactor
  runs after the floor. On `tee` and `cloud` a result holding a 64-hex run is withheld (A0's
  txid floor). Refusals pass the same steps: their shown details are id-level, and on a remote
  tier a refusal holding a 64-hex run keeps only its reason and a fixed message.
- **Failure records.** The store is created per app session and injected, not process-wide,
  and can be cleared when the workspace locks. Detail keys are reduced to the codes Map Your
  Sats tools report; numbers ending in `_sat` are kept besides `_count` and `_msat`. The
  readback is a function for a later read tool, not a tool itself.
- **Not ported.** MCP server, CLI agent providers, provider and operator brokers, permission
  modes, the egress ledger and Kassiber's accounting-specific tools.
