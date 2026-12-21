/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// The password reset email, in the light and dark designs. Email apps run no scripts and ignore stylesheets, so
// this is tables and inline styles.
const COLORS = {
  light: { page: '#ECE1D1', card: '#FFFFFF', side: '#F6F2F7', line: '#D0C5B6', text: '#1B1B1E', muted: '#4D463A', accent: '#725B29',
    code: '#F6F2F7', codeLine: '#C6BBA3', mark: '#131316', markText: '#FFE1AA', chip: '#F2E0C2', chipText: '#402D00',
    button: '#131316', buttonText: '#FFE1AA', danger: '#BA1A1A', box: '#FFFFFF' },
  dark: { page: '#131316', card: '#1B1B1E', side: '#0E0E11', line: '#37332C', text: '#E4E1E6', muted: '#D0C5B6', accent: '#FFE1AA',
    code: '#0E0E11', codeLine: '#877755', mark: '#E4C589', markText: '#402D00', chip: '#322C22', chipText: '#FFE1AA',
    button: '#E4C589', buttonText: '#402D00', danger: '#FFB4AB', box: '#1F1F22' },
};
const SERIF = "Newsreader,'Times New Roman',Georgia,serif";
const SANS = "'Plus Jakarta Sans',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "'JetBrains Mono',Consolas,Menlo,monospace";
const escape = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export function resetEmail({ theme, email, code, openLink, secureLink, device, location }) {
  const scheme = theme === 'light' ? 'light' : 'dark', c = COLORS[scheme];
  const details = [['Expires in', '15 minutes'], ['Usage', 'Single use only'], ['Device', device], ['Location', location]].filter(([, v]) => v);
  const text = `Reset your Fabliau password\n\nYour code for ${email}: ${code}\nIt works once, for 15 minutes.\n\nEnter it here: ${openLink}\n\n`
    + details.slice(2).map(([k, v]) => `${k}: ${v}\n`).join('')
    + `\nNever share this code. If you didn't request a reset, ignore this email.\nNot you? Secure your account: ${secureLink}`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="${scheme}"><meta name="supported-color-schemes" content="${scheme}">
<style>@media (max-width:540px){.col{display:block!important;width:auto!important;border-left:0!important}}</style></head>
<body style="margin:0;padding:0;background:${c.page}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${c.page}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${c.card}" style="max-width:600px;background:${c.card};border:1px solid ${c.line};border-radius:14px;border-collapse:separate;overflow:hidden;text-align:left">
<tr>
<td class="col" width="58%" valign="top" style="padding:28px;font-family:${SANS};color:${c.text}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td style="font:500 18px ${SERIF};color:${c.text}"><span style="display:inline-block;width:24px;line-height:24px;text-align:center;border-radius:6px;background:${c.mark};color:${c.markText};font-weight:600;margin-right:8px">F</span>Fabliau</td>
    <td align="right"><span style="display:inline-block;padding:2px 9px;border-radius:99px;border:1px solid ${c.codeLine};background:${c.chip};color:${c.chipText};font:500 10px ${MONO}">One-time code</span></td>
  </tr></table>
  <h1 style="margin:22px 0 8px;font:500 28px/34px ${SERIF};color:${c.text}">Reset your password</h1>
  <p style="margin:0 0 20px;font-size:13px;line-height:20px;color:${c.muted}">Enter this code in Fabliau for <span style="color:${c.text};font-weight:600">${escape(email)}</span>, or open the reset page directly.</p>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate"><tr><td align="center" bgcolor="${c.code}" style="padding:18px 12px;background:${c.code};border:1px solid ${c.codeLine};border-radius:14px">
    <div style="font:600 28px/1 ${MONO};letter-spacing:6px;color:${c.accent}">${code}</div>
    <a href="${escape(openLink)}" style="display:inline-block;margin-top:14px;padding:8px 16px;border-radius:6px;background:${c.button};color:${c.buttonText};font:600 12px ${SANS};text-decoration:none">Open reset page</a>
  </td></tr></table>
  <p style="margin:22px 0 0;padding-top:16px;border-top:1px solid ${c.line};font-size:13px;line-height:20px;color:${c.muted}">Never share this code. If you didn’t request a reset, ignore this email.</p>
</td>
<td class="col" width="42%" valign="top" bgcolor="${c.side}" style="padding:28px 24px;background:${c.side};border-left:1px solid ${c.line};font-family:${SANS}">
  <div style="font:600 11px ${SANS};letter-spacing:1px;text-transform:uppercase;color:${c.accent}">Request details</div>
  ${details.map(([k, v]) => `<div style="margin-top:14px;font:600 11px ${SANS};color:${c.muted}">${k}</div><div style="margin-top:2px;font:500 12px ${MONO};color:${c.text}">${escape(v)}</div>`).join('')}
  <div style="margin-top:28px;padding:12px;border:1px solid ${c.line};border-radius:6px;background:${c.box}">
    <div style="font:600 11px ${SANS};color:${c.text}">Not you?</div>
    <a href="${escape(secureLink)}" style="display:inline-block;margin-top:6px;font:600 11px ${SANS};color:${c.danger};text-decoration:none">Secure my account &rarr;</a>
  </div>
</td>
</tr></table>
</td></tr></table></body></html>`;
  return { subject: 'Reset your Fabliau password', text, html };
}
