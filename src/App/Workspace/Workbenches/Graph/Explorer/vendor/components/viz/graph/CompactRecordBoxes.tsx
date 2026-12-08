import type { CompactRecords } from '../../../../explorerContract';
import type { Box } from './layout';
import { memo, useContext, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { BoardOwnership, BoardSelection } from '../../../../boardSelection';
import { useTranslation } from '../../../../../../../../i18n';
import { usePrivate } from '../../../../../../../../privacyMode';
import type { useNodeDragging } from './useNodeDragging';

type Translate = ReturnType<typeof useTranslation>;

/** Record copy arrives in English; each " · " part is translated, values included. */
function recordText(
  t: Translate,
  text: string | undefined,
  values?: Record<string, string | number>,
) {
  if (!text) return '';
  const translated =
    values &&
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        typeof value === 'string' ? t(value) : value,
      ]),
    );
  return text
    .split(' · ')
    .map((part) => t(part, translated))
    .join(' · ');
}

export const CompactRecordBoxes = memo(function CompactRecordBoxes({
  records,
  left,
  right,
  top,
  bottom,
  overview,
  positions,
  transactions,
  formatAmount,
  drag,
  onLaneActivate,
  onOpenBooking,
}: {
  records: CompactRecords;
  left: number;
  right: number;
  top: number;
  bottom: number;
  overview: boolean;
  positions: ReadonlyMap<string, Box>;
  transactions: ReadonlyMap<string, Box>;
  formatAmount: (sats: number) => string;
  drag: Pick<
    ReturnType<typeof useNodeDragging>,
    'handleNodeMouseDown' | 'handleNodeTouchStart' | 'justDraggedRef'
  >;
  onLaneActivate?: (lane: string) => void;
  onOpenBooking?: (id: string) => void;
}) {
  const shared = useContext(BoardSelection);
  const decide = useContext(BoardOwnership);
  const t = useTranslation();
  const mask = usePrivate();
  const arrow = useId();
  // The muted address whose ownership question is open, and the box to refocus afterwards.
  const [asking, setAsking] = useState<string>();
  const askedFrom = useRef<SVGGElement | null>(null);
  const firstAnswer = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) firstAnswer.current?.focus();
  }, [asking]);
  const question = asking
    ? records.nodes.find((n) => n.id === asking && n.unconfirmed && n.ownershipChoice)
    : undefined;
  const questionPos = question && positions.get(question.id);
  const closeQuestion = (refocus: boolean) => {
    setAsking(undefined);
    if (refocus) askedFrom.current?.focus();
  };
  return (
    <g
      className={overview ? 'cgx-records cgx-records--overview' : 'cgx-records'}
      aria-label={t('Workspace records')}
    >
      <defs>
        <marker
          id={arrow}
          viewBox="0 0 8 8"
          markerWidth="7"
          markerHeight="7"
          refX="7"
          refY="4"
          orient="auto-start-reverse"
        >
          <path d="M0 0 L8 4 L0 8 Z" fill="var(--color-accent)" />
        </marker>
      </defs>
      {records.links.map((link) => {
        const a = positions.get(link.from),
          b = positions.get(link.to) ?? transactions.get(link.to);
        if (!a || !b) return null;
        if (
          Math.max(a.x + a.w, b.x + b.w) < left ||
          Math.min(a.x, b.x) > right ||
          Math.max(a.y + a.h, b.y + b.h) < top ||
          Math.min(a.y, b.y) > bottom
        )
          return null;
        const forward = link.flow || a.x <= b.x;
        const x1 = a.x + (forward ? a.w : 0),
          x2 = b.x + (forward ? 0 : b.w);
        const y1 = a.y + a.h / 2,
          y2 = b.y + b.h / 2,
          mid = (x1 + x2) / 2;
        // A matched withdrawal/deposit connects above the address cards on its row.
        const channel = b.x - 28;
        const d =
          link.path && (link.path !== 'chain' || a.y !== b.y)
            ? `M ${a.x + a.w / 2} ${a.y} v -14 H ${channel} V ${b.y - 14} H ${b.x + b.w / 2} V ${b.y}`
            : `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
        return (
          <path
            key={[link.from, link.to, link.path].join('|')}
            data-path={link.path}
            className={
              link.flow || (link.path && link.path !== 'anchor')
                ? 'cgx-record-link cgx-venue-flow'
                : 'cgx-record-link'
            }
            markerStart={link.bookingFlow === 'in' ? 'url(#' + arrow + ')' : undefined}
            markerEnd={
              link.flow || link.path || link.bookingFlow === 'out'
                ? 'url(#' + arrow + ')'
                : undefined
            }
            d={d}
          >
            <title>{recordText(t, link.label)}</title>
          </path>
        );
      })}
      {records.nodes.map((node) => {
        const pos = positions.get(node.id)!;
        if (!pos || pos.x + pos.w < left || pos.x > right || pos.y + pos.h < top || pos.y > bottom)
          return null;
        const ref = node.reference;
        const selectable = !!(shared && ref);
        const asks = !!(decide && node.unconfirmed && node.ownershipChoice);
        const draggable = { txid: node.id, x: pos.x, y: pos.y };
        const open =
          node.bookingId && onOpenBooking
            ? () => onOpenBooking(node.bookingId!)
            : node.laneId && onLaneActivate
              ? () => onLaneActivate(node.laneId!)
              : undefined;
        const amount = node.sats === undefined ? '' : formatAmount(node.sats);
        // Names, addresses and txids are hidden in privacy mode; English copy is not.
        const fullLabel = node.translateLabel
          ? t(node.label)
          : node.copyLabel
            ? node.label
            : mask(node.label);
        const label =
          fullLabel.length > 23 ? fullLabel.slice(0, 12) + '…' + fullLabel.slice(-8) : fullLabel;
        const detail = recordText(t, node.detail, node.detailValues);
        const asked = recordText(t, node.question);
        const venue = !!node.endpointName;
        const directionLabel =
          node.venue?.section.toUpperCase() ?? (node.column === 0 ? 'OUT' : 'IN');
        // IN and OUT are the same short codes as the legend's badges.
        const venueName =
          node.endpointName === undefined || node.endpointName === node.label
            ? fullLabel
            : mask(node.endpointName);
        const outgoingStar = venue && directionLabel === 'OUT';
        // Only an imported wallet gets a colour; a confirmed address outside one stays plain.
        const wallet = !!(node.mine && node.color);
        const ownership = node.ownershipLabel ? mask(node.ownershipLabel) : '';
        const shortOwnership = ownership.length > 24 ? ownership.slice(0, 23) + '…' : ownership;
        const spokenOwnership =
          node.mine && !wallet ? [t('Yours'), ownership].filter(Boolean).join(' · ') : ownership;
        const description = [
          fullLabel,
          venue ? venueName + ' ' + directionLabel : undefined,
          detail,
          amount,
          asked,
          node.note && mask(node.note),
          node.balanceAt,
          spokenOwnership,
        ]
          .filter(Boolean)
          .join(', ');
        return (
          <g
            key={node.id}
            data-record-kind={node.kind}
            data-mine={wallet || undefined}
            style={wallet ? ({ '--cgx-ownership': node.color } as CSSProperties) : undefined}
            data-context={node.unconfirmed || undefined}
            data-question={node.question || undefined}
            transform={`translate(${pos.x} ${pos.y})`}
            role={open || selectable || asks ? 'button' : 'img'}
            data-movement={node.movementId}
            data-endpoint={venue || undefined}
            aria-pressed={selectable ? shared.has(ref) : undefined}
            aria-haspopup={asks ? 'true' : undefined}
            aria-expanded={asks ? asking === node.id : undefined}
            tabIndex={open || selectable || asks ? 0 : undefined}
            aria-label={description}
            onMouseDown={(e) => drag.handleNodeMouseDown(e, draggable)}
            onTouchStart={(e) => drag.handleNodeTouchStart(e, draggable)}
            onClick={(e) => {
              if (drag.justDraggedRef.current) return;
              if (asks && !shared?.mode && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                e.stopPropagation();
                askedFrom.current = e.currentTarget;
                setAsking(asking === node.id ? undefined : node.id);
                return;
              }
              if (selectable && (!open || shared.mode || e.ctrlKey || e.metaKey || e.shiftKey)) {
                e.stopPropagation();
                shared.toggle(ref);
                return;
              }
              if (open) {
                e.stopPropagation();
                open();
              }
            }}
            onKeyDown={(e) => {
              if ((open || selectable || asks) && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                e.stopPropagation();
                if (asks && !shared?.mode && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                  askedFrom.current = e.currentTarget;
                  setAsking(node.id);
                } else if (
                  selectable &&
                  (!open || shared.mode || e.shiftKey || e.ctrlKey || e.metaKey)
                )
                  shared.toggle(ref);
                else open?.();
              }
            }}
          >
            <title>{description}</title>
            {venue ? (
              <>
                <rect width={pos.w} height={pos.h} rx={8} fill="transparent" />
                <polygon
                  transform={outgoingStar ? 'translate(122)' : undefined}
                  className="cgx-venue-star"
                  fill={node.color}
                  points="29,3 36,22 56,22 40,35 46,55 29,43 12,55 18,35 2,22 22,22"
                />
                <text
                  x={outgoingStar ? 116 : 62}
                  textAnchor={outgoingStar ? 'end' : 'start'}
                  y={17}
                  className="cgx-record-title"
                >
                  {venueName.length > 16 ? venueName.slice(0, 15) + '…' : venueName}
                </text>
                <text
                  x={outgoingStar ? 116 : 62}
                  textAnchor={outgoingStar ? 'end' : 'start'}
                  y={37}
                  className="cgx-direction"
                >
                  {directionLabel}
                </text>
                {!overview && (
                  <text
                    x={outgoingStar ? 116 : 62}
                    textAnchor={outgoingStar ? 'end' : 'start'}
                    y={53}
                  >
                    {node.kind === 'booking' ? detail : t('On-chain')}
                  </text>
                )}
                {!overview && (
                  <text
                    x={outgoingStar ? pos.w - 4 : 4}
                    textAnchor={outgoingStar ? 'end' : 'start'}
                    y={70}
                  >
                    {amount}
                  </text>
                )}
              </>
            ) : (
              <rect
                className="cgx-record-box"
                width={pos.w}
                height={pos.h}
                rx={overview ? 3 : 8}
                style={{ stroke: node.mine ? undefined : node.color }}
              />
            )}
            {wallet && overview && (
              <text x={8} y={30} className="cgx-record-title">
                ✓ {shortOwnership}
              </text>
            )}
            {node.question && (
              <g
                aria-hidden="true"
                transform={`translate(${venue ? (outgoingStar ? pos.w - 8 : 50) : pos.w - 10} 6)`}
              >
                <circle r={13} fill="#ffd447" stroke="#795000" />
                <text textAnchor="middle" y={6} className="cgx-question-glyph">
                  ?
                </text>
              </g>
            )}
            {!overview && !venue && (
              <>
                <text x={10} y={ownership ? 16 : 20} className="cgx-record-title">
                  {node.bookmarked ? '★ ' : ''}
                  {wallet ? '✓ ' : ''}
                  {label}
                </text>
                {ownership && (
                  <text x={10} y={33}>
                    {shortOwnership}
                  </text>
                )}
                <text x={10} y={ownership ? 50 : 40}>
                  {detail}
                </text>
                <text x={10} y={ownership && detail ? 66 : 60}>
                  {amount}
                </text>
              </>
            )}
          </g>
        );
      })}
      {question && questionPos && decide && (
        <foreignObject
          x={questionPos.x}
          y={questionPos.y + questionPos.h + 4}
          width={Math.max(questionPos.w, 240)}
          height={44}
        >
          <div
            className="cgx-ownership-question compact-controls"
            role="group"
            aria-label={t('Is {address} yours?', {
              address: mask(question.ownershipChoice!.address),
            })}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') closeQuestion(true);
            }}
          >
            <button
              type="button"
              className="primary"
              ref={firstAnswer}
              onClick={() => {
                decide(question.ownershipChoice!.address, 'confirmed');
                closeQuestion(true);
              }}
            >
              {t('This is mine')}
            </button>
            <button
              type="button"
              aria-pressed={question.ownershipChoice!.status === 'rejected'}
              disabled={question.ownershipChoice!.status === 'rejected'}
              onClick={() => {
                decide(question.ownershipChoice!.address, 'rejected');
                closeQuestion(true);
              }}
            >
              {t('Not mine')}
            </button>
            <button type="button" aria-label={t('Close')} onClick={() => closeQuestion(true)}>
              ×
            </button>
          </div>
        </foreignObject>
      )}
    </g>
  );
});
