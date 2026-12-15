import {
  ArrowLeftRight,
  Coins,
  Droplet,
  Landmark,
  Vault,
  Zap,
  type LucideProps,
} from 'lucide-react';
import type { BlackBoxKind } from '../../../Core/Workspace/Counterparties/ownAccounts';
import { currentColorTheme, type ColorTheme } from '../../colorTheme';

const ICONS: Record<BlackBoxKind, (props: LucideProps) => React.ReactNode> = {
  exchange: Landmark,
  lightning: Zap,
  liquid: Droplet,
  ecash: Coins,
  custodial: Vault,
  'other-asset': ArrowLeftRight,
};

/** The icon of a kind of own account; decorative unless given a label. */
export function BlackBoxKindIcon({
  kind,
  size = 14,
  label,
}: {
  kind: BlackBoxKind;
  size?: number;
  label?: string;
}) {
  const Icon = ICONS[kind];
  return label ? (
    <Icon size={size} role="img" aria-label={label} />
  ) : (
    <Icon size={size} aria-hidden="true" />
  );
}

/** Per-theme kind colours, mirrored by the --color-box-* tokens in tokens.css. Each is at least
 * 4.5:1 on its theme's surfaces and differs from the provenance class colours; the kind is
 * always named or drawn with its icon too. */
export const BLACK_BOX_KIND_COLORS: Record<ColorTheme, Record<BlackBoxKind, string>> = {
  light: {
    exchange: '#3f51b5',
    lightning: '#7342b8',
    liquid: '#0b6e7a',
    ecash: '#2a7230',
    custodial: '#8a4b2f',
    'other-asset': '#a03279',
  },
  dark: {
    exchange: '#a9b4ff',
    lightning: '#d0b0ff',
    liquid: '#6fd0d8',
    ecash: '#86dca0',
    custodial: '#f0a07a',
    'other-asset': '#f4a6dc',
  },
};

/** Kind colours for drawing in the given theme, as the Flow lanes take them. */
export function blackBoxKindColors(
  theme: ColorTheme = currentColorTheme(),
): Record<BlackBoxKind, string> {
  return BLACK_BOX_KIND_COLORS[theme];
}

/** The same colour as a CSS custom property, so styled elements follow theme changes. */
export const blackBoxKindCssColor = (kind: BlackBoxKind) => `var(--color-box-${kind})`;
