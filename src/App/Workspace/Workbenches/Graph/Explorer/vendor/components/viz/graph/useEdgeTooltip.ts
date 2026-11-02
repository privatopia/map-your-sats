// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useCallback } from 'react';
import type { LayoutEdge, TooltipData } from './types';
import type { useChartTooltip } from '../shared/ChartTooltip';

interface UseEdgeTooltipParams {
  tooltip: ReturnType<typeof useChartTooltip<TooltipData>>;
  toScreen: (gx: number, gy: number) => { x: number; y: number };
  setHoveredEdgeKey: (key: string | null) => void;
}

interface EdgeTooltipContext {
  edge: LayoutEdge;
  edgeKey: string;
  /** Provider tooltip text (GraphEdgeStyle.title). */
  title: string;
}

/**
 * Encapsulates the tooltip interaction logic for graph edges:
 * mouse-move show and mouse-leave hide for edge hover tooltips.
 */
export function useEdgeTooltip({ tooltip, toScreen, setHoveredEdgeKey }: UseEdgeTooltipParams) {
  const showEdgeTooltip = useCallback(
    (ctx: EdgeTooltipContext) => {
      const { edge, edgeKey, title } = ctx;
      setHoveredEdgeKey(edgeKey);
      const eMidX = (edge.x1 + edge.x2) / 2;
      const eMidY = (edge.y1 + edge.y2) / 2;
      const pos = toScreen(eMidX, eMidY - 12);
      tooltip.showTooltip({
        tooltipData: {
          txid: edge.fromTxid,
          inputCount: 0,
          outputCount: 0,
          totalValue: 0,
          isCoinJoin: false,
          depth: 0,
          fee: 0,
          feeRate: '',
          confirmed: true,
          edgeTitle: title,
        },
        tooltipLeft: pos.x,
        tooltipTop: pos.y,
      });
    },
    [tooltip, toScreen, setHoveredEdgeKey],
  );

  const hideEdgeTooltip = useCallback(() => {
    setHoveredEdgeKey(null);
    tooltip.hideTooltip();
  }, [setHoveredEdgeKey, tooltip]);

  return { showEdgeTooltip, hideEdgeTooltip };
}
