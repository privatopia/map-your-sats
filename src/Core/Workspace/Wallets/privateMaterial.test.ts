import { describe, expect, it } from 'vitest';
import { base58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  assertLiquidImportHasOnlyBlindingKey,
  containsPrivateMaterial,
  containsSeedPhrase,
  LiquidImportSecretError,
  MAX_LIQUID_IMPORT_TEXT,
} from './privateMaterial';

// Mnemonics from the BIP39 English test vectors (trezor/python-mnemonic vectors.json).
const vectors = [
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
  'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong',
  'scheme spot photo card baby mountain device kick cradle pact join borrow',
  'cat swing flag economy stadium alone churn speed unique patch report train',
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art',
  'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo vote',
  'hamster diagram private dutch cause delay private meat slide toddler razor book happy fancy gospel tennis maple dilemma loan word shrug inflict delay length',
  'panda eyebrow bullet gorilla call smoke muffin taste mesh discover soft ostrich alcohol speed nation flash devote level hobby quick inner drive ghost inside',
];

// Notes of the kind found in BIP329 label exports, many built from common words that are in
// the BIP39 list ("coffee", "rent", "cash", "paid", "bill", "wine", "cheese").
const notes = [
  'paid the plumber for the kitchen sink repair after the leak last winter',
  'stored change from the coffee shop payment back into cold storage again',
  'birthday gift from grandma converted into sats then moved over into savings wallet',
  'withdrawal from exchange after selling some coins then consolidated with other change outputs',
  'sats from the sale of the old camera and the lens bought from the same seller',
  'exchange withdrawal then sent onward into the multisig vault after the exchange delayed it',
  'rent deposit returned when moving out from the flat near the river bridge last spring',
  'invoice payment from client acme corp for website design work done during summer months',
  'lightning channel close settled back onchain after peer went offline during upgrade work',
  'sold the old bike for cash then bought sats from the local meetup seller the same week',
  'payment for the used laptop sold online then the buyer paid again for the charger',
  'refund from the shop for the broken charger after the return was accepted last week',
  'payout from mining pool then paid out again when the pool changed payout schedule',
  'gift card purchase paid with these coins then the card was spent on travel tickets',
  'cash payment to uncle for old guitar, also some fuel money; keep this coin separate',
  'coffee shop tip, then lunch with sister at the beach cafe, split the bill',
  'Salary bonus: buy more coin, hold it, never sell, keep it safe until retire',
  'school trip fee paid by mom, extra pizza order, bus ticket home, late again',
  'monthly rent to the office owner; also paid the water and power bill early',
  'dinner party supply run: wine, cheese, bread, fruit, ice, candles, extra chairs',
  'car repair at the local garage, new brake pads and an oil change, cost more than quoted',
];

describe('seed phrase detection', () => {
  it('detects the published 12- and 24-word mnemonics', () => {
    for (const mnemonic of vectors)
      expect(containsSeedPhrase(mnemonic), mnemonic.slice(0, 30)).toBe(true);
  });

  it('detects a mnemonic in any case, embedded in other text, across line breaks and numbering', () => {
    expect(containsSeedPhrase(vectors[5].toUpperCase())).toBe(true);
    expect(
      containsSeedPhrase(
        vectors[9]
          .split(' ')
          .map((word, index) => `${index + 1}. ${word}`)
          .join('\n'),
      ),
    ).toBe(true);
    expect(containsSeedPhrase(vectors[4].replace(/ /g, ', '))).toBe(true);
    expect(containsSeedPhrase(`My backup words: ${vectors[4]}. Keep safe!`)).toBe(true);
    expect(containsSeedPhrase(`Notes from today\n${vectors[8].replace(/ /g, '\n')}\n-- end`)).toBe(
      true,
    );
    expect(
      containsPrivateMaterial(
        JSON.stringify({ type: 'tx', ref: 'f'.repeat(64), label: `words were ${vectors[5]}` }),
        { rawHex: false },
      ),
    ).toBe(true);
  });

  it('accepts long lowercase label notes', () => {
    for (const note of notes) expect(containsPrivateMaterial(note), note).toBe(false);
    expect(
      containsPrivateMaterial(
        notes
          .map((label, index) =>
            JSON.stringify({ type: 'tx', ref: index.toString(16).padStart(64, '0'), label }),
          )
          .join('\n'),
        { rawHex: false },
      ),
    ).toBe(false);
  });

  it('takes a list of twelve or more wordlist words for a mnemonic', () => {
    // Twelve list words in a row read exactly like a written-out mnemonic.
    expect(
      containsSeedPhrase(
        'groceries: milk, bread, egg, cheese, apple, banana, rice, sugar, coffee, butter, salad, chicken',
      ),
    ).toBe(true);
  });

  it('needs twelve words in a row', () => {
    expect(containsSeedPhrase(vectors[4].split(' ').slice(1).join(' '))).toBe(false);
    expect(containsSeedPhrase(vectors[4].replace('kick', 'kicks'))).toBe(false);
    expect(containsSeedPhrase(vectors[4].replace('kick', 'kick the'))).toBe(false);
  });
});

describe('Liquid import accepts only the SLIP-77 master blinding key', () => {
  // BIP32 test vector 1 keys and WIF encodings of a made-up private key.
  const xpub =
    'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8';
  const xprv =
    'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
  const wifCodec = base58check(sha256);
  const secret = new Uint8Array(32).fill(1);
  const wifs = [
    wifCodec.encode(Uint8Array.from([0x80, ...secret])),
    wifCodec.encode(Uint8Array.from([0x80, ...secret, 0x01])),
    wifCodec.encode(Uint8Array.from([0xef, ...secret, 0x01])),
  ];
  const blindingKey = '5a'.repeat(32);
  const descriptor = `ct(slip77(${blindingKey}),elwpkh([5abf90c6/84h/1776h/0h]${xpub}/<0;1>/*))`;
  const reject = (text: string) => {
    try {
      assertLiquidImportHasOnlyBlindingKey(text);
    } catch (error) {
      expect(error).toBeInstanceOf(LiquidImportSecretError);
      expect((error as Error).message).not.toContain(blindingKey);
      expect((error as Error).message).not.toContain(xprv.slice(4, 30));
      return (error as LiquidImportSecretError).code;
    }
    return undefined;
  };

  it('lets a CT descriptor with its blinding key through', () => {
    expect(reject(descriptor)).toBeUndefined();
    expect(
      reject(`  ${descriptor.replace(blindingKey, blindingKey.toUpperCase())}#abcdefgh\n`),
    ).toBe(undefined);
  });

  it('lets an extended private view key through in the blinding key position only', () => {
    const view = `ct(${xprv}/<0;1>/*,elwpkh(${xpub}/<0;1>/*))`;
    expect(reject(view)).toBeUndefined();
    expect(reject(`ct(${xprv},elwpkh(${xpub}/<0;1>/*))`)).toBeUndefined();
    expect(reject(`${view} ${xprv}`)).toBe('extended-private-key');
    expect(reject(`ct(${xprv}/0/*,elwpkh(${xpub}/<0;1>/*))`)).toBe('extended-private-key');
  });

  it('rejects every other secret, alone or inside the descriptor text', () => {
    expect(reject(vectors[0])).toBe('seed');
    expect(reject(`${descriptor}\n${vectors[4]}`)).toBe('seed');
    expect(reject(xprv)).toBe('extended-private-key');
    expect(reject(descriptor.replace(xpub, xprv))).toBe('extended-private-key');
    expect(reject(descriptor.replace(xpub, `tprv${xprv.slice(4)}`))).toBe('extended-private-key');
    for (const wif of wifs) {
      expect(reject(wif)).toBe('wif');
      expect(reject(descriptor.replace(`[5abf90c6/84h/1776h/0h]${xpub}/<0;1>/*`, wif))).toBe('wif');
    }
    expect(reject(blindingKey)).toBe('raw-hex-key');
    expect(reject(`ct(${blindingKey},elwpkh(${xpub}/<0;1>/*))`)).toBe('raw-hex-key');
    expect(reject(`${descriptor} ${'7c'.repeat(32)}`)).toBe('raw-hex-key');
    expect(reject('x'.repeat(MAX_LIQUID_IMPORT_TEXT + 1))).toBe('too-long');
  });
});
