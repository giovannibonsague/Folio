/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Pure helpers: chunking, keyword retrieval and safe Markdown rendering.
const AIText = (() => {
  const STOP = new Set('a an and are as at be by does for from how in is it of on or that the this to was what when where which who why with'.split(' '));
  const words = t => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 1 && !STOP.has(w));

  function chunk(pages, size = 1500) {
    const out = [];
    for (const p of pages) {
      let rest = p.text.trim();
      while (rest) {
        let cut = rest.length <= size ? rest.length : rest.lastIndexOf(' ', size);
        if (cut < size / 2) cut = Math.min(size, rest.length);
        out.push({ n: p.n, text: rest.slice(0, cut).trim() });
        rest = rest.slice(cut).trim();
      }
    }
    return out;
  }
  // BM25 ranking. With no keyword matches, samples evenly across the document.
  function search(chunks, query, maxChars) {
    const terms = [...new Set(words(query))];
    const docs = chunks.map(c => words(c.text));
    const avg = docs.reduce((s, d) => s + d.length, 0) / (docs.length || 1);
    const df = Object.fromEntries(terms.map(t => [t, docs.filter(d => d.includes(t)).length]));
    let ranked = chunks.map((c, i) => {
      let score = 0;
      for (const t of terms) {
        const f = docs[i].filter(w => w === t).length;
        if (f) score += Math.log(1 + (docs.length - df[t] + .5) / (df[t] + .5)) * (f * 2.2) / (f + 1.2 * (.25 + .75 * docs[i].length / avg));
      }
      return { c, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).map(x => x.c);
    if (!ranked.length) {
      const step = Math.max(1, Math.ceil(chunks.length / Math.max(1, Math.floor(maxChars / 1500))));
      ranked = chunks.filter((_, i) => i % step === 0);
    }
    const picked = [];
    let total = 0;
    for (const c of ranked) {
      if (total + c.text.length > maxChars && picked.length) break;
      picked.push(c); total += c.text.length;
    }
    return picked.sort((a, b) => a.n - b.n);
  }
  // Builds DOM nodes with textContent only, so AI output can never inject HTML.
  function renderMarkdown(el, md) {
    el.textContent = '';
    let list = null;
    const inline = (node, text) => text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).forEach(part => {
      if (!part) return;
      const tag = part.startsWith('**') && part.length > 4 ? 'strong' : part.startsWith('`') && part.length > 2 ? 'code' : null;
      if (!tag) return node.append(part);
      const e = document.createElement(tag); e.textContent = tag === 'strong' ? part.slice(2, -2) : part.slice(1, -1); node.append(e);
    });
    for (const line of md.split('\n')) {
      const h = /^#{1,4}\s+(.*)/.exec(line), li = /^\s*(?:[-*]|\d+\.)\s+(.*)/.exec(line);
      if (li) {
        if (!list) { list = document.createElement('ul'); el.append(list); }
        const item = document.createElement('li'); inline(item, li[1]); list.append(item); continue;
      }
      list = null;
      if (!line.trim()) continue;
      const node = document.createElement(h ? 'h4' : 'p'); inline(node, h ? h[1] : line); el.append(node);
    }
  }
  return { chunk, search, renderMarkdown };
})();
