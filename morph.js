// ============================================================
// morph.js — update part of the page to match new HTML, changing only what
// differs. Elements that stay are the same elements, so focus, typed text,
// scroll position and loaded images survive a redraw.
// ============================================================

// What an element is, for matching old to new: its data-key if it has one
// (rows in lists that can reorder), otherwise its tag, type and class.
function kind(node) {
  if (node.nodeType !== Node.ELEMENT_NODE) return '#' + node.nodeType;
  const key = node.getAttribute('data-key');
  if (key) return 'key:' + key;
  return node.tagName + '|' + (node.getAttribute('type') || '') + '|' + (node.getAttribute('class') || '');
}

export function morph(parent, html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  patchChildren(parent, template.content);
}

function patchChildren(parent, next) {
  let cur = parent.firstChild;
  for (const want of [...next.childNodes]) {
    const k = kind(want);
    let match = cur;
    while (match && kind(match) !== k) match = match.nextSibling;
    if (!match) {
      parent.insertBefore(want, cur);
      continue;
    }
    // Clear what's in the way without moving the match, since moving an element
    // takes focus out of it. Keyed rows may be wanted further down, so they go last.
    while (cur !== match) {
      const after = cur.nextSibling;
      if (cur.nodeType === Node.ELEMENT_NODE && cur.hasAttribute('data-key')) parent.appendChild(cur);
      else cur.remove();
      cur = after;
    }
    cur = match.nextSibling;
    patch(match, want);
  }
  // Whatever wasn't matched is no longer on the page
  while (cur) {
    const after = cur.nextSibling;
    cur.remove();
    cur = after;
  }
}

function patch(el, want) {
  if (el.nodeType !== Node.ELEMENT_NODE) {
    if (el.nodeValue !== want.nodeValue) el.nodeValue = want.nodeValue;
    return;
  }
  [...el.attributes].forEach(({ name }) => {
    if (!want.hasAttribute(name)) el.removeAttribute(name);
  });
  [...want.attributes].forEach(({ name, value }) => {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  });
  patchChildren(el, want);
  // Once changed by hand, a field ignores its value attribute (and a list its
  // `selected` option). Fields that show saved data are set directly, unless
  // they're being typed in right now.
  if (el.hasAttribute('data-bound')) {
    if (el.type === 'checkbox') el.checked = el.hasAttribute('checked');
    else if (el.tagName === 'SELECT') el.value = el.querySelector('option[selected]')?.value ?? '';
    else if (el === document.activeElement) return;
    else if (el.tagName === 'TEXTAREA') el.value = el.defaultValue; // its text is its content, not an attribute
    else el.value = el.getAttribute('value') ?? '';
  }
}
