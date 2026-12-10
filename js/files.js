/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Document contents live in Cloudflare R2, reached through the Worker. Falls back to the old
// Firebase pieces when the Worker has no bucket yet.
(() => {
const MIME = { pdf: 'application/pdf', epub: 'application/epub+zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
const api = () => (window.FOLIO_AI_API || '').replace(/\/$/, '');
const url = id => `${api()}/api/files/${encodeURIComponent(id)}`;
const token = () => _FB.auth.currentUser.getIdToken();
const blobs = () => window.FolioOffline?.blob;
let probe = null, last = null;

// True when the Worker can store files. Definite answers are remembered briefly; network trouble is not.
async function available() {
  if (probe && Date.now() - probe.at < 300000) return probe.ok;
  try {
    const res = await fetch(api() + '/api/files', { headers: { authorization: 'Bearer ' + await token() } });
    if (res.ok || res.status === 501) {
      const room = res.ok ? (await res.json()).room : 0;
      probe = { ok: res.ok, room: room ?? Infinity, at: Date.now() };
      return res.ok;
    }
  } catch { /* offline or not signed in */ }
  return false;
}
// Whether a file of this size can still be stored, as of the last check.
const fits = size => (size || 0) <= (probe?.room ?? Infinity);
async function problem(res) {
  let body = null; try { body = await res.json(); } catch { /* not json */ }
  if (body?.error === 'storage_full') return 'Your storage is full. Delete some files or upgrade your plan.';
  if (body?.error === 'too_large') return body.message;
  return 'Upload failed. Try again.';
}
async function upload(id, blob, progress) {
  const auth = 'Bearer ' + await token();
  await new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url(id));
    x.setRequestHeader('authorization', auth);
    x.upload.onprogress = e => e.lengthComputable && progress?.(e.loaded, e.total);
    x.onload = () => {
      if (x.status < 300) return resolve();
      let message = 'Upload failed. Try again.';
      try { const b = JSON.parse(x.responseText); message = b.error === 'storage_full' ? 'Your storage is full. Delete some files or upgrade your plan.' : b.message || message; } catch { /* keep default */ }
      reject(new Error(message));
    };
    x.onerror = () => reject(new Error('Upload failed. Check your connection.'));
    x.send(blob);
  });
}
// The bytes of a stored document. A copy kept on this device is used first; contents never change for an id.
async function download(id) {
  if (last?.id === id && last.user === uid()) return last.buffer;
  let buffer = await blobs()?.get(id);
  if (!buffer) {
    const res = await fetch(url(id), { headers: { authorization: 'Bearer ' + await token() } });
    if (!res.ok) throw new Error(res.status === 404 ? 'This file is missing from storage.' : 'Could not download this file. Check your connection.');
    buffer = await res.arrayBuffer();
    blobs()?.put(id, buffer);
  }
  last = { id, user: uid(), buffer };
  return buffer;
}
async function remove(id) {
  const res = await fetch(url(id), { method: 'DELETE', headers: { authorization: 'Bearer ' + await token() } });
  if (!res.ok) throw new Error('Could not delete the stored file.');
  if (last?.id === id) last = null;
  blobs()?.drop(id);
}
async function verify(id, bytes) {
  const res = await fetch(api() + '/api/files', { headers: { authorization: 'Bearer ' + await token() } });
  if (!res.ok) return false;
  return (await res.json()).files.some(f => f.id === id && f.bytes === bytes);
}
const toDataUrl = (buffer, type) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(new Blob([buffer], { type: MIME[type] || MIME.pptx }));
});
// Decodes base64 in slices so a large document never needs one giant string copy.
function base64ToBlob(raw, type) {
  const parts = [], STEP = 3 * 1024 * 1024; // multiple of 4
  raw = raw.replace(/=+$/, '');
  for (let i = 0; i < raw.length; i += STEP) {
    let piece = raw.slice(i, i + STEP);
    while (piece.length % 4) piece += '=';
    const bin = atob(piece), bytes = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
    parts.push(bytes);
  }
  return new Blob(parts, { type: MIME[type] || MIME.pptx });
}
window.FolioFiles = { available, fits, upload, download, remove, verify, toDataUrl, base64ToBlob, MIME };
})();
