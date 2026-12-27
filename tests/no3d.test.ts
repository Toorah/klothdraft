import { describe, expect, it } from 'vitest';
import { no3DAdvice } from '../src/ui/no3d';

const XCLIPSE = 'ANGLE (Samsung Electronics Co. Ltd., ANGLE ((Samsung Xclipse 940) on Vulkan 1.3.304), OpenGL ES 3.2)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
const CHROME = `${ANDROID} Chrome/160.0.0.0 Mobile Safari/537.36`;
const SAMSUNG = `${ANDROID} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`;
const IN_APP = 'Mozilla/5.0 (Linux; Android 16; SM-S731B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/160.0.0.0 Mobile Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

describe('no3DAdvice', () => {
  it('suggests no other browser for a chip that none supports', () => {
    for (const userAgent of [CHROME, SAMSUNG, IN_APP]) {
      const { advice, elsewhere } = no3DAdvice(userAgent, XCLIPSE, 5, true);
      expect(advice).toContain('Samsung Xclipse 940');
      expect(advice).not.toMatch(/Chrome|Edge|Samsung Internet/);
      expect(elsewhere).toBe('device');
    }
  });
  it('suggests another browser when this one is the reason', () => {
    expect(no3DAdvice(FIREFOX, '', 0, false).advice).toContain('Chrome');
    expect(no3DAdvice(IN_APP, '', 5, true).advice).toContain('Chrome');
    expect(no3DAdvice(CHROME, '', 5, true).advice).not.toMatch(/Chrome|Edge/);
  });
  it('tells an iPad from a Mac', () => {
    expect(no3DAdvice(MAC, '', 5, false).advice).toContain('iPadOS');
    expect(no3DAdvice(MAC, '', 0, false).advice).toContain('Chrome');
  });
});
