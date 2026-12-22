import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Pulls the real functions out of the browser script.
const app = readFileSync(new URL('../../js/app.js', import.meta.url), 'utf8');
const grab = name => new RegExp(`^function ${name}\\(.*?(\\}$|^\\})`, 'ms').exec(app)[0];
const markSnippet = new Function(`${grab('esc')}\n${grab('reEsc')}\n${grab('markSnippet')}\nreturn markSnippet;`)();

test('search snippets show document text as text, never as HTML', () => {
  const out = markSnippet('the <img src=x onerror=alert(1)> THE end', ['the'], false);
  assert.equal(out, '<mark>the</mark> &lt;img src=x onerror=alert(1)&gt; <mark>THE</mark> end');
});
test('several words are marked without breaking the tags', () => {
  assert.equal(markSnippet('a mark in the margin', ['margin', 'mark'], false), 'a <mark>mark</mark> in the <mark>margin</mark>');
  assert.equal(markSnippet('x<y', ['<'], false), 'x<mark>&lt;</mark>y');
});
