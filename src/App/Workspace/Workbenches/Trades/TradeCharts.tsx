import { useState, type ReactNode } from 'react';
import { Text } from '@visx/text';
import type { ChartPoint, LedgerCharts } from '../../../../Core/Workspace/Trades/ledgerQuery';
import { fiat, percent } from './tradesView';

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

function scaleFor(times: number[], values: number[], includeZero: boolean): Scale {
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  let v0 = Math.min(...values, ...(includeZero ? [0] : []));
  let v1 = Math.max(...values, ...(includeZero ? [0] : []));
  if (v0 === v1) {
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

const yearMonth = (time: number) => new Date(time).toISOString().slice(0, 7);

function Axes({ scale, format }: { scale: Scale; format: (value: number) => string }) {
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
            {format(tick)}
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
  Math.abs(value) >= 1000
    ? `€${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k`
    : fiat(value, 'EUR', 0);

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <figure className="trade-chart is-empty">
      <figcaption>
        <span>{title}</span>
      </figcaption>
      <p className="small muted">{text}</p>
    </figure>
  );
}

const describeDate = (time: number) => new Date(time).toISOString().slice(0, 10);

type HoverProps = (text: string) => { onPointerEnter: () => void; onPointerLeave: () => void };

function HoldingsChart({
  holdings,
  hover,
  point,
}: {
  holdings: LedgerCharts['holdings'];
  hover?: string;
  point: HoverProps;
}) {
  const scale = scaleFor(
    holdings.map((entry) => entry.time),
    holdings.map((entry) => entry.value),
    true,
  );
  const last = holdings.at(-1)!;
  return (
    <ChartFrame
      title="Net BTC bought"
      summary={`${last.value.toFixed(8)} BTC after ${holdings.length} trades`}
      hover={hover}
    >
      <Axes scale={scale} format={(value) => value.toFixed(value >= 1 ? 1 : 2)} />
      <path className="trade-chart-line" d={path(holdings, scale, true)} />
      {holdings.map((entry, index) => (
        <circle
          key={index}
          className="trade-chart-hit"
          cx={scale.x(entry.time)}
          cy={scale.y(entry.value)}
          r={8}
          {...point(`${describeDate(entry.time)}: ${entry.value.toFixed(8)} BTC`)}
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
  format: (value: number) => string;
  describe: (entry: LedgerCharts['trades'][number]) => string;
  hover?: string;
  point: HoverProps;
  legend: ReactNode;
}) {
  const all = [...entries, ...market];
  const scale = scaleFor(
    all.map((entry) => entry.time),
    all.map((entry) => entry.value),
    zero,
  );
  return (
    <ChartFrame title={title} summary={summary} hover={hover} legend={legend}>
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
      {entries.map((entry) => (
        <g key={entry.id} {...point(describe(entry))}>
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
  const [hover, setHover] = useState<{ chart: string; text: string }>();
  const hoverFor = (chart: string) => (hover?.chart === chart ? hover.text : undefined);
  const { holdings, trades, market, premiums } = charts;
  const pointFor =
    (chart: string): HoverProps =>
    (text) => ({
      onPointerEnter: () => setHover({ chart, text }),
      onPointerLeave: () => setHover(undefined),
    });
  const legend = (
    <p className="trade-chart-legend small">
      <span>
        <svg width="10" height="10" aria-hidden="true">
          <circle className="trade-chart-mark is-buy" cx="5" cy="5" r="4" />
        </svg>
        Buy
      </span>
      <span>
        <svg width="10" height="10" aria-hidden="true">
          <path className="trade-chart-mark is-sell" d="M5,0.5L9.5,5L5,9.5L0.5,5Z" />
        </svg>
        Sell
      </span>
      {market.length > 0 && (
        <span>
          <svg width="14" height="10" aria-hidden="true">
            <line className="trade-chart-market" x1="0" x2="14" y1="5" y2="5" />
          </svg>
          Market price
        </span>
      )}
    </p>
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
        <Empty title="Net BTC bought" text="Appears once dated trades have a BTC amount." />
      )}
      {trades.length ? (
        <MarkerChart
          title="Price per BTC"
          summary={`${trades.length} trades${market.length ? ' with the market price' : ''}`}
          entries={trades}
          market={market}
          zero={false}
          format={compactFiat}
          describe={(entry) =>
            `${describeDate(entry.time)}: ${entry.kind === 'buy' ? 'bought' : 'sold'} at ${fiat(entry.value, 'EUR', 0)}`
          }
          hover={hoverFor('prices')}
          point={pointFor('prices')}
          legend={legend}
        />
      ) : (
        <Empty title="Price per BTC" text="Appears once trades have a fiat and a BTC amount." />
      )}
      {premiums.length ? (
        <MarkerChart
          title="Premium"
          summary={`${premiums.length} trades with a premium`}
          entries={premiums}
          zero
          format={(value) => `${value.toFixed(0)}%`}
          describe={(entry) => `${describeDate(entry.time)}: ${percent(entry.value)}`}
          hover={hoverFor('premiums')}
          point={pointFor('premiums')}
          legend={legend}
        />
      ) : (
        <Empty
          title="Premium"
          text="Appears once trades have a premium, entered or derived from a price source."
        />
      )}
    </div>
  );
}
