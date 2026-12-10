/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Settings page: study goal, current plan, billing and deleting the account.
(() => {
const card = document.createElement('div');
card.className = 'acct-card';
card.innerHTML = `<div class="acct-title">Plan</div>
  <div class="acct-text" id="plan-now">Checking your plan…</div>
  <div class="acct-row"><a class="btn btn-ghost" href="pricing.html">See plans</a><button class="btn btn-ghost" id="plan-manage" hidden>Manage subscription</button></div>
  <div class="acct-links"><a href="privacy.html">Privacy policy</a><a href="terms.html">Terms</a></div>`;
const danger = document.createElement('div');
danger.className = 'acct-card';
danger.innerHTML = `<div class="acct-title">Delete account</div>
  <div class="acct-text">Cancels any subscription and permanently deletes your Fabliau files, notes, highlights and flashcards.</div>
  <div class="acct-row"><button class="btn btn-ghost" id="del-start">Delete my account</button></div>
  <form id="del-form" hidden>
    <label class="form-lbl" for="del-pass">Enter your password to confirm. This can't be undone.</label>
    <input class="form-input" type="password" id="del-pass" autocomplete="current-password" required>
    <div class="acct-row"><button class="btn btn-primary" type="submit" id="del-go">Delete everything</button><button class="btn btn-ghost" type="button" id="del-cancel">Cancel</button></div>
    <div class="acct-text" id="del-msg" role="status"></div>
  </form>`;
const study = document.createElement('div');
study.className = 'acct-card';
study.innerHTML = `<div class="acct-title">Study</div>
  <label class="form-lbl" for="goal">Daily goal (pages read and cards answered)</label>
  <select class="form-input" id="goal">${[5, 10, 20, 30, 50, 100].map(n => `<option value="${n}">${n}</option>`).join('')}</select>`;
document.querySelector('#page-account .acct-scroll').append(study, card, danger);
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
  $('plan-now').textContent = `You're on the ${FolioPlan.PLANS[tier].name} plan.` + (new URLSearchParams(location.search).has('upgraded') && tier === 'free' ? ' Your payment is being confirmed; refresh in a moment.' : '');
  $('plan-manage').hidden = tier === 'free';
}
$('plan-manage').onclick = async () => {
  try { location.href = (await api('/api/billing/portal')).url; } catch (e) { toast(e.message); }
};
$('del-start').onclick = () => { $('del-form').hidden = false; $('del-start').hidden = true; $('del-pass').focus(); };
$('del-cancel').onclick = () => { $('del-form').hidden = true; $('del-start').hidden = false; $('del-pass').value = ''; };
const FOLIO_DATA = ['files', 'chunks', 'folders', 'notes', 'annotations', 'drawings', 'bookmarks', 'history', 'aiChats', 'profile', 'progress', 'srs'];
$('del-form').onsubmit = async e => {
  e.preventDefault();
  const say = t => { $('del-msg').textContent = t; };
  const user = _FB.auth.currentUser;
  $('del-go').disabled = true;
  try {
    say('Checking your password…');
    try { await _FB.reauthenticateWithCredential(user, _FB.EmailAuthProvider.credential(user.email, $('del-pass').value)); }
    catch { throw new Error("That password isn't right."); }
    say('Cancelling your subscription…');
    await api('/api/account', 'DELETE');
    say('Deleting your files…');
    const id = uid();
    for (const file of Object.keys((await dbGet(`users/${id}/files`)) || {})) await FolioPlan.removeFile(file);
    for (const part of FOLIO_DATA) await dbDel(`users/${id}/${part}`);
    await window.FolioOffline?.clear();
    Object.keys(localStorage).filter(k => k.startsWith('folio_') || k.startsWith('fc_')).forEach(k => localStorage.removeItem(k));
    // The same sign-in can belong to another app on this project; only remove it if nothing else uses it.
    if (await dbGet(`users/${id}`)) {
      alert('Your Fabliau data is deleted. Your sign-in was kept because it is also used by another app.');
      await _FB.signOut(_FB.auth);
    } else await _FB.deleteUser(user);
  } catch (err) { say(err.message || 'Something went wrong. Try again.'); $('del-go').disabled = false; }
};
$('goal').onchange = async () => {
  try { await dbSet(`users/${uid()}/profile/goal`, +$('goal').value); toast('Daily goal saved'); } catch { toast("Couldn't save your goal"); }
};
const basicLoad = loadData;
loadData = (...args) => {
  const result = basicLoad(...args);
  show();
  window.FolioExtras?.goal().then(n => { $('goal').value = n; }).catch(() => {});
  return result;
};
})();
