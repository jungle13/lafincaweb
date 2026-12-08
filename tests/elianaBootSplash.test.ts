import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('ElianaBootSplash fail-safe regression', () => {
  it('does not include fadingOut in the timer effect dependencies and includes a watchdog timeout', () => {
    const src = readFileSync(
      resolve(__dirname, '../components/brand/ElianaBootSplash.tsx'),
      'utf8'
    );
    expect(src).toContain('fadeStartedRef');
    expect(src).toContain('onFinishedRef');
    expect(src).toContain('watchdog');
    expect(src).toContain('[ready, forceReady, minElapsed]');
  });
});
