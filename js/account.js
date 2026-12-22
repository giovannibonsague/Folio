/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Settings page: study preferences, current plan, billing and deleting the account.
(() => {
const toggle = (id, title, text) => `<div class="set-row"><div><strong id="${id}-t">${title}</strong><span class="muted">${text}</span></div>
  <button type="button" class="switch" role="switch" id="${id}" aria-checked="false" aria-labelledby="${id}-t"><i></i></button></div>`;
const segment = (id, label, choices) => `<div class="segmented" id="${id}" role="group" aria-label="${label}">${choices.map(([v, text]) => `<button type="button" data-v="${v}">${text}</button>`).join('')}</div>`;
document.getElementById('settings-basic').innerHTML = `
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">Appearance</h2><span class="mono">This device</span></div>
  <div class="set-row"><div><strong>Theme</strong><span class="muted">Colors across the app</span></div>${segment('dev-theme', 'Theme', [['dark', 'Dark'], ['light', 'Light'], ['sepia', 'Sepia']])}</div>
  ${toggle('dev-still', 'Reduce motion', 'Turn off animations and transitions')}
  <div class="d-only">${toggle('dev-nav', 'Compact sidebar', 'Show icons only')}</div>
</section>
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">Study</h2></div>
  <div class="set-row"><div><strong>Daily goal</strong><span class="muted">Pages read and cards answered</span></div>${segment('goal', 'Daily goal', [5, 10, 20, 30, 50, 100].map(n => [n, n]))}</div>
  ${toggle('resume', 'Auto-resume page', 'Open documents where you left off')}
</section>
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">Plan</h2></div>
  <div class="set-row"><div><strong id="plan-now">Checking your plan…</strong><div class="links"><a href="privacy.html">Privacy policy</a><a href="terms.html">Terms</a></div></div>
    <div class="row-btns"><a class="btn btn-ghost" href="pricing.html">See plans</a><button type="button" class="btn btn-ghost" id="plan-manage" hidden>Manage subscription</button></div></div>
  <div class="set-row" id="ai-row" hidden><div><strong>AI this month</strong><span class="muted" id="ai-left"></span></div><div class="bar set-meter"><i id="ai-bar"></i></div></div>
</section>`;
document.getElementById('panel-advanced').innerHTML = `
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">Reader</h2><span class="mono">This device</span></div>
  ${toggle('dev-reading', 'Reading mode', 'Open documents with the study tools hidden')}
  <div class="set-row"><div><strong>Ebook text size</strong><span class="muted">For EPUB and Word files</span></div>${segment('dev-size', 'Ebook text size', [[80, 'Small'], [100, 'Default'], [120, 'Large'], [140, 'Larger']])}</div>
  <div class="set-row"><div><strong>Ebook line spacing</strong><span class="muted">For EPUB and Word files</span></div>${segment('dev-spacing', 'Ebook line spacing', [['1.5', 'Tight'], ['1.75', 'Default'], ['2.1', 'Airy']])}</div>
  <div class="set-row"><div><strong>Highlight color</strong><span class="muted">Selected when you open a document</span></div>${segment('dev-color', 'Highlight color', [['#ffd632', 'Yellow'], ['#55c49a', 'Green'], ['#5599e0', 'Blue'], ['#ff6b6b', 'Red']])}</div>
</section>
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">Read aloud</h2><span class="mono">This device</span></div>
  <div class="set-row"><div><strong>Voice</strong><span class="muted">From the voices installed here</span></div><div class="row-btns"><select class="form-input set-select" id="dev-voice" aria-label="Read aloud voice"></select><button type="button" class="btn btn-ghost" id="voice-try">Preview</button></div></div>
  <div class="set-row"><div><strong>Speed</strong><span class="muted"><b id="rate-val">0.95×</b></span></div><input type="range" class="slider" id="dev-rate" min="0.6" max="1.8" step="0.05" value="0.95" aria-label="Reading speed"></div>
</section>
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">Review and focus</h2></div>
  ${toggle('dev-typing', 'Type answers', 'Type the missing word on fill-in cards. Saved on this device.')}
  <div class="set-row"><div><strong>Focus session</strong><span class="muted">Timer block length · <b id="focus-len">25 min</b></span></div><input type="range" class="slider" id="focus" min="5" max="180" step="5" value="25" aria-label="Focus session length in minutes"></div>
  <div class="set-row"><div><strong>Break length</strong><span class="muted">Rest after each focus block</span></div>${segment('break', 'Break length in minutes', [[3, '3 min'], [5, '5 min'], [10, '10 min'], [15, '15 min']])}</div>
</section>
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">PDF export</h2><span class="mono">This device</span></div>
  <div class="set-row"><div><strong>Paper size</strong><span class="muted">For Documents</span></div>${segment('dev-paper', 'Paper size', [['letter', 'Letter'], ['a4', 'A4']])}</div>
  ${toggle('dev-numbers', 'Page numbers', 'Number the pages of exported PDFs')}
  <div class="set-row"><div><strong>Author name</strong><span class="muted">Used on cover pages</span></div><input class="form-input set-select" id="dev-author" maxlength="80" placeholder="Your name" aria-label="Author name"></div>
</section>
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">Your data</h2></div>
  <div class="set-row"><div><strong>Notes and highlights</strong><span class="muted">Download them all as a Markdown file</span></div><button type="button" class="btn btn-ghost" id="data-export">Download</button></div>
  <div class="set-row"><div><strong>Offline copies</strong><span class="muted">Remove documents saved on this device. Your library stays.</span></div><button type="button" class="btn btn-ghost" id="data-clear">Clear</button></div>
</section>
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow">Password</h2></div>
  <div class="set-row"><span class="muted">We'll email you a code to set a new one.</span><button type="button" class="btn btn-ghost" id="pass-reset">Send reset email</button></div>
</section>
<section class="block">
  <div class="block-head ruled"><h2 class="eyebrow danger">Delete account</h2></div>
  <div class="set-row"><span class="muted">Cancels any subscription and permanently deletes your Fabliau files, notes, highlights and flashcards.</span>
    <button type="button" class="btn btn-ghost danger-btn" id="del-start">Delete my account</button></div>
  <form id="del-form" class="block" hidden>
    <label class="field-label" for="del-pass">Enter your password to confirm. This can't be undone.</label>
    <input class="form-input" type="password" id="del-pass" autocomplete="current-password" required>
    <div class="row-btns"><button class="btn btn-ghost danger-btn" type="submit" id="del-go">Delete everything</button><button class="btn btn-ghost" type="button" id="del-cancel">Cancel</button></div>
    <div class="muted" id="del-msg" role="status"></div>
  </form>
</section>`;
const $ = id => document.getElementById(id);

async function api(path, method = 'POST') {
  const token = await _FB.auth.currentUser.getIdToken();
  const res = await fetch(window.FOLIO_AI_API + path, { method, headers: { authorization: 'Bearer ' + token } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || "The server couldn't be reached. Try again.");
  return body;
}
async function show() {
  const tier = await FolioPlan.tier(true);
  const name = FolioPlan.PLANS[tier].name;
  const waiting = new URLSearchParams(location.search).has('upgraded') && tier === 'free';
  const strong = document.createElement('span'); strong.className = 'accent'; strong.textContent = name;
  $('plan-now').replaceChildren("You're on the ", strong, ' plan.' + (waiting ? ' Your payment is being confirmed; refresh in a moment.' : ''));
  $('plan-tag').textContent = name + ' plan';
  $('plan-manage').hidden = tier === 'free';
  try {
    const { used, limit } = await api('/api/ai/usage', 'GET');
    const left = Math.max(0, limit - used);
    $('ai-left').textContent = `${left} of ${limit} actions left`;
    $('ai-bar').style.width = Math.min(100, used / limit * 100) + '%';
    $('ai-row').hidden = false;
  } catch { $('ai-row').hidden = true; }
}
$('plan-manage').onclick = async () => {
  try { location.href = (await api('/api/billing/portal')).url; } catch (e) { toast(e.message); }
};
$('del-start').onclick = () => { $('del-form').hidden = false; $('del-start').hidden = true; $('del-pass').focus(); };
$('del-cancel').onclick = () => { $('del-form').hidden = true; $('del-start').hidden = false; $('del-pass').value = ''; };
$('del-form').onsubmit = async e => {
  e.preventDefault();
  const say = t => { $('del-msg').textContent = t; };
  $('del-go').disabled = true;
  try {
    say('Deleting your account…');
    // The server checks the password, cancels any subscription, and erases files, notes and the sign-in.
    try { await _FB.deleteAccount($('del-pass').value); }
    catch (err) { throw new Error(err.status === 403 ? "That password isn't right." : err.message); }
    await window.FolioOffline?.clear();
    Object.keys(localStorage).filter(k => k.startsWith('folio_') || k.startsWith('fabliau_') || k.startsWith('fc_')).forEach(k => localStorage.removeItem(k));
  } catch (err) { say(err.message || 'Something went wrong. Try again.'); $('del-go').disabled = false; }
};
// ── Study settings ──
const pick = (id, value) => $(id).querySelectorAll('button').forEach(b => { const on = b.dataset.v === String(value); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
const flip = (id, on) => $(id).setAttribute('aria-checked', on);
function showFocus(minutes) {
  const slider = $('focus');
  slider.value = minutes;
  slider.style.setProperty('--fill', (slider.value - slider.min) / (slider.max - slider.min) * 100 + '%');
  $('focus-len').textContent = minutes + ' min';
}
async function loadStudy() {
  const [goal, saved] = await Promise.all([FolioExtras.goal(), dbGet(`users/${uid()}/profile/prefs`)]);
  pick('goal', goal);
  showFocus(saved?.focus || 25);
  flip('resume', !saved?.noResume);
  pick('break', saved?.break || 5);
}
const keep = async (work, done) => { try { await work(); if (done) toast(done); } catch { toast("Couldn't save that setting"); loadStudy().catch(() => {}); } };
$('goal').onclick = e => {
  const value = e.target.dataset.v;
  if (!value) return;
  pick('goal', value);
  keep(() => dbSet(`users/${uid()}/profile/goal`, +value), 'Daily goal saved');
};
$('focus').oninput = e => showFocus(+e.target.value); // the label follows the thumb
$('focus').onchange = e => keep(() => FolioMore.setPref('focus', +e.target.value), 'Focus length saved');
$('resume').onclick = () => {
  const on = $('resume').getAttribute('aria-checked') !== 'true';
  flip('resume', on);
  keep(() => FolioMore.setPref('noResume', !on));
};
// ── Settings kept in this browser ──
const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
const exportPrefs = () => { try { return JSON.parse(read('fabliau_export')) || {}; } catch { return {}; } };
function showRate(rate) {
  const slider = $('dev-rate');
  slider.value = rate;
  slider.style.setProperty('--fill', (slider.value - slider.min) / (slider.max - slider.min) * 100 + '%');
  $('rate-val').textContent = +slider.value + '×';
}
function showVoices() {
  ttsBuildVoices();
  const list = TTS_VOICES.map(v => new Option(v.name, v.id, false, v.id === ttsActiveVoiceId));
  $('dev-voice').replaceChildren(...(list.length ? list : [new Option('No voices on this browser', '')]));
  $('dev-voice').disabled = $('voice-try').disabled = !list.length;
}
function showDevice() {
  flip('dev-reading', read('folio_mode') === 'reading');
  flip('dev-typing', read('fabliau_review_typing') !== '0');
  pick('dev-size', +read('folio_epub_size') || 100);
  pick('dev-theme', read('folio_theme') || 'dark');
  flip('dev-still', read('fabliau_still') === '1');
  flip('dev-nav', read('folio_nav_collapsed') === '1');
  pick('dev-spacing', read('fabliau_spacing') || '1.75');
  pick('dev-color', read('fabliau_color') || '#ffd632');
  showRate(+read('fabliau_rate') || 0.95);
  const pdf = exportPrefs();
  pick('dev-paper', pdf.paper || (/^en-(US|CA)/.test(navigator.language) ? 'letter' : 'a4'));
  flip('dev-numbers', pdf.numbers !== false);
  $('dev-author').value = pdf.author || '';
}
function setDevice(key, value) {
  try { localStorage.setItem(key, value); } catch { toast("Couldn't save that setting"); }
  showDevice();
  // The reader and Review read these when the page loads, so tell them about a change.
  dispatchEvent(new Event('folio-device'));
}
$('dev-reading').onclick = () => setDevice('folio_mode', read('folio_mode') === 'reading' ? 'study' : 'reading');
$('dev-typing').onclick = () => setDevice('fabliau_review_typing', read('fabliau_review_typing') === '0' ? '1' : '0');
$('dev-size').onclick = e => { if (e.target.dataset.v) setDevice('folio_epub_size', e.target.dataset.v); };
const setExport = (key, value) => setDevice('fabliau_export', JSON.stringify({ ...exportPrefs(), [key]: value }));
const choose = (id, run) => { $(id).onclick = e => { if (e.target.dataset.v) run(e.target.dataset.v); }; };
choose('dev-theme', v => { setTheme(v); showDevice(); });
choose('dev-spacing', v => setDevice('fabliau_spacing', v));
choose('dev-color', v => setDevice('fabliau_color', v));
choose('dev-paper', v => setExport('paper', v));
$('dev-numbers').onclick = () => setExport('numbers', exportPrefs().numbers === false);
$('dev-author').onchange = e => { setExport('author', e.target.value.trim()); toast('Author name saved'); };
$('dev-still').onclick = () => setDevice('fabliau_still', read('fabliau_still') === '1' ? '0' : '1');
$('dev-nav').onclick = () => { toggleNav(); showDevice(); };
$('dev-rate').oninput = e => showRate(+e.target.value);
$('dev-rate').onchange = e => setDevice('fabliau_rate', e.target.value);
$('dev-voice').onchange = e => { setDevice('fabliau_voice', e.target.value); ttsSelectVoice(e.target.value); };
$('voice-try').onclick = () => ttsSelectVoice($('dev-voice').value);
window.speechSynthesis?.addEventListener('voiceschanged', showVoices);
choose('break', v => { pick('break', v); keep(() => FolioMore.setPref('break', +v), 'Break length saved'); });
$('data-export').onclick = async () => {
  $('data-export').disabled = true;
  try { await FolioStudy.exportAll(); } catch { toast("Couldn't make the file. Try again."); }
  $('data-export').disabled = false;
};
$('data-clear').onclick = async () => { await window.FolioOffline?.clear(); toast('Offline copies removed'); };
$('pass-reset').onclick = async () => {
  $('pass-reset').disabled = true;
  try { await _FB.requestPasswordReset(_FB.auth.currentUser.email, document.body.classList.contains('theme-light') ? 'light' : 'dark'); toast('Check your email for the code'); }
  catch (e) { toast(e.message || "Couldn't send the email"); }
  _FB.resetCountdown($('pass-reset'));
};
window.addEventListener('load', () => { if (window._FB?.resetWait()) _FB.resetCountdown($('pass-reset')); });
showDevice();
showVoices();
// ── Basic and Advanced ──
const LEVELS = ['basic', 'advanced'];
function level(name) {
  $('set-tabs').classList.toggle('advanced', name === 'advanced');
  for (const n of LEVELS) {
    const on = n === name;
    $('tab-' + n).setAttribute('aria-selected', on);
    $('tab-' + n).tabIndex = on ? 0 : -1;
    $('panel-' + n).hidden = !on;
  }
  history.replaceState(history.state, '', location.pathname + location.search + (name === 'advanced' ? '#advanced' : ''));
}
for (const n of LEVELS) $('tab-' + n).onclick = () => level(n);
$('set-tabs').onkeydown = e => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const next = e.target.id === 'tab-basic' ? 'advanced' : 'basic';
  level(next); $('tab-' + next).focus();
};
if (location.hash === '#advanced') level('advanced');
const basicLoad = loadData;
loadData = (...args) => {
  const result = basicLoad(...args);
  show();
  loadStudy().catch(() => {});
  return result;
};
})();
