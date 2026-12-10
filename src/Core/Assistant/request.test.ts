import { describe, expect, it } from 'vitest';
import {
  MAX_MESSAGE_TOOL_CALLS,
  assistantMessageTexts,
  assistantMessagesSchema,
  type AssistantMessage,
} from './request';

const TXID = 'ab'.repeat(32);

const call = (id: string, args = '{"transaction":"T1"}') => ({
  id,
  type: 'function' as const,
  function: { name: 'transactions_context', arguments: args },
});

const loop = (result: string, args?: string): AssistantMessage[] => [
  { role: 'system', content: 'Use tools for facts.' },
  { role: 'user', content: 'Where did T1 come from?' },
  { role: 'assistant', content: '', tool_calls: [call('call_1', args)] },
  { role: 'tool', tool_call_id: 'call_1', content: result },
];

describe('assistant messages', () => {
  it('keeps plain single-turn messages valid on every tier', () => {
    const messages: AssistantMessage[] = [
      { role: 'system', content: 'Answer with JSON.' },
      { role: 'user', content: 'Which export fits?' },
    ];
    for (const tier of ['local', 'tee', 'cloud'] as const)
      expect(assistantMessagesSchema(tier).safeParse(messages).success).toBe(true);
  });

  it('accepts a tool round whose result answers an earlier call', () => {
    expect(assistantMessagesSchema('cloud').safeParse(loop('{"from":"C1"}')).success).toBe(true);
  });

  it('refuses tool fields on the wrong role and unmatched tool results', () => {
    const broken: AssistantMessage[][] = [
      [{ role: 'tool', content: '{}' }],
      [{ role: 'tool', tool_call_id: 'call_9', content: '{}' }],
      [...loop('{}'), { role: 'tool', tool_call_id: 'call_1', content: '{}' }],
      [{ role: 'user', content: 'x', tool_calls: [call('call_1')] }],
      [{ role: 'user', content: 'x', tool_call_id: 'call_1' }],
      [{ role: 'assistant', content: '', tool_calls: [call('call_1'), call('call_1')] }],
      [{ role: 'assistant', content: '', tool_calls: [] }],
      [
        {
          role: 'assistant',
          content: '',
          tool_calls: Array.from({ length: MAX_MESSAGE_TOOL_CALLS + 1 }, (_, i) =>
            call(`call_${i}`),
          ),
        },
      ],
    ];
    for (const messages of broken)
      expect(assistantMessagesSchema('local').safeParse(messages).success).toBe(false);
  });

  it('keeps transaction IDs out of tool results and arguments on remote tiers', () => {
    for (const messages of [loop(`{"txid":"${TXID}"}`), loop('{}', `{"txid":"${TXID}"}`)]) {
      expect(assistantMessagesSchema('local').safeParse(messages).success).toBe(true);
      expect(assistantMessagesSchema('tee').safeParse(messages).success).toBe(false);
      expect(assistantMessagesSchema('cloud').safeParse(messages).success).toBe(false);
    }
  });

  it('yields every outgoing string for the redactor', () => {
    const [, , assistant, tool] = loop('{"from":"C1"}');
    expect(assistantMessageTexts(assistant)).toEqual([
      '',
      'call_1',
      'transactions_context',
      '{"transaction":"T1"}',
    ]);
    expect(assistantMessageTexts(tool)).toEqual(['{"from":"C1"}', 'call_1']);
  });
});
