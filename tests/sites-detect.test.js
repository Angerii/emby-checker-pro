import { describe, expect, it } from 'vitest';

import {
  detectSiteKey,
  detectSiteLabel,
  isJavBusHost,
  isJavDbHost,
  isSehuatangHost,
  isSupportedHost
} from '../src/sites/detect.js';

describe('site detection helpers', () => {
  it('detects supported site keys from known hostnames', () => {
    expect(detectSiteKey('javbus.com')).toBe('javbus');
    expect(detectSiteKey('www.javbus.com')).toBe('javbus');
    expect(detectSiteKey('javdb.com')).toBe('javdb');
    expect(detectSiteKey('www.javdb.com')).toBe('javdb');
    expect(detectSiteKey('www.sehuatang.net')).toBe('sehuatang');
    expect(detectSiteKey('example.com')).toBeNull();
  });

  it('formats labels like the status panel currently does', () => {
    expect(detectSiteLabel('javbus.com')).toBe('JavBus');
    expect(detectSiteLabel('www.javdb.com')).toBe('JavDB');
    expect(detectSiteLabel('www.sehuatang.net')).toBe('Sehuatang');
    expect(detectSiteLabel('example.com')).toBe('example.com');
  });

  it('checks host support and site-specific predicates', () => {
    expect(isSupportedHost('JAVBUS.COM')).toBe(true);
    expect(isSupportedHost('example.com')).toBe(false);
    expect(isJavBusHost('www.javbus.com')).toBe(true);
    expect(isJavDbHost('www.javdb.com')).toBe(true);
    expect(isSehuatangHost('www.sehuatang.net')).toBe(true);
    expect(isSehuatangHost('sehuatang.net')).toBe(false);
  });
});
