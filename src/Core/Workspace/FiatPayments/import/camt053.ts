// ISO 20022 camt.053 bank statement. Version 001.08 is the German standard since November 2025
// (DK "DFÜ-Abkommen Anlage 3"); version 001.02 is what older archives hold. Elements are read by
// local name, so both namespaces and any prefix work. Other 001.xx versions share the entry
// layout and are read with a notice.
//
// Per entry (`Stmt/Ntry`): the amount is always positive and `CdtDbtInd` gives the direction;
// only booked entries (`Sts` BOOK) are offered. A batch booking with several `TxDtls` that each
// carry an amount becomes one row per transaction.
//
// Never read: the statement's account (`Acct`, IBAN, owner, servicer BIC), balances (`Bal`) and
// counterparty accounts. The counterparty name and remittance text are offered as a note
// suggestion only.

import { fiatCurrency, parseCents } from '../../Trades/import/amounts';
import { parseTimestamp } from '../../Trades/import/dates';
import { BankRowCollector, type BankImportResult } from './bankRows';
import { at, child, childrenNamed, parseXml, textAt, type XmlElement } from './xml';

const CAMT053 = /camt\.053\.001\.(\d{2})/;
const CHECKED_VERSIONS = new Set(['02', '08']);

/** True when the text looks like a camt.053 document (namespace in the first kilobytes). */
export function isCamt053(text: string): boolean {
  const head = text.slice(0, 4096);
  return /<\s*([\w.-]+:)?Document\b/.test(head) && CAMT053.test(head);
}

/** The camt.053 version of the document's namespace, such as `08`. */
function versionOf(root: XmlElement): string | undefined {
  for (const value of Object.values(root.attributes)) {
    const match = CAMT053.exec(value);
    if (match) return match[1];
  }
  return undefined;
}

/** The status code of an entry: `Sts/Cd` in 001.08, the plain `Sts` text in 001.02. */
const statusOf = (entry: XmlElement) =>
  (textAt(entry, 'Sts', 'Cd') || textAt(entry, 'Sts')).toUpperCase();

/** Booking date (or time), falling back to the value date. */
function dateOf(entry: XmlElement, timeZone?: string): string | undefined {
  for (const name of ['BookgDt', 'ValDt']) {
    const value = textAt(entry, name, 'DtTm') || textAt(entry, name, 'Dt');
    if (value) return parseTimestamp(value, { timeZone });
  }
  return undefined;
}

/** The other party's name: the creditor of a debit, the debtor of a credit. Version 001.08 wraps
 * the party in `Pty`; 001.02 names it directly. */
function counterpartyName(details: XmlElement | undefined, debit: boolean): string {
  const party = at(details, 'RltdPties', debit ? 'Cdtr' : 'Dbtr');
  return textAt(party, 'Pty', 'Nm') || textAt(party, 'Nm');
}

function remittance(details: XmlElement | undefined): string {
  return childrenNamed(details, 'RmtInf')
    .flatMap((info) => childrenNamed(info, 'Ustrd'))
    .map((line) => line.text)
    .filter(Boolean)
    .join(' ');
}

const amountElementOf = (details: XmlElement) =>
  child(details, 'Amt') ?? at(details, 'AmtDtls', 'TxAmt', 'Amt');

const usableRef = (value: string) => (value && value.toUpperCase() !== 'NOTPROVIDED' ? value : '');

export interface Camt053Options {
  /** IANA zone of times written without one; UTC when absent. Dates stay calendar dates. */
  timeZone?: string;
}

export function parseCamt053(text: string, options: Camt053Options = {}): BankImportResult {
  const out = new BankRowCollector();
  const root = parseXml(text);
  const version = versionOf(root);
  const statement = child(root, 'BkToCstmrStmt');
  if (root.name !== 'Document' || !version || !statement)
    throw new Error('Not a camt.053 bank statement.');
  if (!CHECKED_VERSIONS.has(version))
    out.notices.push(`camt.053.001.${version} is read like 001.08 but was not checked.`);
  let line = 0;
  for (const stmt of childrenNamed(statement, 'Stmt'))
    for (const entry of childrenNamed(stmt, 'Ntry')) {
      const entryLine = ++line;
      out.row(entryLine, () => {
        const status = statusOf(entry);
        if (status && status !== 'BOOK') return out.skip(entryLine, `Not booked (${status})`);
        const date = dateOf(entry, options.timeZone);
        if (!date) return out.skip(entryLine, 'No booking date');
        const entryDebit = textAt(entry, 'CdtDbtInd').toUpperCase();
        if (entryDebit !== 'DBIT' && entryDebit !== 'CRDT')
          return out.skip(entryLine, 'No credit or debit indicator');
        const reversal = textAt(entry, 'RvslInd').toLowerCase() === 'true';
        const entryRef = usableRef(textAt(entry, 'AcctSvcrRef'));
        const fallbackText = textAt(entry, 'AddtlNtryInf');
        const details = childrenNamed(entry, 'NtryDtls').flatMap((block) =>
          childrenNamed(block, 'TxDtls'),
        );
        const batch = details.length > 1 && details.every((tx) => amountElementOf(tx));
        const parts = batch ? details : [details[0]];
        parts.forEach((tx, position) => {
          const rowLine = position === 0 ? entryLine : ++line;
          out.row(rowLine, () => {
            const amountElement = batch ? amountElementOf(tx!) : child(entry, 'Amt');
            const code = amountElement?.attributes.Ccy ?? '';
            const currency = fiatCurrency(code);
            if (!currency) return out.skip(rowLine, `Currency "${code}" is not supported`);
            const cents = parseCents(amountElement?.text ?? '', '.');
            if (cents === undefined) return out.skip(rowLine, 'Amount not recognised');
            if (cents <= 0) return out.skip(rowLine, 'Zero amount');
            const indicator = (batch && textAt(tx, 'CdtDbtInd').toUpperCase()) || entryDebit;
            const debit = indicator === 'DBIT';
            const ref =
              (entryRef && (batch ? `${entryRef}/${position + 1}` : entryRef)) ||
              usableRef(textAt(tx, 'Refs', 'AcctSvcrRef')) ||
              usableRef(textAt(tx, 'Refs', 'EndToEndId'));
            const description = [
              counterpartyName(tx, debit),
              remittance(tx) || textAt(tx, 'AddtlTxInf') || fallbackText,
            ]
              .filter(Boolean)
              .join(' · ');
            out.add({
              line: rowLine,
              date,
              amount: cents / 100,
              currency,
              direction: debit ? 'paid' : 'received',
              externalRef: ref || undefined,
              description,
              warnings: reversal ? ['Reversal of an earlier booking'] : [],
            });
          });
        });
      });
    }
  return out.result('camt053', `camt.053.001.${version}`);
}
