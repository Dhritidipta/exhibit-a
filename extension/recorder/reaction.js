// Notices a button that does nothing. Such a bug raises no error, so the only
// evidence is that the page stayed exactly as it was after the click.
(() => {
  const ns = (globalThis.exhibitA ??= {});

  const PATIENCE_MS = 1000;
  const SHOULD_REACT = new Set(['button', 'link', 'tab', 'menuitem']);
  // Things a person sees that leave the document itself unchanged. A blurred window means that a dialog of the browser opened.
  const VISIBLE_EVENTS = ['scroll', 'toggle', 'play', 'invalid', 'blur', 'pagehide'];
  // A new action by the person makes it impossible to say what a later change belongs to.
  const NEXT_ACTIONS = ['pointerdown', 'keydown'];

  /** Links that hand over to another tab, a download or another program change nothing here. */
  function leavesPage(el) {
    const link = el.closest('a[href]');
    if (!link) return false;
    return link.hasAttribute('download') || (link.target && link.target !== '_self') || !/^https?:$/.test(link.protocol);
  }

  /** Setting a field's value from a script changes what is on screen, but not the document. */
  const fieldState = () =>
    JSON.stringify([...document.querySelectorAll('input,select,textarea')].map((field) => [field.value, field.checked]));

  /** The document, and every shadow tree around the element. */
  function rootsAround(el) {
    const roots = [document];
    for (let root = el.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) roots.push(root);
    return roots;
  }

  /**
   * Calls `onSilence` when nothing visible follows a click on `el`.
   * Changes to `ignored`, the recorder's own strip, do not count.
   * @returns {() => void} stops watching
   */
  ns.watchForReaction = (el, role, { ignored, onSilence }) => {
    if (!SHOULD_REACT.has(role) || leavesPage(el)) return () => {};

    const watch = new AbortController();
    const { signal } = watch;
    const stop = () => watch.abort();
    const address = location.href;
    const fields = fieldState();

    const observer = new MutationObserver((changes) => {
      if (changes.some(({ target }) => target !== ignored)) stop();
    });
    for (const root of rootsAround(el)) observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    for (const type of [...VISIBLE_EVENTS, ...NEXT_ACTIONS]) {
      addEventListener(type, (event) => {
        // Fields and buttons lose focus all the time. Only the window losing it means something.
        if (type !== 'blur' || event.target === window) stop();
      }, { capture: true, signal });
    }

    const timer = setTimeout(() => {
      const isSilent = location.href === address && fieldState() === fields;
      stop();
      if (isSilent) onSilence();
    }, PATIENCE_MS);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      observer.disconnect();
    }, { once: true });
    return stop;
  };
})();
