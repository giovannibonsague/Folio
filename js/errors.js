/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Catches uncaught errors and unhandled promise rejections and reports them to the server, so a crash a
// user hits can be seen without them telling us. Best-effort: never throws, never blocks the page, and
// caps itself so a loop that errors every frame can't flood the request or fill the error table.
(function () {
  var sent = 0, seen = {};
  function report(message, stack) {
    if (sent >= 5) return;
    var key = (message || '') + '|' + (stack || '').slice(0, 200);
    if (seen[key]) return;
    seen[key] = true;
    sent++;
    try {
      var body = JSON.stringify({ message: String(message || '(no message)').slice(0, 500), stack: stack ? String(stack).slice(0, 2000) : null, url: location.href });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/log-error', new Blob([body], { type: 'application/json' }));
      else fetch('/api/log-error', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
    } catch (e) { /* reporting itself must never throw */ }
  }
  window.addEventListener('error', function (e) { report(e.message, e.error && e.error.stack); });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    report(r && r.message ? r.message : String(r), r && r.stack);
  });
})();
