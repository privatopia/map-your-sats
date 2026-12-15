// Added to the am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992 explorer. MIT License, Copyright (c) 2026 Copexit.
//
// Drawing of the timeline layout: lane bands and gap markers in graph space, and two sticky
// overlays in screen space: the time header along the top (scrolls sideways with the graph,
// stays put vertically) and lane names at the left edge (stay put sideways, scroll vertically).
import type { KeyboardEvent, MouseEvent } from 'react';
import {
  ArrowLeftRight,
  Coins,
  Droplet,
  Landmark,
  Vault,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from '../../../lib/i18n';
import type { GraphBox, GraphBoxKind } from '../../../../explorerContract';
import { SVG_COLORS, svgTextColor } from '../shared/svgConstants';
import { TIMELINE_LANE_HEAD, type TimelineBand, type TimelineLayout } from './timelineLayout';
import type { ViewTransform } from './types';
import { usePrivate } from '../../../../../../../../privacyMode';

/** Height of the sticky time header, in screen pixels. Framing keeps nodes below it. */
export const TIMELINE_HEADER_H = 36;

const neutral = () => SVG_COLORS.muted;

/** Names of the explorer's own bands. */
const BAND_NAMES = {
  in: 'In',
  'in-unknown': 'Unknown source',
  'out-unknown': 'Unknown destination',
  out: 'Out',
} as const;
const BAND_MARKS = { in: '⬇', 'in-unknown': '?', 'out-unknown': '?', out: '⬆' } as const;

function bandColor(band: TimelineBand) {
  return band.kind === 'lane' && band.color ? band.color : neutral();
}

/** Lane bands and gap markers, drawn under the edges and nodes. */
export function TimelineBackground({ timeline }: { timeline: TimelineLayout }) {
  const { bounds, bands, gaps } = timeline;
  return (
    <g data-testid="timeline-background" style={{ pointerEvents: 'none' }}>
      {bands.map((band, index) => {
        const color = bandColor(band);
        const outside = band.kind !== 'lane';
        // A black box lane is hatched: the chain cannot see inside it
        const hatch = band.box ? `cgx-box-hatch-${index}` : undefined;
        return (
          <g key={band.id} data-box={band.box ? 'true' : undefined}>
            {hatch && (
              <defs>
                <pattern
                  id={hatch}
                  width={8}
                  height={8}
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <rect width={8} height={8} fill={SVG_COLORS.foreground} fillOpacity={0.05} />
                  <line
                    x1={0}
                    y1={0}
                    x2={0}
                    y2={8}
                    stroke={color}
                    strokeOpacity={0.22}
                    strokeWidth={2}
                  />
                </pattern>
              </defs>
            )}
            <rect
              x={bounds.x}
              y={band.y}
              width={bounds.w}
              height={band.height}
              rx={6}
              fill={hatch ? `url(#${hatch})` : color}
              fillOpacity={hatch ? 1 : outside ? 0.03 : 0.06}
              stroke={color}
              strokeOpacity={outside ? 0.18 : 0.28}
              strokeDasharray={outside ? '4 4' : undefined}
            />
            {!outside && (
              <rect
                x={bounds.x}
                y={band.y + 4}
                width={3}
                height={band.height - 8}
                rx={1.5}
                fill={color}
                fillOpacity={0.8}
              />
            )}
          </g>
        );
      })}
      {gaps.map((gap) => {
        const cx = gap.x + gap.width / 2;
        return (
          <g key={gap.x} data-testid="timeline-gap">
            {[-4, 4].map((dx) => (
              <line
                key={dx}
                x1={cx + dx}
                x2={cx + dx}
                y1={bounds.y}
                y2={bounds.y + bounds.h}
                stroke={neutral()}
                strokeOpacity={0.35}
                strokeDasharray="3 5"
              />
            ))}
          </g>
        );
      })}
    </g>
  );
}

interface OverlayProps {
  timeline: TimelineLayout;
  viewTransform: ViewTransform;
  width: number;
  height: number;
  /** Screen strip on the left the lane names keep clear of (an open legend). */
  labelInset?: number;
  /** Amount text for lane balances. */
  formatAmount: (sats: number) => string;
  /** Opens a black box lane's details; its name is a button then. */
  onLaneActivate?: (laneId: string) => void;
}

/** Rough label width at a font size, for culling labels that would collide. */
const textWidth = (text: string, fontSize: number) => text.length * fontSize * 0.6;

/** Sticky time header and lane names, in screen coordinates. */
export function TimelineOverlay({
  timeline,
  viewTransform: vt,
  width,
  height,
  labelInset = 0,
  formatAmount,
  onLaneActivate,
}: OverlayProps) {
  const { t, i18n } = useTranslation();
  const mask = usePrivate();
  const s = vt.scale;
  const sx = (x: number) => x * s + vt.x;
  const sy = (y: number) => y * s + vt.y;
  const number = (n: number) => n.toLocaleString(i18n.language);

  // Column labels, left to right, skipping any that would run into the previous one
  const labels: { key: string; x: number; lines: string[]; faint: boolean }[] = [];
  let lastEnd = -Infinity;
  const items = [
    ...timeline.columns.map((col, i) => ({ kind: 'col' as const, x: col.x, col, i })),
    ...timeline.gaps.map((gap) => ({ kind: 'gap' as const, x: gap.x, gap })),
  ].sort((a, b) => a.x - b.x);
  for (const item of items) {
    if (item.kind === 'gap') {
      const text = t('graph.timeline.gap', {
        blocks: number(item.gap.blocks),
        defaultValue: '… {{blocks}} blocks',
      });
      const cx = sx(item.gap.x + item.gap.width / 2);
      const w = textWidth(text, 10);
      if (cx - w / 2 < lastEnd + 4 || cx + w / 2 < 0 || cx - w / 2 > width) continue;
      labels.push({ key: `gap-${item.gap.x}`, x: cx - w / 2, lines: ['', text], faint: true });
      lastEnd = cx + w / 2;
      continue;
    }
    const { col, i } = item;
    const prev = timeline.columns[i - 1];
    const sameBlock = !!prev && prev.lastHeight === col.height;
    const date = (time: number) => new Date(time * 1000).toLocaleDateString(i18n.language);
    const dates =
      col.time === undefined
        ? ''
        : col.lastTime !== undefined && date(col.lastTime) !== date(col.time)
          ? `${date(col.time)}–${date(col.lastTime)}`
          : date(col.time);
    const lines =
      col.height === null
        ? ['', t('graph.unconfirmed', { defaultValue: 'Unconfirmed' })]
        : [
            sameBlock ? '' : dates,
            col.lastHeight !== null && col.lastHeight !== col.height
              ? `#${mask(number(col.height))}–${mask(number(col.lastHeight))}`
              : `#${mask(number(col.height))}`,
          ];
    const x = sx(col.x);
    const w = Math.max(...lines.map((line) => textWidth(line, 10)));
    if (x < lastEnd + 6 || x + w < 0 || x > width) continue;
    labels.push({ key: `col-${col.x}`, x, lines, faint: sameBlock });
    lastEnd = x + w;
  }

  // Lane names in each band's head strip, pinned to the left edge while it is in view. Zoomed
  // out so far that a legible name no longer fits the strip, names are left out.
  const strip = TIMELINE_LANE_HEAD * s;
  const pillH = Math.min(18, strip - 2);
  const fontSize = pillH * 0.62;
  const pillY = (strip - pillH) / 2;
  const left = Math.max(8 + (labelInset < width - 200 ? labelInset : 0), sx(timeline.bounds.x) + 8);
  const laneLabels = (pillH < 10 ? [] : timeline.bands).flatMap((band) => {
    const text =
      band.kind === 'lane' || band.kind === 'all'
        ? (band.label && mask(band.label)) +
          (band.balanceSats !== undefined && !band.box
            ? ` · ${formatAmount(band.balanceSats)}`
            : '')
        : `${BAND_MARKS[band.kind]} ${t(`graph.band.${band.kind}`, { defaultValue: BAND_NAMES[band.kind] })}`;
    const y = sy(band.y) + pillY;
    if (!text || y < TIMELINE_HEADER_H || y > height) return [];
    return [{ band, text, y }];
  });

  return (
    <g style={{ pointerEvents: 'none' }} data-testid="timeline-overlay">
      {laneLabels.map(({ band, text, y }) => {
        const color = bandColor(band);
        const dot = band.kind === 'lane';
        const w = textWidth(text, fontSize) + (dot ? pillH + 6 : 12);
        if (band.box)
          return (
            <BoxLaneLabel
              key={band.id}
              band={band}
              box={band.box}
              x={left}
              y={y}
              pillH={pillH}
              fontSize={fontSize}
              color={color}
              formatAmount={formatAmount}
              onActivate={onLaneActivate}
            />
          );
        return (
          <g key={band.id} data-testid="timeline-lane-label" transform={`translate(${left},${y})`}>
            <rect
              width={w}
              height={pillH}
              rx={pillH / 2}
              fill={SVG_COLORS.surfaceElevated}
              fillOpacity={0.95}
              stroke={color}
              strokeOpacity={dot ? 0.7 : 0.4}
            />
            {dot && <circle cx={pillH / 2 + 1} cy={pillH / 2} r={pillH * 0.22} fill={color} />}
            <text
              x={dot ? pillH + 1 : 6}
              y={pillH / 2 + fontSize * 0.36}
              fontSize={fontSize}
              fontWeight={600}
              fill={dot ? svgTextColor(color) : SVG_COLORS.foreground}
            >
              {text}
            </text>
          </g>
        );
      })}
      <g data-testid="timeline-header">
        <rect
          width={width}
          height={TIMELINE_HEADER_H}
          fill={SVG_COLORS.background}
          fillOpacity={0.94}
        />
        <line
          x1={0}
          x2={width}
          y1={TIMELINE_HEADER_H - 0.5}
          y2={TIMELINE_HEADER_H - 0.5}
          stroke={SVG_COLORS.cardBorder}
        />
        {labels.map((label) => (
          <text
            key={label.key}
            x={label.x}
            fontSize={10}
            fill={SVG_COLORS.muted}
            fillOpacity={label.faint ? 0.65 : 1}
            fontStyle={label.key.startsWith('gap') ? 'italic' : undefined}
            data-testid="timeline-column-label"
          >
            <tspan x={label.x} y={15} fontWeight={600}>
              {label.lines[0]}
            </tspan>
            <tspan x={label.x} y={28}>
              {label.lines[1]}
            </tspan>
          </text>
        ))}
      </g>
    </g>
  );
}

const BOX_ICONS: Record<GraphBoxKind, LucideIcon> = {
  exchange: Landmark,
  lightning: Zap,
  liquid: Droplet,
  ecash: Coins,
  custodial: Vault,
  'other-asset': ArrowLeftRight,
};

/** What moved through a black box, in one line. */
export function boxSummary(
  box: GraphBox,
  formatAmount: (sats: number) => string,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  const amount = (sats: number) => ({ amount: formatAmount(sats) });
  const parts = [
    t('graph.box.in', { ...amount(box.inSats), defaultValue: 'in {{amount}}' }),
    t('graph.box.out', { ...amount(box.outSats), defaultValue: 'out {{amount}}' }),
    t('graph.box.net', {
      amount: (box.netSats < 0 ? '−' : '') + formatAmount(Math.abs(box.netSats)),
      defaultValue: 'net {{amount}}',
    }),
  ];
  if (box.spentInsideSats)
    parts.push(
      t('graph.box.spentInside', {
        ...amount(box.spentInsideSats),
        defaultValue: 'spent inside {{amount}}',
      }),
    );
  if (box.receivedInsideSats)
    parts.push(
      t('graph.box.receivedInside', {
        ...amount(box.receivedInsideSats),
        defaultValue: 'received inside {{amount}}',
      }),
    );
  if (box.incomplete) parts.push(t('graph.box.incomplete', { defaultValue: 'incomplete' }));
  return parts.join(' · ');
}

/**
 * A black box lane's name: a dark pill with the kind's icon, then what moved through it. A
 * button that opens the account's details when the host takes it.
 */
function BoxLaneLabel({
  band,
  box,
  x,
  y,
  pillH,
  fontSize,
  color,
  formatAmount,
  onActivate,
}: {
  band: TimelineBand;
  box: GraphBox;
  x: number;
  y: number;
  pillH: number;
  fontSize: number;
  color: string;
  formatAmount: (sats: number) => string;
  onActivate?: (laneId: string) => void;
}) {
  const { t } = useTranslation();
  const label = usePrivate()(band.label);
  const Icon = BOX_ICONS[box.kind];
  const w = textWidth(label, fontSize) + pillH + 10;
  const summary = boxSummary(box, formatAmount, t);
  const activate = (event: MouseEvent | KeyboardEvent) => {
    event.stopPropagation();
    event.preventDefault();
    onActivate?.(band.id);
  };
  return (
    <g
      data-testid="timeline-box-label"
      transform={`translate(${x},${y})`}
      role={onActivate ? 'button' : undefined}
      tabIndex={onActivate ? 0 : undefined}
      aria-label={`${label}, ${box.kindName}: ${summary}`}
      style={{
        pointerEvents: onActivate ? 'auto' : 'none',
        cursor: onActivate ? 'pointer' : undefined,
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={onActivate ? activate : undefined}
      onKeyDown={(event) => {
        if (onActivate && (event.key === 'Enter' || event.key === ' ')) activate(event);
      }}
    >
      <title>
        {t('graph.box.title', {
          kind: box.kindName,
          summary,
          defaultValue: "{{kind}}. {{summary}}. Open the account's details",
        })}
      </title>
      {/* A 24px target around the pill */}
      <rect
        y={(pillH - 24) / 2}
        width={w + textWidth(summary, fontSize * 0.92) + 12}
        height={24}
        fill="transparent"
      />
      <rect width={w} height={pillH} rx={4} fill={SVG_COLORS.foreground} fillOpacity={0.88} />
      <Icon
        x={4}
        y={(pillH - fontSize * 1.2) / 2}
        width={fontSize * 1.2}
        height={fontSize * 1.2}
        color={color}
        strokeWidth={2.4}
        aria-hidden
      />
      <text
        x={pillH + 4}
        y={pillH / 2 + fontSize * 0.36}
        fontSize={fontSize}
        fontWeight={700}
        fill={SVG_COLORS.background}
      >
        {label}
      </text>
      <text
        x={w + 8}
        y={pillH / 2 + fontSize * 0.34}
        fontSize={fontSize * 0.92}
        fill={SVG_COLORS.foreground}
        stroke={SVG_COLORS.background}
        strokeWidth={3}
        paintOrder="stroke"
      >
        {summary}
      </text>
    </g>
  );
}
