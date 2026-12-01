// Paint schemes for every jet: real operational schemes (and the units that fly them), so a
// player can pick one and AI jets get one at random. Each scheme sets the paint colours and the
// markings; where the markings go on the airframe comes from the jet's model (models_jets.js).
//   top / belly:   upper and lower base colours (counter-shading blends between them)
//   patch, patch2: camouflage colours
//   pattern:       plain | spine (darker top fuselage, F-16 style) | blotch | splinter | digital
//   scale:         size of the camouflage shapes (bigger number = smaller shapes)
//   radome:        nose cone colour;  fin: fins painted a different colour
//   ins:           national insignia;  tail / tailCol: tail code;  bort / bortCol / bortEdge: nose number

const S = (o) => o;
export const LIVERIES = {
  f16c: [
    S({ id: 'usaf', name: 'USAF two-tone grey (8th FW, Kunsan)', top: 0x7a8087, belly: 0x9aa1a8, patch: 0x5d6268, pattern: 'spine', radome: 0x8d939a, ins: 'usa', tail: 'WP', tailCol: '#3a3f45' }),
    S({ id: 'spang', name: 'USAF two-tone grey (52nd FW, Spangdahlem)', top: 0x7a8087, belly: 0x9aa1a8, patch: 0x5d6268, pattern: 'spine', radome: 0x8d939a, ins: 'usa', tail: 'SP', tailCol: '#3a3f45' }),
    S({ id: 'splinter', name: 'Aggressor "Splinter" (64th AGRS)', top: 0xa9b1ba, belly: 0xb9c0c6, patch: 0x6f7f92, patch2: 0x3f4a58, pattern: 'splinter', scale: 0.32, radome: 0x7a8592, ins: 'usaFaint', tail: 'WA', tailCol: '#2f353c' }),
    S({ id: 'flanker', name: 'Aggressor "Blue Flanker" (64th AGRS)', top: 0xb4c3cf, belly: 0xc3ced6, patch: 0x7b98b2, patch2: 0x4d6a86, pattern: 'blotch', scale: 0.17, radome: 0x8a9aa8, ins: 'usaFaint', tail: 'WA', tailCol: '#2f353c' }),
    S({ id: 'arctic', name: 'Aggressor "Arctic" (64th AGRS)', top: 0xdfe3e6, belly: 0xe4e7e9, patch: 0xa9b6c2, patch2: 0x6f8396, pattern: 'splinter', scale: 0.3, radome: 0x9aa4ad, ins: 'usaFaint', tail: 'WA', tailCol: '#3a4048' }),
  ],
  f15c: [
    S({ id: 'modeagle', name: 'Mod Eagle grey (48th FW, Lakenheath)', top: 0x8a95a2, belly: 0x8f9aa6, patch: 0x66717f, pattern: 'blotch', scale: 0.14, radome: 0x9aa4ae, ins: 'usa', tail: 'LN', tailCol: '#3d444c' }),
    S({ id: 'kadena', name: 'Mod Eagle grey (18th Wing, Kadena)', top: 0x8a95a2, belly: 0x8f9aa6, patch: 0x66717f, pattern: 'blotch', scale: 0.14, radome: 0x9aa4ae, ins: 'usa', tail: 'ZZ', tailCol: '#3d444c' }),
    S({ id: 'oregon', name: 'Mod Eagle grey (142nd Wing, Oregon ANG)', top: 0x8a95a2, belly: 0x8f9aa6, patch: 0x66717f, pattern: 'blotch', scale: 0.14, radome: 0x9aa4ae, ins: 'usa', tail: 'OR', tailCol: '#3d444c' }),
    S({ id: 'compass', name: 'Compass Ghost (early)', top: 0x8e98a2, belly: 0xa7b0b8, patch: 0x7d8792, pattern: 'spine', radome: 0xa0a8b0, ins: 'usa', tail: 'EG', tailCol: '#3d444c' }),
  ],
  fa18e: [
    S({ id: 'fleet', name: 'US Navy tactical grey (CVW-2)', top: 0x8a939b, belly: 0xa8b0b7, pattern: 'plain', radome: 0x8a939b, ins: 'usa', tail: 'NE', tailCol: '#2c3035' }),
    S({ id: 'cvw5', name: 'US Navy tactical grey (CVW-5)', top: 0x8a939b, belly: 0xa8b0b7, pattern: 'plain', radome: 0x8a939b, ins: 'usa', tail: 'NF', tailCol: '#2c3035' }),
    S({ id: 'cag', name: 'CAG aircraft (colourful tails)', top: 0x8a939b, belly: 0xa8b0b7, pattern: 'plain', radome: 0x8a939b, ins: 'usa', tail: 'NH', tailCol: '#f2d04a', fin: 0x1d2c4a }),
    S({ id: 'aggressor', name: 'Navy adversary "Splinter"', top: 0xa9b3bd, belly: 0xbcc4ca, patch: 0x6e8196, patch2: 0x4a5b70, pattern: 'splinter', scale: 0.3, radome: 0x7f8b98, ins: 'usaFaint', tail: 'AF', tailCol: '#2c3035' }),
  ],
  f22a: [
    S({ id: 'langley', name: 'Two-tone grey (1st FW, Langley)', top: 0x6f757c, belly: 0x7a8087, patch: 0x858b92, pattern: 'blotch', scale: 0.11, metal: 0.35, radome: 0x6f757c, ins: 'usaFaint', tail: 'FF', tailCol: '#575c62' }),
    S({ id: 'elmendorf', name: 'Two-tone grey (3rd Wing, Elmendorf)', top: 0x6f757c, belly: 0x7a8087, patch: 0x858b92, pattern: 'blotch', scale: 0.11, metal: 0.35, radome: 0x6f757c, ins: 'usaFaint', tail: 'AK', tailCol: '#575c62' }),
    S({ id: 'hickam', name: 'Two-tone grey (Hawaii ANG)', top: 0x6f757c, belly: 0x7a8087, patch: 0x858b92, pattern: 'blotch', scale: 0.11, metal: 0.35, radome: 0x6f757c, ins: 'usaFaint', tail: 'HH', tailCol: '#575c62' }),
  ],
  mig29s: [
    S({ id: 'vvs', name: 'Russian AF two-tone grey', top: 0x9aa6ac, belly: 0xb8c3c9, patch: 0x66737c, pattern: 'blotch', scale: 0.2, radome: 0xc9ced1, ins: 'rus', bort: '23', bortCol: '#c8241c', bortEdge: '#ffffff' }),
    S({ id: 'soviet', name: 'Soviet-era grey-green', top: 0xa3aba0, belly: 0xbcc8cd, patch: 0x6f7c70, pattern: 'blotch', scale: 0.19, radome: 0xd5d8cf, ins: 'rus', bort: '07', bortCol: '#4a6a9a', bortEdge: '#ffffff' }),
    S({ id: 'kubinka', name: 'Three-tone blue-grey', top: 0xa4b0b8, belly: 0xbcc6cd, patch: 0x7a8995, patch2: 0x56636e, pattern: 'blotch', scale: 0.18, radome: 0xbfc6ca, ins: 'rus', bort: '41', bortCol: '#c8241c', bortEdge: '#ffffff' }),
  ],
  su35s: [
    S({ id: 'blue', name: 'Three-tone blue camouflage', top: 0x8b9fb0, belly: 0xb1c0cc, patch: 0x5f7a92, patch2: 0x3f566e, pattern: 'blotch', scale: 0.16, radome: 0x7f90a0, ins: 'rus', bort: '01', bortCol: '#c8241c', bortEdge: '#ffffff' }),
    S({ id: 'grey', name: 'Two-tone grey (late production)', top: 0x7d868e, belly: 0xa1a9b0, patch: 0x5c646c, pattern: 'blotch', scale: 0.15, radome: 0x5c646c, ins: 'rus', bort: '57', bortCol: '#c8241c', bortEdge: '#ffffff' }),
    S({ id: 'digital', name: 'Grey digital (test unit)', top: 0x9ca7b0, belly: 0xb9c3ca, patch: 0x6f7b86, patch2: 0x4b5661, pattern: 'digital', scale: 0.3, radome: 0x5c646c, ins: 'rus', bort: '05', bortCol: '#2950a8', bortEdge: '#ffffff' }),
  ],
  su57: [
    S({ id: 'splinter', name: 'Splinter camouflage (prototype scheme)', top: 0xa2adb7, belly: 0xc0c8cf, patch: 0x5d6873, patch2: 0x2f353c, pattern: 'splinter', scale: 0.34, radome: 0x5d6873, ins: 'rus', bort: '51', bortCol: '#2950a8', bortEdge: '#ffffff' }),
    S({ id: 'production', name: 'Two-tone grey (production)', top: 0x6c757e, belly: 0x8a939b, patch: 0x535b63, pattern: 'blotch', scale: 0.13, radome: 0x535b63, ins: 'rus', bort: '02', bortCol: '#c8241c', bortEdge: '#ffffff' }),
  ],
  j10c: [
    S({ id: 'plaaf', name: 'PLAAF two-tone grey', top: 0x7f8a95, belly: 0xa0abb4, patch: 0x66717d, pattern: 'blotch', scale: 0.19, radome: 0x535c66, ins: 'chn', bort: '62331', bortCol: '#c8241c' }),
    S({ id: 'dark', name: 'PLAAF dark grey', top: 0x626b74, belly: 0x7c858e, pattern: 'plain', radome: 0x4b535b, ins: 'chn', bort: '61236', bortCol: '#c8241c' }),
    S({ id: 'digital', name: 'Grey digital camouflage', top: 0x8d98a2, belly: 0xa9b3bb, patch: 0x6a7581, patch2: 0x4f5964, pattern: 'digital', scale: 0.32, radome: 0x535c66, ins: 'chn', bort: '63221', bortCol: '#c8241c' }),
  ],
  j16: [
    S({ id: 'dark', name: 'PLAAF dark grey', top: 0x5f6770, belly: 0x737b84, pattern: 'plain', radome: 0x4d545c, ins: 'chn', bort: '78271', bortCol: '#a8251d', bortEdge: '#d8d8d8' }),
    S({ id: 'light', name: 'PLAAF light grey', top: 0x8a949d, belly: 0xa2abb3, patch: 0x75808a, pattern: 'blotch', scale: 0.15, radome: 0x5f6770, ins: 'chn', bort: '78261', bortCol: '#a8251d', bortEdge: '#d8d8d8' }),
  ],
  j20a: [
    S({ id: 'dark', name: 'Dark grey stealth coating', top: 0x585f68, belly: 0x666d76, patch: 0x4a5059, pattern: 'digital', scale: 0.25, metal: 0.4, radome: 0x585f68, ins: 'chn', bort: '62001', bortCol: '#3b4148' }),
    S({ id: 'silver', name: 'Silver-grey low-observable coating', top: 0x8c939a, belly: 0x9aa1a8, pattern: 'plain', metal: 0.55, radome: 0x8c939a, ins: 'chn', bort: '78271', bortCol: '#555b62' }),
  ],
  typhoon: [
    S({ id: 'raf', name: 'RAF light grey (No. 3 Sqn)', top: 0x8b939b, belly: 0xa3abb2, pattern: 'plain', radome: 0x757d85, ins: 'uk', tail: 'QO-C', tailCol: '#2f3338' }),
    S({ id: 'luftwaffe', name: 'Luftwaffe grey (TaktLwG 74)', top: 0x7d8790, belly: 0x9ea7ae, patch: 0x6c7680, pattern: 'blotch', scale: 0.12, radome: 0x6c7680, ins: 'de', tail: '30+87', tailCol: '#2f3338' }),
    S({ id: 'italy', name: 'Aeronautica Militare grey (4° Stormo)', top: 0x8a929a, belly: 0xa1a9b0, pattern: 'plain', radome: 0x757d85, ins: 'it', tail: '4-1', tailCol: '#2f3338' }),
    S({ id: 'spain', name: 'Ejército del Aire grey (Ala 11)', top: 0x8b939b, belly: 0xa3abb2, pattern: 'plain', radome: 0x757d85, ins: 'es', tail: '11-01', tailCol: '#2f3338' }),
  ],
  rafale: [
    S({ id: 'aae', name: 'Armée de l\'Air dark grey', top: 0x6d7680, belly: 0x89929a, pattern: 'plain', radome: 0x656d76, ins: 'fr', tail: '4-GA', tailCol: '#2c3035' }),
    S({ id: 'marine', name: 'Marine nationale grey (Flottille 12F)', top: 0x7f8891, belly: 0x9aa2aa, pattern: 'plain', radome: 0x6c747c, ins: 'fr', tail: '12', tailCol: '#2c3035' }),
  ],
  gripen: [
    S({ id: 'swe', name: 'Flygvapnet two-tone grey (F 7)', top: 0x7b858e, belly: 0x9aa4ad, patch: 0x69737c, pattern: 'spine', radome: 0x6d7680, ins: 'se', tail: '39', tailCol: '#2e3236' }),
    S({ id: 'cze', name: 'Czech Air Force grey', top: 0x7e8891, belly: 0x9da7af, pattern: 'plain', radome: 0x6d7680, ins: 'cz', tail: '9236', tailCol: '#2e3236' }),
  ],
};

export function liveryList(type) { return LIVERIES[type] || []; }
// The scheme with this id, or the jet's first one.
export function liveryOf(type, id) { const L = liveryList(type); return L.find((x) => x.id === id) || L[0] || null; }
export function randomLivery(type, rand = Math.random) { const L = liveryList(type); return L.length ? L[Math.floor(rand() * L.length)].id : null; }
