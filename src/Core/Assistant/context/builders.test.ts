import { HDKey } from '@scure/bip32';
import { sha256 } from '@noble/hashes/sha2.js';
import { describe, expect, it } from 'vitest';
import {
  buildTestWorkspace,
  TEST_WORKSPACE_SEED_PHRASE,
} from '../../../../tests/fixtures/test-workspace';
import { containsSeedPhrase } from '../../Workspace/Wallets/privateMaterial';
import {
  LIQUID_TEST_BLINDING_KEY,
  liquidLightningWorkspace,
} from '../../../../tests/fixtures/liquidLightningWorkspace';
import { outputAddress, type TxOutput } from '../../Bitcoin';
import { canonicalAddress } from '../../Workspace/entityReferences';
import { provenanceAttention } from '../../Workspace/Provenance/attention';
import { findPossibleOwnWallets } from '../../Workspace/Provenance/possibleOwnWallets';
import { computeProvenance } from '../../Workspace/Provenance/provenance';
import type { Workspace } from '../../Workspace/workspace';
import {
  assistantContextPacketSchema,
  roundAssistantPacketAmount,
  type AssistantExportFormat,
  type AssistantPlaceholderMap,
  type AssistantTransactionFacts,
} from '../contextPacket';
import type { AssistantProviderConfig } from '../providerConfig';
import { ASSISTANT_REDACTED } from '../redaction';
import type { AssistantFeature } from '../vocabulary';
import { buildExportHelpContext } from './exportHelp';
import { buildImportMappingContext } from './importMapping';
import { AssistantContextError, type AssistantBuiltContext } from './packet';
import { AssistantPlaceholders } from './placeholders';
import {
  buildLabelSuggestionContext,
  buildUnknownSourceContext,
  openLabelQuestions,
} from './provenanceContexts';
import {
  assistantTierPolicy,
  resolveAssistantChoices,
  type AssistantContextChoices,
} from './tierPolicy';
import { AssistantFactsBuilder } from './transactionFacts';

const API_KEY = 'sk-test-0123456789abcdefghij';
const SERVICE_URL = 'https://electrum.example.org:50002';
/** Published BIP39 test vectors (English), in the format a user would keep them. */
const SEED_12 = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const SEED_24 =
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount ' +
  'doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless';
const SEED_24_NUMBERED = SEED_24.split(' ')
  .map((word, index) => `${index + 1}. ${word}`)
  .join('\n');

type Setup = {
  name: string;
  provider: Pick<AssistantProviderConfig, 'tier' | 'e2ee'>;
  choices?: AssistantContextChoices;
};
/** Every tier, with remote tiers also under every opt-in. */
const SETUPS: Setup[] = [
  { name: 'local', provider: { tier: 'local' } },
  { name: 'tee e2ee', provider: { tier: 'tee', e2ee: 'venice-e2ee' } },
  {
    name: 'tee e2ee with labels',
    provider: { tier: 'tee', e2ee: 'venice-e2ee' },
    choices: { labels: true },
  },
  { name: 'tee plain', provider: { tier: 'tee' } },
  { name: 'cloud', provider: { tier: 'cloud' } },
  {
    name: 'cloud opted in',
    provider: { tier: 'cloud' },
    choices: { labels: true, amounts: 'exact', times: 'exact', csvSamples: true, csvRows: true },
  },
];

/** The test workspace with a Liquid wallet and secrets written into the labels a user keeps. */
function poisonedWorkspace() {
  const story = buildTestWorkspace();
  const liquid = liquidLightningWorkspace();
  const workspace: Workspace = structuredClone(story.workspace);
  workspace.wallets.liquid = liquid.wallets.liquid;
  workspace.chainData.liquid = liquid.chainData.liquid;
  const seed = sha256(new TextEncoder().encode(TEST_WORKSPACE_SEED_PHRASE));
  const master = HDKey.fromMasterSeed(seed);
  const xprv = master.privateExtendedKey;
  const descriptor = liquid.wallets.liquid![0].descriptor;
  const xpubs = workspace.wallets.definitions.map((wallet) => wallet.key);
  const someTransaction = Object.values(workspace.chainData.transactions)[5];
  const someAddress = outputAddress(someTransaction.vout[0])!;
  const poison = [
    `paid in ${someTransaction.txid}, coin ${someTransaction.txid}:0, to ${someAddress}`,
    `reference ${'de'.repeat(32)}`,
    `xpub ${xpubs[0]}`,
    `descriptor ${descriptor}`,
    `blinding ${LIQUID_TEST_BLINDING_KEY}`,
    `backup ${xprv}`,
    `key ${API_KEY}`,
    `server ${SERVICE_URL}`,
    `file kraken-2025.csv`,
    `in ${workspace.name}`,
    `words ${SEED_12}`,
    `backup\n${SEED_24_NUMBERED}\ndone`,
  ].join(' | ');
  const entities = workspace.annotations.entities;
  for (const reference of Object.keys(entities))
    if (reference.startsWith('tx:') || reference.startsWith('party:'))
      entities[reference] = {
        ...entities[reference],
        note: poison,
        label: `${entities[reference].label} ${xpubs[1]}`,
      };
  for (const txid of Object.keys(workspace.chainData.transactions).slice(0, 40))
    entities[`tx:${txid}`] ??= { label: `tag ${xprv}`, note: poison, icon: '', bookmarked: false };
  const forbidden = [
    ...xpubs,
    descriptor,
    LIQUID_TEST_BLINDING_KEY,
    xprv,
    master.publicExtendedKey,
    SEED_12,
    'sausage',
    API_KEY,
    SERVICE_URL,
    'kraken-2025.csv',
    workspace.name,
  ];
  return { workspace, forbidden, story };
}

function* stringsOf(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const entry of value) yield* stringsOf(entry);
  else if (value && typeof value === 'object')
    for (const entry of Object.values(value)) yield* stringsOf(entry);
}

function errorCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof AssistantContextError ? error.code : 'other';
  }
  return undefined;
}

/** Every txid and address the workspace knows, in any role. */
function onChainIdentifiers(workspace: Workspace): { txids: Set<string>; addresses: Set<string> } {
  const txids = new Set<string>();
  const addresses = new Set<string>();
  for (const transaction of Object.values(workspace.chainData.transactions)) {
    txids.add(transaction.txid);
    for (const input of transaction.vin) {
      if (input.txid) txids.add(input.txid);
      const address = input.prevout && outputAddress({ ...input.prevout, n: 0 } as TxOutput);
      if (address) addresses.add(canonicalAddress(address));
    }
    for (const output of transaction.vout) {
      const address = outputAddress(output);
      if (address) addresses.add(canonicalAddress(address));
    }
  }
  for (const transaction of Object.values(workspace.chainData.liquid?.transactions ?? {})) {
    txids.add(transaction.txid);
    for (const input of transaction.vin) txids.add(input.txid);
  }
  for (const wallet of workspace.wallets.definitions)
    for (const address of wallet.addresses) addresses.add(canonicalAddress(address.address));
  for (const wallet of workspace.wallets.liquid ?? [])
    for (const address of wallet.addresses) addresses.add(address.address);
  return { txids, addresses };
}

function expectFloor<F extends AssistantFeature>(
  built: AssistantBuiltContext<F>,
  setup: Setup,
  forbidden: readonly string[],
  identifiers: { txids: Set<string>; addresses: Set<string> },
) {
  const sent = JSON.stringify(built.packet);
  const lower = sent.toLowerCase();
  for (const secret of forbidden) expect(lower).not.toContain(secret.toLowerCase());
  for (const text of stringsOf(built.packet)) expect(containsSeedPhrase(text)).toBe(false);
  expect(assistantContextPacketSchema.safeParse(built.packet).success).toBe(true);
  expect(built.packet.tier).toBe(setup.provider.tier);
  if (setup.provider.tier === 'local') return;
  for (const txid of identifiers.txids) expect(lower).not.toContain(txid);
  for (const address of identifiers.addresses) expect(lower).not.toContain(address.toLowerCase());
  expect(lower).not.toMatch(/[0-9a-f]{64}/);
  expect(built.categories).not.toContain('txids');
  expect(built.categories).not.toContain('addresses');
  expect(built.categories).not.toContain('csv-rows');
  expect(built.notices).toContain('onchain-identifiable');
}

/** Every reference in a transaction maps back to exactly the value it stands for. */
function expectMapsBack(
  transaction: AssistantTransactionFacts,
  map: AssistantPlaceholderMap,
  workspace: Workspace,
) {
  const target = map.get(transaction.ref);
  expect(target?.kind).toBe('transaction');
  const txid = target!.value;
  if (transaction.txid) expect(transaction.txid).toBe(txid);
  const bitcoin = workspace.chainData.transactions[txid];
  const liquid = workspace.chainData.liquid?.transactions[txid];
  expect(bitcoin ?? liquid).toBeDefined();
  if (!transaction.omittedOutputs)
    transaction.outputs.forEach((output, index) => {
      const vout = (bitcoin ?? liquid)!.vout[index].n;
      expect(output.ref).toBe(`${transaction.ref}:${vout}`);
      expect(map.get(output.ref!)).toEqual({ kind: 'output', value: `${txid}:${vout}` });
      if (bitcoin && output.addressRef) {
        const address = canonicalAddress(outputAddress(bitcoin.vout[index])!);
        expect(map.get(output.addressRef)).toEqual({ kind: 'address', value: address });
        if (output.address) expect(output.address).toBe(address);
      }
    });
  if (bitcoin && !transaction.omittedInputs)
    transaction.inputs.forEach((input, index) => {
      const spent = bitcoin.vin[index];
      if (!input.ref) return;
      expect(map.get(input.ref)).toEqual({ kind: 'output', value: `${spent.txid}:${spent.vout}` });
    });
  for (const io of [...transaction.inputs, ...transaction.outputs])
    if (io.counterpartyRef) expect(map.get(io.counterpartyRef)?.kind).toBe('counterparty');
}

describe('assistant context builders over the synthetic test workspace', () => {
  const { workspace, forbidden, story } = poisonedWorkspace();
  const provenance = computeProvenance(workspace);
  const possibleOwnWallets = findPossibleOwnWallets(workspace);
  const identifiers = onChainIdentifiers(workspace);
  const questions = provenanceAttention(provenance).questions;
  const secrets = [
    { item: 'api-key' as const, value: API_KEY },
    { item: 'service-url' as const, value: SERVICE_URL },
  ];

  it('has worklist questions and wallet transactions to build from', () => {
    expect(questions.length).toBeGreaterThan(3);
    expect(questions).toContain(story.unlabeledInflow);
    expect(questions).toContain(story.unlabeledOutflow);
  });

  for (const setup of SETUPS)
    it(`label suggestions keep the secret floor and the tier table: ${setup.name}`, () => {
      for (const txid of questions)
        for (const labelQuestion of openLabelQuestions(provenance, txid)) {
          const built = buildLabelSuggestionContext({
            workspace,
            provenance,
            txid,
            labelQuestion,
            provider: setup.provider,
            choices: setup.choices,
            question: `Who sent ${txid}? My xpub is ${workspace.wallets.definitions[0].key}`,
            secrets,
          });
          expectFloor(built, setup, forbidden, identifiers);
          const { context } = built.packet;
          expect(context.question).toBe(labelQuestion);
          expect(built.placeholders.get('T1')).toEqual({ kind: 'transaction', value: txid });
          expect(context.transaction.ref).toBe('T1');
          for (const transaction of [context.transaction, ...context.related])
            expectMapsBack(transaction, built.placeholders, workspace);
          for (const counterparty of context.counterparties)
            expect(built.placeholders.get(counterparty.ref)?.kind).toBe('counterparty');
          const choices = resolveAssistantChoices(
            assistantTierPolicy(setup.provider),
            setup.choices,
          );
          if (!choices.labels) {
            expect(built.categories).not.toContain('labels');
            expect(built.notices).not.toContain('labels-included');
          }
          expect(built.packet.precision).toEqual(choices.precision);
          if (assistantTierPolicy(setup.provider).providerSeesContent)
            expect(built.notices).toContain('provider-sees-content');
          else expect(built.notices).not.toContain('provider-sees-content');
        }
    });

  for (const setup of SETUPS)
    it(`unknown-source explanations keep the secret floor and the tier table: ${setup.name}`, () => {
      let findings = 0;
      for (const txid of provenance.transactions.keys()) {
        const built = buildUnknownSourceContext({
          workspace,
          provenance,
          possibleOwnWallets,
          txid,
          provider: setup.provider,
          choices: setup.choices,
          secrets,
        });
        expectFloor(built, setup, forbidden, identifiers);
        const { context } = built.packet;
        expect(built.placeholders.get('T1')).toEqual({ kind: 'transaction', value: txid });
        for (const transaction of [context.transaction, ...context.related])
          expectMapsBack(transaction, built.placeholders, workspace);
        for (const finding of context.findings)
          for (const ref of finding.refs) expect(built.placeholders.has(ref)).toBe(true);
        findings += context.findings.length;
        if (context.findings.length) expect(built.categories).toContain('derived-provenance');
      }
      expect(findings).toBeGreaterThan(0);
    });

  it('names co-spent outside inputs, CoinJoin shapes and missing senders', () => {
    const coSpent = buildUnknownSourceContext({
      workspace,
      provenance,
      txid: story.coinJoin,
      provider: { tier: 'cloud' },
    });
    expect(coSpent.packet.context.findings.map((finding) => finding.kind)).toContain(
      'co-spent-outside-inputs',
    );
    const mixes = [...provenance.transactions.values()].filter((entry) => entry.likelyCoinJoin);
    expect(mixes.length).toBeGreaterThan(0);
    for (const mix of mixes) {
      const built = buildUnknownSourceContext({
        workspace,
        provenance,
        txid: mix.transactionId,
        provider: { tier: 'tee', e2ee: 'venice-e2ee' },
      });
      expect(built.packet.context.findings.map((finding) => finding.kind)).toContain(
        'coinjoin-shape',
      );
    }
    const inflow = buildUnknownSourceContext({
      workspace,
      provenance,
      txid: story.unlabeledInflow,
      provider: { tier: 'local' },
    });
    expect(inflow.packet.context.findings.map((finding) => finding.kind)).toContain('no-sender');
  });

  it('rounds amounts and times for the cloud and keeps them exact on the other tiers', () => {
    const txid = story.unlabeledInflow;
    const local = buildUnknownSourceContext({
      workspace,
      provenance,
      txid,
      provider: { tier: 'local' },
    });
    const cloud = buildUnknownSourceContext({
      workspace,
      provenance,
      txid,
      provider: { tier: 'cloud' },
    });
    expect(local.packet.context.transaction.time).toMatch(/T\d\d:\d\d:\d\dZ$/);
    expect(cloud.packet.context.transaction.time).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(cloud.categories).toEqual(expect.arrayContaining(['amounts-rounded', 'times-rounded']));
    expect(cloud.notices).toEqual(
      expect.arrayContaining(['amounts-rounded', 'times-rounded', 'onchain-identifiable']),
    );
    const exact = local.packet.context.transaction.outputs.map((output) => output.amount);
    const rounded = cloud.packet.context.transaction.outputs.map((output) => output.amount);
    expect(rounded).toHaveLength(exact.length);
    rounded.forEach((amount, index) => {
      expect(amount).toBe(roundAssistantPacketAmount(exact[index]!));
      expect(Math.abs(amount! - exact[index]!)).toBeLessThanOrEqual(exact[index]! * 0.05);
    });
    // Somewhere in the workspace an exact amount is not already round; the cloud never sees it.
    let changed = 0;
    for (const id of provenance.transactions.keys()) {
      const exactBuild = buildUnknownSourceContext({
        workspace,
        provenance,
        txid: id,
        provider: { tier: 'tee', e2ee: 'venice-e2ee' },
      });
      const cloudBuild = buildUnknownSourceContext({
        workspace,
        provenance,
        txid: id,
        provider: { tier: 'cloud' },
      });
      const exactIos = [
        ...exactBuild.packet.context.transaction.inputs,
        ...exactBuild.packet.context.transaction.outputs,
      ];
      const cloudIos = [
        ...cloudBuild.packet.context.transaction.inputs,
        ...cloudBuild.packet.context.transaction.outputs,
      ];
      exactIos.forEach((io, index) => {
        if (io.amount === undefined) return;
        expect(cloudIos[index].amount).toBe(roundAssistantPacketAmount(io.amount));
        if (cloudIos[index].amount !== io.amount) changed += 1;
      });
    }
    expect(changed).toBeGreaterThan(0);
    for (const transaction of [cloud.packet.context.transaction, ...cloud.packet.context.related])
      for (const io of [...transaction.inputs, ...transaction.outputs])
        if (io.amount !== undefined) expect(io.amount).toBe(roundAssistantPacketAmount(io.amount));
    expect(local.packet.context.transaction.txid).toBe(txid);
    expect(cloud.packet.context.transaction.txid).toBeUndefined();
  });

  it('refuses transactions that are not loaded or have no open question', () => {
    expect(
      errorCode(() =>
        buildUnknownSourceContext({
          workspace,
          provenance,
          txid: 'ff'.repeat(32),
          provider: { tier: 'local' },
        }),
      ),
    ).toBe('transaction-not-found');
    const answered = [...provenance.transactions.keys()].find((txid) => !questions.includes(txid))!;
    expect(
      errorCode(() =>
        buildLabelSuggestionContext({
          workspace,
          provenance,
          txid: answered,
          provider: { tier: 'local' },
        }),
      ),
    ).toBe('no-open-question');
  });
});

describe('assistant context builders with ordinary-word workspace names', () => {
  const { workspace: poisoned, story } = poisonedWorkspace();
  const provenance = computeProvenance(poisoned);
  const questions = provenanceAttention(provenance).questions;
  const subject = story.unlabeledInflow;
  // A name that is also a schema value, one made of hex letters, and the first four hex
  // digits of the subject's own txid.
  const names = ['Wallet', 'Cafe', 'Kind', subject.slice(0, 4)];

  for (const name of names)
    it(`keeps enum values, ids and txids intact for a workspace named ${name}`, () => {
      const workspace: Workspace = structuredClone(poisoned);
      workspace.name = name;
      const reference = `tx:${subject}`;
      workspace.annotations.entities[reference] = {
        ...workspace.annotations.entities[reference],
        label: `Paid from ${name} savings`,
        note: `Bought at the ${name.toUpperCase()}`,
        icon: '',
        bookmarked: false,
      };
      for (const setup of SETUPS) {
        const choices = { ...setup.choices, labels: true };
        for (const txid of questions)
          for (const labelQuestion of openLabelQuestions(provenance, txid)) {
            const built = buildLabelSuggestionContext({
              workspace,
              provenance,
              txid,
              labelQuestion,
              provider: setup.provider,
              choices,
            });
            expect(built.packet.context.question).toBe(labelQuestion);
          }
        const built = buildUnknownSourceContext({
          workspace,
          provenance,
          txid: subject,
          provider: setup.provider,
          choices,
        });
        const { transaction } = built.packet.context;
        expect([...transaction.inputs, ...transaction.outputs].map((io) => io.owner)).toContain(
          'wallet',
        );
        expect(transaction.label).toBe(`Paid from ${ASSISTANT_REDACTED} savings`);
        expect(transaction.note).toBe(`Bought at the ${ASSISTANT_REDACTED}`);
        if (setup.provider.tier === 'local') {
          expect(transaction.txid).toBe(subject);
          for (const io of [...transaction.inputs, ...transaction.outputs])
            if (io.address) expect(built.placeholders.get(io.addressRef!)?.value).toBe(io.address);
        }
        const csv = ['Datum,Vorgang,Menge,Notiz', `2025-01-02,Kauf,0.01,${name} fund`].join('\n');
        const mapping = buildImportMappingContext({
          text: csv,
          provider: setup.provider,
          choices: { csvSamples: true },
          workspace,
        });
        expect(mapping.packet.context.mapped.map((entry) => entry.field)).toEqual(
          expect.arrayContaining(['date', 'kind', 'btc', 'note']),
        );
        expect(
          mapping.packet.context.columns.find((column) => column.header === 'Notiz')?.samples,
        ).toEqual([`${ASSISTANT_REDACTED} fund`]);
      }
    });
});

describe('assistant context builders with secrets across the clip limit', () => {
  const { workspace: poisoned, story } = poisonedWorkspace();
  const provenance = computeProvenance(poisoned);
  const subject = story.unlabeledInflow;
  const foreignHex = '3c'.repeat(32);
  const workspace: Workspace = structuredClone(poisoned);
  const reference = `tx:${subject}`;
  workspace.annotations.entities[reference] = {
    ...workspace.annotations.entities[reference],
    // The note is clipped at 1,900 characters and the label at 480: both secrets start
    // shortly before the limit, so clipping first would leave a long piece of each.
    note: `${'n'.repeat(1_880)} ${LIQUID_TEST_BLINDING_KEY} ${'m'.repeat(2_000)}`,
    label: `${'k'.repeat(440)} ${foreignHex} after`,
    icon: '',
    bookmarked: false,
  };
  /** Every 16-character piece of `secret`. */
  const pieces = (secret: string) =>
    Array.from({ length: secret.length - 15 }, (_, index) =>
      secret.slice(index, index + 16).toLowerCase(),
    );

  for (const setup of SETUPS)
    it(`removes a secret whole before clipping: ${setup.name}`, () => {
      const built = buildUnknownSourceContext({
        workspace,
        provenance,
        txid: subject,
        provider: setup.provider,
        choices: { ...setup.choices, labels: true },
      });
      const { transaction } = built.packet.context;
      const sent = JSON.stringify(built.packet).toLowerCase();
      for (const piece of pieces(LIQUID_TEST_BLINDING_KEY)) expect(sent).not.toContain(piece);
      expect(transaction.note).toBe(`${'n'.repeat(1_880)} ${ASSISTANT_REDACTED} ${'m'.repeat(8)}…`);
      expect(transaction.note!.length).toBe(1_900);
      expect(transaction.label!.length).toBeLessThanOrEqual(480);
      expect(built.redactions.map((finding) => finding.item)).toContain('blinding-key');
      if (setup.provider.tier === 'local') return;
      for (const piece of pieces(foreignHex)) expect(sent).not.toContain(piece);
      expect(transaction.label).toBe(`${'k'.repeat(440)} ${ASSISTANT_REDACTED} after`);
    });
});

describe('assistant transaction facts on Liquid', () => {
  it('names assets by ticker and never sends an asset ID or blinding key', () => {
    const workspace = liquidLightningWorkspace();
    const provenance = computeProvenance(workspace);
    for (const setup of SETUPS) {
      const choices = resolveAssistantChoices(assistantTierPolicy(setup.provider), setup.choices);
      const facts = new AssistantFactsBuilder(
        workspace,
        provenance,
        new AssistantPlaceholders(),
        choices,
      );
      const txid = Object.keys(workspace.chainData.liquid!.transactions)[1];
      const transaction = facts.transaction(txid, 25)!;
      expect(transaction.chain).toBe('liquid');
      expect(transaction.outputs.map((output) => output.asset)).toEqual([
        'EURx',
        undefined,
        'L-BTC',
      ]);
      expect(transaction.outputs.map((output) => output.owner)).toEqual([
        'wallet',
        'outside',
        'outside',
      ]);
      const text = JSON.stringify(transaction);
      expect(text).not.toContain(LIQUID_TEST_BLINDING_KEY);
      if (setup.provider.tier !== 'local') expect(text).not.toMatch(/[0-9a-f]{64}/);
    }
  });
});

describe('assistant import mapping context', () => {
  const TXID = '1f'.repeat(32);
  const ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
  const csv = [
    'Datum,Vorgang,Menge,Betrag,Blockchain TXID,Zieladresse,Notiz',
    `2025-01-02,Kauf,0.01,950,${TXID},${ADDRESS},first`,
    `2025-01-03,Auszahlung,0.005,0,${TXID},${ADDRESS},see https://example.org/x`,
    '2025-01-04,Zinsen,0.0001,0,,,',
  ].join('\n');

  it('sends rows only locally, masks identifiers in samples and keeps headers only for the cloud', () => {
    const local = buildImportMappingContext({ text: csv, provider: { tier: 'local' } });
    expect(local.packet.context.rows).toHaveLength(3);
    expect(local.categories).toEqual(
      expect.arrayContaining(['csv-headers', 'csv-samples', 'csv-rows']),
    );
    expect(local.packet.context.kindValues).toEqual(['Kauf', 'Auszahlung', 'Zinsen']);
    expect(local.packet.context.mapped.map((entry) => entry.field)).toEqual(
      expect.arrayContaining(['date', 'kind', 'btc']),
    );

    const tee = buildImportMappingContext({
      text: csv,
      provider: { tier: 'tee', e2ee: 'venice-e2ee' },
    });
    const teeText = JSON.stringify(tee.packet);
    expect(tee.packet.context.rows).toBeUndefined();
    expect(teeText).not.toContain(TXID);
    expect(teeText).not.toContain(ADDRESS);
    expect(teeText).not.toContain('https://example.org');
    // Columns mapped to txids or addresses are named, but none of their values leaves.
    const column = (header: string) =>
      tee.packet.context.columns.find((entry) => entry.header === header);
    expect(tee.packet.context.mapped).toEqual(
      expect.arrayContaining([
        { field: 'txid', header: 'Blockchain TXID' },
        { field: 'address', header: 'Zieladresse' },
      ]),
    );
    expect(column('Blockchain TXID')).toEqual({ header: 'Blockchain TXID' });
    expect(column('Zieladresse')).toEqual({ header: 'Zieladresse' });
    expect(column('Vorgang')?.samples).toEqual(['Kauf', 'Auszahlung', 'Zinsen']);
    expect(column('Notiz')?.samples?.[0]).toBe('first');
    expect(tee.notices).toContain('content-redacted');

    const cloud = buildImportMappingContext({ text: csv, provider: { tier: 'cloud' } });
    expect(cloud.packet.context.columns.every((column) => !column.samples)).toBe(true);
    expect(cloud.packet.context.kindValues).toBeUndefined();
    expect(cloud.categories).toEqual(['csv-headers']);
    expect(cloud.notices).toEqual(['headers-only', 'provider-sees-content']);

    const optedIn = buildImportMappingContext({
      text: csv,
      provider: { tier: 'cloud' },
      choices: { csvSamples: true, csvRows: true },
    });
    expect(optedIn.packet.context.rows).toBeUndefined();
    expect(JSON.stringify(optedIn.packet)).not.toContain(TXID);
    expect(
      optedIn.packet.context.columns.find((entry) => entry.header === 'Blockchain TXID')?.samples,
    ).toBeUndefined();
    expect(optedIn.categories).toContain('csv-samples');
  });

  it('refuses a file without a header line', () => {
    expect(
      errorCode(() => buildImportMappingContext({ text: '', provider: { tier: 'local' } })),
    ).toBe('empty-csv');
  });
});

describe('assistant export help context', () => {
  const formats: AssistantExportFormat[] = [
    {
      id: 'ledger-csv',
      name: 'Ledger',
      description: 'All trades as CSV.',
      contents: ['date, btc'],
    },
    { id: 'bip329', name: 'Labels', description: 'BIP-329 labels.', contents: ['labels'] },
  ];

  it('packs the format descriptions without workspace data on every tier', () => {
    for (const setup of SETUPS) {
      const built = buildExportHelpContext({
        provider: setup.provider,
        formats,
        question: `For my tax adviser, key ${API_KEY}`,
        secrets: [{ item: 'api-key', value: API_KEY }],
      });
      expect(built.packet.context.formats).toEqual(formats);
      expect(built.packet.precision).toBeUndefined();
      expect(built.categories).toEqual(['export-formats', 'user-question']);
      expect(built.packet.question).toBe(`For my tax adviser, key ${ASSISTANT_REDACTED}`);
      expect(built.notices).toContain('content-redacted');
      expect(built.placeholders.size).toBe(0);
    }
  });
});
