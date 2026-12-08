// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Search, heat map, linkability and entropy modes, save, load and share are removed. The edge
// mode button switches between script-type colouring and the host's provenance colouring.
import {
  Download,
  Maximize2,
  Minimize2,
  Pencil,
  Route,
  SquareDashedMousePointer,
} from 'lucide-react';
import { useTranslation } from '../../../lib/i18n';
import { FingerprintIcon, GraphIcon, UndoIcon, ResetIcon } from './icons';
import type { EdgeMode } from './useGraphExplorerState';

interface GraphToolbarProps {
  compact: boolean;
  onLayoutChange: (compact: boolean) => void;
  recordCount?: number;
  contextTransactions?: number;
  onShowRecords: () => void;
  nodeCount: number;
  maxNodes: number;
  hiddenCount: number;
  canUndo: boolean;
  fingerprintMode: boolean;
  edgeMode: EdgeMode;
  /** Whether the host supplies provenance edge styles (enables the edge mode button). */
  hasProvenance: boolean;
  onToggleFingerprint: () => void;
  onCycleEdgeMode: () => void;
  onUndo: () => void;
  onReset: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  annotateMode: boolean;
  onToggleAnnotateMode: () => void;
  /** Opens the Find connection panel. */
  onFindConnection?: () => void;
  findConnectionOpen: boolean;
  selectMode: boolean;
  onToggleSelectMode: () => void;
  /** Downloads the node and edge labels as BIP329; undefined when there are none. */
  onExportLabels?: () => void;
}

function ToggleButton({
  pressed,
  disabled,
  onClick,
  title,
  label,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
  title: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className="cgx-tool"
      title={title}
      aria-label={label}
    >
      {children}
    </button>
  );
}

export function GraphToolbar(props: GraphToolbarProps) {
  const { nodeCount, maxNodes, hiddenCount, canUndo, edgeMode } = props;
  const { t } = useTranslation();
  const atCapacity = nodeCount >= maxNodes;

  return (
    <div
      className="cgx-toolbar"
      role="toolbar"
      aria-label={t('graph.toolbar', { defaultValue: 'Graph tools' })}
    >
      <div
        className="cgx-layout-switch"
        role="group"
        aria-label={t('graph.layout', { defaultValue: 'Graph layout' })}
      >
        {(['Timeline', 'Compact'] as const).map((label) => (
          <button
            key={label}
            type="button"
            className="cgx-tool"
            aria-pressed={props.compact === (label === 'Compact')}
            onClick={() => props.onLayoutChange(label === 'Compact')}
          >
            {t(`graph.layout${label}`, { defaultValue: label })}
          </button>
        ))}
      </div>
      <div className="cgx-toolbar__count">
        <GraphIcon />
        <span className={atCapacity ? 'cgx-warn' : undefined}>
          {props.contextTransactions === undefined ? (
            <>
              {nodeCount}/{maxNodes}
              {!!props.recordCount && ' ' + t('graph.txUnit', { defaultValue: 'tx' })}
            </>
          ) : (
            t('graph.contextTransactions', {
              count: props.contextTransactions,
              defaultValue: '{{count}} scanned transaction',
              defaultValue_other: '{{count}} scanned transactions',
            })
          )}
        </span>
        {!!props.recordCount && (
          <button
            type="button"
            className="cgx-tool"
            title={t('graph.showRecords', { defaultValue: 'Show records from this workspace' })}
            onClick={props.onShowRecords}
          >
            {t('graph.records', {
              count: props.recordCount,
              defaultValue: '{{count}} record',
              defaultValue_other: '{{count}} records',
            })}
          </button>
        )}
        {hiddenCount > 0 && (
          <span className="cgx-faint">
            +{hiddenCount} {t('graph.hidden', { defaultValue: 'hidden' })}
          </span>
        )}
      </div>

      <span className="cgx-toolbar__sep" aria-hidden />

      <ToggleButton
        pressed={props.fingerprintMode}
        onClick={props.onToggleFingerprint}
        title={t('graph.fingerprint', { defaultValue: 'Fingerprint (G)' })}
        label={t('graph.fingerprintLabel', { defaultValue: 'Fingerprint' })}
      >
        <FingerprintIcon />
      </ToggleButton>

      {props.hasProvenance && (
        <ToggleButton
          pressed={edgeMode === 'provenance'}
          onClick={props.onCycleEdgeMode}
          title={
            edgeMode === 'provenance'
              ? t('graph.edgesProvenance', { defaultValue: 'Edges: provenance (L)' })
              : t('graph.edgesScript', { defaultValue: 'Edges: script type (L)' })
          }
          label={t('graph.provenanceEdges', { defaultValue: 'Provenance edges' })}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
          </svg>
        </ToggleButton>
      )}

      <span className="cgx-toolbar__sep" aria-hidden />

      <ToggleButton
        pressed={props.annotateMode}
        onClick={props.onToggleAnnotateMode}
        title={t('graph.annotate', { defaultValue: 'Annotate (A)' })}
        label={t('graph.annotateLabel', { defaultValue: 'Annotate' })}
      >
        <Pencil size={12} />
      </ToggleButton>

      <ToggleButton
        pressed={props.selectMode}
        onClick={props.onToggleSelectMode}
        title={t('graph.selectModeTitle', {
          defaultValue: 'Select nodes (or Ctrl/Cmd+click, Shift+Enter)',
        })}
        label={t('graph.selectMode', { defaultValue: 'Select nodes' })}
      >
        <SquareDashedMousePointer size={12} />
      </ToggleButton>

      {props.onFindConnection && (
        <ToggleButton
          pressed={props.findConnectionOpen}
          onClick={props.onFindConnection}
          title={t('graph.connection.title', { defaultValue: 'Find connection' })}
          label={t('graph.connection.title', { defaultValue: 'Find connection' })}
        >
          <Route size={12} />
        </ToggleButton>
      )}

      <span className="cgx-toolbar__sep" aria-hidden />

      <button
        type="button"
        onClick={props.onUndo}
        disabled={!canUndo}
        className="cgx-tool"
        title={t('graph.undo', { defaultValue: 'Undo (U)' })}
        aria-label={t('graph.undoLabel', { defaultValue: 'Undo' })}
      >
        <UndoIcon />
      </button>

      <button
        type="button"
        onClick={props.onReset}
        disabled={nodeCount <= 1}
        className="cgx-tool"
        title={t('graph.reset', { defaultValue: 'Reset (R)' })}
        aria-label={t('graph.resetLabel', { defaultValue: 'Reset' })}
      >
        <ResetIcon />
      </button>

      <span className="cgx-toolbar__sep" aria-hidden />

      <button
        type="button"
        onClick={props.onZoomIn}
        className="cgx-tool"
        title={t('graph.zoomIn', { defaultValue: 'Zoom in (+)' })}
        aria-label={t('graph.zoomInLabel', { defaultValue: 'Zoom in' })}
      >
        +
      </button>
      <button
        type="button"
        onClick={props.onZoomOut}
        className="cgx-tool"
        title={t('graph.zoomOut', { defaultValue: 'Zoom out (-)' })}
        aria-label={t('graph.zoomOutLabel', { defaultValue: 'Zoom out' })}
      >
        -
      </button>
      <button
        type="button"
        onClick={props.onFitView}
        className="cgx-tool"
        title={t('graph.fitView', { defaultValue: 'Fit to view (0)' })}
      >
        {t('graph.fit', { defaultValue: 'Fit' })}
      </button>

      <span className="cgx-toolbar__spacer" />

      <button
        type="button"
        onClick={props.onExportLabels}
        disabled={!props.onExportLabels}
        className="cgx-tool"
        title={t('graph.exportLabels', { defaultValue: 'Export labels (BIP329)' })}
        aria-label={t('graph.exportLabelsLabel', { defaultValue: 'Export labels' })}
      >
        <Download size={12} />
      </button>

      <button
        type="button"
        onClick={props.onToggleFullscreen}
        aria-pressed={props.isFullscreen}
        className="cgx-tool"
        title={t('graph.fullscreen', { defaultValue: 'Fullscreen (F)' })}
        aria-label={t('graph.fullscreenLabel', { defaultValue: 'Fullscreen' })}
      >
        {props.isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
      </button>
    </div>
  );
}
