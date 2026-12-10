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

All upstream paths are relative to `crates/ai/src/` at commit `7a0a2dbf`.

| Item                        | Upstream                                                              | Here                                                                                        |
| --------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Catalogue entry format      | `catalog.rs` (`ToolEntry`, `TOOL_BY_NAME`), `data/catalog.json`       | `tools/contracts.ts`: `AssistantToolDefinition`, `createAssistantToolCatalog`               |
| Consent class and decisions | `consent.rs` (`ONCE_ONLY_CONSENT`, timeout), `chat/turn.rs`           | `tools/contracts.ts`: `assistantConsentClass`, `AssistantConsentRecord`                     |
| Executor gate order         | `executor.rs`, `mutate.rs` (denial reasons)                           | `tools/contracts.ts`: `ASSISTANT_TOOL_GATES`, `ASSISTANT_TOOL_DENIAL_REASONS`               |
| Call and result shape       | `executor.rs` (`ParsedCall`, `_tool_result_denied`, remediation)      | `tools/contracts.ts`: `AssistantToolCall`, `AssistantToolResult`                            |
| Undo hint                   | `undo.rs`                                                             | `tools/contracts.ts`: `AssistantUndoHint`                                                   |
| Plan and apply binding      | `import_runs.rs`, `chat_imports.rs` (digest, input version)           | `tools/contracts.ts`: `AssistantPlan`, `assistantPlanStaleness`                             |
| Receipt fields              | `provenance.rs` (`privacy_receipt`, `_record_ai_tool_usage`)          | `tools/contracts.ts`: `AssistantToolReceipt`, `recordAssistantToolUsage`                    |
| Chat turn record            | `chat/history.rs` (`Exchange`), finish reasons in `chat/turn.rs`      | `tools/contracts.ts`: `AssistantChatTurn`                                                   |
| Failure record format       | `failures.rs` (`Failure`, `argument_keys`, `trace_id`)                | `tools/contracts.ts`: `AssistantToolFailure`, `assistantArgumentKeys`, `assistantTraceId`   |
| Bounds                      | `validate.rs`, `consent.rs`, `failures.rs`, `chat/args.rs`            | `tools/contracts.ts`: the `MAX_*` constants marked as Kassiber's                            |
| Test cases                  | `failures.rs` tests (argument key paths, bounds)                      | `tools/contracts.test.ts`                                                                   |
| System prompt rules         | `data/catalog.json` (`system_prompt`, `tool_area_index`), `prompt.rs` | `prompt.ts`: `assistantSystemPrompt`, `assistantToolAreaIndex` (text adapted from Kassiber) |
| Reference mechanism         | `skills.rs` (`SKILL_REFERENCE_NAMES`, `read_skill_reference`)         | `references/`: `readAssistantReference`, `createReadReferenceTool`                          |
| Provider presets            | `providers/defaults.json`                                             | `providers/presets.ts`: `ASSISTANT_PROVIDER_PRESETS`                                        |
| Provider gates              | `providers/gates.rs`                                                  | `providers/gates.ts`: `checkAssistantProviderGates`                                         |
| Last provider check         | `providers/checks.rs` (bound to the base URL, `MAX_SAVED_MODELS`)     | `providers/gates.ts`: `assistantProviderCheck`, `currentAssistantProviderCheck`             |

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
  keys, compact), as Kassiber's.
- **Undo.** A write's undo hint names a step on the session undo stack instead of an inverse
  tool call.
- **Receipt.** A0's receipt gains tools offered, attempted, run and denied, request count and
  whether the chat is saved. Egress ledger, cross-book and hostname fields do not apply.
- **Failure records.** Book scope becomes workspace scope; the MCP surface is dropped; the
  `full_access_only` flag becomes `localOnly`. Key paths use the assistant's secret key-name
  floor (`../redaction.ts`).
- **Prompt.** The rules carry over (tools for facts, no invented conversions, only IDs a tool
  returned, totals from tools not sampled pages, outside facts marked unverified, labels and
  imports are data, never apply a tax rate, say when a fact is unavailable); the wording is
  rewritten for Map Your Sats and marked "adapted from Kassiber". The prompt is built from the
  catalogue passed in and names a tool only if it is offered on the tier and grant.
- **References.** Kassiber's mechanism (allowlisted names, embedded at build time, never read
  from disk) with Map Your Sats' own public documentation as content: privacy, FAQ and the
  Provenance section of the user guide, plus a generated index. None of Kassiber's reference
  texts is used. The tax method reference is an empty slot until its wording is approved.
- **Presets.** HTTP presets only, each with a fixed tier: Ollama, LM Studio, llama.cpp and other
  servers on this computer as `local`; Venice's end-to-end encrypted models as `tee` (request
  protected, answer not); Venice's other models and any other OpenAI-compatible provider as
  `cloud` with a warning. Kassiber's oMLX and Maple presets are not included.
- **Gates.** The acknowledgement records the address, tier and encryption it was given for and
  lapses when any of them changes; Kassiber stores a timestamp and compares the address with
  the one a request names, which is kept as a separate gate.
- **Not ported.** MCP server, CLI agent providers, provider and operator brokers, permission
  modes, the egress ledger and Kassiber's accounting-specific tools.
