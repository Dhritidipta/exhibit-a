// Lives in the page while a recording runs: watches what the person does,
// passes on what the probe finds, and shows the small control strip.
(() => {
  const ns = (globalThis.exhibitA ??= {});
  if (ns.start) return;

  const SETTLE_MS = 350; // lets an error message render before it is photographed
  const AFTERMATH_GAP_MS = 1500;
  const TYPING_KEYS = new Set(['Enter', 'Escape']);
  // The page could send its own events here, and must not be able to make up steps.
  const FINDING_KINDS = new Set(['console', 'exception', 'request', 'resource']);
  const TOGGLES = 'input[type="checkbox"],input[type="radio"]';

  let session = null;

  ns.start = ({ channel, startedAt, steps }) => {
    if (session) return;
    session = createSession({ channel, startedAt, steps });
  };

  function createSession({ channel, startedAt, steps }) {
    const cleanup = new AbortController();
    const { signal } = cleanup;
    const pending = new Map(); // fields being typed in, with their target
    const masked = new Map(); // secret fields hidden from photos, with their old style
    const strip = createStrip({ startedAt, steps, onNote: addNote, onStop: () => send({ type: 'stop' }) });
    let lastPhoto = null;
    let lastAftermath = 0;
    let address = null;
    let lastMoment = 0;
    let stopWatching = () => {};

    const unsaved = new Set();
    const send = async (message) => {
      // Reloading or removing the extension leaves this script behind with nobody to talk to.
      if (!chrome.runtime?.id) return finish();
      const answer = chrome.runtime.sendMessage({ ...message, channel }).catch(() => null);
      unsaved.add(answer);
      const result = await answer;
      unsaved.delete(answer);
      return result;
    };
    const view = () => ({
      width: innerWidth, height: innerHeight, scrollX: Math.round(scrollX), scrollY: Math.round(scrollY), url: location.href,
    });
    // Typing and the Enter after it can fall in the same millisecond, and must keep their order.
    const nextMoment = () => { lastMoment = Math.max(Date.now(), lastMoment + 1); return lastMoment; };
    const record = (event) => {
      strip.count();
      return send({ type: 'event', event: { id: crypto.randomUUID(), at: nextMoment(), view: view(), ...event } });
    };
    const isOwn = (event) => event.composedPath().includes(strip.host);
    const on = (target, type, handler) =>
      target.addEventListener(type, (event) => { if (event.isTrusted && !isOwn(event)) handler(event); }, { capture: true, signal });

    // Photos ---------------------------------------------------------------
    function isSecret(field) {
      return field.type === 'password' || ns.soundsSecret(...ns.fieldHints(field)) || ns.looksLikeCard(field.value);
    }

    function maskSecrets() {
      for (const field of document.querySelectorAll('input,textarea')) {
        if (masked.has(field) || field.type === 'password' || !isSecret(field)) continue;
        masked.set(field, field.style.webkitTextSecurity);
        field.style.webkitTextSecurity = 'disc';
      }
    }

    async function takePhoto(photoId, patient = false) {
      maskSecrets();
      strip.hide();
      try {
        await nextPaint();
        await send({ type: 'photo', photoId, patient });
      } finally {
        strip.show();
      }
    }

    function photo() {
      const id = crypto.randomUUID();
      lastPhoto = { id, at: Date.now() };
      takePhoto(id);
      return id;
    }

    // What the person does ---------------------------------------------------
    function noteAddress(how) {
      if (address === location.href) return;
      address = location.href;
      record({ kind: 'visit', url: location.href, title: document.title, how });
    }

    function flushTyping() {
      for (const [field, target] of pending) {
        const secret = isSecret(field);
        const value = field.isContentEditable ? field.textContent : field.value;
        record({ kind: 'fill', target, value: secret ? null : value.slice(0, 500), secret });
      }
      pending.clear();
    }

    on(window, 'pointerdown', (event) => {
      flushTyping();
      if (event.button === 0) photo();
    });

    on(window, 'input', (event) => {
      const field = event.composedPath()[0];
      const typed = field.isContentEditable || field.matches?.('textarea,input:not([type="checkbox"],[type="radio"],[type="file"])');
      if (typed && !pending.has(field)) pending.set(field, ns.describeTarget(field));
    });

    on(window, 'change', (event) => {
      const field = event.composedPath()[0];
      if (field.matches?.(TOGGLES)) {
        record({ kind: 'check', target: ns.describeTarget(field), checked: field.checked, photoId: recentPhoto() });
      } else if (field.localName === 'select') {
        const value = [...field.selectedOptions].map((option) => option.label.trim()).join(', ');
        record({ kind: 'choose', target: ns.describeTarget(field), value });
      } else if (field.type === 'file') {
        const value = [...field.files].map((file) => file.name).join(', ');
        record({ kind: 'attach', target: ns.describeTarget(field), value });
      } else {
        flushTyping();
      }
    });

    on(window, 'keydown', (event) => {
      if (event.repeat || event.isComposing) return;
      const el = event.composedPath()[0];
      const shortcut = (event.ctrlKey || event.metaKey) && !event.altKey && /^[a-z\d]$/i.test(event.key) && !/^[cvxaz]$/i.test(event.key);
      if (!shortcut && !TYPING_KEYS.has(event.key)) return;
      // Enter on a button arrives again as a click; record it once, there.
      if (event.key === 'Enter' && !el.matches?.('input:not([type="submit"],[type="button"]),select,[contenteditable]')) return;
      flushTyping();
      const key = [event.ctrlKey && 'Control', event.metaKey && 'Meta', event.shiftKey && 'Shift', event.key].filter(Boolean).join('+');
      const target = el === document.body || !el.matches ? null : ns.describeTarget(el);
      record({ kind: 'press', key, target, photoId: photo() });
    });

    on(window, 'click', (event) => {
      if (event.button !== 0) return;
      const raw = event.composedPath()[0];
      if (!(raw instanceof Element)) return;
      const el = ns.actionable(raw);
      const byKeyboard = event.detail === 0;
      // The browser also clicks a form's submit button on Enter, and a label's field.
      if (byKeyboard && !el.contains(el.getRootNode().activeElement)) return;
      if (el.matches(TOGGLES) || el.control?.matches(TOGGLES) || el.localName === 'select') return;
      const target = ns.describeTarget(el);
      const { x, y, width, height } = target.rect;
      const point = byKeyboard ? { x: x + width / 2, y: y + height / 2 } : { x: event.clientX, y: event.clientY };
      record({ kind: 'click', target, point, photoId: byKeyboard ? photo() : recentPhoto() });
      stopWatching();
      stopWatching = ns.watchForReaction(el, target.role, {
        ignored: strip.host,
        onSilence: () => {
          send({ type: 'event', event: { kind: 'silence', target, id: crypto.randomUUID(), at: Date.now(), view: view(), photoId: null } });
          strip.incident(true);
        },
      });
    });

    const recentPhoto = () => (lastPhoto && Date.now() - lastPhoto.at < 5000 ? lastPhoto.id : null);

    addEventListener('pagehide', flushTyping, { signal });
    // The Back button can revive this page, script and all, after the recording ended.
    addEventListener('pageshow', async (event) => {
      if (!event.persisted) return;
      if (!(await send({ type: 'still-recording' }))) return finish();
      address = null;
      noteAddress('back');
    }, { signal });

    function addNote(text) {
      record({ kind: 'note', text, photoId: photo() });
    }

    // What the page does -----------------------------------------------------
    document.addEventListener(channel, (event) => {
      let finding;
      try {
        finding = JSON.parse(event.detail);
      } catch {
        return;
      }
      if (!FINDING_KINDS.has(finding?.kind)) return;
      stopWatching(); // An error says more than silence does.
      const serious = !(finding.kind === 'console' && finding.level === 'warn');
      const due = serious && Date.now() - lastAftermath > AFTERMATH_GAP_MS;
      const photoId = due ? crypto.randomUUID() : null;
      send({ type: 'event', event: { ...finding, id: crypto.randomUUID(), view: view(), photoId } });
      strip.incident(serious);
      if (due) {
        lastAftermath = Date.now();
        setTimeout(() => session && takePhoto(photoId, true), SETTLE_MS);
      }
    }, { signal });

    // Client-side routers change the address without loading a page.
    const watch = setInterval(() => {
      if (!chrome.runtime?.id) return finish();
      strip.tick();
      return noteAddress('route');
    }, 250);

    function finish() {
      if (signal.aborted) return;
      cleanup.abort();
      stopWatching();
      clearInterval(watch);
      document.dispatchEvent(new CustomEvent(`${channel}:stop`));
      for (const [field, style] of masked) field.style.webkitTextSecurity = style;
      strip.remove();
      session = null;
    }

    chrome.runtime.onMessage.addListener(function onMessage(message, sender, reply) {
      if (message.type !== 'finish' || message.channel !== channel) return false;
      chrome.runtime.onMessage.removeListener(onMessage);
      (async () => {
        flushTyping();
        await Promise.all(unsaved);
        maskSecrets();
        strip.hide();
        await nextPaint();
        reply({ view: view(), title: document.title });
        // The background photographs the final scene, then the page is handed back.
        setTimeout(finish, 900);
      })();
      return true;
    });

    noteAddress('load');
    return { finish };
  }

  /** Two frames, or 60 ms if the tab is not painting. */
  function nextPaint() {
    return new Promise((resolve) => {
      setTimeout(resolve, 60);
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
  }

  // Control strip --------------------------------------------------------------
  const STRIP_CSS = `
    :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; }
    :host([data-hidden]) { opacity: 0; }
    * { box-sizing: border-box; }
    .strip { display: flex; align-items: center; gap: 4px; padding: 5px 5px 5px 12px; background: #17191c; color: #fff;
      font: 600 13px/1 Bahnschrift, "Segoe UI", system-ui, sans-serif; border-radius: 6px; box-shadow: 0 4px 18px #0006, 0 0 0 1px #ffffff26; }
    .grip { display: flex; align-items: center; gap: 8px; padding-right: 8px; cursor: grab; touch-action: none; user-select: none;
      font-variant-numeric: tabular-nums; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #ff4d3d; }
    .faults { color: #17191c; background: #ffd21f; border-radius: 3px; padding: 3px 6px; }
    .faults[hidden], form[hidden] { display: none; }
    button { font: inherit; color: inherit; background: #ffffff1a; border: 0; border-radius: 4px; padding: 8px 11px; cursor: pointer; }
    button:hover { background: #ffffff33; }
    button.stop { background: #ffd21f; color: #17191c; }
    button.stop:hover { background: #ffe168; }
    :focus-visible { outline: 2px solid #ffd21f; outline-offset: 2px; }
    form { display: flex; gap: 4px; margin-bottom: 6px; padding: 5px; background: #17191c; border-radius: 6px; box-shadow: 0 0 0 1px #ffffff26; }
    input { flex: 1; min-width: 220px; font: 400 14px/1.2 "Segoe UI", system-ui, sans-serif; padding: 7px 9px; border: 0; border-radius: 4px; background: #fff; color: #17191c; }
  `;

  function createStrip({ startedAt, steps, onNote, onStop }) {
    const host = document.createElement('exhibit-a-strip');
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STRIP_CSS);
    root.adoptedStyleSheets = [sheet];

    const make = (tag, props = {}, ...children) => {
      const el = Object.assign(document.createElement(tag), props);
      el.append(...children);
      return el;
    };
    const clock = make('span');
    const tally = make('span');
    const faults = make('span', { className: 'faults', hidden: true });
    const field = make('input', { placeholder: 'What did you notice?', maxLength: 500 });
    field.setAttribute('aria-label', 'Note');
    const form = make('form', { hidden: true }, field, make('button', { textContent: 'Add' }));
    const grip = make('div', { className: 'grip', title: 'Drag to move' }, make('span', { className: 'dot' }), clock, tally, faults);
    const noteButton = make('button', { type: 'button', textContent: 'Note' });
    const stopButton = make('button', { type: 'button', className: 'stop', textContent: 'Stop' });
    const bar = make('div', { className: 'strip' }, grip, noteButton, stopButton);
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Exhibit A recording');
    root.append(form, bar);

    let stepCount = steps;
    let faultCount = 0;

    noteButton.addEventListener('click', () => {
      form.hidden = !form.hidden;
      if (!form.hidden) field.focus();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = field.value.trim();
      field.value = '';
      form.hidden = true;
      if (text) onNote(text);
    });
    stopButton.addEventListener('click', () => { stopButton.disabled = true; onStop(); });
    for (const type of ['keydown', 'keyup', 'keypress', 'input', 'pointerdown', 'mousedown', 'click']) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }

    grip.addEventListener('pointerdown', (down) => {
      const box = host.getBoundingClientRect();
      grip.setPointerCapture(down.pointerId);
      const move = (event) => {
        const right = innerWidth - box.right - (event.clientX - down.clientX);
        const bottom = innerHeight - box.bottom - (event.clientY - down.clientY);
        host.style.right = `${Math.min(Math.max(right, 0), innerWidth - box.width)}px`;
        host.style.bottom = `${Math.min(Math.max(bottom, 0), innerHeight - box.height)}px`;
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('lostpointercapture', () => grip.removeEventListener('pointermove', move), { once: true });
    });

    const strip = {
      host,
      tick() {
        const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
        clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
        // A page still being parsed, or one that rewrites itself, can drop the strip.
        if (!host.isConnected) document.documentElement.append(host);
      },
      count() {
        stepCount += 1;
        tally.textContent = `${stepCount} ${stepCount === 1 ? 'step' : 'steps'}`;
      },
      incident(serious) {
        if (!serious) return;
        faultCount += 1;
        faults.hidden = false;
        faults.textContent = `${faultCount} ${faultCount === 1 ? 'fault' : 'faults'}`;
      },
      hide: () => host.setAttribute('data-hidden', ''),
      show: () => host.removeAttribute('data-hidden'),
      remove: () => host.remove(),
    };
    strip.tick();
    return strip;
  }
})();
