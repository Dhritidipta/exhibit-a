// Turns an element into something a person can read ("Pay now" button) and
// something a test can find again (role and name first, CSS as a last resort).
(() => {
  const ns = (globalThis.exhibitA ??= {});

  const ACTIONABLE = [
    'a[href]', 'button', 'input', 'select', 'textarea', 'summary', 'label',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]',
    '[role="checkbox"]', '[role="radio"]', '[role="switch"]', '[contenteditable="true"]', '[data-testid]',
  ].join(',');

  const INPUT_ROLES = {
    button: 'button', submit: 'button', reset: 'button', image: 'button',
    checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox',
    text: 'textbox', email: 'textbox', tel: 'textbox', url: 'textbox',
  };
  const NAMED_BY_CONTENT = new Set(['button', 'link', 'tab', 'menuitem', 'option', 'checkbox', 'radio', 'switch', 'heading']);
  const MAX_NAME = 80;

  const squash = (text) => (text ?? '').replace(/\s+/g, ' ').trim();

  function textOf(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if (node.matches('script,style,noscript,[aria-hidden="true"],[hidden]')) return '';
    if (node.matches('img')) return node.alt;
    if (node.matches('input,select,textarea')) return '';
    const label = node.getAttribute('aria-label');
    if (label) return label;
    const inline = getComputedStyle(node).display.startsWith('inline');
    const text = [...node.childNodes].map(textOf).join('');
    return inline ? text : ` ${text} `;
  }

  function roleOf(el) {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.split(' ')[0];
    const tag = el.localName;
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : null;
    if (tag === 'button') return 'button';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'select') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (tag === 'input') return el.list ? 'combobox' : (INPUT_ROLES[el.type] ?? null);
    if (/^h[1-6]$/.test(tag)) return 'heading';
    return null;
  }

  function labelOf(el) {
    const ids = el.getAttribute('aria-labelledby');
    if (ids) {
      const root = el.getRootNode();
      const text = squash(ids.split(/\s+/).map((id) => root.getElementById?.(id)).filter(Boolean).map(textOf).join(' '));
      if (text) return text;
    }
    const aria = squash(el.getAttribute('aria-label'));
    if (aria) return aria;
    return squash([...(el.labels ?? [])].map(textOf).join(' '));
  }

  function nameOf(el) {
    const label = labelOf(el);
    if (label) return label;
    if (el.localName === 'input' && ['button', 'submit', 'reset'].includes(el.type)) {
      return squash(el.value) || { submit: 'Submit', reset: 'Reset' }[el.type] || '';
    }
    if (NAMED_BY_CONTENT.has(roleOf(el))) {
      const text = squash(textOf(el));
      if (text) return text;
    }
    return squash(el.getAttribute('title') || el.getAttribute('placeholder'));
  }

  const isVisible = (el) => (el.checkVisibility ? el.checkVisibility({ visibilityProperty: true }) : true);

  /** Position of el among the visible elements matching the same description. */
  function placeAmong(el, selector, matches) {
    const peers = [...el.getRootNode().querySelectorAll(selector)].filter((peer) => isVisible(peer) && matches(peer));
    return { nth: peers.indexOf(el), of: peers.length };
  }

  const looksGenerated = (id) => /\d{3,}|[:.]|^[a-f\d-]{8,}$|^(radix|headlessui|mui|ember|react)/i.test(id);

  function cssPath(el) {
    const root = el.getRootNode();
    const parts = [];
    for (let node = el; node?.nodeType === Node.ELEMENT_NODE; node = node.parentElement) {
      if (node.id && !looksGenerated(node.id)) {
        parts.unshift(`#${CSS.escape(node.id)}`);
      } else {
        const twins = [...(node.parentElement?.children ?? [])].filter((sib) => sib.localName === node.localName);
        const suffix = twins.length > 1 ? `:nth-of-type(${twins.indexOf(node) + 1})` : '';
        parts.unshift(CSS.escape(node.localName) + suffix);
      }
      const selector = parts.join(' > ');
      if (root.querySelectorAll(selector).length === 1) return selector;
    }
    return parts.join(' > ');
  }

  function locatorOf(el) {
    const testId = el.getAttribute('data-testid');
    if (testId) {
      const { nth, of } = placeAmong(el, `[data-testid="${CSS.escape(testId)}"]`, () => true);
      if (nth >= 0) return { by: 'testid', value: testId, nth, of };
    }
    const isField = el.matches('input,select,textarea');
    // Playwright's getByLabel reads these two differently, so they go by role instead: a label wrapped
    // around a list or text area (it counts the contents), and a name joined from several elements.
    const wrapped = el.matches('label select, label textarea') && !el.hasAttribute('aria-label');
    const joined = /\S\s+\S/.test(el.getAttribute('aria-labelledby') ?? '');
    const label = isField && !wrapped && !joined ? labelOf(el) : '';
    if (label && label.length <= MAX_NAME && !['submit', 'button', 'reset'].includes(el.type)) {
      const { nth, of } = placeAmong(el, 'input,select,textarea', (peer) => labelOf(peer) === label);
      if (nth >= 0) return { by: 'label', value: label, nth, of };
    }
    if (isField && el.placeholder) {
      const { nth, of } = placeAmong(el, '[placeholder]', (peer) => peer.placeholder === el.placeholder);
      if (nth >= 0) return { by: 'placeholder', value: el.placeholder, nth, of };
    }
    const role = roleOf(el);
    const name = nameOf(el);
    if (role && name && name.length <= MAX_NAME) {
      const same = (peer) => roleOf(peer) === role && nameOf(peer) === name;
      const { nth, of } = placeAmong(el, `${ACTIONABLE},h1,h2,h3,h4,h5,h6,[role]`, same);
      if (nth >= 0) return { by: 'role', role, value: name, nth, of };
    }
    return { by: 'css', value: cssPath(el), nth: 0, of: 1 };
  }

  ns.actionable = (el) => el.closest?.(ACTIONABLE) ?? el;

  ns.describeTarget = (el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const name = nameOf(el) || (el.matches('input,select,textarea') ? el.name : '') || squash(textOf(el));
    return {
      tag: el.localName,
      type: el.localName === 'input' ? el.type : null,
      role: roleOf(el),
      name: name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name,
      locator: locatorOf(el),
      rect: { x, y, width, height },
    };
  };

  ns.fieldHints = (el) => [el.name, el.id, el.autocomplete, labelOf(el), el.placeholder];
})();
