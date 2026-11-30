/**
 * Enquiry form on /nl/voor-organisaties/. The message is emailed to the
 * address in ENQUIRY_TO, with the sender as reply-to. Nothing is stored and
 * no contact is created: this is a one-off message to Kit-72, not a
 * newsletter sign-up.
 *
 * Required env: RESEND_API_KEY, ENQUIRY_TO. Optional: EMAIL_FROM.
 */
import { json, resend } from './_lib.js';

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;
const TYPES = ['woningcorporatie', 'gemeente', 'veiligheidsregio', 'waterschap', 'verzekeraar', 'anders'];
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export async function POST(request) {
  let input;
  try {
    input = await request.json();
  } catch {
    return json(400, { error: 'invalid_json' });
  }
  // Honeypot: bots fill the hidden "website" field. Pretend it worked.
  if (input && input.website) return json(200, { ok: true });

  const name = clean(input?.name, 120);
  const organisation = clean(input?.organisation, 160);
  const email = clean(input?.email, 254).toLowerCase();
  const type = TYPES.includes(input?.type) ? input.type : 'anders';
  const addresses = clean(input?.addresses, 40);
  const message = clean(input?.message, 3000);
  if (!name || !organisation) return json(400, { error: 'missing_fields' });
  if (!EMAIL_RE.test(email)) return json(400, { error: 'invalid_email' });

  const to = process.env.ENQUIRY_TO;
  if (!to) {
    console.error('organisation-enquiry: ENQUIRY_TO is not set');
    return json(500, { error: 'not_configured' });
  }

  const lines = [
    ['Organisatie', organisation],
    ['Soort', type],
    ['Naam', name],
    ['E-mail', email],
    ['Aantal adressen', addresses || 'niet opgegeven'],
  ];
  const text = `${lines.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${message || '(geen bericht)'}\n`;
  const html = `<table cellpadding="4" style="font-family:Arial,sans-serif;font-size:15px">${lines
    .map(([k, v]) => `<tr><td style="color:#555">${k}</td><td><strong>${esc(v)}</strong></td></tr>`)
    .join('')}</table><p style="font-family:Arial,sans-serif;font-size:15px;white-space:pre-wrap">${esc(message || '(geen bericht)')}</p>`;

  try {
    const result = await resend('/emails', {
      from: process.env.EMAIL_FROM || 'Kit-72 <hallo@kit-72.com>',
      to: [to],
      reply_to: email,
      subject: `Kit-72 aanvraag organisatie: ${organisation}`,
      text,
      html,
    });
    if (!result.ok) {
      console.error('organisation-enquiry: resend rejected the email', result.status, result.data);
      return json(502, { error: 'send_failed' });
    }
  } catch (err) {
    console.error('organisation-enquiry: failed', err);
    return json(500, { error: 'not_configured' });
  }
  return json(200, { ok: true });
}
