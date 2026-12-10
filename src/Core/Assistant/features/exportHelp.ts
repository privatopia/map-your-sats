import {
  DALI_IN_COLUMNS,
  DALI_INTRA_COLUMNS,
  DALI_OUT_COLUMNS,
  KASSIBER_COLUMNS,
  LEDGER_CSV_COLUMNS,
} from '../../Workspace/Trades/tradeExports';
import type { AssistantContextPacket, AssistantExportFormat } from '../contextPacket';
import type { ExportHelpSuggestion } from '../suggestions';
import { isSafeModelText } from './answer';
import type { AssistantFeaturePrompt } from './prompt';

/**
 * Export help: which export fits the user's purpose and what its file will contain, from the
 * app's own description of its formats. No workspace data is involved.
 */

const columns = (names: readonly string[]) => `Columns: ${names.join(', ')}.`;

/** Column lists split so each item stays within the packet's bound for one content line. */
function columnItems(names: readonly string[], max = 280): string[] {
  const items: string[] = [];
  let current: string[] = [];
  for (const name of names) {
    if (current.length && columns([...current, name]).length > max) {
      items.push(columns(current));
      current = [];
    }
    current.push(name);
  }
  if (current.length) items.push(columns(current));
  return items;
}

/** The app's export formats as the assistant is told about them. */
export const ASSISTANT_EXPORT_FORMATS: readonly AssistantExportFormat[] = [
  {
    id: 'ledger-csv',
    name: 'Buys and sells CSV',
    description:
      'Every column of the trades ledger as a plain CSV file, for a spreadsheet or a tax tool that reads generic CSV.',
    contents: [
      'One row per trade, transfer and fee in the current list, oldest first.',
      ...columnItems(LEDGER_CSV_COLUMNS),
      'Payment accounts by name only, never their IBAN digits.',
      'The file is not encrypted.',
    ],
  },
  {
    id: 'kassiber',
    name: 'Kassiber import CSV',
    description:
      "A CSV file for Kassiber's generic transaction import, booked per wallet or account.",
    contents: [
      'One row per dated trade with a bitcoin amount; fiat deposits and withdrawals are left out.',
      ...columnItems(KASSIBER_COLUMNS),
      'Amounts and fees in BTC; a fee charged only in fiat is named in the description, not in fiat_value.',
      'Exchange rate and fiat value only for EUR trades.',
      'The file is not encrypted.',
    ],
  },
  {
    id: 'dali-rp2',
    name: 'dali-rp2 manual CSV',
    description:
      'Three CSV files for the manual CSV plugin of dali-rp2, which prepares input for the RP2 tax calculator.',
    contents: [
      `In file (purchases). ${columns(DALI_IN_COLUMNS)}`,
      `Out file (sales and fees). ${columns(DALI_OUT_COLUMNS)}`,
      `Intra file (moves between a venue account and own wallets). ${columns(DALI_INTRA_COLUMNS)}`,
      "Prices the app does not know are written as dali-rp2's unknown marker.",
      'The files are not encrypted.',
    ],
  },
  {
    id: 'bip329-trade-rates',
    name: 'BIP-329 trade rates',
    description:
      'BIP-329 label records that carry the exchange rate and fair market value of purchases and sales linked to an on-chain transaction.',
    contents: [
      'One record per linked transaction with a rate, and fair market values of the outputs a purchase received.',
      'Only EUR values with a known price; the market price is used when known.',
      'The file is not encrypted and names transaction IDs and outputs.',
    ],
  },
  {
    id: 'bip329-labels',
    name: 'BIP-329 labels',
    description:
      'Labels of transactions, addresses and outputs in the BIP-329 format, for another wallet. Profiles: Generic BIP329, Sparrow, BTCPay Server (labels become tags), BlueWallet (transaction memos only), Bitcoin Keeper.',
    contents: [
      'One record per labelled transaction, address or output in the chosen scope.',
      'Optional: labels of wallet keys, which put the extended public keys in the file.',
      'The file is not encrypted and names transaction IDs and addresses.',
    ],
  },
  {
    id: 'inherited-labels',
    name: 'Inherited provenance labels',
    description:
      'The provenance the app derived for each wallet output (such as KYC or noKYC and the source), as BIP-329 output labels for coin control in another wallet.',
    contents: [
      'One output record per wallet output, current coins first, up to 10,000 records.',
      'Workspace labels are not changed.',
      'The file is not encrypted and names transaction IDs and outputs.',
    ],
  },
  {
    id: 'german-fifo',
    name: 'German FIFO tax report',
    description:
      'The German private sale gains (section 23 EStG) of one tax year or all years, computed first in, first out, as CSV.',
    contents: [
      'One line per slice of a sale matched to a purchase, with dates, sats, holding period, proceeds, cost and gain in EUR.',
      'Bookings left out, a summary per year and a block describing the method.',
      'A review column naming assumptions such as cost 0 or a market price used; a report with open questions is marked incomplete or provisional.',
      'The file is not encrypted.',
    ],
  },
  {
    id: 'fifo-steps',
    name: 'FIFO steps CSV',
    description:
      'The FIFO calculation step by step, to check how each sale and fee used the purchased lots.',
    contents: [
      'One line per acquisition, per lot a sale used and per lot a network fee used, with the pool after each step.',
      'The file is not encrypted.',
    ],
  },
  {
    id: 'workspace',
    name: 'Encrypted workspace file',
    description:
      'The whole workspace as one encrypted file, to keep a backup or open it on another device.',
    contents: [
      'Wallets, labels, counterparties, trades and settings, encrypted with the workspace password.',
      'Opening it needs the password; without the password it cannot be read.',
    ],
  },
];

const EXAMPLE: ExportHelpSuggestion = {
  format: 'kassiber',
  reasoning:
    'Kassiber reads this file directly with its generic transaction import; fiat deposits and withdrawals are not in it.',
  contents: [],
};

export function exportHelpPrompt(
  packet: AssistantContextPacket<'export-help'>,
): AssistantFeaturePrompt {
  return {
    task: "You explain which of the app's exports fits what the user wants to do, and what the file will contain. You know the formats only from context.formats.",
    rules: [
      `"format" is the "id" of one entry in context.formats: ${packet.context.formats.map((format) => format.id).join(', ')}.`,
      '"reasoning" says why the format fits the purpose and names limits that matter for it, such as data the file leaves out or that it is not encrypted. Leave "contents" empty: the app shows what the file contains from its own description.',
      'If no format fits, say so in an empty answer rather than recommending one.',
      'Order the items from best fit to weakest; each recommends a different format.',
    ],
    example: EXAMPLE,
    request: packet.question
      ? 'Which export fits the question in the data?'
      : 'Which export fits which purpose?',
  };
}

const CATALOGUE = new Map(ASSISTANT_EXPORT_FORMATS.map((format) => [format.id, format]));

/**
 * Keeps recommendations of a format that was sent and that the app describes, one per format,
 * whose reasoning is safe text. Only the format and the reasoning come from the model: what the
 * file contains is a claim about privacy, so `contents` is taken from the app's own catalogue
 * (`ASSISTANT_EXPORT_FORMATS`) and the model's `contents` and `caveats` are dropped.
 */
export function checkExportHelpSuggestions(
  suggestions: readonly ExportHelpSuggestion[],
  packet: AssistantContextPacket<'export-help'>,
): ExportHelpSuggestion[] {
  const formats = new Set(packet.context.formats.map((format) => format.id));
  const seen = new Set<string>();
  const kept: ExportHelpSuggestion[] = [];
  for (const { format, reasoning } of suggestions) {
    const entry = CATALOGUE.get(format);
    if (!entry || !formats.has(format) || seen.has(format)) continue;
    seen.add(format);
    if (!isSafeModelText(reasoning, { allowPassword: true })) continue;
    kept.push({ format, reasoning, contents: [...entry.contents] });
  }
  return kept;
}
