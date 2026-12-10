import type { AssistantPlaceholderMap } from './contextPacket';
import type {
  AssistantAttestationStep,
  AssistantDataCategory,
  AssistantFeature,
  AssistantNotice,
  AssistantTier,
} from './vocabulary';

/** One message in OpenAI Chat Completions format. Model output is untrusted plain text. */
export interface AssistantMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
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
