import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../createWorkspace';
import { linkInflowToOutflows } from './bridges';
import { removeRoundTrip, roundTripMarker, saveRoundTrip, setRoundTripOptions } from './roundTrips';

const id = (n: number) => n.toString(16).padStart(64, '0');
const out = (n: number) => `out:${id(n)}:0`;
const LINK = '40000000-0000-4000-8000-000000000001';
const OTHER = '40000000-0000-4000-8000-000000000002';
const ACCOUNT = '40000000-0000-4000-8000-000000000003';
const TAG = '40000000-0000-4000-8000-000000000004';

describe('round trips', () => {
  it('saves a round trip with Lightning sides and options', () => {
    const workspace = saveRoundTrip(createWorkspace('Round trip', 'mainnet'), {
      id: LINK,
      outflowEntries: [{ counterpartyId: ACCOUNT, entryId: 'pay' }],
      inflowTransactionIds: [id(2)],
      medium: 'monero',
      mediumName: ' XMR wallet ',
      tagId: TAG,
    });
    expect(workspace.annotations.bridges).toEqual([
      {
        id: LINK,
        kind: 'link',
        outflowOutputIds: [],
        inflowTransactionIds: [id(2)],
        provider: 'other',
        medium: 'monero',
        mediumName: 'XMR wallet',
        tagId: TAG,
        outflowEntries: [{ counterpartyId: ACCOUNT, entryId: 'pay' }],
      },
    ]);
    expect(roundTripMarker(workspace.annotations.bridges![0])).toBe('via XMR wallet');
    const fresh = setRoundTripOptions(workspace, LINK, { inherit: false, tagId: null });
    expect(fresh.annotations.bridges![0]).toMatchObject({ inherit: false });
    expect(fresh.annotations.bridges![0].tagId).toBeUndefined();
    const again = setRoundTripOptions(fresh, LINK, { inherit: true });
    expect(again.annotations.bridges![0].inherit).toBeUndefined();
    expect(removeRoundTrip(again, LINK).annotations.bridges).toBeUndefined();
  });

  it('takes chosen members out of other links and drops a link left empty', () => {
    let workspace = linkInflowToOutflows(createWorkspace('Round trip', 'mainnet'), {
      id: OTHER,
      inflowTransactionId: id(3),
      outflowOutputIds: [out(1)],
      provider: 'boltz',
    });
    workspace = saveRoundTrip(workspace, {
      id: LINK,
      outflowOutputIds: [out(1)],
      inflowTransactionIds: [id(4)],
      medium: 'ecash',
    });
    expect(workspace.annotations.bridges!.map((bridge) => bridge.id)).toEqual([LINK]);
    expect(() =>
      saveRoundTrip(workspace, { id: LINK, outflowOutputIds: [out(1)], inflowTransactionIds: [] }),
    ).toThrow('Choose at least one inflow.');
  });
});
