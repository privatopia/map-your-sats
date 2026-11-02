import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { BIP39_ENGLISH } from './bip39English';

describe('BIP39 English wordlist', () => {
  it('matches the published english.txt', () => {
    expect(BIP39_ENGLISH).toHaveLength(2048);
    expect(new Set(BIP39_ENGLISH).size).toBe(2048);
    const file = new TextEncoder().encode(`${BIP39_ENGLISH.join('\n')}\n`);
    expect(bytesToHex(sha256(file))).toBe(
      '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda',
    );
  });
});
