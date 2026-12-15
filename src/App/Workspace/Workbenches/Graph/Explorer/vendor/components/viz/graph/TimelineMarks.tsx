// Added to the am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992 explorer. MIT License, Copyright (c) 2026 Copexit.
//
// Drawing of the timeline's marks besides boxes and edges: the source and destination chips of
// the In and Out bands with their lines, the swap and possible own wallet links, the open ends
// (coins unspent now) and the amounts the edges carry.
import type { KeyboardEvent, MouseEvent } from 'react';
import { SVG_COLORS } from '../shared/svgConstants';
import { useTranslation } from '../../../lib/i18n';
import { usePrivate } from '../../../../../../../../privacyMode';
import {
  TIMELINE_AMOUNT_FONT,
  type TimelineChip,
  type TimelineLayout,
  type TimelineLink,
} from './timelineLayout';

/** Below this zoom the edge amounts are left out; they would only blur into the lines. */
export const AMOUNT_MIN_SCALE = 0.6;

/** Rough text width, for truncating names to a chip. */
const textWidth = (text: string, fontSize: number) => text.length * fontSize * 0.6;

function fit(text: string, fontSize: number, width: number) {
  if (textWidth(text, fontSize) <= width) return text;
  const chars = Math.max(1, Math.floor(width / (fontSize * 0.6)) - 1);
  return `${text.slice(0, chars)}…`;
}

const cubic = (a: { x: number; y: number }, b: { x: number; y: number }, vertical: boolean) => {
  if (vertical) {
    const my = (a.y + b.y) / 2;
    return `M${a.x},${a.y} C${a.x},${my} ${b.x},${my} ${b.x},${b.y}`;
  }
  const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
};

/** Lines from chips to their boxes, and the links: drawn under the boxes. */
export function TimelineChipLines({
  timeline,
  formatAmount,
}: {
  timeline: TimelineLayout;
  formatAmount: (sats: number) => string;
}) {
  const unknown = new Set(timeline.chips.filter((chip) => chip.unknown).map((chip) => chip.id));
  return (
    <g data-testid="timeline-chip-lines" style={{ pointerEvents: 'none' }}>
      {timeline.chipEdges.map((edge) => (
        <path
          key={edge.id}
          d={
            edge.kind === 'drop'
              ? cubic(edge.points[0]!, edge.points[1]!, true)
              : `M${edge.points.map((p) => `${p.x},${p.y}`).join(' L')}`
          }
          fill="none"
          stroke={edge.color}
          strokeWidth={1.5}
          strokeOpacity={0.75}
          strokeDasharray={unknown.has(edge.chipId) ? '3 3' : undefined}
          strokeLinejoin="round"
        />
      ))}
      {timeline.links.map((link) => (
        <LinkLine key={link.id} link={link} formatAmount={formatAmount} />
      ))}
    </g>
  );
}

function LinkLine({ link }: { link: TimelineLink; formatAmount: (sats: number) => string }) {
  const d = cubic(link.from, link.to, false);
  if (link.kind === 'own-wallet')
    return (
      <path
        data-testid="timeline-link"
        data-kind="own-wallet"
        d={d}
        fill="none"
        stroke={SVG_COLORS.muted}
        strokeWidth={1.5}
        strokeOpacity={0.4}
        strokeDasharray="1 4"
        strokeLinecap="round"
      />
    );
  const text = `⇄ ${link.label}`;
  const w = textWidth(text, 10) + 14;
  const mx = (link.from.x + link.to.x) / 2;
  const my = (link.from.y + link.to.y) / 2;
  return (
    <g data-testid="timeline-link" data-kind="swap">
      <path
        d={d}
        fill="none"
        stroke={SVG_COLORS.foreground}
        strokeWidth={1.5}
        strokeOpacity={0.55}
        strokeDasharray="6 4"
      />
      <g transform={`translate(${mx - w / 2},${my - 9})`}>
        <rect
          width={w}
          height={18}
          rx={9}
          fill={SVG_COLORS.surfaceElevated}
          stroke={SVG_COLORS.foreground}
          strokeOpacity={0.45}
        />
        <text x={7} y={12.5} fontSize={10} fontWeight={600} fill={SVG_COLORS.foreground}>
          {text}
        </text>
      </g>
    </g>
  );
}

/** A wallet glyph for possible own wallet chips: a card with a clasp. */
function WalletGlyph({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <g transform={`translate(${x},${y})`} aria-hidden>
      <rect width={14} height={11} rx={2} fill="none" stroke={color} strokeWidth={1.4} />
      <rect x={8} y={3.5} width={6} height={4} rx={1} fill={color} />
    </g>
  );
}

type Translate = ReturnType<typeof useTranslation>['t'];

function chipName(chip: TimelineChip, label: string, amount: string, t: Translate) {
  if (chip.suggestion)
    return t('graph.chip.suggestion', {
      confidence: t(chip.suggestion.confidence),
      amount,
      defaultValue: 'Possibly your wallet, {{confidence}}, {{amount}}. Decide in the panel',
    });
  if (chip.unknown)
    return chip.band.startsWith('in')
      ? t('graph.chip.unknownSource', {
          amount,
          defaultValue: 'Unknown source of {{amount}}: needs information',
        })
      : t('graph.chip.unknownDestination', {
          amount,
          defaultValue: 'Unknown destination of {{amount}}: needs information',
        });
  return `${label}, ${amount}`;
}

interface ChipsProps {
  timeline: TimelineLayout;
  formatAmount: (sats: number) => string;
  /** Opens a chip's first transaction and its questions. */
  onActivate?: (txid: string) => void;
}

/** The chips of the In and Out bands and the open ends: drawn above the boxes. */
export function TimelineChips({ timeline, formatAmount, onActivate }: ChipsProps) {
  const { t } = useTranslation();
  return (
    <g data-testid="timeline-chips">
      {timeline.chips.map((chip) => (
        <Chip key={chip.id} chip={chip} formatAmount={formatAmount} onActivate={onActivate} />
      ))}
      {timeline.openEnds.map((end) => {
        const amount = formatAmount(end.amountSats);
        const text = end.count > 1 ? `${end.count}× ${amount}` : amount;
        const name = t('graph.openEnd', {
          count: end.count,
          amount,
          defaultValue: 'Coin unspent now, {{amount}}',
          defaultValue_other: '{{count}} coins unspent now, {{amount}} in total',
        });
        return (
          <g
            key={end.txid}
            data-testid="timeline-open-end"
            transform={`translate(${end.x},${end.y})`}
            role="img"
            aria-label={name}
          >
            <title>{name}</title>
            <rect
              width={end.w}
              height={end.h}
              rx={end.h / 2}
              fill={SVG_COLORS.surfaceElevated}
              stroke={end.color}
              strokeWidth={1.4}
            />
            <circle cx={end.h / 2} cy={end.h / 2} r={4} fill={end.color} />
            <text
              x={end.h - 1}
              y={end.h / 2 + 3.2}
              fontSize={9}
              fontWeight={600}
              fill={SVG_COLORS.foreground}
            >
              {fit(text, 9, end.w - end.h - 2)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function Chip({
  chip,
  formatAmount,
  onActivate,
}: {
  chip: TimelineChip;
  formatAmount: (sats: number) => string;
  onActivate?: (txid: string) => void;
}) {
  const { t } = useTranslation();
  const mask = usePrivate();
  const label = chip.named ? mask(chip.label) : chip.label;
  const amount = formatAmount(chip.amountSats);
  const name = chipName(chip, label, amount, t);
  const activate = (event: MouseEvent | KeyboardEvent) => {
    event.stopPropagation();
    event.preventDefault();
    onActivate?.(chip.txids[0]!);
  };
  const count = chip.count > 1 ? ` ×${chip.count}` : '';
  const suggestion = !!chip.suggestion;
  const question = chip.unknown && !suggestion;
  // Labelled chips: name over amount. Unknowns: a "?" and the amount. Suggestions: a wallet,
  // "Possibly your wallet" and the confidence over the amount.
  const textX = question ? 32 : suggestion ? 28 : 12;
  const room = chip.w - textX - 8;
  const title = suggestion
    ? t('graph.chip.possibleWallet', { defaultValue: 'Possibly your wallet' })
    : question
      ? ''
      : label + count;
  const detail = suggestion ? `${t(chip.suggestion!.confidence)} · ${amount}` : amount;
  return (
    <g
      className="cgx-chip"
      data-testid="flow-chip"
      data-band={chip.band}
      data-unknown={chip.unknown || undefined}
      data-suggestion={suggestion || undefined}
      transform={`translate(${chip.x},${chip.y})`}
      role={onActivate ? 'button' : 'img'}
      tabIndex={onActivate ? 0 : undefined}
      aria-label={name}
      style={{ cursor: onActivate ? 'pointer' : undefined }}
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={onActivate ? activate : undefined}
      onKeyDown={(event) => {
        if (onActivate && (event.key === 'Enter' || event.key === ' ')) activate(event);
      }}
    >
      <title>{name}</title>
      <rect
        className="cgx-chip__box"
        width={chip.w}
        height={chip.h}
        rx={8}
        fill={chip.unknown ? SVG_COLORS.surfaceInset : SVG_COLORS.surfaceElevated}
        stroke={suggestion ? SVG_COLORS.foreground : chip.color}
        strokeOpacity={suggestion ? 0.6 : 0.9}
        strokeWidth={1.4}
        strokeDasharray={suggestion ? '2 3' : chip.unknown ? '4 3' : undefined}
      />
      {/* The coins' class as a stripe on the left */}
      <rect x={3} y={5} width={3} height={chip.h - 10} rx={1.5} fill={chip.color} />
      {question && (
        <g
          className="cgx-attention cgx-attention--question"
          transform={`translate(19,${chip.h / 2})`}
        >
          <circle className="cgx-attention__disc" r={9} />
          <text
            className="cgx-attention__glyph"
            textAnchor="middle"
            dominantBaseline="central"
            y={0.5}
            fontSize={12}
            fontWeight={800}
            aria-hidden
          >
            ?
          </text>
        </g>
      )}
      {suggestion && <WalletGlyph x={10} y={6} color={SVG_COLORS.foreground} />}
      {question ? (
        <text
          x={textX}
          y={chip.h / 2 + 4}
          fontSize={11}
          fontWeight={700}
          fill={SVG_COLORS.foreground}
        >
          {fit(amount + count, 11, room)}
        </text>
      ) : (
        <>
          <text x={textX} y={14} fontSize={10.5} fontWeight={700} fill={SVG_COLORS.foreground}>
            {fit(title, 10.5, room)}
          </text>
          <text x={textX} y={27} fontSize={9.5} fill={SVG_COLORS.muted}>
            {fit(detail, 9.5, room)}
          </text>
        </>
      )}
    </g>
  );
}

/** The amounts edges carry, in the column gaps; left out when zoomed far out. */
export function TimelineEdgeAmounts({
  timeline,
  scale,
  formatAmount,
}: {
  timeline: TimelineLayout;
  scale: number;
  formatAmount: (sats: number) => string;
}) {
  if (scale < AMOUNT_MIN_SCALE) return null;
  return (
    <g data-testid="timeline-edge-amounts" style={{ pointerEvents: 'none' }}>
      {timeline.edgeAmounts.map((amount) => (
        <text
          key={amount.key}
          data-testid="edge-amount"
          x={amount.x}
          y={amount.y}
          textAnchor="end"
          fontSize={TIMELINE_AMOUNT_FONT}
          fontWeight={600}
          fill={SVG_COLORS.muted}
          stroke={SVG_COLORS.background}
          strokeWidth={3}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          {formatAmount(amount.sats)}
        </text>
      ))}
    </g>
  );
}

/**
 * Why following coins from a box failed, beside the side it was started from, so the answer
 * appears where the user clicked rather than only in the status line.
 */
export function NodeNotice({
  notice,
  box,
}: {
  notice: { side: 'input' | 'output'; message: string };
  box: { x: number; y: number; w: number; h: number };
}) {
  const w = Math.min(260, textWidth(notice.message, 10) + 18);
  const x = notice.side === 'input' ? box.x - 20 - w : box.x + box.w + 20;
  const y = box.y + box.h / 2 + 14;
  return (
    <g
      data-testid="node-notice"
      role="status"
      transform={`translate(${x},${y})`}
      style={{ pointerEvents: 'none' }}
    >
      <rect
        width={w}
        height={22}
        rx={6}
        fill={SVG_COLORS.surfaceElevated}
        stroke={SVG_COLORS.medium}
        strokeWidth={1.2}
        filter="url(#glow-medium)"
      />
      <text x={9} y={14.5} fontSize={10} fontWeight={600} fill={SVG_COLORS.foreground}>
        {fit(notice.message, 10, w - 14)}
      </text>
    </g>
  );
}

/** Black box lanes: the balance as a step line with its events, and the deposit and
 * withdrawal edges between the box and the wallet transactions. Drawn under the boxes. */
export function TimelineBoxLanes({
  timeline,
  formatAmount,
}: {
  timeline: TimelineLayout;
  formatAmount: (sats: number) => string;
}) {
  const { t } = useTranslation();
  if (!timeline.boxes.length) return null;
  return (
    <g data-testid="timeline-boxes" style={{ pointerEvents: 'none' }}>
      <defs>
        {timeline.boxes.map((box, i) => (
          <marker
            key={box.laneId}
            id={`cgx-box-arrow-${i}`}
            viewBox="0 0 8 8"
            refX={7}
            refY={4}
            markerWidth={7}
            markerHeight={7}
            orient="auto-start-reverse"
          >
            <path d="M0,0 L8,4 L0,8 z" fill={box.color} />
          </marker>
        ))}
      </defs>
      {timeline.boxes.map((box, i) => {
        const line = box.points.map((p) => `${p.x},${p.y}`).join(' L');
        return (
          <g key={box.laneId} data-testid="timeline-box" data-lane={box.laneId}>
            <path
              d={`M${box.points[0]!.x},${box.baseY} L${line} L${box.points.at(-1)!.x},${box.baseY} Z`}
              fill={box.color}
              fillOpacity={0.14}
            />
            <path d={`M${line}`} fill="none" stroke={box.color} strokeWidth={2} />
            {box.events.map((event, j) => (
              <circle
                key={j}
                cx={event.x}
                cy={event.y}
                r={event.direction === 'inside' ? 2.5 : 3.5}
                fill={event.direction === 'inside' ? SVG_COLORS.surfaceElevated : box.color}
                stroke={box.color}
              />
            ))}
            {box.edges.map((edge) => (
              <g
                key={`${edge.txid}:${edge.direction}`}
                data-testid="timeline-box-edge"
                data-direction={edge.direction}
              >
                <title>
                  {edge.direction === 'in'
                    ? t('graph.box.paidIn', {
                        amount: formatAmount(edge.sats),
                        defaultValue: 'Paid in {{amount}}',
                      })
                    : t('graph.box.withdrawn', {
                        amount: formatAmount(edge.sats),
                        defaultValue: 'Withdrawn {{amount}}',
                      })}
                </title>
                <path
                  d={cubic(edge.from, edge.to, true)}
                  fill="none"
                  stroke={box.color}
                  strokeWidth={1.8}
                  strokeOpacity={0.85}
                  strokeDasharray="5 3"
                  markerEnd={`url(#cgx-box-arrow-${i})`}
                />
              </g>
            ))}
          </g>
        );
      })}
      {timeline.laneTransfers?.map((transfer, i) => (
        <g
          key={`${transfer.fromLaneId}>${transfer.toLaneId}:${i}`}
          data-testid="timeline-lane-transfer"
          data-from={transfer.fromLaneId}
          data-to={transfer.toLaneId}
        >
          <title>
            {transfer.sats !== undefined
              ? t('graph.box.transfer', {
                  amount: formatAmount(transfer.sats),
                  defaultValue: 'Paid to your other account {{amount}}',
                })
              : t('graph.box.transferUnknown', {
                  defaultValue: 'Paid to your other account',
                })}
          </title>
          <path
            d={cubic(transfer.from, transfer.to, true)}
            fill="none"
            stroke={transfer.color}
            strokeWidth={1.8}
            strokeOpacity={0.85}
            strokeDasharray="2 3"
            markerEnd={`url(#cgx-box-arrow-${Math.max(
              0,
              timeline.boxes.findIndex((box) => box.laneId === transfer.fromLaneId),
            )})`}
          />
        </g>
      ))}
    </g>
  );
}
