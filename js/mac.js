/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
/* On a Mac, shortcut hints say ⌘ instead of Ctrl. The shortcuts themselves already accept both keys. */
(() => {
  if (!/Mac/i.test(navigator.platform || navigator.userAgent || '')) return;
  const fix = s => s
    .replace(/Ctrl\s*\+\s*Shift\s*\+\s*/g, '⌘⇧')
    .replace(/Ctrl\s*\+\s*Right\b/g, '⌘→').replace(/Ctrl\s*\+\s*Left\b/g, '⌘←')
    .replace(/Ctrl\s*\+\s*(?=drag)/g, '⌘ + ')
    .replace(/Ctrl\s*\+\s*/g, '⌘')
    .replace(/\bCtrl\b/g, '⌘')
    .replace(/\bALT\b/g, '⌥').replace(/^Alt$/, '⌥');
  const HIT = /Ctrl|\bALT\b|^Alt$/;
  const ATTRS = ['title', 'aria-label', 'placeholder'];
  const sweep = root => {
    if (root.nodeType === 3) { if (HIT.test(root.nodeValue)) root.nodeValue = fix(root.nodeValue); return; }
    if (root.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(root.tagName)) return;
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const a of ATTRS) { const v = el.getAttribute(a); if (v && HIT.test(v)) el.setAttribute(a, fix(v)); }
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (HIT.test(n.nodeValue) && !/^(SCRIPT|STYLE)$/.test(n.parentNode.tagName)) n.nodeValue = fix(n.nodeValue);
    }
  };
  const start = () => {
    sweep(document.body);
    new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(sweep))).observe(document.body, { childList: true, subtree: true });
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
