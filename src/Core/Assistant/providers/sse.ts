import { AssistantProviderError } from './errors';

/** Longest single line accepted in an event stream, in UTF-16 code units. */
export const MAX_SSE_LINE_LENGTH = 1_000_000;

export interface SseDataReader {
  /** Adds decoded text and returns the `data` of every event it completed. */
  push(text: string): string[];
  /** Ends the stream and returns the `data` of a last event without its closing blank line. */
  end(): string[];
}

/**
 * Incremental reader for `text/event-stream` (the WHATWG event-stream format). It keeps only
 * `data` fields: comments, `event`, `id` and `retry` lines are ignored. Lines may end in LF, CR
 * or CRLF, also when a CRLF is split between two chunks.
 */
export function createSseDataReader(): SseDataReader {
  let buffer = '';
  let data: string[] = [];

  function line(text: string, events: string[]) {
    if (text === '') {
      if (data.length > 0) events.push(data.join('\n'));
      data = [];
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon === -1 ? text : text.slice(0, colon);
    if (field !== 'data') return;
    let value = colon === -1 ? '' : text.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    data.push(value);
  }

  return {
    push(text) {
      buffer += text;
      const events: string[] = [];
      let start = 0;
      for (let index = 0; index < buffer.length; index += 1) {
        const char = buffer[index];
        if (char !== '\n' && char !== '\r') continue;
        // A CR at the end may be the first half of a CRLF; wait for the next chunk.
        if (char === '\r' && index === buffer.length - 1) break;
        line(buffer.slice(start, index), events);
        if (char === '\r' && buffer[index + 1] === '\n') index += 1;
        start = index + 1;
      }
      buffer = buffer.slice(start);
      if (buffer.length > MAX_SSE_LINE_LENGTH) throw new AssistantProviderError('invalid-response');
      return events;
    },
    end() {
      const events: string[] = [];
      const rest = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
      buffer = '';
      if (rest !== '') line(rest, events);
      line('', events);
      return events;
    },
  };
}
