import { useLayoutEffect, useRef, useState } from 'react';
import type { TransactionFetchScope } from '../../Core/ChainData/transactionScheduler';
import { mapLimit } from '../../Core/ChainData/api';
import { outputScriptAddress } from '../../Core/Bitcoin';
import {
  scanAddressNeighborhoods,
  type AddressNeighborhoods,
} from '../../Core/Workspace/ConnectionScan/addressNeighborhoods';
import type { ChainDataAcquisition } from '../../Core/Workspace/Session/chainDataAcquisition';
import type { Workspace } from '../../Core/Workspace/workspace';
import { statementAddressListData } from './Workbenches/Graph/statementAddressListData';
import type { StatementPath } from '../../Core/Workspace/Trades/statementPaths';

/** English status copy, translated where it is shown. */
export interface ScanMessage {
  text: string;
  values?: Readonly<Record<string, string | number>>;
}
const say = (text: string, values?: ScanMessage['values']): ScanMessage => ({ text, values });

interface ScanState {
  scope?: TransactionFetchScope;
  message?: ScanMessage;
  busy?: boolean;
  report?: AddressNeighborhoods;
  failed?: string[];
}

export function useGlobalAddressScan(
  workspace: Workspace | undefined,
  scope: TransactionFetchScope | undefined,
  ready: boolean,
  acquisition: ChainDataAcquisition,
  paths?: StatementPath[],
) {
  const [saved, set] = useState<ScanState>({});
  if (saved.scope && saved.scope !== scope) set({});
  const state = saved.scope === scope ? saved : {};
  const [previousReady, setPreviousReady] = useState(ready);
  if (previousReady !== ready) {
    setPreviousReady(ready);
    if (state.busy) set({ ...state, busy: false, message: say('Search interrupted.') });
  }
  const job = useRef<AbortController>(undefined);
  useLayoutEffect(
    () => () => {
      job.current?.abort();
      job.current = undefined;
    },
    [scope, ready],
  );
  async function run(kind: 'balances' | 'connections', hops: number) {
    if (!ready || !workspace || !scope || scope.closed || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    const signal = AbortSignal.any([controller.signal, scope.signal]);
    const publish = (patch: Partial<ScanState>) => {
      if (!signal.aborted)
        set((prev) => ({ ...(prev.scope === scope ? prev : {}), scope, ...patch }));
    };
    publish({ busy: true, message: say('Finding known addresses…') });
    const perform = async () => {
      const addresses = new Set(
        statementAddressListData(workspace, paths).addresses.map((a) => a.address),
      );
      if (kind === 'balances')
        for (const tx of state.report?.transactions.values() ?? []) {
          for (const out of [
            ...tx.vout,
            ...tx.vin.flatMap((i) => (i.prevout ? [{ ...i.prevout, n: i.vout ?? 0 }] : [])),
          ]) {
            const address = outputScriptAddress(out, workspace.network);
            if (address) addresses.add(address);
          }
        }
      if (!addresses.size) {
        publish({ message: say('No known addresses to check.') });
        return;
      }
      if (kind === 'connections') {
        const report = await scanAddressNeighborhoods(
          [...addresses],
          hops,
          acquisition.read,
          signal,
          (text, values) => publish({ message: say(text, values) }),
        );
        publish({ report, message: undefined });
      } else {
        const failed: string[] = [];
        const items = [...addresses];
        for (let i = 0; i < items.length; i += 12) {
          const balances: NonNullable<Workspace['chainData']['addressBalances']> = {};
          await mapLimit(items.slice(i, i + 12), 3, async (address) => {
            signal.throwIfAborted();
            try {
              balances[address] = await acquisition.read.addressBalance(address, signal);
            } catch {
              signal.throwIfAborted();
              failed.push(address);
            }
          });
          signal.throwIfAborted();
          if (
            Object.keys(balances).length &&
            !acquisition.observe.addresses(
              { addressBalances: balances },
              (w) => w.id === workspace.id,
            )
          ) {
            publish({
              message: say('The balance check stopped before all observations could be saved.'),
            });
            return;
          }
          publish({
            failed: [...failed],
            message: say('Balances checked: {done} / {total}', {
              done: Math.min(i + 12, items.length),
              total: items.length,
            }),
          });
        }
        publish({
          failed,
          message: say(
            items.length === 1
              ? 'Updated {updated} of {total} address balance.'
              : 'Updated {updated} of {total} address balances.',
            { updated: items.length - failed.length, total: items.length },
          ),
        });
      }
    };
    await perform().catch(() => {
      if (!signal.aborted)
        publish({ message: say('The search stopped before it finished. You can retry.') });
    });
    if (job.current === controller) {
      job.current = undefined;
      publish({ busy: false });
    }
  }
  return {
    ...state,
    busy: ready && !!state.busy,
    ready,
    run,
    cancel() {
      job.current?.abort();
      job.current = undefined;
      set((prev) => ({ ...prev, busy: false, message: say('Search cancelled.') }));
    },
  };
}
