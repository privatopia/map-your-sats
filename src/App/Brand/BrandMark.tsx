import { useColorTheme } from '../useColorTheme';

/** The Map Your Sats mark, in the variant that reads on the applied colour theme. */
export function BrandMark({ className }: { className?: string }) {
  const theme = useColorTheme();
  const file = theme === 'dark' ? 'mapyoursats-mark-dark.svg' : 'mapyoursats-mark.svg';
  return <img className={className} src={`${import.meta.env.BASE_URL}brand/${file}`} alt="" />;
}
