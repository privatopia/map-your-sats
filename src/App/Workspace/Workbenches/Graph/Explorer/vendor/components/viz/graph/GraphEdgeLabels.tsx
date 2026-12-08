// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { Text } from '@visx/text';
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import { annotationColor, hexToRgba } from '../../../lib/palette';
import { useTheme } from '../../../hooks/useTheme';
import type { LayoutEdge } from './types';
import type { EditingLabel } from './useLabelEditor';
import { SvgCircleButton } from './SvgCircleButton';
import { edgeMidpoint } from './edge-utils';
import { usePrivate } from '../../../../../../../../privacyMode';

interface GraphEdgeLabelsProps {
  edges: LayoutEdge[];
  edgeLabels?: Map<string, string>;
  annotateMode?: boolean;
  editingLabel: EditingLabel | null;
  editLabelText: string;
  setEditLabelText: (text: string) => void;
  startEditEdgeLabel: (key: string) => void;
  commitLabel: () => void;
  onSetEdgeLabel?: (key: string, label: string) => void;
}

export function GraphEdgeLabels({
  edges,
  edgeLabels,
  annotateMode,
  editingLabel,
  editLabelText,
  setEditLabelText,
  startEditEdgeLabel,
  commitLabel,
  onSetEdgeLabel,
}: GraphEdgeLabelsProps) {
  const { t } = useTranslation();
  const mask = usePrivate();
  useTheme(); // re-render on theme change for SVG_COLORS
  return (
    <>
      {edges.map((edge) => {
        const key = `${edge.fromTxid}->${edge.toTxid}`;
        const label = edgeLabels?.get(key);
        const isEditingThis = editingLabel?.type === 'edge' && editingLabel.key === key;
        const { x: midX, y: midY } = edgeMidpoint(edge);

        if (annotateMode && !label && !isEditingThis) {
          return (
            <g
              key={`elbl-${key}`}
              style={{ cursor: 'pointer', pointerEvents: 'all' }}
              onClick={(e) => {
                e.stopPropagation();
                startEditEdgeLabel(key);
              }}
            >
              <circle
                cx={midX}
                cy={midY}
                r={12}
                fill={hexToRgba(annotationColor(), 0.15)}
                stroke={annotationColor()}
                strokeWidth={1}
                strokeDasharray="3 2"
              />
              <Text
                x={midX}
                y={midY + 4}
                fontSize={12}
                fontWeight={700}
                textAnchor="middle"
                fill={annotationColor()}
                fillOpacity={0.6}
              >
                +
              </Text>
            </g>
          );
        }

        if (!label && !isEditingThis) return null;

        return (
          <g
            key={`elbl-${key}`}
            style={{ pointerEvents: 'all', cursor: annotateMode ? 'pointer' : 'default' }}
            onClick={
              annotateMode
                ? (e) => {
                    e.stopPropagation();
                    startEditEdgeLabel(key);
                  }
                : undefined
            }
          >
            <rect
              x={midX - 55}
              y={midY - 11}
              width={110}
              height={22}
              rx={4}
              fill={hexToRgba(SVG_COLORS.surfaceElevated, 0.9)}
              stroke={annotationColor()}
              strokeWidth={0.5}
              strokeOpacity={0.4}
            />
            {isEditingThis ? (
              <foreignObject x={midX - 50} y={midY - 9} width={100} height={18}>
                <input
                  autoFocus
                  type="text"
                  value={editLabelText}
                  onChange={(e) => setEditLabelText(e.target.value.slice(0, 20))}
                  onBlur={commitLabel}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Escape') commitLabel();
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  placeholder={t('graph.clearToDelete', { defaultValue: 'Clear to delete' })}
                  style={{
                    width: '100%',
                    height: '100%',
                    background: 'transparent',
                    color: annotationColor(),
                    border: 'none',
                    outline: 'none',
                    fontSize: '10px',
                    fontFamily: 'inherit',
                    textAlign: 'center',
                    padding: '0',
                  }}
                />
              </foreignObject>
            ) : (
              <Text
                x={midX}
                y={midY + 4}
                fontSize={10}
                fill={annotationColor()}
                textAnchor="middle"
                fontWeight={500}
                style={{ pointerEvents: 'none' }}
              >
                {label && mask(label)}
              </Text>
            )}
            {/* Delete button in annotate mode */}
            {annotateMode && !isEditingThis && (
              <SvgCircleButton
                cx={midX + 50}
                cy={midY - 6}
                r={6}
                fill={SVG_COLORS.critical}
                label={t('graph.deleteLabel', { defaultValue: 'Delete label' })}
                glyph="x"
                glyphColor="white"
                fontSize={8}
                onActivate={() => onSetEdgeLabel?.(key, '')}
              />
            )}
          </g>
        );
      })}
    </>
  );
}
