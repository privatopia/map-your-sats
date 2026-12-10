import { describe, expect, it } from 'vitest';
import { ASSISTANT_NEVER_SENT, isSecretKeyName, type AssistantRedactionFinding } from './redaction';

describe('assistant secret floor', () => {
  it('names on-chain identifiers removed on a remote tier as their own item', () => {
    expect(ASSISTANT_NEVER_SENT).toContain('onchain-identifier');
    const finding: AssistantRedactionFinding = {
      item: 'onchain-identifier',
      path: 'context.transaction.note',
    };
    expect(finding.item).toBe('onchain-identifier');
  });

  it('blanks fields named after secrets, whatever their spelling', () => {
    for (const name of [
      'descriptor',
      'masterBlindingKey',
      'blinding_key',
      'xpub',
      'accountXpub',
      'tprv',
      'seed',
      'mnemonic',
      'bip39Passphrase',
      'password',
      'apiKey',
      'api_key',
      'API-KEY',
      'Authorization',
      'accessToken',
      'backendUrl',
      'electrum.url',
      'fileName',
      'file-path',
      'workspace name',
    ])
      expect(isSecretKeyName(name)).toBe(true);
  });

  it('keeps every field name of the context packet and messages', () => {
    for (const name of [
      'version',
      'tier',
      'precision',
      'question',
      'context',
      'feature',
      'transaction',
      'related',
      'counterparties',
      'findings',
      'ref',
      'refs',
      'txid',
      'chain',
      'kind',
      'time',
      'confirmed',
      'feeRate',
      'label',
      'note',
      'tags',
      'inputs',
      'outputs',
      'omittedInputs',
      'omittedOutputs',
      'addressRef',
      'address',
      'amount',
      'asset',
      'scriptType',
      'owner',
      'counterpartyRef',
      'name',
      'rampKind',
      'provenanceClass',
      'platform',
      'count',
      'columns',
      'header',
      'samples',
      'kindValues',
      'rows',
      'mapped',
      'field',
      'formats',
      'id',
      'description',
      'contents',
      'role',
      'content',
    ])
      expect(isSecretKeyName(name)).toBe(false);
  });
});
