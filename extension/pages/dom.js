/** Builds an element. Children are always text or nodes, never HTML, because case data comes from web pages. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name === 'style') for (const [key, val] of Object.entries(value)) el.style.setProperty(key, val);
    else if (name in el && !name.includes('-')) el[name] = value;
    else el.setAttribute(name, value === true ? '' : value);
  }
  el.append(...children.flat().filter((child) => child != null && child !== false));
  return el;
}

let hideToast;
export function toast(message) {
  const box = document.querySelector('#toast');
  box.textContent = message;
  box.dataset.on = '';
  clearTimeout(hideToast);
  hideToast = setTimeout(() => delete box.dataset.on, 2600);
}

export const formatDate = (time) =>
  new Date(time).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
