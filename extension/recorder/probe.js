/**
 * Runs in the page's own JavaScript world, where console, fetch and XHR can be
 * observed. It must be self-contained: Chrome serialises the function.
 * Findings leave as JSON strings on a private event name.
 */
export function probe(channel) {
  const KEY = Symbol.for('exhibit-a.probe');
  if (window[KEY]) return;
  window[KEY] = true;

  const SLOW_MS = 3000;
  const MAX_TEXT = 4000;
  const MAX_REPORTS = 200;
  const TRACE_HEADERS = ['x-request-id', 'x-correlation-id', 'request-id', 'x-trace-id', 'traceparent', 'x-amzn-trace-id', 'cf-ray'];

  let live = true;
  let sent = 0;
  const original = {
    fetch: window.fetch,
    open: XMLHttpRequest.prototype.open,
    send: XMLHttpRequest.prototype.send,
    error: console.error,
    warn: console.warn,
  };

  const report = (finding) => {
    if (!live || sent >= MAX_REPORTS) return;
    sent += 1;
    document.dispatchEvent(new CustomEvent(channel, { detail: JSON.stringify({ at: Date.now(), ...finding }) }));
  };

  const clip = (value) => String(value ?? '').slice(0, MAX_TEXT);

  const show = (value) => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return `${value.name}: ${value.message}`;
    if (value instanceof Element) return `<${value.localName}>`;
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return Object.prototype.toString.call(value);
    }
  };

  /** Applies the %s-style placeholders that console methods accept. */
  const formatArgs = (args) => {
    const rest = [...args];
    if (typeof rest[0] !== 'string') return rest.map(show).join(' ');
    const head = rest.shift().replace(/%([sdifoOc%])/g, (match, code) => {
      if (code === '%') return '%';
      if (!rest.length) return match;
      const value = rest.shift();
      return code === 'c' ? '' : show(value);
    });
    return [head, ...rest.map(show)].join(' ');
  };

  const wrapConsole = (level) =>
    function (...args) {
      try {
        const error = args.find((arg) => arg instanceof Error);
        const stack = error?.stack ?? new Error().stack?.split('\n').slice(2, 6).join('\n');
        report({ kind: 'console', level, text: clip(formatArgs(args)), stack: clip(stack) });
      } catch { /* never break the page's own logging */ }
      return original[level].apply(this, args);
    };

  const wrappedError = (console.error = wrapConsole('error'));
  const wrappedWarn = (console.warn = wrapConsole('warn'));

  const onError = (event) => {
    if (event.target instanceof Element) {
      const url = event.target.currentSrc || event.target.src || event.target.href;
      if (url) report({ kind: 'resource', tag: event.target.localName, url: clip(url) });
      return;
    }
    report({
      kind: 'exception',
      text: clip(event.error ? show(event.error) : event.message),
      stack: clip(event.error?.stack ?? `at ${event.filename}:${event.lineno}:${event.colno}`),
    });
  };
  const onRejection = ({ reason }) =>
    report({ kind: 'exception', rejected: true, text: clip(show(reason)), stack: clip(reason?.stack) });

  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', onRejection);

  const traceFrom = (read) => {
    for (const name of TRACE_HEADERS) {
      const value = read(name);
      if (value) return `${name}: ${clip(value).slice(0, 200)}`;
    }
    return null;
  };
  const absolute = (address) => {
    try {
      return new URL(address, document.baseURI).href;
    } catch {
      return String(address); // the page's own call reports the bad address
    }
  };
  const isText = (type) => /json|text|xml|urlencoded/i.test(type ?? '');
  const bodyText = (body) => {
    if (typeof body === 'string') return clip(body);
    if (body instanceof URLSearchParams) return clip(body.toString());
    return body == null ? null : `(${body.constructor?.name ?? 'binary'} body)`;
  };
  const worthReporting = (status, ms) => status === 0 || status >= 400 || ms >= SLOW_MS;

  const wrappedFetch = (window.fetch = function (input, init) {
    const started = performance.now();
    const promise = original.fetch.apply(this, arguments);
    if (!live) return promise;
    const request = input instanceof Request ? input : null;
    const base = {
      kind: 'request',
      method: String(init?.method ?? request?.method ?? 'GET').toUpperCase(),
      url: absolute(request?.url ?? input),
      requestBody: bodyText(init?.body),
    };
    promise.then(
      (response) => {
        const ms = Math.round(performance.now() - started);
        if (response.type === 'opaque' || !worthReporting(response.status, ms)) return;
        const finding = { ...base, status: response.status, ms, trace: traceFrom((name) => response.headers.get(name)) };
        const at = Date.now();
        if (response.status < 400 || !isText(response.headers.get('content-type'))) return report({ ...finding, at });
        response.clone().text().then(
          (text) => report({ ...finding, at, responseBody: clip(text) }),
          () => report({ ...finding, at }),
        );
      },
      (error) => {
        if (error?.name === 'AbortError') return;
        report({ ...base, status: 0, ms: Math.round(performance.now() - started), failure: clip(show(error)) });
      },
    ).catch(() => {});
    return promise;
  });

  const calls = new WeakMap();
  const wrappedOpen = (XMLHttpRequest.prototype.open = function (method, url) {
    calls.set(this, { method: String(method).toUpperCase(), url: String(url) });
    return original.open.apply(this, arguments);
  });
  const wrappedSend = (XMLHttpRequest.prototype.send = function (body) {
    const call = calls.get(this);
    if (live && call) {
      const started = performance.now();
      let aborted = false;
      this.addEventListener('abort', () => { aborted = true; }, { once: true });
      this.addEventListener('loadend', () => {
        const ms = Math.round(performance.now() - started);
        if (aborted || !worthReporting(this.status, ms)) return;
        const readable = this.status >= 400 && ['', 'text'].includes(this.responseType);
        report({
          kind: 'request',
          method: call.method,
          url: absolute(call.url),
          requestBody: bodyText(body),
          status: this.status,
          ms,
          failure: this.status === 0 ? 'Network error' : undefined,
          trace: this.status ? traceFrom((name) => this.getResponseHeader(name)) : null,
          responseBody: readable ? clip(this.responseText) : undefined,
        });
      }, { once: true });
    }
    return original.send.apply(this, arguments);
  });

  document.addEventListener(`${channel}:stop`, () => {
    live = false;
    window.removeEventListener('error', onError, true);
    window.removeEventListener('unhandledrejection', onRejection);
    // Someone may have wrapped us in the meantime; only undo what is still ours.
    if (console.error === wrappedError) console.error = original.error;
    if (console.warn === wrappedWarn) console.warn = original.warn;
    if (window.fetch === wrappedFetch) window.fetch = original.fetch;
    if (XMLHttpRequest.prototype.open === wrappedOpen) XMLHttpRequest.prototype.open = original.open;
    if (XMLHttpRequest.prototype.send === wrappedSend) XMLHttpRequest.prototype.send = original.send;
    delete window[KEY];
  }, { once: true });
}
