// Decides what must never be stored. Loaded as a classic script in the page
// and imported for its side effect by the service worker, so both agree.
(() => {
  const ns = (globalThis.exhibitA ??= {});

  const SECRET_WORDS = new RegExp(
    [
      'pass ?(word|wd|code|phrase|key)', '\\bpass\\b', '\\bpwd\\b', 'secret', 'token', '\\bjwt\\b',
      '\\botp\\b', 'one time code', '\\b(cvv|cvc|csc)\\d?\\b', '\\bcc (number|csc|exp)', 'card ?(number|num|no)\\b',
      '\\bpin\\b', 'aadha+r', '\\bpan\\b', '\\bssn\\b', 'api ?key', 'iban', 'account ?(number|num|no)\\b',
      '\\bauthorization\\b', 'credential', '\\bsession ?id\\b',
    ].join('|'),
    'i',
  );

  /** "cardNumber", "card_number" and "card-number" all become "card number". */
  const toWords = (text) =>
    String(text ?? '')
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .replace(/[_\-.[\]]+/g, ' ');

  /** 13 to 19 digits, perhaps in groups, that pass the check every card number passes. */
  ns.looksLikeCard = (text) => {
    if (!/^\s*\d(?:[ -]?\d){12,18}\s*$/.test(text ?? '')) return false;
    const sum = [...String(text).replace(/\D/g, '')].reverse().reduce((total, char, index) => {
      const digit = Number(char) * (index % 2 ? 2 : 1);
      return total + (digit > 9 ? digit - 9 : digit);
    }, 0);
    return sum % 10 === 0;
  };

  ns.soundsSecret = (...names) => names.some((name) => SECRET_WORDS.test(toWords(name)));
})();
