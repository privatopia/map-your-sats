import type { GraphFlowContext } from './Renderer/flowContext';
import { provenanceStatusColor } from '../../../Controls/Display/provenanceStatus';
import type { ProvenanceStatus } from '../../../../Core/Workspace/Provenance/provenance';

const PROVENANCE_LEGEND: [ProvenanceStatus, string][] = [
  ['kyc', 'KYC'],
  ['nokyc', 'noKYC'],
  ['mixed', 'MIXED'],
  ['unknown', 'UNKNOWN'],
];

export function GraphLegend({
  dimensions,
  showAddresses,
  groupOutputs,
  demo,
  flowContext,
  provenance = false,
}: {
  dimensions: 2 | 3;
  showAddresses: boolean;
  groupOutputs: boolean;
  demo: boolean;
  flowContext?: GraphFlowContext;
  /** Wallet outputs are colored by inherited KYC status. */
  provenance?: boolean;
}) {
  return (
    <>
      {demo && (
        <div className="demo-badge">
          LEGACY <span>Synthetic data · live lookups disabled</span>
        </div>
      )}
      <div className="graph-legend">
        <span>
          <i className="entity-dot transaction" />
          Transaction
        </span>
        <span>
          <i className="entity-dot output" />
          {flowContext ? 'Other outputs' : 'Output'}
        </span>
        {groupOutputs && (
          <span>
            <i className="graph-output-group-key" />
            Multiple outputs
          </span>
        )}
        {flowContext && (
          <>
            <span>
              <i className="graph-flow-key input" />
              Inputs
            </span>
            <span>
              <i className="graph-flow-key output" />
              Outputs
            </span>
          </>
        )}
        {provenance &&
          PROVENANCE_LEGEND.map(([status, label]) => (
            <span key={status}>
              <i
                className="entity-dot output"
                style={{ backgroundColor: provenanceStatusColor(status) }}
              />
              {label}
            </span>
          ))}
        {showAddresses && (
          <span>
            <i className="entity-dot address" />
            Address
          </span>
        )}
        <span className="graph-help">
          {dimensions === 3 ? 'Drag to orbit · scroll to zoom' : 'Drag to pan · scroll to zoom'}
        </span>
      </div>
    </>
  );
}
