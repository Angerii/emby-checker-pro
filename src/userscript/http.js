export function createUserscriptHttp(runtime) {
  const {
    GM_xmlhttpRequest,
    wait = defaultWait,
    defaultTimeout = 45000,
    defaultRetryDelays = [800, 1600]
  } = runtime || {};
  if (typeof GM_xmlhttpRequest !== 'function') {
    throw new Error('GM_xmlhttpRequest API is unavailable');
  }

  function requestJsonOnce(url, timeout, apiKey) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        timeout,
        ...(apiKey ? { redirect: 'error', anonymous: true } : {}),
        headers: {
          ...(apiKey ? { 'X-Emby-Token': apiKey } : {}),
          Accept: 'application/json'
        },
        onload: (response) => {
          if (response.status < 200 || response.status >= 300) {
            reject(createRequestError(
              `请求失败 (${response.status})`,
              response.status === 408 || response.status === 429 || response.status >= 500
            ));
            return;
          }

          try {
            resolve(JSON.parse(response.responseText));
          } catch (error) {
            reject(new Error('服务器返回了无效的数据'));
          }
        },
        onerror: () => {
          reject(createRequestError('连接 Emby 时网络错误，请检查服务器地址和网络', true));
        },
        ontimeout: () => {
          reject(createRequestError('Emby 请求超时，请检查服务器是否可达', true));
        }
      });
    });
  }

  async function requestJson(url, options = {}) {
    const retryDelays = Array.isArray(options.retryDelays)
      ? options.retryDelays
      : defaultRetryDelays;
    const maxAttempts = retryDelays.length + 1;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        return await requestJsonOnce(url, options.timeout || defaultTimeout, options.apiKey);
      } catch (error) {
        lastError = error;
        if (!error.retryable || attempt >= retryDelays.length) {
          break;
        }
        await wait(retryDelays[attempt]);
      }
    }

    throw lastError || new Error('请求 Emby 失败');
  }

  return {
    requestJson,
    requestJsonOnce
  };
}

export function createRequestError(message, retryable) {
  const error = new Error(message);
  error.retryable = Boolean(retryable);
  return error;
}

function defaultWait(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
