import type { WorkspaceTag } from '../../../Core/Workspace/Annotations/annotations';
import { usePrivate } from '../../privacyMode';
import { Private } from '../Display/Private';
/** Shared non-interactive metadata for transaction rows, graph cards and lists. */
export function EntityBadges({
  tags,
  wallets,
  related = false,
}: {
  tags: readonly WorkspaceTag[];
  wallets: readonly string[];
  related?: boolean;
}) {
  const reveal = usePrivate();
  if (!tags.length && !wallets.length) return null;
  return (
    <span className="tag-badges entity-badges">
      {wallets.slice(0, 2).map((name, index) => (
        <span
          key={`${name}:${index}`}
          title={
            related
              ? 'Transaction associated with matched wallet outputs'
              : 'Script matches a derived wallet address'
          }
        >
          <i className="wallet-match-dot" />
          {related ? 'Related' : 'Wallet'}: <Private>{name}</Private>
        </span>
      ))}
      {wallets.length > 2 && <span>+{wallets.length - 2} wallets</span>}
      {tags.slice(0, 3).map((tag) => (
        <span key={tag.id} title={`Manual tag: ${reveal(tag.name)}`}>
          <i style={{ backgroundColor: tag.color }} />
          <Private>{tag.name}</Private>
        </span>
      ))}
      {tags.length > 3 && (
        <span title="Open Tags in the inspector for all memberships">+{tags.length - 3} tags</span>
      )}
    </span>
  );
}
