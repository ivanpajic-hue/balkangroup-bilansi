# BALKAN FINANSIJE v2 — Supabase + Vercel

Praćenje mesečnih rezultata firmi Balkan grupe, sa pravim korisničkim nalozima, nivoima pristupa (koje firme i koju istoriju ko vidi) i nepromenljivim dnevnikom pristupa i izmena. Frontend ostaje jedan `index.html` (vanilla JS, bez build koraka).

## Struktura

| Fajl | Namena | Ide na Vercel |
|---|---|---|
| `index.html` | cela aplikacija | da |
| `api/admin-users.js` | serverless funkcija: kreiranje naloga, reset lozinke (drži service ključ) | da |
| `vercel.json` | bezbednosna zaglavlja | da |
| `.vercelignore` | isključuje SQL, testove i README iz javnog sajta | — |
| `supabase/schema.sql` | šema, RLS, audit, RPC — pokreće se u SQL Editoru | ne |
| `tests/smoke.js` | jsdom test celog toka (lažni Supabase) | ne |

## Postavljanje (jednom, ~20 minuta)

**1. Baza (Supabase, npr. BALKAN HUB projekat)**
1. SQL Editor → nalepite ceo `supabase/schema.sql` → Run. Skripta je idempotentna (sme ponovo).
2. Project Settings → **Data API → Exposed schemas** → dodajte `finansije` → Save. *Bez ovoga aplikacija javlja grešku o šemi.*
3. Authentication → Sign In / Providers → isključite **Allow new users to sign up** (nalozi se otvaraju samo iz aplikacije).
4. Authentication → Users → **Add user** → vaša e-adresa, lozinka, *Auto Confirm User*.
5. SQL Editor: `select finansije.bootstrap_admin('vasa@adresa.com');`

**2. Frontend (jednokratno povezivanje)**
U `index.html`, blok `CONFIG` na vrhu skripte, upišite:
```js
SUPABASE_URL: 'https://<projekat>.supabase.co',
SUPABASE_KEY: '<anon ili sb_publishable_… ključ>',
```
Ključ je javni po dizajnu — podatke štiti RLS u bazi. **Nikada** ovde ne upisujte `service_role` / `sb_secret_…`.

**3. Vercel**
1. Repo sa `index.html`, `api/`, `vercel.json`, `.vercelignore` → Import u Vercel (Framework: Other, bez build komande).
2. Settings → Environment Variables: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (ili `SUPABASE_SECRET_KEY`), opciono `SUPABASE_SCHEMA=finansije` → Redeploy.
3. Podešavanja u aplikaciji prikazuju „Kreiranje naloga i reset lozinke: dostupno".

**4. Migracija podataka iz Google Sheets**
Prijava kao admin → Podešavanja → *Migracija iz Google Sheets* → URL i token starog Web App-a → *Preuzmi i pregledaj* → pregled broja firmi/meseci/ćelija → **Spoji** (preporučeno za prvi prenos) → Uvezi. Uvoz je atomski i beleži se u dnevniku. Zatim u Apps Script-u: Deploy → Manage deployments → Archive, da stari endpoint (otvoren za čitanje/pisanje) prestane da radi.

## Model pristupa

| Uloga | Vidi | Menja |
|---|---|---|
| Administrator | sve | sve, korisnike, zaključavanje meseci, uvoz |
| Unos | dodeljene firme × dozvoljeni period | firme sa pristupom „unos", ako mesec nije zaključan |
| Pregled | dodeljene firme × dozvoljeni period | ništa |

Po korisniku: firme (sve ili lista, svaka *pregled/unos*), istorija (*sva / od meseca / poslednjih N meseci*), dozvole (izvoz, nove firme, sažetak grupe, istorija izmena). Sve se sprovodi u bazi (RLS), ne u pregledaču — izmena HTML-a ne daje veći pristup. Ograničeni korisnik vidi „Zbir dodeljenih firmi" umesto grupnog rezultata.

**Dnevnik izmena** (`audit_log`) upisuju trigeri za svaku promenu rezultata, firmi, sažetaka, zaključavanja, korisnika i pristupa: ko, kada, stara → nova vrednost, izvor (unos/uvoz). Klijenti ne mogu da ga menjaju ni brišu. **Dnevnik pristupa** (`access_log`): prijave, neuspele prijave, odjave (i automatske posle 30 min), pregledi (ekran, mesec, firma), izvozi i uvozi.

**Stabilnost:** upis meseca je jedna transakcija (`save_period`) sa proverom istovremenih izmena — ako je neko drugi promenio isto polje posle vašeg učitavanja, ništa se ne prepisuje i dobijate upozorenje. Aplikacija ne čuva finansijske podatke u pregledaču; posle odjave se brišu i iz prikaza.

## Održavanje
- Free plan pauzira neaktivan projekat posle 7 dana — BALKAN HUB već ima keepalive workflow; ako koristite nov projekat, dodajte ga.
- Free plan nema automatske dnevne backup-e: preuzimajte JSON backup (Podešavanja) ili pređite na Pro.
- Posle izmene `schema.sql` samo ga ponovo pokrenite; podaci ostaju.
- Test: `node tests/smoke.js` (zahteva `jsdom`).
