/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Starts the app once the user is known. Exposes the data and sign-in API as window._FB for the rest of the code.
import * as cloud from './cloud.js';
window._FB = cloud;
let started = false;
cloud.onAuthStateChanged(cloud.auth, u => {
  if (u) {
    clearTimeout(window._bootTimer);
    document.getElementById('boot-screen').style.display = 'none';
    window._CU = u;
    if (started) return; // a profile change, not a new sign-in
    started = true;
    notesLoaded = false; // reset so notes reload for this user
    loadData(); updateAcctUI(u); renderHistory();
    const needsOnboard = sessionStorage.getItem('folio_new_user');
    if (needsOnboard) { sessionStorage.removeItem('folio_new_user'); showOnboard(); }
    if (u.importing) moveLibrary();
  } else {
    window._CU = null;
    if (notesUnsubscribe) { notesUnsubscribe(); notesUnsubscribe = null; }
    const here = (location.pathname.split('/').pop() || 'index.html') + location.search;
    try { sessionStorage.setItem('folio_next', here); } catch (e) {}
    location.replace('login.html');
  }
});

// The first time an account from the old site signs in, its library is copied over a piece at a time.
async function moveLibrary() {
  const bar = document.createElement('div');
  bar.setAttribute('role', 'status');
  bar.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9999;background:var(--bg3,#222);color:var(--text,#eee);border:1px solid var(--border,#444);border-radius:10px;padding:10px 16px;font-size:13px;box-shadow:0 6px 24px rgba(0,0,0,.3);max-width:calc(100vw - 32px)';
  bar.textContent = 'Moving your library to the new Fabliau…';
  document.body.append(bar);
  let fails = 0, steps = 0;
  for (;;) {
    try {
      const r = await cloud.runImportStep();
      fails = 0;
      if (r.busy) { await new Promise(res => setTimeout(res, 3000)); continue; }
      if (++steps % 3 === 0 || r.done) cloud.refreshAll();
      if (r.done) {
        cloud.auth.currentUser.importing = false;
        bar.textContent = r.skipped ? `Your library is moved. ${r.skipped} item${r.skipped === 1 ? " couldn't" : "s couldn't"} be copied.` : 'Your library is moved.';
        setTimeout(() => bar.remove(), 6000);
        return;
      }
      bar.textContent = `Moving your library to the new Fabliau… ${r.left ? r.left + ' left' : ''}`;
    } catch (e) {
      if (++fails >= 3) { bar.textContent = "Your library couldn't be moved right now. It will continue next time you open Fabliau."; setTimeout(() => bar.remove(), 8000); return; }
      await new Promise(res => setTimeout(res, 4000 * fails));
    }
  }
}
