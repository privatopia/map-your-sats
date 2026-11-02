/**
 * Product settings use the MAPYOURSATS_ prefix. The CHAINGRAPH_ prefix of the same setting is
 * still read as a fallback, kept for compatibility with existing deployments and network files.
 */
export const PRODUCT_ENV_PREFIX = 'MAPYOURSATS_';
const COMPATIBLE_ENV_PREFIX = 'CHAINGRAPH_';

/** The documented name of a product setting, such as MAPYOURSATS_NETWORK_CONFIG_DIR. */
export function productEnvName(name: string): string {
  return `${PRODUCT_ENV_PREFIX}${name}`;
}

/**
 * The MAPYOURSATS_ value of a setting, or its CHAINGRAPH_ value when only that one is set. An empty
 * value counts as unset, so `MAPYOURSATS_X=` does not hide a configured `CHAINGRAPH_X`.
 */
export function productEnv(
  env: Record<string, string | undefined>,
  name: string,
): string | undefined {
  return env[productEnvName(name)] || env[`${COMPATIBLE_ENV_PREFIX}${name}`] || undefined;
}
