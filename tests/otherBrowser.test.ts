import { describe, expect, it } from 'vitest';
import { browserToTry } from '../src/ui/otherBrowser';

const XCLIPSE = 'ANGLE (Samsung Electronics Co. Ltd., ANGLE ((Samsung Xclipse 940) on Vulkan 1.3.304), OpenGL ES 3.2)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
const CHROME = `${ANDROID} Chrome/160.0.0.0 Mobile Safari/537.36`;
const SAMSUNG = `${ANDROID} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`;
const IN_APP = 'Mozilla/5.0 (Linux; Android 16; SM-S731B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/160.0.0.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

describe('browserToTry', () => {
  it('names Samsung Internet for the chip that Chrome blocks, also inside another app', () => {
    expect(browserToTry(CHROME, XCLIPSE, 5)).toBe('Samsung Internet');
    expect(browserToTry(IN_APP, XCLIPSE, 5)).toBe('Samsung Internet');
    expect(browserToTry(SAMSUNG, XCLIPSE, 5)).toContain('newest version of Samsung Internet');
  });
  it('does not name the browser in use', () => {
    expect(browserToTry(CHROME, '', 5)).not.toContain('Chrome');
    expect(browserToTry(`${CHROME} Edg/160.0.0.0`, '', 0)).not.toContain('Edge');
    expect(browserToTry(SAMSUNG, '', 5)).not.toContain('Samsung');
    expect(browserToTry(IN_APP, '', 5)).toContain('Chrome');
  });
  it('tells an iPad from a Mac', () => {
    expect(browserToTry(MAC, '', 5)).toContain('iPadOS');
    expect(browserToTry(MAC, '', 0)).toContain('Chrome');
  });
});
