import { describe, expect, it } from 'vitest';
import { containsPrivateMaterial, containsSeedPhrase } from './privateMaterial';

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

// Notes of the kind found in BIP329 label exports. The first two are runs of twelve or more
// lowercase words of 3 to 8 letters that only the repetition and prefix checks set apart.
const notes = [
  'paid the plumber for the kitchen sink repair after the leak last winter',
  'stored change from the coffee shop payment back into cold storage again',
  'birthday gift from grandma converted into sats then moved over into savings wallet',
  'withdrawal from exchange after selling some coins then consolidated with other change outputs',
  'sats from the sale of the old camera and the lens bought from the same seller',
  'exchange withdrawal then sent onward into the multisig vault after the exchange delayed it',
];

describe('seed phrase detection', () => {
  it('detects the published 12- and 24-word mnemonics', () => {
    for (const mnemonic of vectors)
      expect(containsSeedPhrase(mnemonic), mnemonic.slice(0, 30)).toBe(true);
  });

  it('detects a mnemonic embedded in other text, across line breaks', () => {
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

  it('still takes prose of twelve distinct word shapes for a mnemonic', () => {
    // Without the BIP39 wordlist this note cannot be told apart from a mnemonic.
    expect(
      containsSeedPhrase(
        'refund from the shop for the broken charger after the return was accepted last week',
      ),
    ).toBe(true);
  });

  it('needs twelve words in a row', () => {
    expect(containsSeedPhrase(vectors[4].split(' ').slice(1).join(' '))).toBe(false);
    expect(containsSeedPhrase(vectors[4].replace('kick', 'Kick'))).toBe(false);
  });
});
