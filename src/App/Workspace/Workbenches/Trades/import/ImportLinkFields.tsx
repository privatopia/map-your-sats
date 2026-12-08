import { useTranslation } from '../../../../i18n';
import { useTradesFormat } from '../useTradesFormat';
import {
  RAMP_KINDS,
  RAMP_KIND_NAMES,
} from '../../../../../Core/Workspace/Counterparties/rampProfiles';
import type { RampKind } from '../../../../../Core/Workspace/Counterparties/counterpartyRecords';
import {
  PAYMENT_ACCOUNT_TYPES,
  type PaymentAccountType,
} from '../../../../../Core/Workspace/Trades/tradeRecords';
import { valueKey } from '../../../../../Core/Workspace/Trades/import/mapped';
import type {
  AccountLink,
  CounterpartyLink,
  KnownEntities,
  LinkField,
  PaymentAccountLink,
} from '../../../../../Core/Workspace/Trades/import/entityLinks';

type AnyLink = CounterpartyLink | PaymentAccountLink | AccountLink;

const PAYMENT_TYPE_NAMES: Record<PaymentAccountType, string> = {
  cash: 'Cash',
  bank: 'Bank account',
  card: 'Card',
  other: 'Other',
};

export const LINK_FIELD_LABELS: Record<LinkField, string> = {
  counterparty: 'Counterparty',
  paymentAccount: 'Payment account',
  account: 'Wallet or venue account',
};

/** The select value of a link: `existing:<id>`, `wallet:<id>`, `venue:<id>`, `new` or `ignore`. */
const linkValue = (link: AnyLink) =>
  link.to === 'existing' || link.to === 'wallet' || link.to === 'venue'
    ? `${link.to}:${link.id}`
    : link.to;

function linkFromValue(field: LinkField, value: string, name: string, current: AnyLink): AnyLink {
  if (value === 'ignore') return { to: 'ignore' };
  if (value === 'new') {
    if (current.to === 'new') return current;
    if (field === 'counterparty') return { to: 'new', name };
    if (field === 'paymentAccount') return { to: 'new', name, type: 'other' };
    return { to: 'new', name };
  }
  const [to, id] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
  return { to, id } as AnyLink;
}

/**
 * The distinct values of one linked column (or "All rows" when no column is mapped), each
 * linked to a known entity, a new one, or nothing.
 */
export function ImportLinkTable({
  field,
  column,
  values,
  links,
  known,
  onChange,
}: {
  field: LinkField;
  /** The mapped column; absent when one link applies to every row. */
  column?: string;
  values: { value: string; rows: number }[];
  links: Record<string, AnyLink>;
  known: KnownEntities;
  onChange: (key: string, link: AnyLink) => void;
}) {
  const t = useTranslation();
  // Values from the file and entity names are masked while privacy mode is on.
  const { privateText } = useTradesFormat();
  const label = LINK_FIELD_LABELS[field];
  return (
    <table className="trade-import-values">
      <thead>
        <tr>
          <th scope="col">{column ? t('Value in {column}', { column }) : t(label)}</th>
          <th scope="col" className="numeric">
            {t('Rows')}
          </th>
          <th scope="col">{t('Links to')}</th>
        </tr>
      </thead>
      <tbody>
        {values.map(({ value, rows }) => {
          const key = valueKey(value);
          const link = links[key] ?? { to: 'ignore' };
          const name = value || label;
          return (
            <tr key={key}>
              <th scope="row" className={column ? 'mono' : undefined}>
                {column
                  ? privateText(value) || <span className="muted">{t('empty')}</span>
                  : t('All rows')}
              </th>
              <td className="numeric mono">{rows}</td>
              <td>
                <div className="trade-import-link">
                  <select
                    aria-label={`${label} for ${column ? privateText(value) || 'empty value' : 'all rows'}`}
                    value={linkValue(link)}
                    onChange={(event) =>
                      onChange(key, linkFromValue(field, event.target.value, name, link))
                    }
                  >
                    <LinkOptions field={field} known={known} />
                  </select>
                  {link.to === 'new' && (
                    <NewEntityFields
                      field={field}
                      link={link}
                      onChange={(next) => onChange(key, next)}
                    />
                  )}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function LinkOptions({ field, known }: { field: LinkField; known: KnownEntities }) {
  const t = useTranslation();
  const { privateText } = useTradesFormat();
  if (field === 'account')
    return (
      <>
        <option value="ignore">{t('Use Add to')}</option>
        {known.venueAccounts.length > 0 && (
          <optgroup label={t('Venue accounts')}>
            {known.venueAccounts.map((account) => (
              <option key={account.id} value={`venue:${account.id}`}>
                {privateText(account.name)}
              </option>
            ))}
          </optgroup>
        )}
        {known.wallets.length > 0 && (
          <optgroup label="Wallets">
            {known.wallets.map((wallet) => (
              <option key={wallet.id} value={`wallet:${wallet.id}`}>
                {privateText(wallet.name)}
              </option>
            ))}
          </optgroup>
        )}
        <option value="new">{t('New venue account')}</option>
      </>
    );
  const list = field === 'counterparty' ? known.counterparties : known.paymentAccounts;
  return (
    <>
      <option value="ignore">{t('None')}</option>
      {list.length > 0 && (
        <optgroup label={field === 'counterparty' ? t('Counterparties') : t('Payment accounts')}>
          {list.map((entry) => (
            <option key={entry.id} value={`existing:${entry.id}`}>
              {privateText(entry.name)}
            </option>
          ))}
        </optgroup>
      )}
      <option value="new">
        {field === 'counterparty' ? t('New counterparty') : t('New payment account')}
      </option>
    </>
  );
}

function NewEntityFields({
  field,
  link,
  onChange,
}: {
  field: LinkField;
  link: Extract<AnyLink, { to: 'new' }>;
  onChange: (link: AnyLink) => void;
}) {
  const t = useTranslation();
  return (
    <>
      <input
        aria-label={t('New name')}
        maxLength={100}
        value={link.name}
        onChange={(event) => onChange({ ...link, name: event.target.value })}
      />
      {field === 'counterparty' && 'name' in link && (
        <select
          aria-label={t('Ramp kind')}
          value={(link as Extract<CounterpartyLink, { to: 'new' }>).rampKind ?? ''}
          onChange={(event) =>
            onChange({
              to: 'new',
              name: link.name,
              ...(event.target.value && { rampKind: event.target.value as RampKind }),
            })
          }
        >
          <option value="">{t('Ramp kind')}</option>
          {RAMP_KINDS.filter((kind) => kind !== 'own-account').map((kind) => (
            <option key={kind} value={kind}>
              {t(RAMP_KIND_NAMES[kind])}
            </option>
          ))}
        </select>
      )}
      {field === 'paymentAccount' && (
        <select
          aria-label={t('Payment account type')}
          value={(link as Extract<PaymentAccountLink, { to: 'new' }>).type}
          onChange={(event) =>
            onChange({
              to: 'new',
              name: link.name,
              type: event.target.value as PaymentAccountType,
            })
          }
        >
          {PAYMENT_ACCOUNT_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(PAYMENT_TYPE_NAMES[type])}
            </option>
          ))}
        </select>
      )}
    </>
  );
}
