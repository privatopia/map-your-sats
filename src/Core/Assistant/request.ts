import { z } from 'zod';
import { ASSISTANT_TXID_TEXT_PATTERN, type AssistantPlaceholderMap } from './contextPacket';
import type {
  AssistantAttestationStep,
  AssistantDataCategory,
  AssistantFeature,
  AssistantNotice,
  AssistantTier,
} from './vocabulary';

export const ASSISTANT_MESSAGE_ROLES = ['system', 'user', 'assistant', 'tool'] as const;
export type AssistantMessageRole = (typeof ASSISTANT_MESSAGE_ROLES)[number];

/** A tool call the model made, as Chat Completions carries it on an `assistant` message. */
export interface AssistantMessageToolCall {
  id: string;
  type: 'function';
  /** `arguments` is the model's JSON text, sent back unchanged in later rounds. */
  function: { name: string; arguments: string };
}

/**
 * One message in OpenAI Chat Completions format. Model output is untrusted plain text.
 * - `assistant` may carry `tool_calls` (its `content` is then often empty).
 * - `tool` carries one tool result as `content` and the `tool_call_id` it answers.
 *
 * Tool results and tool-call arguments leave the app like any other content: the redactor and
 * `assistantMessagesSchema` cover every string `assistantMessageTexts` yields, so a remote
 * tier gets placeholders there as everywhere else. `assistantMessagesSchema` enforces which
 * fields belong to which role.
 */
export interface AssistantMessage {
  role: AssistantMessageRole;
  content: string;
  tool_calls?: readonly AssistantMessageToolCall[];
  tool_call_id?: string;
}

/** Tool calls one `assistant` message may carry. */
export const MAX_MESSAGE_TOOL_CALLS = 16;

/** Every string of a message that leaves the app: content, tool call ids, names and arguments. */
export function assistantMessageTexts(message: AssistantMessage): string[] {
  const texts = [message.content];
  if (message.tool_call_id !== undefined) texts.push(message.tool_call_id);
  for (const call of message.tool_calls ?? [])
    texts.push(call.id, call.function.name, call.function.arguments);
  return texts;
}

const callId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\x21-\x7e]+$/);

const toolCallSchema = z.strictObject({
  id: callId,
  type: z.literal('function'),
  function: z.strictObject({
    name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    arguments: z.string().max(65_536),
  }),
});

const messageSchema = z.strictObject({
  role: z.enum(ASSISTANT_MESSAGE_ROLES),
  content: z.string(),
  tool_calls: z.array(toolCallSchema).min(1).max(MAX_MESSAGE_TOOL_CALLS).optional(),
  tool_call_id: callId.optional(),
});

/**
 * Checks a message list before it is previewed and sent. Roles and their fields: only
 * `assistant` carries `tool_calls`, only `tool` carries (and must carry) `tool_call_id`, and
 * that id answers a call of an earlier `assistant` message, once. On `tee` and `cloud` no
 * string of any message, tool results and tool-call arguments included, may hold a 64-hex-digit
 * run (the packet floor's txid rule); real identifiers there must have become placeholders.
 */
export function assistantMessagesSchema(tier: AssistantTier): z.ZodType<AssistantMessage[]> {
  return z.array(messageSchema).superRefine((messages, issues) => {
    const open = new Set<string>();
    const answered = new Set<string>();
    messages.forEach((message, index) => {
      const fail = (text: string) =>
        issues.addIssue({ code: 'custom', path: [index], message: text });
      if (message.tool_calls && message.role !== 'assistant')
        fail('Only an assistant message carries tool calls.');
      if (message.role === 'tool') {
        const id = message.tool_call_id;
        if (id === undefined) fail('A tool message names the call it answers.');
        else if (!open.has(id) || answered.has(id))
          fail('A tool message answers an earlier, unanswered tool call.');
        else answered.add(id);
      } else if (message.tool_call_id !== undefined)
        fail('Only a tool message carries a tool call id.');
      for (const call of message.tool_calls ?? []) {
        if (open.has(call.id)) fail('Tool call ids are unique.');
        open.add(call.id);
      }
      if (
        tier !== 'local' &&
        assistantMessageTexts(message).some((text) => ASSISTANT_TXID_TEXT_PATTERN.test(text))
      )
        fail(`A ${tier} request cannot carry a transaction ID.`);
    });
  }) as z.ZodType<AssistantMessage[]>;
}

/**
 * A request ready for the preview: exactly what will leave, and nothing else is added later
 * except the model ID, the fixed options (`stream: true`, `store: false`) and the credential
 * header. The preview shows `messages`; the consent covers them; the provider client sends
 * them unchanged; the audit log records them.
 */
export interface AssistantPreparedRequest<F extends AssistantFeature = AssistantFeature> {
  providerId: string;
  feature: F;
  tier: AssistantTier;
  model: string;
  messages: readonly AssistantMessage[];
  /** From `assistantPacketCategories`. */
  categories: readonly AssistantDataCategory[];
  notices: readonly AssistantNotice[];
  /** Stays on this device; maps placeholders in the answer back to real items. */
  placeholders: AssistantPlaceholderMap;
}

/** What the provider client reports back after a request. */
export interface AssistantResponse {
  /** Full answer text, untrusted. */
  text: string;
  /** UTF-8 size of the request body that was sent. */
  bytesSent: number;
  attestation: AssistantAttestationStep;
}
