/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Password reset: ask for a code, enter it with a new password. Also handles "Secure my account" from the email.
import { requestPasswordReset, confirmPasswordReset, secureAccount, resetCountdown, resetWait } from './cloud.js';
const $ = id => document.getElementById(id);
const read = key => { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } };
const link = new URLSearchParams(location.hash.slice(1));
const theme = link.get('theme') || (() => { try { return localStorage.getItem('folio_theme'); } catch { return null; } })();
document.body.classList.toggle('light', theme === 'light');
if (location.hash) history.replaceState(null, '', location.pathname); // keep the address and token out of history

let sent = read('fabliau_reset') || {}; // {email, expires, device, location}: survives a refresh
const save = () => { try { sessionStorage.setItem('fabliau_reset', JSON.stringify(sent)); } catch {} };
const digits = [...document.querySelectorAll('.otp input')];
const say = (id, text, ok) => { $(id).textContent = text; $(id).className = 'msg ' + (ok ? 'ok' : 'bad'); };

function show(step) {
  for (const id of ['step-email', 'step-code', 'step-done', 'step-secure']) $(id).hidden = id !== step;
  details();
}
function details() {
  const onCode = !$('step-code').hidden;
  for (const [row, value] of [['d-device', sent.device], ['d-location', sent.location]]) {
    $(row).hidden = !onCode || !value; $(row).lastElementChild.textContent = value || '';
  }
  $('d-expires').hidden = !onCode || !sent.expires;
  clock();
}
function clock() {
  if (!sent.expires) return;
  const left = Math.max(0, Math.round((sent.expires - Date.now()) / 1000));
  $('d-expires').lastElementChild.textContent = left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Expired';
}
setInterval(clock, 1000);

function toCode(email) {
  $('code-email').textContent = email;
  show('step-code');
  if (resetWait()) resetCountdown($('resend-btn'));
  digits[0].focus();
}
async function send(email, button, msg) {
  button.disabled = true; say(msg, '', true);
  try {
    const r = await requestPasswordReset(email, document.body.classList.contains('light') ? 'light' : 'dark');
    sent = { email, expires: Date.now() + 15 * 60000, device: r.device, location: r.location };
    save();
    toCode(email);
    say('code-msg', 'If that email has an account, a message is on its way. Check spam too.', true);
    resetCountdown(button); resetCountdown($('resend-btn'));
  } catch (ex) { say(msg, ex.message || "Couldn't send the email. Try again.", false); button.disabled = false; }
}
$('reset-form').addEventListener('submit', e => { e.preventDefault(); send($('reset-email').value.trim(), $('reset-btn'), 'reset-msg'); });
$('resend-btn').onclick = () => send(sent.email, $('resend-btn'), 'code-msg');
$('have-code').onclick = () => {
  const email = $('reset-email').value.trim();
  if (!$('reset-email').reportValidity() || !email) return;
  if (email !== sent.email) sent = { email };
  save(); toCode(email);
};
$('change-email').onclick = () => { show('step-email'); if (resetWait()) resetCountdown($('reset-btn')); };

// Six boxes that behave like one field: typing moves on, backspace moves back, and pasting fills them all.
function fill(from, text) {
  const chars = text.replace(/\D/g, '').slice(0, digits.length - from);
  [...chars].forEach((c, i) => { digits[from + i].value = c; });
  digits[Math.min(from + chars.length, digits.length - 1)].focus();
}
digits.forEach((box, i) => {
  box.addEventListener('input', () => { const text = box.value; box.value = ''; fill(i, text); });
  box.addEventListener('paste', e => { e.preventDefault(); fill(i, e.clipboardData.getData('text')); });
  box.addEventListener('keydown', e => { if (e.key === 'Backspace' && !box.value && i) { digits[i - 1].value = ''; digits[i - 1].focus(); e.preventDefault(); } });
  box.addEventListener('focus', () => box.select());
});

function strength() {
  const p = $('newpw').value, rules = { 'r-length': p.length >= 12, 'r-mix': /\d/.test(p) && /[^A-Za-z0-9\s]/.test(p) };
  for (const [id, met] of Object.entries(rules)) $(id).classList.toggle('met', met);
  const score = !p ? 0 : Math.min(4, (p.length >= 8) + rules['r-length'] + rules['r-mix'] + (p.length >= 16 || (/[a-z]/.test(p) && /[A-Z]/.test(p))));
  $('bars').dataset.score = score;
  $('strength').textContent = !p ? '' : ['Weak', 'Weak', 'Fair', 'Good', 'Strong'][score];
}
$('newpw').addEventListener('input', strength);
for (const button of document.querySelectorAll('[data-toggle]')) button.onclick = () => {
  const input = $(button.dataset.toggle), hidden = input.type === 'password';
  input.type = hidden ? 'text' : 'password';
  button.textContent = hidden ? 'Hide' : 'Show';
};

$('newpw-form').addEventListener('submit', async e => {
  e.preventDefault();
  const code = digits.map(d => d.value).join(''), password = $('newpw').value;
  if (code.length < 6) return say('code-msg', 'Enter all 6 digits of the code.', false);
  if (password !== $('confirmpw').value) return say('code-msg', "The two passwords don't match.", false);
  $('newpw-btn').disabled = true; say('code-msg', '', true);
  try {
    await confirmPasswordReset(sent.email, code, password);
    try { sessionStorage.removeItem('fabliau_reset'); } catch {}
    sent = {};
    show('step-done');
  } catch (ex) { say('code-msg', ex.message, false); $('newpw-btn').disabled = false; }
});

const secureToken = link.get('secure');
$('secure-btn').onclick = async () => {
  $('secure-btn').disabled = true;
  try {
    await secureAccount(secureToken);
    $('secure-btn').hidden = true;
    say('secure-msg', 'Done. The code is cancelled and every device is signed out.', true);
  } catch (ex) { say('secure-msg', ex.message, false); $('secure-btn').disabled = false; }
};

if (secureToken) show('step-secure');
else if (link.get('email')) {
  if (link.get('email') !== sent.email) sent = { email: link.get('email') };
  save(); toCode(sent.email);
} else if (sent.email) toCode(sent.email);
else { show('step-email'); if (resetWait()) resetCountdown($('reset-btn')); }
