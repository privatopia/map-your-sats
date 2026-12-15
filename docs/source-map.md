# Source map

Start with the product area below, then follow its direct imports. App is the
React interface and composition code; Core contains workspace capabilities.
Each Core concept owns its models and validity rules. `Core/Workspace/workspace.ts`
composes the canonical document and cross-concept validation.
`Core/Workspace/Persistence` implements encrypted save/load using those rules.
Being serializable does not make a model persistence-owned; being a pure
function does not make it Core-owned.

```text
src/
  main.tsx
  App/
    App.tsx                         shell, home and dialogs
    useAppState.ts                  session navigation and feedback
    appServices.ts                  supplies one persistence facade to Core Session
    FrontPage/                      saved workspace list
    Help/                           help, about and guided-tour UI
    Controls/                       reusable UI and display helpers
    Dialogs/                        generic modal shell
    Workspace/
      Workspace.tsx                 toolbar, workbenches and status
      useWorkspace.tsx              composes UI controllers and workspace actions
      WorkspaceDialogs.tsx          workspace and wallet dialog wiring
      Dialogs/                      create, import, unlock and details UI
      useWorkspaces.ts              React subscriptions and autosave timer
      TransactionFetchProvider.tsx  React provider for session-bound transaction reads
      Annotations/                  editing hooks, tag proposals, label dialog/worker
      Selection/                    transient selection and scan-target picking
      GraphState/                   Graph projections, membership actions and panels
        panelState.ts               saved flow state helpers
        traceSource.ts              originating Graph interaction validity
      Wallets/
        Dialogs/                    add-wallet (one or several) and wallet-name UI
        WalletUtxos/                shared React UTXO controller
      entityRemoval.ts              combines data removal with Graph orphan cleanup
      useWorkspaceOperation.ts      cancellable operation UI and feedback
      useWorkspaceHistory.ts        undo/redo UI actions
      useWorkspaceProvenance.ts     snapshot-cached provenance shared by Wallet, Provenance and Graph
      usePossibleOwnWallets.ts      snapshot-cached possible own wallet suggestions
      usePossibleOwnWalletsDeepSearch.ts  per-session deep search job and confirm
      Workbenches/
        workbenchHandoff.ts          deliberate cross-workbench handoff contract
        graphHandoffNavigation.ts   navigation and contextual return behavior
        Graph/
          GraphWorkbench.tsx        Flow and side panel composition
          useFlowFocus.ts           session-only Flow focus and requested roots
          useGraphProjection.tsx    workspace entities, filters, labels and indexes
          Address/                  address history view, presentation and lookup orchestration
          Navigation/               lookup UI and Graph expansion actions
            ancestry.ts             bounded previous-level loading and progress
          ConnectionScan/           panel, target projection and path-add actions
          TransactionFlow/          selected outpoint input loading and loaded spend index
          InspectorPanel/           entity and wallet-record inspection, Scan tab
          EntitiesPanel/            entity browser and filters
          TagsPanel/                tag-management panel
          Filters/                  entity filter controls and filtering
          Explorer/                 Flow: vendored 2D explorer, roots, contract and adapter
        Wallet/
          WalletWorkbench.tsx       wallet view and controller binding
          useWalletNavigation.ts    per-tab positions, selections and contextual return
          WalletMetadataFields.tsx  common reading fields and inline metadata editors
          WalletCounterparties.tsx  exact identity selectors, list and detail UI
          useWalletActivity.ts      discovery controls and monitoring lifecycle
          Provenance/               all-wallet labelling worklists, coins, mixing, sources, black boxes and export
          Review/                   review panel, category definitions/matching, rows and flows
            WalletReviewInteractions.tsx  field review indicators, checklist and decision controls
        Trades/                     Buys & sells workbench: ledger, editor, charts, accounts, cost basis
        Analysis/
          AnalysisWorkbench.tsx     controls, scope selection and reports
          useWorkspaceAnalysis.ts   analysis UI lifecycle and retained reports

  Core/
    Bitcoin/                        native network, key, script and outpoint primitives
      index.ts                      public primitives; no app or workspace dependencies
      network.ts                    mainnet/testnet4 names and native encoding parameters
      extendedPublicKey.ts          public payload parsing and exact BIP32 child derivation
      scripts.ts                    public-key scripts and address conversion
      rawTransaction.ts             bounded native serialized-transaction decoding
      outputs.ts                    output script interpretation and content comparison
      transaction.ts                native input/output shapes
    Browser/                        generic mechanisms such as file downloads
    ChainData/                      chain models, observation rules and live queries
      index.ts                      public models, validation and query functions
      transaction.ts                one Transaction with its latest observed status
      transactionValidation.ts      transaction shape and network validity
      transactionStatus.ts          placement and history-height transformations
      observations.ts               address history, balance and UTXO observations
      prevouts.ts                   native outpoint-keyed loaded/attached output index
      transactionObservations.ts    compatible enrichment and status merging
      api.ts                        typed RPC, network capabilities and bounded chain queries
      verboseTransaction.ts         upstream transaction decoding into the canonical model
      utxoStatus.ts                 current UTXO-set checks and output verification
      transactionScheduler.ts       prioritized, bounded fetches and request scopes
    Formatting/                     shared exact amounts and reference abbreviation
      index.ts                      public formatting functions
    Workspace/
      createWorkspace.ts            creation without storage
      workspace.ts                  canonical document schema, type and validation
      chainData.ts                  workspace chain collection and retention membership
      entityReferences.ts           factual workspace references, independent of Graph rendering
      annotationReferences.ts       human metadata subjects including counterparty identities
      Counterparties/               reusable identities and exact activity associations, ramp kinds, own-account kinds and balances
        rampProfiles.ts             ramp kinds, usual classes and counterparty templates
      Provenance/                   derived sender/tag propagation, possible own wallets
        provenance.ts               the derivation, worklists, coins and contamination events
        bridgeProvenance.ts         own-account pools and confirmed links inside the derivation
        attention.ts                what each transaction still needs (? questions, ! warnings)
        bridgeCandidates.ts         ranked outflow suggestions for linking an inflow
        inheritance.ts              which wallet review questions inheritance answers
        provenanceTags.ts           KYC/noKYC classification edits
        provenanceLabels.ts         status names and BIP329 inherited-label export
        possibleOwnWallets.ts       Tier 0 suggestions, scoring and deep search context
        possibleOwnWalletsDeepSearch.ts  Tier 1/2 backward and forward search over the node
        possibleOwnWalletsDeepSearchRecords.ts  kept transactions, last run and checkpoint
      Trades/                       trades (v9), ledger, black boxes and venue accounts, lots, exports, importer entry point
      view.ts                       saved panels, filters, geometry and membership
      budgets.ts                    aggregate resource limits and validation errors
      Persistence/
        index.ts                    facade, full-cycle parser and public results/errors
        workspacePersistence.ts     contract, factory and implementation
        savedWorkspace.ts           public saved-entry and encrypted-export types
        workspacePersistenceError.ts safe public errors and worker error mapping
        Browser/                    private public-index and IndexedDB publication
          workspaceStorage.ts       storage snapshots and coordinated writes
          indexedEnvelopeStorage.ts immutable ciphertext payloads
        Codec/
          parseWorkspace.ts         migration, document validation and reopen policy
          workspaceCodec.ts         encrypted workspace encoding/decoding
          workspaceCodecClient.ts   off-thread queue, cancellation and lifecycle
          workspaceCodec.worker.ts  one encoding/decoding job per worker
          encryptedEnvelope.ts      envelope format and authenticated cryptography
          workspaceCompression.ts   bounded compression and expansion
          workspaceCodecError.ts    private envelope/codec error vocabulary
        Migrations/                 historical document conversion and membership
        Integration/                module-owned persistence fault/lifecycle tests
      entityRemoval.ts              removal, retention and affected human metadata
      transactionContext.ts         chain retention and saved input scope
      flowInputContext.ts           accepts input observations and their saved scope
      Session/
        WorkspaceStore.ts           unlocked lifetime, revisions, history and saving
        chainDataAcquisition.ts     captured-session reads and guarded observation publication
        observations.ts             session ordering of accepted observations
        observationHistory.ts       accepted observations across undo/redo
        observationContextHistory.ts supported scope/provenance across history
        undoDescription.ts          descriptions attached to history entries
      Wallets/                      discovery, records and review behavior
        wallets.ts                  wallet definitions, review records and their validity
        walletDerivation.ts         account-wallet constraints and import validation
        walletBulkImport.ts         wallet list/BIP329 parsing, duplicates and type detection
        lndAccounts.ts              lncli account-list parsing into LND wallet plans
        privateMaterial.ts          private key and seed phrase detection for imports
        bip39English.ts             vendored BIP39 English wordlist (MIT)
        walletMatches.ts            script-verified entity relationships
        walletPreparation.ts        session-scoped prepared review data
        WalletUtxos/
          fetchWalletUtxos.ts        bounded discovery-address UTXO checks
          walletUtxoCheck.ts         retained address-observation projection and coverage
          walletUtxoObservation.ts   checked-output verification and spender reconciliation
      Annotations/                  annotation/tag mutation, label inspection/plans/scope
        annotations.ts              types, schemas and tag normalization
        tagMembership.ts            entity/address tag membership semantics
        fiat.ts                     recorded EUR paid/received, premium and trade details per transaction
        bridges.ts                  confirmed links from outflow outputs to inflows
      Analysis/                     algorithms, findings, recovery and invalidation
        finding.ts                  retained finding types and schema
        toolRegistry.ts             registered tools and functional scan order
        toolGroups.ts               filter grouping and presentation order
        tools/                      one definition and implementation per analysis tool
      ConnectionScan/
        connectionScans.ts          run/result types and schemas
        records.ts                  retained proof, validation and compaction
        results.ts                  result identities and deduplication
        scanNode.ts                 supported scan targets
        scanPath.ts                 path rules and scan limits
        connectionScan.ts           bounded search algorithm
        connectionScanContext.ts    frozen execution baseline
        updates.ts                  replacement and clearing of runs
        connectionScanFetch.ts      run-scoped bounded acquisition
        connectionScanRunner.ts     worker lifecycle and shared fetch budget
        connectionScan.worker.ts    search worker
        connectionScanRetry.ts      bounded endpoint rechecks
server/                             stateless read-only Core/Electrum proxy
tests/
  integration/                      intentional cross-module and storage/UI checks
  fixtures/                         shared public and synthetic fixtures
  e2e/                              browser product workflows
```

## Common tasks

| Task                            | Start here                                                                                                      | Tests                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Creation, import or unlock      | App workspace dialogs, Core `createWorkspace`, Persistence                                                      | Dialog tests and workspace integration tests                                               |
| Autosave, locking or undo       | Core `Session/`, App `Store/`, Persistence `Browser/`                                                           | Colocated history tests and workspace integration tests                                    |
| Wallet discovery or review      | Core `Wallets/`, App Wallet workbench                                                                           | Colocated rules; Bitcoin/wallet integration tests                                          |
| Connection scanning             | Core `ConnectionScan/`, App Graph `ConnectionScan/`                                                             | Colocated engine tests and connection-scan integration tests                               |
| Analysis algorithms             | Core `Analysis/`                                                                                                | Colocated algorithm/recovery tests; format integration tests                               |
| Metadata and labels             | Core `Annotations/labels.ts`, `labelRecords.ts`, `labelScope.ts`; App metadata controls and label dialog/worker | Colocated mutations and workspace integration tests                                        |
| Flow and flow presentation      | App Graph `Explorer/`, `TransactionFlow/`                                                                       | Colocated tests, `tests/integration/graph/flowView.test.tsx`                               |
| Membership or entity removal    | App `GraphState/`, Core and App `entityRemoval.ts`                                                              | Colocated tests and graph integration tests                                                |
| Provenance and KYC labelling    | Core `Workspace/Provenance/`, App Wallet `Provenance/`                                                          | Colocated engine, export and view tests; wallet review integration tests                   |
| Fetch scheduling                | Core `ChainData/`, Core Workspace `Session/`                                                                    | Colocated scheduler tests and Bitcoin integration tests                                    |
| Outside payments and matching   | Core `FiatPayments/`, App Wallet `Provenance/OutsidePayments*`                                                  | Colocated reader, engine and edit tests; bank samples in `tests/fixtures/bank-statements/` |
| Lightning ledgers and transfers | Core `Lightning/`, App Wallet `Provenance/Lightning*`, `RoundTrips.tsx`                                         | Colocated importer, transfer and provenance tests                                          |
| Trade importers and tax sources | Core `Trades/import/`, `Trades/taxSources.ts`                                                                   | Colocated importer and tax tests                                                           |

Persistence paths in the table are relative to `src/Core/Workspace/`; App and
other Core paths are relative to `src/`. Unit tests live beside their
production owner as `<file>.test.ts` or `<file>.test.tsx`. Tests deliberately
combining public modules live under `tests/integration/`. Tests of private
persistence storage/crypto faults combined with Session/App behavior live in
Persistence's own `Integration/` suite. Neither location creates a production
dependency on test helpers or App.

## Dependency direction

App consumes Core capabilities and concept-owned models. Persistence also
consumes those models and validity rules, never App or Session implementation.
Session depends on the public WorkspacePersistence contract; App composition supplies the facade.
Canonical document validation loads neither Persistence nor live query code.
Core Bitcoin owns native mechanisms; Core ChainData owns shared application chain data, typed RPC queries and scheduling, and consumes Bitcoin. Workspace consumes both and owns workspace references and
wallet constraints. Neither Bitcoin nor ChainData imports workspace models or
session execution. ChainData's existing index stays model/validation-only; live
query callers use named-file imports.

Public interfaces may be named files. Bitcoin, ChainData and workspace concepts
allow direct imports, without a mandatory index for every folder. Persistence and
Formatting retain root-only interfaces. Lint rejects their private imports,
including literal dynamic imports and re-exports. Internal imports remain direct.
There are no public Browser/Codec
indexes and no duplicate Persistence/Schema. Public factories do not initialize
browser storage until a storage operation is requested. Import cycles are rejected.

Each concept keeps its canonical data types with their schemas and validity rules.
The Persistence parser migrates, validates the workspace and applies reopen transitions.
Save/export reuse validation without interrupting running scans. Parsing and
file operations do not require browser storage. Old format and envelope details
do not leak into the live model. Pure UI helpers stay in App; transient Graph
projection exclusions are not part of the saved filter type.

Workbench implementations do not import sibling workbench internals. Wallet and
Analysis reach Graph through `GraphHandoff`, never by changing its panel state
directly. ConnectionScan's Core engine owns search and result meaning; Graph
supplies its selected or listed targets and presents or adds the returned paths.

## Workspace and scan vocabulary

`WorkspaceStore` holds public saved entries and unlocked sessions. An unlocked
session owns the decrypted document, password, history and save tracking.
`useWorkspaces` adapts that runtime to React. `edit` is the sanctioned mutation:
it rejects writes during locking, tracks revisions and applies history policy.

Wallet discovery, wallet analysis, wallet review and connection scanning are
distinct workflows. Wallet analysis and the Analysis workbench run the same
Core algorithms and write the same findings collection. Wallet review owns its
decisions and consumes those findings. A connection scan finds bounded observed
paths; it does not assign ownership or prove that no other path exists.

For domain vocabulary, see [GLOSSARY.md](../GLOSSARY.md). For unfinished work in the
broader observation/runtime refactor, use the current working log rather than
treating this location map as a claim that every planned behavior is done.
