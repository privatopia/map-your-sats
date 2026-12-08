import { createContext } from 'react';
import type { EntitySelection } from '../../../Selection/useEntitySelection';

export const BoardSelection = createContext<EntitySelection | undefined>(undefined);
export { useSelectionSubjects } from '../../../Selection/useEntitySelection';

/** Records the user's answer for one board address as a single undoable edit. Absent while the
 * workspace cannot be edited. */
export const BoardOwnership = createContext<
  ((address: string, status: 'confirmed' | 'rejected') => void) | undefined
>(undefined);
