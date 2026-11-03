import { describe, expect, it } from 'vitest';
import { setFlowPanelTransaction } from './panelState';

describe('workspace panel state', () => {
  it('changes the displayed transaction without changing flow height', () => {
    const transactionId = 'b'.repeat(64);

    expect(
      setFlowPanelTransaction(
        { height: 'collapsed', transactionId: 'a'.repeat(64), expandedInputs: true },
        transactionId,
      ),
    ).toEqual({ height: 'collapsed', transactionId, expandedInputs: true });
    expect(setFlowPanelTransaction({ height: 'full' }, transactionId)).toEqual({
      height: 'full',
      transactionId,
    });
  });
});
