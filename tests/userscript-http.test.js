import { describe, expect, it, vi } from 'vitest';

import {
  createRequestError,
  createUserscriptHttp
} from '../src/userscript/http.js';

describe('userscript HTTP adapter', () => {
  it('requests JSON with the same GM_xmlhttpRequest options used by the userscript', async () => {
    const GM_xmlhttpRequest = vi.fn((options) => {
      options.onload({
        status: 200,
        responseText: '{"ok":true}'
      });
    });
    const http = createUserscriptHttp({ GM_xmlhttpRequest });

    await expect(http.requestJsonOnce('http://emby.local/items', 15000)).resolves.toEqual({ ok: true });
    expect(GM_xmlhttpRequest).toHaveBeenCalledWith(expect.objectContaining({
      method: 'GET',
      url: 'http://emby.local/items',
      timeout: 15000,
      headers: {
        Accept: 'application/json'
      }
    }));
  });

  it('rejects non-2xx responses with retryable state for transient status codes', async () => {
    const GM_xmlhttpRequest = vi.fn((options) => {
      options.onload({
        status: 503,
        responseText: '{}'
      });
    });
    const http = createUserscriptHttp({ GM_xmlhttpRequest });

    await expect(http.requestJsonOnce('http://emby.local/items', 15000)).rejects.toMatchObject({
      message: '请求失败 (503)',
      retryable: true
    });
  });

  it('rejects non-transient HTTP failures without retryable state', async () => {
    const GM_xmlhttpRequest = vi.fn((options) => {
      options.onload({
        status: 401,
        responseText: '{}'
      });
    });
    const http = createUserscriptHttp({ GM_xmlhttpRequest });

    await expect(http.requestJsonOnce('http://emby.local/items', 15000)).rejects.toMatchObject({
      message: '请求失败 (401)',
      retryable: false
    });
  });

  it('rejects invalid JSON with the existing user-facing message', async () => {
    const GM_xmlhttpRequest = vi.fn((options) => {
      options.onload({
        status: 200,
        responseText: 'not-json'
      });
    });
    const http = createUserscriptHttp({ GM_xmlhttpRequest });

    await expect(http.requestJsonOnce('http://emby.local/items', 15000)).rejects.toThrow('服务器返回了无效的数据');
  });

  it('marks network errors and timeouts as retryable', async () => {
    const networkHttp = createUserscriptHttp({
      GM_xmlhttpRequest: vi.fn((options) => options.onerror())
    });
    const timeoutHttp = createUserscriptHttp({
      GM_xmlhttpRequest: vi.fn((options) => options.ontimeout())
    });

    await expect(networkHttp.requestJsonOnce('http://emby.local/items', 15000)).rejects.toMatchObject({
      message: '连接 Emby 时网络错误，请检查服务器地址和网络',
      retryable: true
    });
    await expect(timeoutHttp.requestJsonOnce('http://emby.local/items', 15000)).rejects.toMatchObject({
      message: 'Emby 请求超时，请检查服务器是否可达',
      retryable: true
    });
  });

  it('retries retryable request failures using configured delays', async () => {
    const waits = [];
    const GM_xmlhttpRequest = vi.fn((options) => {
      if (GM_xmlhttpRequest.mock.calls.length === 1) {
        options.onerror();
        return;
      }
      options.onload({
        status: 200,
        responseText: '{"ok":true}'
      });
    });
    const http = createUserscriptHttp({
      GM_xmlhttpRequest,
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      defaultTimeout: 45000,
      defaultRetryDelays: [10, 20]
    });

    await expect(http.requestJson('http://emby.local/items')).resolves.toEqual({ ok: true });
    expect(GM_xmlhttpRequest).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([10]);
  });

  it('does not retry non-retryable request failures', async () => {
    const wait = vi.fn();
    const GM_xmlhttpRequest = vi.fn((options) => {
      options.onload({
        status: 401,
        responseText: '{}'
      });
    });
    const http = createUserscriptHttp({
      GM_xmlhttpRequest,
      wait,
      defaultRetryDelays: [10, 20]
    });

    await expect(http.requestJson('http://emby.local/items')).rejects.toMatchObject({
      message: '请求失败 (401)',
      retryable: false
    });
    expect(GM_xmlhttpRequest).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it('throws the last retryable failure after retry delays are exhausted', async () => {
    const waits = [];
    const GM_xmlhttpRequest = vi.fn((options) => {
      options.onload({
        status: 503,
        responseText: '{}'
      });
    });
    const http = createUserscriptHttp({
      GM_xmlhttpRequest,
      wait: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      defaultRetryDelays: [10, 20]
    });

    await expect(http.requestJson('http://emby.local/items')).rejects.toMatchObject({
      message: '请求失败 (503)',
      retryable: true
    });
    expect(GM_xmlhttpRequest).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([10, 20]);
  });

  it('creates request errors with normalized retryable flags', () => {
    const error = createRequestError('boom', 1);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('boom');
    expect(error.retryable).toBe(true);
  });
});
