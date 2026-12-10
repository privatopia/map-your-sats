// End-to-end encryption of the request to an attested enclave, for the provider client. The
// client supplies the JSON fetch for the attestation, sends the sealed request unchanged plus
// the extra headers, and passes every parsed answer chunk to `answer.open`. The answer is
// encrypted too but not protected against the provider's front end; `protection` says so.
import type { AssistantE2eeScheme } from '../providerConfig';
import type { AssistantMessage } from '../request';
import {
  attestVeniceModel,
  type AssistantTeeAttestation,
  type AssistantTeeAttestInput,
} from './veniceAttestation';
import {
  sealVeniceRequest,
  VENICE_E2EE_PROTECTION,
  type AssistantTeeProtection,
  type AssistantTeeSealedRequest,
} from './veniceE2ee';

export {
  ASSISTANT_TEE_ERROR_CODES,
  AssistantTeeError,
  type AssistantTeeErrorCode,
} from './teeError';
export {
  checkVeniceAttestation,
  isCheckedTeeAttestation,
  type AssistantTeeAttestation,
  type AssistantTeeAttestInput,
  type AssistantTeeFetchJson,
} from './veniceAttestation';
export {
  VENICE_E2EE_HEADERS,
  VENICE_E2EE_PROTECTION,
  type AssistantTeeAnswer,
  type AssistantTeeProtection,
  type AssistantTeeSealedRequest,
} from './veniceE2ee';

/** What the provider client needs for one end-to-end encryption scheme. */
export interface AssistantE2eeAdapter {
  readonly scheme: AssistantE2eeScheme;
  /** What the scheme protects, known before any request; the same as each sealed request's. */
  readonly protection: AssistantTeeProtection;
  /** Fetches and checks a fresh attestation (step 1). Throws `AssistantTeeError` on refusal. */
  attest(input: AssistantTeeAttestInput): Promise<AssistantTeeAttestation>;
  /** Seals a single-turn request to the attested key. Throws `AssistantTeeError` on refusal. */
  seal(
    attestation: AssistantTeeAttestation,
    messages: readonly AssistantMessage[],
  ): Promise<AssistantTeeSealedRequest>;
}

const ADAPTERS: Record<AssistantE2eeScheme, AssistantE2eeAdapter> = {
  'venice-e2ee': Object.freeze({
    scheme: 'venice-e2ee',
    protection: VENICE_E2EE_PROTECTION,
    attest: attestVeniceModel,
    seal: sealVeniceRequest,
  }),
};

/** The adapter for a provider's `e2ee` setting. */
export function assistantE2eeAdapter(scheme: AssistantE2eeScheme): AssistantE2eeAdapter {
  return ADAPTERS[scheme];
}
