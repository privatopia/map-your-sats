import type { Network } from '../../../../../Core/Bitcoin/network';
import type { Workspace } from '../../../../../Core/Workspace/workspace';
import type {
  LightningImporter,
  LightningImportProblem,
  LightningParseResult,
} from '../../../../../Core/Workspace/Lightning/import/importer';
import { findDuplicateEntries } from '../../../../../Core/Workspace/Lightning/import/registry';
import { lightningSteps } from '../../../../../Core/Workspace/Lightning/ledger';
import type { LightningEntry } from '../../../../../Core/Workspace/Lightning/lightningRecords';
import { transactionBlockTime } from '../../../../Controls/Display/transactionTime';

/** What importing a file into one account's ledger would do. */
export interface LightningImportPreview {
  result: LightningParseResult;
  /** Entries the ledger does not have yet, in file order. */
  fresh: LightningEntry[];
  /** Entries the ledger already has: the same entry, or the same payment in another export. */
  duplicates: number;
  /** Rows that could not be read, with the file row each comes from. */
  problems: LightningImportProblem[];
  /** Rows with no place in a ledger, such as failed payments and open invoices. */
  skipped: LightningImportProblem[];
  /** Channel transactions whose block time is needed to date an entry and is not known. */
  undated: string[];
  /** Balance change of the fresh entries in sats, fees included, and their fees. */
  netSats: number;
  feeSats: number;
  /** First and last time of the fresh entries, in milliseconds. */
  from?: number;
  until?: number;
}

/** Block time of a loaded, confirmed transaction as an ISO timestamp. */
export function loadedBlockTime(
  workspace: Pick<Workspace, 'chainData'>,
  txid: string,
): string | undefined {
  return transactionBlockTime(workspace.chainData.transactions[txid])?.iso;
}

/** Stands in for an unknown block time while finding every transaction a file needs dated. */
const PLACEHOLDER_TIME = '2009-01-03T18:15:05Z';

/**
 * Reads a file with an importer and compares it with the account's ledger. `blockTime` gives
 * the block time of an on-chain transaction, from loaded chain data or a lookup; every channel
 * transaction it cannot date is listed in `undated`, so all of them can be looked up at once.
 */
export function previewLightningImport(
  text: string,
  importer: LightningImporter,
  existing: readonly LightningEntry[],
  options: {
    network: Network;
    blockTime: (txid: string) => string | undefined;
    /** Time zone of the device that wrote the file, for times without an offset. */
    timeZone?: string;
  },
): LightningImportPreview {
  let missing = false;
  const result = importer.parse(text, {
    network: options.network,
    timeZone: options.timeZone,
    transactionTime: (txid) => {
      const time = options.blockTime(txid);
      missing ||= !time;
      return time;
    },
  });
  const undated = new Set<string>();
  // A row stops at its first undated transaction. Another pass with a stand-in time finds the
  // rest too (a closed channel names its funding and its closing), so one lookup covers all.
  if (missing)
    importer.parse(text, {
      network: options.network,
      timeZone: options.timeZone,
      transactionTime: (txid) => {
        const time = options.blockTime(txid);
        if (!time) undated.add(txid);
        return time ?? PLACEHOLDER_TIME;
      },
    });
  const duplicate = findDuplicateEntries(result.entries, existing);
  const fresh = result.entries.filter((_, index) => !duplicate[index]);
  const steps = lightningSteps(fresh);
  return {
    result,
    fresh,
    duplicates: duplicate.filter(Boolean).length,
    problems: result.problems.filter((problem) => !problem.ignored),
    skipped: result.problems.filter((problem) => problem.ignored),
    undated: [...undated],
    netSats: steps.reduce((sum, step) => sum + step.sats, 0),
    feeSats: steps.reduce((sum, step) => sum + step.feeSats, 0),
    ...(steps.length ? { from: steps[0].time, until: steps.at(-1)!.time } : {}),
  };
}
