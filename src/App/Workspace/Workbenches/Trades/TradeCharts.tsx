import { getLocale, useTranslation, useLocale } from '../../../i18n';
import { useState, type ReactNode } from 'react';
import { Text } from '@visx/text';
import type { ChartPoint, LedgerCharts } from '../../../../Core/Workspace/Trades/ledgerQuery';
import { displayDay, fiat as fiatText, percent } from './tradesView';
import { useTradesFormat } from './useTradesFormat';

/**
 * Three small charts drawn as plain SVG with visx text: net BTC bought over time, trade
 * prices (with the market price when a price source is available) and premiums. Each has a
 * single value axis; buys and sells differ in shape as well as colour.
 */

const WIDTH = 360;
const HEIGHT = 168;
const PAD = { top: 12, right: 12, bottom: 24, left: 56 };
const PLOT_W = WIDTH - PAD.left - PAD.right;
const PLOT_H = HEIGHT - PAD.top - PAD.bottom;
/** The premium chart spans at least one percentage point. */
const PREMIUM_MIN_SPAN = 1;

interface Scale {
  x: (time: number) => number;
  y: (value: number) => number;
  ticks: number[];
  span: [number, number];
}

function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) return [min];
  const step = 10 ** Math.floor(Math.log10((max - min) / count));
  const nice =
    [1, 2, 2.5, 5, 10].map((m) => m * step).find((s) => (max - min) / s <= count) ?? step * 10;
  const ticks: number[] = [];
  for (let value = Math.ceil(min / nice) * nice; value <= max + nice * 1e-9; value += nice)
    ticks.push(Number(value.toFixed(10)));
  return ticks;
}

/** `minSpan`: the smallest value range shown, so tiny differences are not magnified to fill
 * the plot. The range widens around its midpoint and so keeps zero when it held it. */
function scaleFor(times: number[], values: number[], includeZero: boolean, minSpan = 0): Scale {
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  let v0 = Math.min(...values, ...(includeZero ? [0] : []));
  let v1 = Math.max(...values, ...(includeZero ? [0] : []));
  if (v1 - v0 < minSpan) {
    const middle = (v0 + v1) / 2;
    v0 = middle - minSpan / 2;
    v1 = middle + minSpan / 2;
  }
  // Prices derived from different trade sizes can differ only by rounding. Expand
  // that range so the tick interval can be represented at this magnitude.
  if (v1 - v0 <= 8 * Number.EPSILON * Math.max(Math.abs(v0), Math.abs(v1))) {
    v0 -= Math.abs(v0) * 0.1 || 1;
    v1 += Math.abs(v1) * 0.1 || 1;
  }
  const pad = (v1 - v0) * 0.08;
  if (!includeZero || v0 < 0) v0 -= pad;
  v1 += pad;
  return {
    x: (time) => PAD.left + (t1 === t0 ? PLOT_W / 2 : ((time - t0) / (t1 - t0)) * PLOT_W),
    y: (value) => PAD.top + PLOT_H - ((value - v0) / (v1 - v0)) * PLOT_H,
    ticks: niceTicks(v0, v1),
    span: [t0, t1],
  };
}

// `|| 0` turns a negative zero tick into "0", never "-0".
const fixed = (value: number, digits: number) =>
  (value || 0).toLocaleString(getLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  });
const yearMonth = (time: number) => new Date(time).toISOString().slice(0, 7);

/** Decimals that tell the ticks apart, so 0.5% and 1% never both read "1%". Works on the
 * value, not its string, which is in exponent notation below 1e-6 (12 sats: "2e-8"). */
function tickDigits(ticks: readonly number[]) {
  for (let digits = 0; digits < 8; digits++)
    if (ticks.every((tick) => Math.abs(Number(tick.toFixed(digits)) - tick) < 1e-12)) return digits;
  return 8;
}

function Axes({
  scale,
  format,
}: {
  scale: Scale;
  format: (value: number, digits: number) => string;
}) {
  const digits = tickDigits(scale.ticks);
  return (
    <g className="trade-chart-axes">
      {scale.ticks.map((tick) => (
        <g key={tick}>
          <line
            className="trade-chart-grid"
            x1={PAD.left}
            x2={WIDTH - PAD.right}
            y1={scale.y(tick)}
            y2={scale.y(tick)}
          />
          <Text
            className="trade-chart-label"
            x={PAD.left - 6}
            y={scale.y(tick)}
            textAnchor="end"
            verticalAnchor="middle"
          >
            {format(tick, digits)}
          </Text>
        </g>
      ))}
      <Text className="trade-chart-label" x={PAD.left} y={HEIGHT - 6} textAnchor="start">
        {yearMonth(scale.span[0])}
      </Text>
      {scale.span[1] !== scale.span[0] && (
        <Text className="trade-chart-label" x={WIDTH - PAD.right} y={HEIGHT - 6} textAnchor="end">
          {yearMonth(scale.span[1])}
        </Text>
      )}
    </g>
  );
}

const path = (points: readonly ChartPoint[], scale: Scale, step = false) =>
  points
    .map((point, index) => {
      const x = scale.x(point.time).toFixed(1);
      const y = scale.y(point.value).toFixed(1);
      if (!index) return `M${x},${y}`;
      return step ? `H${x}V${y}` : `L${x},${y}`;
    })
    .join('');

/** Buy: circle. Sell: diamond. Both carry a surface ring so overlapping marks stay apart. */
function Marker({ x, y, kind }: { x: number; y: number; kind: 'buy' | 'sell' }) {
  return kind === 'buy' ? (
    <circle className="trade-chart-mark is-buy" cx={x} cy={y} r={4.5} />
  ) : (
    <path
      className="trade-chart-mark is-sell"
      d={`M${x},${y - 5.5}L${x + 5.5},${y}L${x},${y + 5.5}L${x - 5.5},${y}Z`}
    />
  );
}

function ChartFrame({
  title,
  summary,
  hover,
  children,
  legend,
}: {
  title: string;
  summary: string;
  hover?: string;
  children: ReactNode;
  legend?: ReactNode;
}) {
  return (
    <figure className="trade-chart">
      <figcaption>
        <span>{title}</span>
        <span className="trade-chart-hover" aria-live="polite">
          {hover}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`${title}: ${summary}`}>
        {children}
      </svg>
      {legend}
    </figure>
  );
}

const compactFiat = (value: number) =>
  getLocale() === 'de' && Math.abs(value) >= 1000
    ? (value / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' Tsd. €'
    : Math.abs(value) >= 1000
      ? `€${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k`
      : fiatText(value, 'EUR', 0);

function Empty({ title, text }: { title: string; text: string }) {
  const t = useTranslation();
  return (
    <figure className="trade-chart is-empty">
      <figcaption>
        <span>{title}</span>
      </figcaption>
      <p className="small muted">{t(text)}</p>
    </figure>
  );
}

const describeDate = (time: number) => displayDay(new Date(time).toISOString());

/** Pointer handlers that make the point at `index` the chart's hovered one. */
type HoverProps = (index: number) => { onPointerEnter: () => void; onPointerLeave: () => void };

function HoldingsChart({
  holdings,
  hover,
  point,
}: {
  holdings: LedgerCharts['holdings'];
  /** The hovered point's index. */
  hover?: number;
  point: HoverProps;
}) {
  const t = useTranslation();
  // BTC amounts are masked while privacy mode is on.
  const { privateText } = useTradesFormat();
  const btcValue = (value: number, digits: number) => privateText(fixed(value, digits));
  const describe = (entry: ChartPoint) =>
    `${describeDate(entry.time)}: ${btcValue(entry.value, 8)} BTC`;
  const hovered = hover === undefined ? undefined : holdings[hover];
  const scale = scaleFor(
    holdings.map((entry) => entry.time),
    holdings.map((entry) => entry.value),
    true,
  );
  const last = holdings.at(-1)!;
  return (
    <ChartFrame
      title={t('Net BTC bought')}
      summary={t(
        holdings.length === 1
          ? '{amount} BTC after one trade'
          : '{amount} BTC after {count} trades',
        { amount: btcValue(last.value, 8), count: holdings.length },
      )}
      hover={hovered && describe(hovered)}
    >
      <Axes scale={scale} format={btcValue} />
      <path className="trade-chart-line" d={path(holdings, scale, true)} />
      {holdings.map((entry, index) => (
        <circle
          key={index}
          className="trade-chart-hit"
          cx={scale.x(entry.time)}
          cy={scale.y(entry.value)}
          r={8}
          {...point(index)}
        />
      ))}
    </ChartFrame>
  );
}

function MarkerChart({
  title,
  summary,
  entries,
  market = [],
  zero,
  minSpan,
  format,
  describe,
  hover,
  point,
  legend,
}: {
  title: string;
  summary: string;
  entries: LedgerCharts['trades'];
  market?: readonly ChartPoint[];
  zero: boolean;
  minSpan?: number;
  format: (value: number, digits: number) => string;
  describe: (entry: LedgerCharts['trades'][number]) => string;
  /** The hovered entry's index. */
  hover?: number;
  point: HoverProps;
  legend: ReactNode;
}) {
  const all = [...entries, ...market];
  const scale = scaleFor(
    all.map((entry) => entry.time),
    all.map((entry) => entry.value),
    zero,
    minSpan,
  );
  const hovered = hover === undefined ? undefined : entries[hover];
  return (
    <ChartFrame
      title={title}
      summary={summary}
      hover={hovered && describe(hovered)}
      legend={legend}
    >
      <Axes scale={scale} format={format} />
      {zero && (
        <line
          className="trade-chart-zero"
          x1={PAD.left}
          x2={WIDTH - PAD.right}
          y1={scale.y(0)}
          y2={scale.y(0)}
        />
      )}
      {market.length > 1 && <path className="trade-chart-market" d={path(market, scale)} />}
      {entries.map((entry, index) => (
        <g key={entry.id} {...point(index)}>
          <Marker x={scale.x(entry.time)} y={scale.y(entry.value)} kind={entry.kind} />
          <circle
            className="trade-chart-hit"
            cx={scale.x(entry.time)}
            cy={scale.y(entry.value)}
            r={8}
          />
        </g>
      ))}
    </ChartFrame>
  );
}

export function TradeCharts({ charts }: { charts: LedgerCharts }) {
  const locale = useLocale();
  const t = useTranslation();
  // Amounts and prices are masked while privacy mode is on; percentages stay.
  const { fiat, privateText } = useTradesFormat();
  // The hovered point, not its text, so the text follows privacy mode and the language.
  const [hover, setHover] = useState<{ chart: string; index: number }>();
  const hoverFor = (chart: string) => (hover?.chart === chart ? hover.index : undefined);
  const { holdings, trades, market, premiums } = charts;
  const pointFor =
    (chart: string): HoverProps =>
    (index) => ({
      onPointerEnter: () => setHover({ chart, index }),
      onPointerLeave: () => setHover(undefined),
    });
  const legend = (withMarket: boolean) => (
    <ul className="trade-chart-legend small">
      <li>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <circle className="trade-chart-mark is-buy" cx="5" cy="5" r="4" />
        </svg>
        {t('Buy')}
      </li>
      <li>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path className="trade-chart-mark is-sell" d="M5,0.5L9.5,5L5,9.5L0.5,5Z" />
        </svg>
        {t('Sell')}
      </li>
      {withMarket && (
        <li>
          <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden="true">
            <line className="trade-chart-market" x1="0" x2="14" y1="5" y2="5" />
          </svg>
          {t('Market price')}
        </li>
      )}
    </ul>
  );
  return (
    <div className="trade-charts">
      {holdings.length ? (
        <HoldingsChart
          holdings={holdings}
          hover={hoverFor('holdings')}
          point={pointFor('holdings')}
        />
      ) : (
        <Empty title={t('Net BTC bought')} text="Appears once dated trades have a BTC amount." />
      )}
      {trades.length ? (
        <MarkerChart
          title={t('Price per BTC')}
          summary={
            t(trades.length === 1 ? '{count} trade' : '{count} trades', { count: trades.length }) +
            (market.length ? t(' with the market price') : '')
          }
          entries={trades}
          market={market}
          zero={false}
          format={(value) => privateText(compactFiat(value))}
          describe={(entry) =>
            t(entry.kind === 'buy' ? '{date}: bought at {price}' : '{date}: sold at {price}', {
              date: describeDate(entry.time),
              price: fiat(entry.value, 'EUR', 0, locale),
            })
          }
          hover={hoverFor('prices')}
          point={pointFor('prices')}
          legend={legend(market.length > 0)}
        />
      ) : (
        <Empty
          title={t('Price per BTC')}
          text="Appears once trades have a fiat and a BTC amount."
        />
      )}
      {premiums.length ? (
        <MarkerChart
          title={t('Premium')}
          summary={t(
            premiums.length === 1
              ? '{count} trade with a premium'
              : '{count} trades with a premium',
            { count: premiums.length },
          )}
          entries={premiums}
          zero
          minSpan={PREMIUM_MIN_SPAN}
          format={(value, digits) => `${fixed(value, digits)}%`}
          describe={(entry) => `${describeDate(entry.time)}: ${percent(entry.value, locale)}`}
          hover={hoverFor('premiums')}
          point={pointFor('premiums')}
          legend={legend(false)}
        />
      ) : (
        <Empty
          title={t('Premium')}
          text="Appears once trades have a premium, entered or derived from a price source."
        />
      )}
    </div>
  );
}
