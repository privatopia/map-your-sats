import { describe, expect, it } from 'vitest';
import { AssistantProviderError } from './errors';
import { createSseDataReader, MAX_SSE_LINE_LENGTH } from './sse';

describe('event-stream reader', () => {
  it('returns the data of complete events for LF, CR and CRLF line ends', () => {
    const reader = createSseDataReader();
    expect(reader.push('data: one\n\ndata: two\r\rdata: three\r\n\r\n')).toEqual([
      'one',
      'two',
      'three',
    ]);
  });

  it('keeps a CRLF split between chunks as one line end', () => {
    const reader = createSseDataReader();
    expect(reader.push('data: one\r')).toEqual([]);
    expect(reader.push('\n\r')).toEqual([]);
    expect(reader.push('\ndata: two\r\n\r\n')).toEqual(['one', 'two']);
  });

  it('waits for the blank line before returning an event split across chunks', () => {
    const reader = createSseDataReader();
    expect(reader.push('da')).toEqual([]);
    expect(reader.push('ta: {"a":')).toEqual([]);
    expect(reader.push('1}\n')).toEqual([]);
    expect(reader.push('\n')).toEqual(['{"a":1}']);
  });

  it('ignores comments and other fields and joins multi-line data', () => {
    const reader = createSseDataReader();
    expect(
      reader.push(': keep-alive\nevent: message\nid: 4\nretry: 10\ndata:first\ndata: second\n\n'),
    ).toEqual(['first\nsecond']);
    expect(reader.push('event: ping\n\n')).toEqual([]);
  });

  it('returns a last event that lacks its closing blank line at the end', () => {
    const reader = createSseDataReader();
    expect(reader.push('data: [DONE]')).toEqual([]);
    expect(reader.end()).toEqual(['[DONE]']);
  });

  it('refuses a line longer than the limit', () => {
    const reader = createSseDataReader();
    expect(() => reader.push(`data: ${'x'.repeat(MAX_SSE_LINE_LENGTH)}`)).toThrow(
      AssistantProviderError,
    );
  });
});
