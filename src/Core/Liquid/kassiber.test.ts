// Liquid CT descriptor cases from Kassiber's wallet descriptor test vectors (MIT, Copyright (c)
// 2026 Bitcoin Austria), read by the descriptor parser and compared with whether Kassiber accepts
// them. Source, commits and case names: tests/fixtures/kassiber/liquid/SOURCE.md.
//
// Only acceptance is compared. Address derivation and unblinding run in the Liquid library,
// which is not chosen yet; Kassiber's chain vectors for them are left out.
//
// The parser accepts one form on purpose: ct(slip77(<64 hex>), elwpkh(...) or elsh(wpkh(...)))
// with an account xpub and /<0;1>/*. Each case Kassiber accepts is marked with the format rule
// that decides between the two. ELIP-150: github.com/ElementsProject/ELIPs, elip-0150.mediawiki.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LiquidDescriptorError, parseCtDescriptorText } from './descriptor';

interface Plan {
  name: string;
  descriptor: string;
  accepted: boolean;
  error?: string;
}
const vectors = JSON.parse(
  readFileSync(
    new URL('../../../tests/fixtures/kassiber/liquid/descriptors.json', import.meta.url),
    'utf8',
  ),
) as {
  plans: Plan[];
  normalizations: { text: string; accepted: boolean }[];
};
const plan = (name: string) => vectors.plans.find((item) => item.name === name)!;

function refusal(text: string): string | undefined {
  try {
    parseCtDescriptorText(text, 'liquid');
    return undefined;
  } catch (error) {
    return error instanceof LiquidDescriptorError ? error.code : 'other';
  }
}

describe('Kassiber Liquid descriptor cases', () => {
  it('refuses a descriptor with a private spending key, as Kassiber does', () => {
    expect(plan('private-liquid').accepted).toBe(false);
    expect(refusal(plan('private-liquid').descriptor)).toBe('private-key');
  });

  // Both refuse a bare hex private blinding key. ELIP-150 allows one ("single private keys are
  // encoded hex"); Kassiber's reader fails on it and this parser accepts only slip77.
  it('refuses a bare hex blinding key, as Kassiber does', () => {
    expect(plan('liquid-view-hex-private').accepted).toBe(false);
    expect(refusal(plan('liquid-view-hex-private').descriptor)).toBe('unsupported-blinding-key');
  });

  // slip77() holding a WIF key. ELIP-150: "slip77(<64-character hex>)"; refused here as
  // unsupported-blinding-key, which follows ELIP-150.
  it.fails('accepts slip77() with a WIF key (liquidv1-elwpkh)', () => {
    expect(plan('liquidv1-elwpkh').accepted).toBe(true);
    expect(refusal(plan('liquidv1-elwpkh').descriptor)).toBeUndefined();
  });

  // elsh(elwpkh(...)): Elements and ELIP-150 (valid descriptor 7) write the nested form
  // elsh(wpkh(...)). The case also uses slip77(<WIF>), which is refused first.
  it.fails('accepts elsh(elwpkh(...)) (liquidv1-elsh)', () => {
    expect(plan('liquidv1-elsh').accepted).toBe(true);
    expect(refusal(plan('liquidv1-elsh').descriptor)).toBeUndefined();
  });

  // A bare WIF as the blinding key. ELIP-150 lists this exact shape as invalid ("single private
  // key is WIF, not hex").
  it.fails('accepts a WIF blinding key (liquid-view-wif-static)', () => {
    expect(plan('liquid-view-wif-static').accepted).toBe(true);
    expect(refusal(plan('liquid-view-wif-static').descriptor)).toBeUndefined();
  });

  // An xprv as the blinding key of a view descriptor. ELIP-150 allows it ("It is permissible ...
  // for a <KEY> key to be a private key (e.g. an xprv)"), and it cannot spend. Kassiber follows
  // ELIP-150; this parser supports slip77 only and reports the xprv as a private spending key.
  it.fails('accepts an xprv view key (liquid-view-multipath)', () => {
    expect(plan('liquid-view-multipath').accepted).toBe(true);
    expect(refusal(plan('liquid-view-multipath').descriptor)).toBeUndefined();
  });

  // A receive-only path /0/*. Kassiber widens it to receive and change (/<0;1>/*); the
  // descriptor itself covers only receive addresses (BIP-380/389). Refused here as
  // unsupported-path.
  it.fails('accepts a receive-only descriptor (liquid-hex-view)', () => {
    expect(plan('liquid-hex-view').accepted).toBe(true);
    expect(refusal(plan('liquid-hex-view').descriptor)).toBeUndefined();
  });

  // "#wrong" after the descriptor: Kassiber drops it and accepts. BIP-380: a checksum is
  // optional, but one that is present must be valid. Refusing follows BIP-380.
  it.fails('accepts a descriptor followed by an invalid checksum', () => {
    const [normalization] = vectors.normalizations;
    expect(normalization.text.endsWith('#wrong')).toBe(true);
    expect(normalization.accepted).toBe(true);
    expect(refusal(normalization.text)).toBeUndefined();
  });
});
