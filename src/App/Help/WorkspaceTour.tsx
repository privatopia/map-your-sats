import { GuidedTour } from './GuidedTour';
import type { WorkspaceController } from '../Workspace/useWorkspace';

export function WorkspaceTour({ workspace }: { workspace: WorkspaceController }) {
  const { tour } = workspace;
  if (tour.activeId === undefined || !workspace.activeWorkspace) return null;
  return <GuidedTour steps={tour.steps} activeId={tour.activeId} onStepChange={tour.show} />;
}
