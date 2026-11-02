// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { useCallback } from 'react';
import type { LayoutEdge, TooltipData } from './types';
import type { useChartTooltip } from '../shared/ChartTooltip';
import { edgeMidpoint } from './edge-utils';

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
      const mid = edgeMidpoint(edge);
      const pos = toScreen(mid.x, mid.y - 12);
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
