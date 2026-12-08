// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
// Linkability, entropy and heat map chips are removed; an edge shows the provider's title instead.
import { useTranslation } from '../../../lib/i18n';
import { SVG_COLORS } from '../shared/svgConstants';
import { ChartTooltip, type useChartTooltip } from '../shared/ChartTooltip';
import { truncateId } from '../../../lib/constants';
import { ENTITY_CATEGORY_COLORS } from './constants';
import type { TooltipData } from './types';
import { useState } from 'react';
import { usePrivacyMode, usePrivate } from '../../../../../../../../privacyMode';

interface GraphTooltipContentProps {
  tooltip: ReturnType<typeof useChartTooltip<TooltipData>>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}

export function GraphTooltipContent({ tooltip, scrollRef }: GraphTooltipContentProps) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const privacy = usePrivacyMode();
  // An edge title is composed, masked or not, when the hover begins. After privacy mode changes
  // it stays hidden until the next hover composes it again.
  const [captured, setCaptured] = useState({ data: tooltip.tooltipData, privacy });
  if (captured.data !== tooltip.tooltipData) setCaptured({ data: tooltip.tooltipData, privacy });
  const staleTitle =
    captured.data === tooltip.tooltipData &&
    captured.privacy !== privacy &&
    tooltip.tooltipData?.edgeTitle !== undefined;

  if (!tooltip.tooltipOpen || !tooltip.tooltipData || staleTitle) return null;

  const data = tooltip.tooltipData;

  return (
    <ChartTooltip top={tooltip.tooltipTop} left={tooltip.tooltipLeft} containerRef={scrollRef}>
      {data.edgeTitle !== undefined ? (
        <span className="cgx-tooltip__text">{data.edgeTitle}</span>
      ) : (
        /* Node hover: minimal chip - only data NOT already on the canvas label */
        <div className="cgx-tooltip__row">
          <span className="cgx-mono cgx-muted">{mask(truncateId(data.txid, 6))}</span>
          {data.entityLabel ? (
            <span
              className="cgx-tooltip__strong"
              style={{ color: ENTITY_CATEGORY_COLORS[data.entityCategory ?? 'unknown'] }}
            >
              {mask(data.entityLabel)}
              {data.entityOfac && <span style={{ color: SVG_COLORS.critical }}> OFAC</span>}
            </span>
          ) : data.isCoinJoin ? (
            <span className="cgx-tooltip__strong" style={{ color: SVG_COLORS.good }}>
              {data.coinJoinType ?? 'CoinJoin'}
            </span>
          ) : null}
          {data.feeRate ? (
            <span className="cgx-muted">{mask(String(data.feeRate))} sat/vB</span>
          ) : (
            <span className="cgx-muted">
              {t('graph.feeUnknown', { defaultValue: 'Fee unknown' })}
            </span>
          )}
          {!data.confirmed && (
            <span className="cgx-tooltip__strong" style={{ color: SVG_COLORS.medium }}>
              {t('graph.unconfirmed', { defaultValue: 'Unconfirmed' })}
            </span>
          )}
        </div>
      )}
    </ChartTooltip>
  );
}
