import { seedAllowed } from '../demo-users';

describe('seedAllowed', () => {
  it('is free outside production', () => {
    expect(seedAllowed({ NODE_ENV: 'development' })).toBe(true);
  });

  it('needs both the demo itself and the reset script in production', () => {
    expect(seedAllowed({ NODE_ENV: 'production' })).toBe(false);
    expect(seedAllowed({ NODE_ENV: 'production', ALLOW_DEMO_SEED: 'true' })).toBe(false);
    expect(seedAllowed({ NODE_ENV: 'production', DEMO_MODE: 'true' })).toBe(false);
    expect(seedAllowed({ NODE_ENV: 'production', DEMO_MODE: 'true', ALLOW_DEMO_SEED: 'true' })).toBe(true);
  });
});
