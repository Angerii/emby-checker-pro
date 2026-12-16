import { describe, expect, it, vi } from 'vitest';

import { createUserscriptStorage } from '../src/userscript/storage.js';

describe('userscript storage adapter', () => {
  it('wraps GM_getValue with key and fallback', () => {
    const GM_getValue = vi.fn(() => 'saved-value');
    const storage = createUserscriptStorage({
      GM_getValue,
      GM_setValue: vi.fn()
    });

    expect(storage.getValue('settings', null)).toBe('saved-value');
    expect(GM_getValue).toHaveBeenCalledWith('settings', null);
  });

  it('wraps GM_setValue with key and value', () => {
    const GM_setValue = vi.fn();
    const storage = createUserscriptStorage({
      GM_getValue: vi.fn(),
      GM_setValue
    });

    storage.setValue('lookupCache', { abc: true });

    expect(GM_setValue).toHaveBeenCalledWith('lookupCache', { abc: true });
  });

  it('throws a clear error when required GM storage functions are missing', () => {
    expect(() => createUserscriptStorage({})).toThrow('GM storage API is unavailable');
  });
});
