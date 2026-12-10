import {
  outputAddress,
  outputScriptType,
  sats,
  type OutputScriptType,
  type TxOutput,
  type TxOutputDetails,
} from '../../Bitcoin';
import type { Transaction } from '../../ChainData/transaction';
import type { LiquidTransaction } from '../../ChainData/liquidTransaction';
import { LIQUID_ASSETS } from '../../Liquid/assets';
import { liquidNetworkFor } from '../../Liquid/network';
import { counterpartyReference } from '../../Workspace/annotationReferences';
import {
  addressReference,
  canonicalAddress,
  outpointReference,
  transactionReference,
} from '../../Workspace/entityReferences';
import {
  classifyProvenanceTag,
  type ProvenanceResult,
} from '../../Workspace/Provenance/provenance';
import type { Workspace } from '../../Workspace/workspace';
import {
  MAX_PACKET_COUNTERPARTIES,
  type AssistantCounterpartyFacts,
  type AssistantIoFacts,
  type AssistantTransactionFacts,
} from '../contextPacket';
import type { AssistantPlaceholders } from './placeholders';
import { substituteIdentifiers } from './placeholders';
import {
  formatAssistantTime,
  roundAssistantAmount,
  type AssistantResolvedChoices,
} from './tierPolicy';

/** Inputs or outputs per side of the transaction a request is about. */
export const MAX_SUBJECT_IOS = 200;
/** Inputs or outputs per side of a neighbouring transaction. */
export const MAX_RELATED_IOS = 25;

const MAX_LABEL = 480;
const MAX_NOTE = 1_900;
const MAX_NAME = 190;
const MAX_TAGS = 50;

const SCRIPT_TYPES: Readonly<Record<OutputScriptType, string>> = {
  pubkeyhash: 'p2pkh',
  scripthash: 'p2sh',
  witness_v0_keyhash: 'p2wpkh',
  witness_v0_scripthash: 'p2wsh',
  witness_v1_taproot: 'p2tr',
  pubkey: 'p2pk',
  multisig: 'multisig',
  anchor: 'anchor',
};

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * Turns workspace data into transaction and counterparty facts for one packet, applying the
 * resolved choices: real txids and addresses only on the local tier, labels only when chosen,
 * amounts and times at the chosen precision. Counterparties a fact names are collected so the
 * packet can describe them.
 */
export class AssistantFactsBuilder {
  readonly #workspace: Workspace;
  readonly #provenance: ProvenanceResult;
  readonly #placeholders: AssistantPlaceholders;
  readonly #choices: AssistantResolvedChoices;
  readonly #counterparties = new Set<string>();
  #tagsByNode: Map<string, string[]> | undefined;
  #entityLinks: Map<string, string[]> | undefined;
  #liquidScripts: Map<string, string> | undefined;

  constructor(
    workspace: Workspace,
    provenance: ProvenanceResult,
    placeholders: AssistantPlaceholders,
    choices: AssistantResolvedChoices,
  ) {
    this.#workspace = workspace;
    this.#provenance = provenance;
    this.#placeholders = placeholders;
    this.#choices = choices;
  }

  /** Whether a txid is a transaction this workspace holds, on either chain. */
  isKnownTransaction = (txid: string): boolean =>
    !!this.#workspace.chainData.transactions[txid] ||
    !!this.#workspace.chainData.liquid?.transactions[txid];

  /** Free text the user wrote, with on-chain identifiers replaced on remote tiers. */
  text(value: string | undefined, max: number): string | undefined {
    const trimmed = value?.trim();
    if (!trimmed) return undefined;
    const text = this.#choices.localData
      ? trimmed
      : substituteIdentifiers(trimmed, this.#placeholders, this.isKnownTransaction);
    return clip(text, max);
  }

  #label(reference: string): string | undefined {
    if (!this.#choices.labels) return undefined;
    return this.text(this.#workspace.annotations.entities[reference]?.label, MAX_LABEL);
  }

  #tags(reference: string): string[] {
    if (!this.#tagsByNode) {
      this.#tagsByNode = new Map();
      for (const tag of this.#workspace.annotations.tags ?? [])
        for (const node of tag.nodeIds) {
          const list = this.#tagsByNode.get(node) ?? [];
          list.push(tag.name);
          this.#tagsByNode.set(node, list);
        }
    }
    return this.#tagsByNode.get(reference) ?? [];
  }

  /** Counterparties linked to an entity (an output or an address) by the user. */
  #linked(reference: string): string | undefined {
    if (!this.#entityLinks) {
      this.#entityLinks = new Map();
      for (const link of this.#workspace.counterparties?.links ?? [])
        if (link.kind === 'entity') {
          const list = this.#entityLinks.get(link.subjectId) ?? [];
          list.push(link.counterpartyId);
          this.#entityLinks.set(link.subjectId, list);
        }
    }
    return this.#entityLinks.get(reference)?.[0];
  }

  /** The placeholder of a counterparty, remembered for the packet's counterparty list. */
  counterpartyRef(id: string): string {
    this.#counterparties.add(id.toLowerCase());
    return this.#placeholders.counterparty(id);
  }

  #amount(value: number | undefined): number | undefined {
    if (value === undefined || !Number.isFinite(value) || value < 0) return undefined;
    return this.#choices.precision.amounts === 'exact' ? value : roundAssistantAmount(value);
  }

  #time(status: Transaction['status']): string | undefined {
    const seconds = status?.blocktime ?? status?.time;
    return seconds === undefined
      ? undefined
      : formatAssistantTime(seconds, this.#choices.precision.times);
  }

  #address(address: string | undefined): Pick<AssistantIoFacts, 'addressRef' | 'address'> {
    if (!address) return {};
    return {
      addressRef: this.#placeholders.address(address),
      ...(this.#choices.localData && { address: canonicalAddress(address) }),
    };
  }

  #bitcoinIo(
    output: TxOutputDetails,
    txid: string,
    vout: number,
    owner: AssistantIoFacts['owner'],
    counterpartyId: string | undefined,
  ): AssistantIoFacts {
    const address = outputAddress({ ...output, n: vout } as TxOutput);
    const scriptType = outputScriptType({ ...output, n: vout } as TxOutput);
    const outRef = outpointReference(txid, vout);
    const linked =
      counterpartyId ??
      this.#linked(outRef) ??
      (address && this.#linked(addressReference(address)));
    const label =
      this.#label(outRef) ?? (address ? this.#label(addressReference(address)) : undefined);
    const amount = this.#amount(sats(output.value));
    return {
      ref: this.#placeholders.output(txid, vout),
      ...this.#address(address),
      ...(amount !== undefined && { amount }),
      ...(scriptType && { scriptType: SCRIPT_TYPES[scriptType] }),
      owner,
      ...(label && { label }),
      ...(linked && { counterpartyRef: this.counterpartyRef(linked) }),
    };
  }

  #ownerOfOutput(txid: string, vout: number): AssistantIoFacts['owner'] {
    if (this.#provenance.outputs.has(outpointReference(txid, vout))) return 'wallet';
    // Every active transaction touching a wallet is in the result; an output it does not list
    // as a wallet output belongs to someone else.
    return this.#workspace.chainData.transactions[txid] ? 'outside' : 'unknown';
  }

  /** Facts of a loaded Bitcoin or Liquid transaction, or undefined when it is not loaded. */
  transaction(txid: string, maxIos: number): AssistantTransactionFacts | undefined {
    const bitcoin = this.#workspace.chainData.transactions[txid];
    const liquid = this.#workspace.chainData.liquid?.transactions[txid];
    if (!bitcoin && !liquid) return undefined;
    // The transaction gets its placeholder before the ones its inputs name.
    this.#placeholders.transaction(txid);
    if (bitcoin) return this.#bitcoinTransaction(bitcoin, maxIos);
    return liquid ? this.#liquidTransaction(liquid, maxIos) : undefined;
  }

  #common(txid: string, status: Transaction['status']) {
    const reference = transactionReference(txid);
    const entity = this.#choices.labels
      ? this.#workspace.annotations.entities[reference]
      : undefined;
    const label = this.text(entity?.label, MAX_LABEL);
    const note = this.text(entity?.note, MAX_NOTE);
    const tags = this.#choices.labels
      ? this.#tags(reference)
          .slice(0, MAX_TAGS)
          .flatMap((tag) => this.text(tag, 100) ?? [])
      : [];
    const time = this.#time(status);
    return {
      ref: this.#placeholders.transaction(txid),
      ...(this.#choices.localData && { txid }),
      ...(time && { time }),
      ...(status?.kind === 'confirmed'
        ? { confirmed: true }
        : status?.kind === 'mempool'
          ? { confirmed: false }
          : {}),
      ...(label && { label }),
      ...(note && { note }),
      ...(tags.length > 0 && { tags }),
    };
  }

  #bitcoinTransaction(transaction: Transaction, maxIos: number): AssistantTransactionFacts {
    const { txid } = transaction;
    const derived = this.#provenance.transactions.get(txid);
    const recipients = new Map(
      (derived?.externalOutputs ?? []).map((output) => [output.vout, output.recipientIds[0]]),
    );
    // A sender assigned to an inflow names the owner of its outside inputs.
    const sender =
      derived && derived.kind === 'inflow' && derived.assignedSenderIds.length === 1
        ? derived.assignedSenderIds[0]
        : undefined;
    const inputs: AssistantIoFacts[] = transaction.vin.map((input) => {
      if (input.coinbase || input.txid === undefined || input.vout === undefined)
        return { owner: 'outside' };
      const parent = this.#workspace.chainData.transactions[input.txid]?.vout.find(
        (output) => output.n === input.vout,
      );
      const previous = input.prevout ?? parent;
      const own = this.#provenance.outputs.has(outpointReference(input.txid, input.vout));
      if (!previous)
        return {
          ref: this.#placeholders.output(input.txid, input.vout),
          owner: own ? 'wallet' : 'unknown',
        };
      return this.#bitcoinIo(
        previous,
        input.txid,
        input.vout,
        own ? 'wallet' : 'outside',
        own ? undefined : sender,
      );
    });
    const outputs = transaction.vout.map((output) =>
      this.#bitcoinIo(
        output,
        txid,
        output.n,
        this.#ownerOfOutput(txid, output.n),
        recipients.get(output.n),
      ),
    );
    const feeRate = this.#feeRate(transaction);
    const kept = {
      inputs: keepIos(inputs, maxIos),
      outputs: keepIos(outputs, maxIos),
    };
    return {
      ...this.#common(txid, transaction.status),
      ...(derived && { kind: derived.kind }),
      ...(feeRate !== undefined && { feeRate }),
      inputs: kept.inputs.kept,
      outputs: kept.outputs.kept,
      ...(kept.inputs.omitted > 0 && { omittedInputs: kept.inputs.omitted }),
      ...(kept.outputs.omitted > 0 && { omittedOutputs: kept.outputs.omitted }),
    };
  }

  #feeRate(transaction: Transaction): number | undefined {
    if (!transaction.vsize || transaction.vin.some((input) => input.coinbase)) return undefined;
    let fee = 0;
    for (const input of transaction.vin) {
      const previous =
        input.prevout ??
        (input.txid !== undefined
          ? this.#workspace.chainData.transactions[input.txid]?.vout.find(
              (output) => output.n === input.vout,
            )
          : undefined);
      if (!previous) return undefined;
      fee += sats(previous.value);
    }
    for (const output of transaction.vout) fee -= sats(output.value);
    return fee < 0 ? undefined : Math.round((fee / transaction.vsize) * 10) / 10;
  }

  #liquidOwner(scriptPubKey: string | undefined): string | undefined {
    if (!this.#liquidScripts) {
      this.#liquidScripts = new Map();
      for (const wallet of this.#workspace.wallets.liquid ?? [])
        for (const address of wallet.addresses)
          this.#liquidScripts.set(address.scriptPubKey.toLowerCase(), address.address);
    }
    return scriptPubKey === undefined
      ? undefined
      : this.#liquidScripts.get(scriptPubKey.toLowerCase());
  }

  #asset(id: string | undefined): string | undefined {
    if (!id) return undefined;
    const network = liquidNetworkFor(this.#workspace.network);
    return LIQUID_ASSETS[network].find((asset) => asset.id === id)?.ticker ?? 'other';
  }

  #liquidTransaction(transaction: LiquidTransaction, maxIos: number): AssistantTransactionFacts {
    const { txid } = transaction;
    const liquid = this.#workspace.chainData.liquid?.transactions ?? {};
    const inputs: AssistantIoFacts[] = transaction.vin.map((input) => {
      const previous = liquid[input.txid]?.vout.find((output) => output.n === input.vout);
      if (!previous)
        return { ref: this.#placeholders.output(input.txid, input.vout), owner: 'unknown' };
      return this.#liquidIo(input.txid, previous);
    });
    const outputs = transaction.vout.map((output) => this.#liquidIo(txid, output));
    const kept = { inputs: keepIos(inputs, maxIos), outputs: keepIos(outputs, maxIos) };
    return {
      ...this.#common(txid, transaction.status),
      chain: 'liquid',
      inputs: kept.inputs.kept,
      outputs: kept.outputs.kept,
      ...(kept.inputs.omitted > 0 && { omittedInputs: kept.inputs.omitted }),
      ...(kept.outputs.omitted > 0 && { omittedOutputs: kept.outputs.omitted }),
    };
  }

  #liquidIo(txid: string, output: LiquidTransaction['vout'][number]): AssistantIoFacts {
    const ownAddress = this.#liquidOwner(output.scriptPubKey);
    const outRef = outpointReference(txid, output.n);
    const label = this.#label(outRef);
    const asset = this.#asset(output.asset);
    const amount = this.#amount(output.amount);
    return {
      ref: this.#placeholders.output(txid, output.n),
      ...this.#address(ownAddress),
      ...(amount !== undefined && { amount }),
      ...(asset && { asset }),
      ...(output.kind === 'fee' && { scriptType: 'fee' }),
      owner: ownAddress ? 'wallet' : 'outside',
      ...(label && { label }),
    };
  }

  /**
   * The counterparties for the packet: those the facts named first, then the user's others,
   * up to the packet limit. Names and platforms only when labels are chosen.
   */
  counterparties(): AssistantCounterpartyFacts[] {
    const definitions = this.#workspace.counterparties?.definitions ?? [];
    const byId = new Map(
      definitions.map((definition) => [definition.id.toLowerCase(), definition]),
    );
    const ordered = [
      ...[...this.#counterparties].filter((id) => byId.has(id)),
      ...[...byId.keys()].filter((id) => !this.#counterparties.has(id)).sort(),
    ].slice(0, MAX_PACKET_COUNTERPARTIES);
    return ordered.map((id) => {
      const definition = byId.get(id)!;
      const reference = counterpartyReference(id);
      const classes = new Set(this.#tags(reference).map(classifyProvenanceTag));
      const provenanceClass =
        classes.has('kyc') === classes.has('noKyc')
          ? undefined
          : classes.has('kyc')
            ? 'kyc'
            : 'noKyc';
      const name = this.#choices.labels
        ? this.text(this.#workspace.annotations.entities[reference]?.label, MAX_NAME)
        : undefined;
      const platform = this.#choices.labels ? this.text(definition.platform, 100) : undefined;
      return {
        ref: this.#placeholders.counterparty(id),
        ...(name && { name }),
        ...(definition.rampKind && { rampKind: definition.rampKind }),
        ...(provenanceClass && { provenanceClass }),
        ...(platform && { platform }),
      };
    });
  }
}

/** Keeps at most `max` entries, wallet entries first, in their original order. */
function keepIos(
  ios: AssistantIoFacts[],
  max: number,
): { kept: AssistantIoFacts[]; omitted: number } {
  if (ios.length <= max) return { kept: ios, omitted: 0 };
  const chosen = new Set<number>();
  ios.forEach((io, index) => {
    if (io.owner === 'wallet' && chosen.size < max) chosen.add(index);
  });
  for (let index = 0; index < ios.length && chosen.size < max; index += 1) chosen.add(index);
  return { kept: ios.filter((_, index) => chosen.has(index)), omitted: ios.length - max };
}
