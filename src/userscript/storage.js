export function createUserscriptStorage(runtime) {
  const { GM_getValue, GM_setValue } = runtime || {};
  if (typeof GM_getValue !== 'function' || typeof GM_setValue !== 'function') {
    throw new Error('GM storage API is unavailable');
  }

  return {
    getValue(key, fallbackValue) {
      return GM_getValue(key, fallbackValue);
    },
    setValue(key, value) {
      return GM_setValue(key, value);
    }
  };
}
