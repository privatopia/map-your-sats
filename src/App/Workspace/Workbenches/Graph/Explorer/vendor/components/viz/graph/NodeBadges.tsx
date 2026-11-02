// Adapted from am-i-exposed (https://github.com/Copexit/am-i-exposed) @ 39c7992. MIT License, Copyright (c) 2026 Copexit.
import { SVG_COLORS } from '../shared/svgConstants';

interface Badge {
  label: string;
  /** Mark color for the pill tint and outline; the label is always foreground (AA on any tint, both themes). */
  color: string;
}

/** Badge text size: readable at the default zoom. */
const BADGE_FONT = 11;
export const BADGE_H = 16;
/** Approximate advance of one bold badge character at BADGE_FONT. */
const BADGE_CHAR_W = 7;

type BadgeInputs = {
  isCoinJoin: boolean;
  coinJoinType?: string;
  isOfac?: boolean;
  /** Provider badges (GraphStyleProvider.nodeBadges), drawn before the built-in ones. */
  extraBadges?: readonly Badge[];
  isUnconfirmed?: boolean;
  unconfirmedLabel?: string;
};

/** The badges of one node, provider badges first. */
export function nodeBadgeList({
  isCoinJoin,
  coinJoinType,
  isOfac,
  extraBadges,
  isUnconfirmed,
  unconfirmedLabel,
}: BadgeInputs): Badge[] {
  const badges: Badge[] = [...(extraBadges ?? [])];
  if (isCoinJoin) badges.push({ label: coinJoinType ?? 'CJ', color: SVG_COLORS.good });
  if (isOfac) badges.push({ label: 'OFAC', color: SVG_COLORS.critical });
  if (isUnconfirmed)
    badges.push({ label: unconfirmedLabel ?? 'Unconfirmed', color: SVG_COLORS.medium });
  return badges;
}

/** Width of a badge row, so the text beside it can stop short of it. */
export function badgesWidth(badges: readonly Badge[]): number {
  return badges.reduce((total, badge) => total + badge.label.length * BADGE_CHAR_W + 13, 0);
}

interface NodeBadgesProps extends BadgeInputs {
  nodeX: number;
  /** Top of the badge row. */
  y: number;
  nodeWidth: number;
  /** Space kept clear at the right edge (the heat-map sparkline). */
  rightInset?: number;
}

export function NodeBadges({
  nodeX,
  y,
  nodeWidth,
  isCoinJoin,
  coinJoinType,
  isOfac,
  extraBadges,
  isUnconfirmed,
  unconfirmedLabel,
  rightInset = 0,
}: NodeBadgesProps) {
  const badges = nodeBadgeList({
    isCoinJoin,
    coinJoinType,
    isOfac,
    extraBadges,
    isUnconfirmed,
    unconfirmedLabel,
  });
  if (badges.length === 0) return null;

  // Pre-compute badge positions (right-to-left) using a pure reduce
  const reversed = [...badges].reverse();
  const positioned = reversed.reduce<Array<Badge & { x: number; tw: number }>>((acc, b) => {
    const tw = b.label.length * BADGE_CHAR_W + 10;
    const prevX = acc.at(-1)?.x ?? nodeX + nodeWidth - 3 - rightInset;
    const x = prevX - tw - 3;
    acc.push({ ...b, x, tw });
    return acc;
  }, []);

  return (
    <g style={{ pointerEvents: 'none' }}>
      {positioned.map((b) => (
        <g key={`${b.label}-${b.x}`} data-testid="node-badge" transform={`translate(${b.x}, ${y})`}>
          <rect
            width={b.tw}
            height={BADGE_H}
            rx={BADGE_H / 2}
            fill={b.color}
            fillOpacity={0.2}
            stroke={b.color}
            strokeWidth={0.75}
          />
          <text
            x={b.tw / 2}
            y={BADGE_H / 2 + 4}
            textAnchor="middle"
            fontSize={BADGE_FONT}
            fontWeight="bold"
            fill={SVG_COLORS.foreground}
          >
            {b.label}
          </text>
        </g>
      ))}
    </g>
  );
}
