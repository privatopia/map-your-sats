import type { FiatCurrency } from '../../../../../Core/Workspace/Trades/tradeDraft';
import { TRADE_FIAT_CURRENCIES } from '../../../../../Core/Workspace/Trades/import/amounts';
import type { DateOrder } from '../../../../../Core/Workspace/Trades/import/dates';
import {
  assignColumn,
  fieldOfColumn,
  KIND_CHOICES,
  MAPPED_COLUMN_FIELDS,
  suggestKind,
  valueKey,
  type AmountUnit,
  type ColumnMapping,
  type KindChoice,
  type MappedColumnField,
} from '../../../../../Core/Workspace/Trades/import/mapped';

export const KIND_CHOICE_LABELS: Record<KindChoice, string> = {
  buy: 'Buy',
  sell: 'Sell',
  withdrawal: 'Withdrawal',
  deposit: 'Deposit',
  fee: 'Fee',
  'buy-sell': 'Buy or sell, by sign',
  'deposit-withdrawal': 'Deposit or withdrawal, by sign',
  ignore: 'Ignore',
};

const DATE_ORDER_LABELS: Record<DateOrder, string> = {
  ymd: 'Year first (2024-01-31)',
  dmy: 'Day first (31.01.2024)',
  mdy: 'Month first (01/31/2024)',
};

const FIXED_KINDS: { value: NonNullable<ColumnMapping['fixedKind']>; label: string }[] = [
  { value: 'buy', label: 'Every row is a buy' },
  { value: 'sell', label: 'Every row is a sell' },
  { value: 'sign', label: 'Positive is a buy, negative a sell' },
  { value: 'withdrawal', label: 'Every row is a withdrawal' },
  { value: 'deposit', label: 'Every row is a deposit' },
];

const TIME_ZONES: readonly string[] = [
  'UTC',
  ...(typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC')
    : []),
];

/** Each column of the file with sample values and the field it maps to. */
export function ImportColumnsTable({
  columns,
  mapping,
  onChange,
}: {
  columns: { header: string; samples: string[] }[];
  mapping: ColumnMapping;
  onChange: (mapping: ColumnMapping) => void;
}) {
  return (
    <div className="trade-import-columns-wrap">
      <table className="trade-import-columns">
        <thead>
          <tr>
            <th scope="col">Column</th>
            <th scope="col">Sample values</th>
            <th scope="col">Maps to</th>
          </tr>
        </thead>
        <tbody>
          {columns.map(({ header, samples }) => {
            const field = fieldOfColumn(mapping, header);
            return (
              <tr key={header} className={field ? undefined : 'is-unmapped'}>
                <th scope="row" className="mono">
                  {header}
                </th>
                <td className="trade-import-samples" title={samples.join('\n')}>
                  {samples.length ? samples.join(' · ') : <span className="muted">empty</span>}
                </td>
                <td>
                  <select
                    aria-label={`Field for column ${header}`}
                    value={field ?? ''}
                    onChange={(event) =>
                      onChange(
                        assignColumn(
                          mapping,
                          header,
                          (event.target.value || undefined) as MappedColumnField | undefined,
                        ),
                      )
                    }
                  >
                    <option value="">Ignore</option>
                    {MAPPED_COLUMN_FIELDS.map((entry) => (
                      <option key={entry.field} value={entry.field}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Number, unit, date and fixed-value settings of a mapped file. */
export function ImportFormatFields({
  mapping,
  detectedDateOrder,
  onChange,
}: {
  mapping: ColumnMapping;
  detectedDateOrder?: DateOrder;
  onChange: (change: Partial<ColumnMapping>) => void;
}) {
  const zone = mapping.timeZone ?? 'UTC';
  return (
    <div className="trade-import-formats">
      {!mapping.kind && (
        <label>
          Type
          <select
            value={mapping.fixedKind ?? 'buy'}
            onChange={(event) =>
              onChange({ fixedKind: event.target.value as ColumnMapping['fixedKind'] })
            }
          >
            {FIXED_KINDS.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        BTC unit
        <select
          value={mapping.unit ?? 'btc'}
          onChange={(event) => onChange({ unit: event.target.value as AmountUnit })}
        >
          <option value="btc">BTC</option>
          <option value="mbtc">mBTC</option>
          <option value="sats">sats</option>
        </select>
      </label>
      <label>
        Numbers
        <select
          value={mapping.decimal}
          onChange={(event) =>
            onChange({ decimal: event.target.value as ColumnMapping['decimal'] })
          }
        >
          <option value="auto">Detect</option>
          <option value=".">Decimal point (1,234.56)</option>
          <option value=",">Decimal comma (1.234,56)</option>
        </select>
      </label>
      <label>
        Negative amounts
        <select
          value={mapping.sign ?? 'outflow'}
          onChange={(event) =>
            onChange({ sign: event.target.value as NonNullable<ColumnMapping['sign']> })
          }
        >
          <option value="outflow">Mean an outflow</option>
          <option value="ignore">Carry no meaning</option>
        </select>
      </label>
      <label>
        Dates
        <select
          value={mapping.dateOrder ?? ''}
          onChange={(event) =>
            onChange({
              dateOrder: (event.target.value || undefined) as DateOrder | undefined,
              monthFirst: undefined,
            })
          }
        >
          <option value="">
            Detect{detectedDateOrder ? ` (${DATE_ORDER_LABELS[detectedDateOrder]})` : ''}
          </option>
          {(Object.keys(DATE_ORDER_LABELS) as DateOrder[]).map((order) => (
            <option key={order} value={order}>
              {DATE_ORDER_LABELS[order]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Time zone
        <select
          value={zone}
          onChange={(event) =>
            onChange({ timeZone: event.target.value === 'UTC' ? undefined : event.target.value })
          }
        >
          {TIME_ZONES.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {!mapping.currency && (
        <label>
          Fiat currency
          <select
            value={mapping.fixedCurrency ?? 'EUR'}
            onChange={(event) => onChange({ fixedCurrency: event.target.value as FiatCurrency })}
          >
            {TRADE_FIAT_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
      )}
      {mapping.fee && !mapping.feeCurrency && (
        <label>
          Fee currency
          <select
            value={mapping.fixedFeeCurrency ?? ''}
            onChange={(event) =>
              onChange({
                fixedFeeCurrency: (event.target.value || undefined) as
                  ColumnMapping['fixedFeeCurrency'] | undefined,
              })
            }
          >
            <option value="">Same as fiat</option>
            <option value="BTC">BTC</option>
            {TRADE_FIAT_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="small muted trade-import-zone-note">
        Times without a zone are read as {zone === 'UTC' ? 'UTC' : `${zone} time`}.
      </p>
    </div>
  );
}

/** The distinct values of the type column and the kind each one means. */
export function ImportTypeValues({
  values,
  mapping,
  onChange,
}: {
  values: { value: string; rows: number }[];
  mapping: ColumnMapping;
  onChange: (kindValues: Record<string, KindChoice>) => void;
}) {
  return (
    <table className="trade-import-values">
      <thead>
        <tr>
          <th scope="col">Value in {mapping.kind}</th>
          <th scope="col" className="numeric">
            Rows
          </th>
          <th scope="col">Means</th>
        </tr>
      </thead>
      <tbody>
        {values.map(({ value, rows }) => {
          const key = valueKey(value);
          const choice = mapping.kindValues?.[key] ?? suggestKind(value);
          return (
            <tr key={key} className={choice ? undefined : 'needs-choice'}>
              <th scope="row" className="mono">
                {value || <span className="muted">empty</span>}
              </th>
              <td className="numeric mono">{rows}</td>
              <td>
                <select
                  aria-label={`Type for ${value || 'empty value'}`}
                  value={choice ?? ''}
                  onChange={(event) =>
                    onChange({
                      ...mapping.kindValues,
                      [key]: event.target.value as KindChoice,
                    })
                  }
                >
                  {!choice && <option value="">Choose</option>}
                  {KIND_CHOICES.map((entry) => (
                    <option key={entry} value={entry}>
                      {KIND_CHOICE_LABELS[entry]}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
