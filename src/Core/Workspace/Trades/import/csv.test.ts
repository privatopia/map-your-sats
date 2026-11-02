import { describe, expect, it } from 'vitest';
import { detectDelimiter, hasHeaders, parseCsv, readCsvTable } from './csv';

describe('parseCsv', () => {
  it('reads quoted separators, doubled quotes and line breaks inside quotes', () => {
    const records = parseCsv('a,"b,c","say ""hi"""\r\n1,"two\nlines",3\n');
    expect(records).toEqual([
      { line: 1, cells: ['a', 'b,c', 'say "hi"'] },
      { line: 2, cells: ['1', 'two\nlines', '3'] },
    ]);
  });

  it('drops a byte order mark and blank lines and keeps empty trailing cells', () => {
    expect(parseCsv('﻿a,b,\n\n1,,\n')).toEqual([
      { line: 1, cells: ['a', 'b', ''] },
      { line: 3, cells: ['1', '', ''] },
    ]);
  });

  it('reads semicolon files', () => {
    expect(detectDelimiter('Datum;Betrag;Typ\n01.02.2024;1,5;Kauf')).toBe(';');
    expect(parseCsv('a;"b;c"', ';')[0].cells).toEqual(['a', 'b;c']);
  });
});

describe('readCsvTable', () => {
  it('finds a header below account details and addresses cells by header name', () => {
    const table = readCsvTable('"Account: x"\n"Venue"\nID, Amount ,Note\n7,1.5,hello\n', [
      'id',
      'amount',
    ]);
    expect(table?.headers).toEqual(['id', 'amount', 'note']);
    expect(table?.rows[0].line).toBe(4);
    expect(table?.rows[0].get('missing', 'AMOUNT')).toBe('1.5');
    expect(table?.rows[0].get('')).toBe('');
  });

  it('detects headers from the start of the file only', () => {
    expect(hasHeaders('x,y\n1,2', ['Y'])).toBe(true);
    expect(hasHeaders('x,y\n1,2', ['z'])).toBe(false);
  });
});
