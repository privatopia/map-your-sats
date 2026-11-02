import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { indexedEnvelopeStorage, ENVELOPE_DATABASE } from '../Browser/indexedEnvelopeStorage';
import { STORAGE_KEY, WorkspaceStorage } from '../Browser/workspaceStorage';
import { encryptWorkspace } from '../Codec/encryptedEnvelope';
import { decryptAndValidateWorkspace } from '../Codec/workspaceCodec';
import { createWorkspace } from '../../createWorkspace';

// The product was renamed to Map Your Sats. These names identify data that browsers and export
// files already hold, so they must keep their original chaingraph values.
afterEach(() => vi.unstubAllGlobals());

describe('storage names kept for compatibility with existing workspaces', () => {
  it('keeps the saved index key and the IndexedDB database and store names', async () => {
    expect(STORAGE_KEY).toBe('chaingraph.encrypted-workspaces.v1');
    expect(ENVELOPE_DATABASE).toBe('chaingraph.encrypted-envelopes.v1');
    const opened: { name: string; version?: number }[] = [];
    const stores: string[] = [];
    const factory = {
      open(name: string, version?: number) {
        opened.push({ name, version });
        const request = {} as IDBOpenDBRequest;
        Object.defineProperty(request, 'result', {
          value: {
            objectStoreNames: { contains: () => false },
            createObjectStore: (store: string) => stores.push(store),
          },
        });
        queueMicrotask(() => {
          request.onupgradeneeded?.({} as IDBVersionChangeEvent);
          request.onerror?.({} as Event);
        });
        return request;
      },
    } as unknown as IDBFactory;
    await expect(indexedEnvelopeStorage(factory).read('reference')).rejects.toThrow();
    expect(opened).toEqual([{ name: 'chaingraph.encrypted-envelopes.v1', version: 1 }]);
    expect(stores).toEqual(['envelopes']);
  });

  it('serializes saves under the original web lock name', async () => {
    const locks: string[] = [];
    vi.stubGlobal('navigator', {
      locks: {
        request: (name: string, callback: () => Promise<unknown>) => {
          locks.push(name);
          return callback();
        },
      },
    });
    let raw: string | null = '[]';
    const storage = new WorkspaceStorage({
      storage: {
        getItem: () => raw,
        setItem: (_key, value) => {
          raw = value;
        },
      },
    });
    await storage.remove('missing-workspace');
    expect(locks).toEqual(['chaingraph.encrypted-workspaces.v1']);
  });

  it('keeps the encrypted envelope format identifier', async () => {
    const envelope = await encryptWorkspace(
      createWorkspace('Format fixture', 'testnet4'),
      'public storage fixture',
    );
    expect(envelope.format).toBe('chaingraph-workspace');
  });

  it('keeps the browser preference keys', () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(source('../../../../App/Help/useTour.ts')).toContain("'chaingraph.tour.seen'");
    expect(source('../../../../App/accentTheme.ts')).toContain("'chaingraph.accent-theme'");
  });
});

describe('workspace files exported before the rename', () => {
  it('still import from a .chaingraph file', async () => {
    const file = readFileSync(
      new URL('../../../../../tests/fixtures/pre-rename-export.chaingraph', import.meta.url),
      'utf8',
    );
    const workspace = await decryptAndValidateWorkspace(
      new Blob([file], { type: 'application/json' }),
      'public pre-rename fixture',
    );
    expect(workspace).toMatchObject({
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Pre-rename export',
      network: 'testnet4',
      description: 'Exported before the product was renamed.',
    });
  });

  it('are still offered by the open file picker', () => {
    const app = readFileSync(new URL('../../../../App/App.tsx', import.meta.url), 'utf8');
    expect(app).toMatch(/accept="[^"]*\.chaingraph[^"]*"/);
  });
});
