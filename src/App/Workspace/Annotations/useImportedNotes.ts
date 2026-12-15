import { useMemo, useState } from 'react';
import {
  applyImportedNotes,
  planImportedNotes,
  type ImportedNotesPlan,
} from '../../../Core/Workspace/Annotations/importedNotes';
import type { Workspace } from '../../../Core/Workspace/workspace';
import { t } from '../../i18n';

/**
 * The reviewed take-over of imported descriptions into transaction labels and notes. Nothing is
 * written until the user confirms the review; the confirmed plan is one undoable edit.
 */
export interface ImportedNotesController {
  /** Transactions a take-over would change now. */
  pending: number;
  /** New descriptions arrived with an import since the last review or dismissal. */
  offer: boolean;
  /** The plan under review, while the review is open. */
  plan: ImportedNotesPlan | undefined;
  openReview: () => void;
  closeReview: () => void;
  dismissOffer: () => void;
  apply: () => void;
}

interface Inputs {
  current: Workspace | undefined;
  edit: (fn: (data: Workspace) => Workspace, undo?: boolean) => void;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
}

interface OfferState {
  workspaceId: string;
  trades: Workspace['trades'];
  lightning: Workspace['lightning'];
  pending: number;
  offer: boolean;
}

export function useImportedNotes({ current, edit, setError, setNotice }: Inputs) {
  const plan = useMemo(() => (current ? planImportedNotes(current) : undefined), [current]);
  const pending = plan?.transactionCount ?? 0;
  const [state, setState] = useState<OfferState>();
  const [reviewFor, setReviewFor] = useState<string>();
  // The offer follows changes to trades and Lightning entries (an import, also a trade note typed
  // or a trade linked to a transaction). A label the user clears does not bring the offer back.
  if (current) {
    if (state?.workspaceId !== current.id)
      setState({
        workspaceId: current.id,
        trades: current.trades,
        lightning: current.lightning,
        pending,
        offer: false,
      });
    else if (state.trades !== current.trades || state.lightning !== current.lightning)
      setState({
        ...state,
        trades: current.trades,
        lightning: current.lightning,
        pending,
        offer: pending > 0 && (state.offer || pending > state.pending),
      });
    else if (state.pending !== pending)
      setState({ ...state, pending, offer: state.offer && pending > 0 });
  }
  const offer = !!current && state?.workspaceId === current.id && state.offer;
  const reviewing = !!current && reviewFor === current.id;
  const closeReview = () => setReviewFor(undefined);
  const dismissOffer = () => setState((previous) => previous && { ...previous, offer: false });
  return {
    pending,
    offer,
    plan: reviewing ? plan : undefined,
    openReview: () => {
      if (!current) return;
      setError('');
      setReviewFor(current.id);
      dismissOffer();
    },
    closeReview,
    dismissOffer,
    apply: () => {
      if (!reviewing || !plan?.changes.length) return;
      try {
        edit((workspace) => applyImportedNotes(workspace, plan));
      } catch (error) {
        setError(
          error instanceof Error
            ? t(error.message)
            : t('The descriptions could not be taken over.'),
        );
        return;
      }
      closeReview();
      setError('');
      setNotice(
        t(
          plan.transactionCount === 1
            ? 'Took over imported descriptions for {count} transaction. Undo restores the previous values.'
            : 'Took over imported descriptions for {count} transactions. Undo restores the previous values.',
          { count: plan.transactionCount },
        ),
      );
    },
  } satisfies ImportedNotesController;
}
