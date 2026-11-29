// A small profanity / slur filter for text other players can see: callsigns, nose-art names and the
// text inside shared missions. Used by the server (callsigns) and the browser (everything else).
//
// Matching works per word, after undoing common disguises: leetspeak (sh1t, @ss), stretched letters
// (fuuuck) and spaced-out letters (f u c k). Short words only match whole words, so "cockpit",
// "Scunthorpe"-style place names, "grape" and "cumulus" stay clean.

// Hateful slurs: any hit replaces the whole text.
const SEVERE_SUB = ['nigger', 'nigga', 'faggot', 'retard', 'wetback', 'towelhead', 'raghead', 'hitler', 'kkk'];
const SEVERE_EQ = ['fag', 'kike', 'spic', 'chink', 'coon', 'gook', 'dyke', 'tranny', 'paki', 'beaner', 'nazi', 'heil'];
// General profanity: just that word gets masked.
const MILD_SUB = ['fuck', 'shit', 'cunt', 'bitch', 'asshole', 'cocksucker', 'motherf', 'whore', 'slut', 'twat', 'wank', 'jizz', 'porn', 'dickhead', 'bastard'];
const MILD_EQ = ['ass', 'dick', 'cock', 'pussy', 'penis', 'vagina', 'rape', 'rapist', 'cum', 'tits', 'boobs', 'anal', 'piss', 'crap', 'damn', 'fck', 'fk', 'stfu', 'wtf'];

// each letter may be stretched ("fuuuck"), but doubled letters must stay doubled, so "Niger" is not "nigger"
const stretch = (w) => w.replace(/(.)\1*/g, (run) => `${run[0]}{${run.length},}`);
const sub = (list) => list.map((w) => new RegExp(stretch(w)));
const eq = (list) => list.map((w) => new RegExp(`^${stretch(w)}(e?s)?$`));
const R = { severeSub: sub(SEVERE_SUB), severeEq: eq(SEVERE_EQ), mildSub: sub(MILD_SUB), mildEq: eq(MILD_EQ) };

const LEET = { 0: 'o', 1: 'i', '!': 'i', '|': 'i', 3: 'e', 4: 'a', '@': 'a', 5: 's', $: 's', 7: 't', 8: 'b', 9: 'g' };
const norm = (w) => w.toLowerCase().replace(/[01!|3457@$89]/g, (c) => LEET[c]).replace(/[^a-z]/g, '');

// split into words (keeping leet characters inside them), merging runs of single letters ("f u c k")
function words(s) {
  const parts = [];
  const re = /[A-Za-z0-9@$!|]+/g;
  let m;
  while ((m = re.exec(s))) parts.push({ i: m.index, j: m.index + m[0].length, w: m[0] });
  const out = [];
  for (let k = 0; k < parts.length; k++) {
    if (parts[k].w.length === 1) {
      let e = k;
      while (e + 1 < parts.length && parts[e + 1].w.length === 1 && parts[e + 1].i - parts[e].j <= 2) e++;
      if (e > k) { out.push({ i: parts[k].i, j: parts[e].j, w: parts.slice(k, e + 1).map((p) => p.w).join('') }); k = e; continue; }
    }
    out.push(parts[k]);
  }
  return out;
}

// real words and places that happen to contain a blocked string
const ALLOW = new Set(['scunthorpe', 'shiitake', 'penistone', 'cockburn', 'cocktail', 'cockpit', 'peacock', 'hancock', 'shitake', 'dickens', 'dickinson', 'assassin', 'bass', 'class', 'grass', 'glass', 'brass', 'pass', 'mass', 'sass', 'lass', 'cumulus', 'analysis', 'therapist', 'grape', 'drape', 'scrape', 'niger', 'nigeria', 'snigger', 'retardant', 'spice', 'spick', 'coonhound', 'raccoon', 'cocoon', 'tycoon', 'pakistan', 'scrap', 'crapo', 'damnation', 'cocksure']);

function grade(w) {
  const n = norm(w);
  if (!n || ALLOW.has(n)) return 0;
  if (R.severeSub.some((r) => r.test(n)) || R.severeEq.some((r) => r.test(n))) return 2;
  if (R.mildSub.some((r) => r.test(n)) || R.mildEq.some((r) => r.test(n))) return 1;
  return 0;
}

// 0 = clean, 1 = profanity, 2 = slur
export function rate(s) {
  if (typeof s !== 'string' || !s) return 0;
  let worst = 0;
  for (const p of words(s)) worst = Math.max(worst, grade(p.w));
  return worst;
}

export function isClean(s) { return rate(s) === 0; }

// Masks bad words with asterisks; a slur anywhere blanks the whole text.
export function clean(s) {
  if (typeof s !== 'string' || !s) return s;
  const ws = words(s);
  let out = s;
  for (let k = ws.length - 1; k >= 0; k--) {
    const g = grade(ws[k].w);
    if (g === 2) return '*'.repeat(Math.min(8, s.length));
    if (g === 1) out = out.slice(0, ws[k].i) + '*'.repeat(ws[k].j - ws[k].i) + out.slice(ws[k].j);
  }
  return out;
}

// For names: anything that isn't clean is replaced outright by the fallback.
export function cleanName(s, fallback) { return isClean(s) ? s : fallback; }
