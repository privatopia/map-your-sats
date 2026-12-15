import { describe, expect, it } from 'vitest';
import { isCamt053, parseCamt053 } from './camt053';
import { decodeBankFile } from './decode';
import { fixtureBytes, NEVER_KEPT } from './fixtures.test-helpers';

const v08 = decodeBankFile(fixtureBytes('camt053-001-08.xml'));

/** A synthetic camt.053.001.02 statement: a batch of two transfers, a pending entry, a reversal
 * in USD and an entry in an unsupported currency. */
const v02 = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>SYNTH-V02</MsgId></GrpHdr>
    <Stmt>
      <Id>S-1</Id>
      <Acct><Id><IBAN>DE00000000000000000009</IBAN></Id><Ownr><Nm>Testkunde Muster</Nm></Ownr></Acct>
      <Bal><Amt Ccy="EUR">1734.56</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>
      <Ntry>
        <Amt Ccy="EUR">300.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
        <BookgDt><Dt>2020-05-04</Dt></BookgDt><ValDt><Dt>2020-05-04</Dt></ValDt>
        <AcctSvcrRef>B-1</AcctSvcrRef>
        <NtryDtls>
          <Btch><NbOfTxs>2</NbOfTxs></Btch>
          <TxDtls>
            <Amt Ccy="EUR">100.00</Amt><CdtDbtInd>DBIT</CdtDbtInd>
            <RltdPties><Cdtr><Nm>Seller One</Nm></Cdtr><CdtrAcct><Id><IBAN>DE00000000000000000011</IBAN></Id></CdtrAcct></RltdPties>
            <RmtInf><Ustrd>Trade A</Ustrd></RmtInf>
          </TxDtls>
          <TxDtls>
            <AmtDtls><TxAmt><Amt Ccy="EUR">200.00</Amt></TxAmt></AmtDtls><CdtDbtInd>DBIT</CdtDbtInd>
            <RltdPties><Cdtr><Nm>Seller Two</Nm></Cdtr></RltdPties>
            <RmtInf><Ustrd>Trade B</Ustrd><Ustrd>part 2</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">50.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>PDNG</Sts>
        <BookgDt><Dt>2020-05-05</Dt></BookgDt>
      </Ntry>
      <Ntry>
        <Amt Ccy="USD">75.25</Amt><CdtDbtInd>CRDT</CdtDbtInd><RvslInd>true</RvslInd><Sts>BOOK</Sts>
        <BookgDt><Dt>2020-05-06</Dt></BookgDt>
        <NtryDtls><TxDtls>
          <Refs><EndToEndId>E2E-9</EndToEndId></Refs>
          <RltdPties><Dbtr><Nm>Buyer &amp; Co</Nm></Dbtr><DbtrAcct><Id><IBAN>DE00000000000000000012</IBAN></Id></DbtrAcct></RltdPties>
        </TxDtls></NtryDtls>
        <AddtlNtryInf>Ruecklastschrift</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="PLN">10.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
        <BookgDt><Dt>2020-05-07</Dt></BookgDt>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

describe('camt.053', () => {
  it('reads version 001.08: positive amounts, direction from CdtDbtInd, booking date', () => {
    expect(isCamt053(v08)).toBe(true);
    const result = parseCamt053(v08);
    expect(result).toMatchObject({ source: 'camt053', format: 'camt.053.001.08', notices: [] });
    expect(result.rows).toEqual([
      {
        line: 1,
        date: '2026-03-03',
        amount: 500,
        currency: 'EUR',
        direction: 'paid',
        externalRef: 'SYNTH-REF-0001',
        description: 'Max Mustermann · Order 7f3a',
      },
      {
        line: 2,
        date: '2026-03-05T13:22:31.000Z',
        amount: 1200.5,
        currency: 'EUR',
        direction: 'received',
        externalRef: 'SYNTH-REF-0002',
        description: 'Erika Beispiel · Miete Anteil',
      },
    ]);
    expect(result.skipped).toEqual([]);
  });

  it('never carries the account, owner, servicer, balances or counterparty IBANs', () => {
    const json = JSON.stringify(parseCamt053(v08));
    for (const value of NEVER_KEPT) expect(json).not.toContain(value);
  });

  it('reads version 001.02: plain status, names without Pty, batches, reversals', () => {
    expect(isCamt053(v02)).toBe(true);
    const result = parseCamt053(v02);
    expect(result.format).toBe('camt.053.001.02');
    expect(result.notices).toEqual([]);
    expect(result.rows).toEqual([
      {
        line: 1,
        date: '2020-05-04',
        amount: 100,
        currency: 'EUR',
        direction: 'paid',
        externalRef: 'B-1/1',
        description: 'Seller One · Trade A',
      },
      {
        line: 2,
        date: '2020-05-04',
        amount: 200,
        currency: 'EUR',
        direction: 'paid',
        externalRef: 'B-1/2',
        description: 'Seller Two · Trade B part 2',
      },
      {
        line: 4,
        date: '2020-05-06',
        amount: 75.25,
        currency: 'USD',
        direction: 'received',
        externalRef: 'E2E-9',
        description: 'Buyer & Co · Ruecklastschrift',
        warnings: ['Reversal of an earlier booking'],
      },
    ]);
    expect(result.skipped).toEqual([
      { line: 3, reason: 'Not booked (PDNG)' },
      { line: 5, reason: 'Currency "PLN" is not supported' },
    ]);
    const json = JSON.stringify(result);
    for (const value of NEVER_KEPT) expect(json).not.toContain(value);
  });

  it('reads other 001 versions with a notice', () => {
    const v04 = v02.replace('camt.053.001.02', 'camt.053.001.04');
    const result = parseCamt053(v04);
    expect(result.format).toBe('camt.053.001.04');
    expect(result.notices).toEqual(['camt.053.001.04 is read like 001.08 but was not checked.']);
    expect(result.rows).toHaveLength(3);
  });

  it('accepts a namespace prefix', () => {
    const prefixed = v08
      .replace('<Document xmlns=', '<doc:Document xmlns:doc=')
      .replace('</Document>', '</doc:Document>');
    expect(parseCamt053(prefixed).rows).toHaveLength(2);
  });

  it('refuses a document type declaration and other documents', () => {
    const withEntity = v08.replace(
      '<Document',
      '<!DOCTYPE Document [<!ENTITY x SYSTEM "file:///etc/passwd">]><Document',
    );
    expect(() => parseCamt053(withEntity)).toThrow('document type declarations');
    const report = v08.replaceAll('camt.053.001.08', 'camt.052.001.08');
    expect(isCamt053(report)).toBe(false);
    expect(() => parseCamt053(report)).toThrow('Not a camt.053 bank statement.');
  });
});
