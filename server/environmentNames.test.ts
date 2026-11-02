import { describe, expect, it } from 'vitest';
import { productEnv, productEnvName } from './environmentNames';

describe('product environment names', () => {
  it('reads the MAPYOURSATS_ name first', () => {
    expect(productEnv({ MAPYOURSATS_PORT: '4000', CHAINGRAPH_PORT: '3000' }, 'PORT')).toBe('4000');
  });

  it('falls back to the CHAINGRAPH_ name kept for existing deployments', () => {
    expect(productEnv({ CHAINGRAPH_NETWORK_CONFIG_DIR: '/run/config' }, 'NETWORK_CONFIG_DIR')).toBe(
      '/run/config',
    );
    expect(productEnv({}, 'NETWORK_CONFIG_DIR')).toBeUndefined();
  });

  it('treats an empty value as unset', () => {
    expect(productEnv({ MAPYOURSATS_PORT: '', CHAINGRAPH_PORT: '3000' }, 'PORT')).toBe('3000');
    expect(productEnv({ MAPYOURSATS_PORT: '', CHAINGRAPH_PORT: '' }, 'PORT')).toBeUndefined();
    expect(productEnv({ CHAINGRAPH_PORT: '' }, 'PORT')).toBeUndefined();
  });

  it('documents the new name', () => {
    expect(productEnvName('USE_TXOSPENDERINDEX')).toBe('MAPYOURSATS_USE_TXOSPENDERINDEX');
  });
});
