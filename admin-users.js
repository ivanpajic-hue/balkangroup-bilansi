/**
 * BALKAN FINANSIJE — Vercel Serverless funkcija: administracija naloga
 * ------------------------------------------------------------------
 * Zašto postoji: kreiranje Supabase naloga i reset lozinke zahtevaju
 * service_role ključ, koji NIKADA ne sme u pregledač. Ključ živi samo
 * ovde, u Vercel Environment Variables.
 *
 * Vercel → Project → Settings → Environment Variables:
 *   SUPABASE_URL               https://<projekat>.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY  service_role (legacy JWT) ili sb_secret_… ključ
 *   SUPABASE_SCHEMA            finansije   (opciono, podrazumevano)
 *
 * Bez npm zavisnosti (Node 18+ ima fetch). Bez build koraka.
 *
 * GET  /api/admin-users             → { ok, configured }   (provera dostupnosti)
 * POST /api/admin-users  (Authorization: Bearer <JWT prijavljenog admina>)
 *   { action:'create', email, password, full_name }   → { ok, user_id } | { ok:false, code:'EMAIL_EXISTS' }
 *   { action:'reset_password', user_id, password }     → { ok }
 */
'use strict';

const SB_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
const SCHEMA = process.env.SUPABASE_SCHEMA || 'finansije';
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_PASSWORD = 10;

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function sb(path, opts) {
  const o = opts || {};
  const headers = Object.assign({ apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' }, o.headers || {});
  const r = await fetch(SB_URL + path, { method: o.method || 'GET', headers, body: o.body ? JSON.stringify(o.body) : undefined });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { raw: text }; }
  return { ok: r.ok, status: r.status, data };
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body || '{}'); } catch (e) { return {}; } }
  return await new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 20000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

async function profileOf(userId) {
  const r = await sb('/rest/v1/profiles?id=eq.' + encodeURIComponent(userId) + '&select=id,role,active,email',
    { headers: { 'Accept-Profile': SCHEMA } });
  if (!r.ok) throw new Error('Čitanje profila nije uspelo (' + r.status + '). Da li je šema „' + SCHEMA + '" izložena u Data API?');
  return Array.isArray(r.data) && r.data[0] ? r.data[0] : null;
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'GET') return send(res, 200, { ok: true, configured: !!(SB_URL && SB_KEY) });
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Dozvoljen je samo POST.' });
    if (!SB_URL || !SB_KEY) return send(res, 500, { ok: false, error: 'Server nije podešen: nedostaju SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY u Vercel okruženju.' });

    // 1) Ko poziva? (validacija JWT-a preko Supabase Auth)
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) return send(res, 401, { ok: false, error: 'Nedostaje prijava.' });
    const who = await sb('/auth/v1/user', { headers: { Authorization: 'Bearer ' + token } });
    if (!who.ok || !who.data || !who.data.id) return send(res, 401, { ok: false, error: 'Sesija nije važeća — prijavite se ponovo.' });

    // 2) Da li je aktivni administrator aplikacije?
    const me = await profileOf(who.data.id);
    if (!me || me.role !== 'admin' || !me.active) return send(res, 403, { ok: false, error: 'Samo aktivni administrator može da upravlja nalozima.' });

    const body = await readBody(req);
    const action = String(body.action || '');

    if (action === 'create') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const fullName = String(body.full_name || '').trim().slice(0, 120);
      if (!EMAIL_RE.test(email)) return send(res, 400, { ok: false, error: 'Neispravna e-adresa.' });
      if (password.length < MIN_PASSWORD) return send(res, 400, { ok: false, error: 'Lozinka mora imati najmanje ' + MIN_PASSWORD + ' znakova.' });
      const r = await sb('/auth/v1/admin/users', {
        method: 'POST',
        body: { email, password, email_confirm: true, user_metadata: { full_name: fullName } }
      });
      if (!r.ok) {
        const msg = (r.data && (r.data.msg || r.data.message || r.data.error_description || r.data.error)) || ('HTTP ' + r.status);
        if (r.status === 422 || /already|exists|registered/i.test(String(msg))) return send(res, 200, { ok: false, code: 'EMAIL_EXISTS' });
        return send(res, 400, { ok: false, error: 'Kreiranje naloga nije uspelo: ' + msg });
      }
      const id = (r.data && (r.data.id || (r.data.user && r.data.user.id))) || null;
      return send(res, 200, { ok: true, user_id: id });
    }

    if (action === 'reset_password') {
      const userId = String(body.user_id || '');
      const password = String(body.password || '');
      if (!UUID_RE.test(userId)) return send(res, 400, { ok: false, error: 'Neispravan ID korisnika.' });
      if (password.length < MIN_PASSWORD) return send(res, 400, { ok: false, error: 'Lozinka mora imati najmanje ' + MIN_PASSWORD + ' znakova.' });
      const target = await profileOf(userId);   // samo korisnici OVE aplikacije
      if (!target) return send(res, 404, { ok: false, error: 'Korisnik nema pristup aplikaciji Finansije.' });
      const r = await sb('/auth/v1/admin/users/' + encodeURIComponent(userId), { method: 'PUT', body: { password } });
      if (!r.ok) {
        const msg = (r.data && (r.data.msg || r.data.message || r.data.error)) || ('HTTP ' + r.status);
        return send(res, 400, { ok: false, error: 'Reset lozinke nije uspeo: ' + msg });
      }
      return send(res, 200, { ok: true });
    }

    return send(res, 400, { ok: false, error: 'Nepoznata akcija.' });
  } catch (e) {
    return send(res, 500, { ok: false, error: String((e && e.message) || e) });
  }
};
