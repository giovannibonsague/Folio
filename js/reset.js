/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Asks for a reset link, or, when opened from that link, sets the new password.
import { requestPasswordReset, confirmPasswordReset } from './cloud.js';
const $ = id => document.getElementById(id);
const resetToken = new URLSearchParams(location.search).get('token');
if (resetToken) {
  $('reset-form').hidden = true; $('newpw-form').hidden = false;
  document.querySelector('.auth-sub').textContent = 'Choose a new password';
  history.replaceState(null, '', location.pathname); // keep the link out of history
}
$('reset-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('reset-msg'), btn = $('reset-btn');
  btn.disabled = true; msg.textContent = '';
  try {
    await requestPasswordReset($('reset-email').value.trim());
    msg.style.color = 'var(--success)'; msg.textContent = 'If that email has an account, a reset link is on its way.';
  } catch (ex) { msg.style.color = 'var(--danger)'; msg.textContent = ex.message || 'Could not send the link. Try again.'; }
  btn.disabled = false;
});
$('newpw-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('newpw-msg'), btn = $('newpw-btn');
  btn.disabled = true; msg.textContent = '';
  try {
    await confirmPasswordReset(resetToken, $('newpw').value);
    msg.style.color = 'var(--success)'; msg.textContent = 'Password changed. Taking you to sign in…';
    setTimeout(() => location.replace('login.html'), 1500);
  } catch (ex) { msg.style.color = 'var(--danger)'; msg.textContent = ex.message; btn.disabled = false; }
});
