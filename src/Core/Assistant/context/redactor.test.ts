import { sha256 } from '@noble/hashes/sha2.js';
import { createBase58check } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { liquidLightningWorkspace } from '../../../../tests/fixtures/liquidLightningWorkspace';
import { ASSISTANT_REDACTED } from '../redaction';
import { classifyBase58Token, isAddressText } from './identifiers';
import { assistantWorkspaceSecrets, createAssistantRedactor } from './redactor';

/** Published BIP32 test vector 1 master keys. */
const XPUB =
  'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';
const XPRV =
  'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
/** Published BIP84 test vector: first receive address. */
const SEGWIT_ADDRESS = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
const TXID = 'ab'.repeat(32);
const base58check = createBase58check(sha256);
const WIF = base58check.encode(Uint8Array.from([0xef, ...new Uint8Array(32).fill(7), 0x01]));
const LEGACY_ADDRESS = base58check.encode(Uint8Array.from([0x00, ...new Uint8Array(20).fill(3)]));

/** Published BIP39 test vectors (English, from the reference implementation's vectors). */
const SEED_12 = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const SEED_24 =
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount ' +
  'doctor acoustic avoid letter advice cage absurd amount doctor acoustic bless';

const redactor = createAssistantRedactor([
  { item: 'api-key', value: 'provider-key-1234567890' },
  { item: 'workspace-name', value: 'Family savings' },
]);
const clean = (text: string, tier: 'local' | 'tee' | 'cloud' = 'cloud') =>
  redactor.redact(text, tier);

describe('assistant secret floor', () => {
  it('recognises keys and addresses by their checksums, not by look', () => {
    expect(classifyBase58Token(XPUB)).toBe('extended-public-key');
    expect(classifyBase58Token(XPRV)).toBe('private-material');
    expect(classifyBase58Token(WIF)).toBe('private-material');
    expect(classifyBase58Token(LEGACY_ADDRESS)).toBe('address');
    expect(classifyBase58Token(LEGACY_ADDRESS.slice(0, -1) + 'z')).toBeUndefined();
    expect(isAddressText(SEGWIT_ADDRESS)).toBe(true);
    expect(isAddressText('ordinary words')).toBe(false);
  });

  it('removes keys, descriptors, secrets and service details on every tier', () => {
    for (const tier of ['local', 'tee', 'cloud'] as const)
      for (const [text, item] of [
        [`key ${XPUB} here`, 'extended-public-key'],
        [`backup ${XPRV}`, 'private-material'],
        [`wif ${WIF}`, 'private-material'],
        [`wpkh([d34db33f/84h/0h/0h]${XPUB}/0/*)#abcdefgh`, 'descriptor'],
        ['ct(slip77(' + '5a'.repeat(32) + '),elwpkh(tpubD6NzVbkrYhZ4/<0;1>/*))', 'descriptor'],
        ['token sk-proj-abcdefghijklmnopqrstuvwx', 'api-key'],
        ['Authorization: Bearer abc.def', 'api-key'],
        ['the key provider-key-1234567890 leaked', 'api-key'],
        ['see https://node.example:50002/api', 'service-url'],
        ['electrum on 192.168.1.20:50001', 'service-url'],
        ['saved to kraken-ledger-2025.csv yesterday', 'file-name'],
        ['from /srv/exports/ledger', 'file-name'],
        ['notes for family savings', 'workspace-name'],
      ] as const) {
        const result = clean(text, tier);
        expect(result.findings.map((finding) => finding.item)).toContain(item);
        expect(result.value).toContain(ASSISTANT_REDACTED);
      }
  });

  it('keeps txids and addresses on the local tier and removes them on remote tiers', () => {
    const text = `paid ${TXID} to ${SEGWIT_ADDRESS} and ${LEGACY_ADDRESS}`;
    expect(clean(text, 'local')).toEqual({ value: text, findings: [] });
    for (const tier of ['tee', 'cloud'] as const) {
      const result = clean(text, tier);
      expect(result.value).toBe('paid [removed] to [removed] and [removed]');
      expect(result.findings.map((finding) => finding.item)).toEqual([
        'onchain-identifier',
        'onchain-identifier',
        'onchain-identifier',
      ]);
    }
  });

  it('leaves ordinary text, placeholders and times alone', () => {
    const text = 'T1:0 went to A2 on 2026-03-14T10:00:00Z; C1 is Kraken, BTC/EUR at 2.5 sat/vB';
    expect(clean(text)).toEqual({ value: text, findings: [] });
  });

  it('blanks fields named after secrets and reports paths without values', () => {
    const result = redactor.redact(
      {
        context: { notes: [{ label: `xpub ${XPUB}`, masterBlindingKey: 'aa' }], apiKey: 'x' },
        ['odd key ' + XPUB]: 'value',
      },
      'tee',
    );
    expect(result.value).toEqual({
      context: {
        notes: [{ label: `xpub ${ASSISTANT_REDACTED}`, masterBlindingKey: ASSISTANT_REDACTED }],
        apiKey: ASSISTANT_REDACTED,
      },
      ['odd key ' + XPUB]: ASSISTANT_REDACTED,
    });
    expect(result.findings).toEqual(
      expect.arrayContaining([
        { item: 'extended-public-key', path: 'context.notes.0.label' },
        { item: 'blinding-key', path: 'context.notes.0.masterBlindingKey' },
        { item: 'api-key', path: 'context.apiKey' },
        { item: 'extended-public-key', path: '*' },
      ]),
    );
    for (const finding of result.findings) expect(finding.path).not.toContain(XPUB);
  });

  it('never throws on cycles and keeps shared values', () => {
    const shared = { label: 'Kraken' };
    const cyclic: Record<string, unknown> = { a: shared, b: shared };
    cyclic.self = cyclic;
    const result = redactor.redact(cyclic, 'cloud');
    expect(result.value).toEqual({ a: shared, b: shared, self: ASSISTANT_REDACTED });
  });

  it('knows the secrets of a Liquid workspace: descriptor, blinding key and account key', () => {
    const workspace = liquidLightningWorkspace();
    const secrets = assistantWorkspaceSecrets(workspace);
    const descriptor = workspace.wallets.liquid![0].descriptor;
    const items = secrets.map((secret) => secret.item);
    expect(items).toEqual(
      expect.arrayContaining([
        'descriptor',
        'blinding-key',
        'extended-public-key',
        'workspace-name',
      ]),
    );
    const floor = createAssistantRedactor(secrets);
    for (const tier of ['local', 'tee', 'cloud'] as const) {
      const result = floor.redact(
        { note: `desc ${descriptor} key ${'5A'.repeat(32)} in ${workspace.name}` },
        tier,
      );
      expect(JSON.stringify(result.value).toLowerCase()).not.toContain('5a'.repeat(32));
      expect(JSON.stringify(result.value)).not.toContain(descriptor);
      expect(JSON.stringify(result.value)).not.toContain(workspace.name);
    }
  });

  it('removes seed phrases written plainly, numbered, on separate lines or with commas', () => {
    const words12 = SEED_12.split(' ');
    const words24 = SEED_24.split(' ');
    const forms = [
      `backup: ${SEED_12} keep safe`,
      `seed\n${words24.map((word, index) => `${index + 1}. ${word}`).join('\n')}\nend`,
      `Words: ${words12.map((word) => word.toUpperCase()).join(', ')}.`,
      `${words24.map((word, index) => `${index + 1}) ${word}`).join('  ')}`,
    ];
    for (const tier of ['local', 'tee', 'cloud'] as const)
      for (const text of forms) {
        const result = clean(text, tier);
        expect(result.value).toContain(ASSISTANT_REDACTED);
        expect(result.findings.map((finding) => finding.item)).toContain('private-material');
        for (const word of ['sausage', 'yellow', 'bless', 'letter', 'legal'])
          expect(result.value.toLowerCase()).not.toContain(word);
      }
  });

  it('keeps ordinary sentences and runs shorter than twelve words', () => {
    const eleven = SEED_12.split(' ').slice(0, 11).join(' ');
    for (const text of [eleven, 'Bought a coffee at the market with friends after work today.'])
      expect(clean(text, 'local')).toEqual({ value: text, findings: [] });
  });

  it('searches for the workspace name as a whole word in free text only', () => {
    for (const name of ['Wallet', 'Cafe']) {
      const floor = createAssistantRedactor([{ item: 'workspace-name', value: name }], {
        freeText: (path) => (path.at(-1) === 'label' ? Infinity : undefined),
      });
      const hex = `00${'cafe'.repeat(15)}00`;
      const packet = {
        owner: 'wallet',
        kind: 'cafe',
        label: `${name} money, ref ${hex}, mywallet, ${name.toUpperCase()}.`,
      };
      const result = floor.redact(packet, 'local');
      expect(result.value).toEqual({
        owner: 'wallet',
        kind: 'cafe',
        label: `${ASSISTANT_REDACTED} money, ref ${hex}, mywallet, ${ASSISTANT_REDACTED}.`,
      });
      expect(result.findings).toEqual([
        { item: 'workspace-name', path: 'label' },
        { item: 'workspace-name', path: 'label' },
      ]);
    }
  });

  it('removes a secret across the clip limit whole, then clips free text', () => {
    const key = '5a'.repeat(32);
    const floor = createAssistantRedactor([{ item: 'blinding-key', value: key }], {
      freeText: (path) => (path.at(-1) === 'note' ? 42 : undefined),
    });
    const note = `${'x'.repeat(30)} ${key} ${'y'.repeat(30)}`;
    for (const tier of ['local', 'tee', 'cloud'] as const) {
      const result = floor.redact({ note }, tier);
      expect(result.value.note).toHaveLength(42);
      expect(result.value.note).toBe(`${'x'.repeat(30)} ${ASSISTANT_REDACTED} …`);
      expect(result.findings).toEqual([{ item: 'blinding-key', path: 'note' }]);
    }
  });
});
