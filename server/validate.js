// Spelling-tolerant, category-aware answer checking.
// Collapses common Hinglish transliteration differences: paani/pani, phuchka/fuchka, waada/vada.
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  .replace(/ph/g, 'f').replace(/w/g, 'v').replace(/q|ck/g, 'k').replace(/ee/g, 'i').replace(/oo/g, 'u')
  .replace(/chh/g, 'ch').replace(/([bdgkjt])h/g, '$1').replace(/sh/g, 's').replace(/(.)\1+/g, '$1');

// True when a and b differ by at most one insert, delete, swap or substitution
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/** status: 'valid' | 'unlisted' | 'letter' | 'empty'. `id` is shared by all spellings of one answer. */
function check(answer, letter, words, people = false) {
  let k = key(answer);
  if (!k) return { status: 'empty', id: '' };
  if (answer.trim()[0].toUpperCase() !== letter) return { status: 'letter', id: k };
  let entry = words.find((forms) => forms.some((f) => key(f) === k));
  if (!entry) { // mangoes, tigers
    const single = [answer.replace(/es$/i, ''), answer.replace(/s$/i, '')].map(key);
    entry = words.find((forms) => forms.some((f) => single.includes(key(f))));
  }
  // "Kohli" or "Virat" counts when only one person in the list has that name
  if (!entry && people) {
    const named = words.filter((forms) => forms[0].split(' ').some((part) => part.length > 3 && key(part) === k));
    if (named.length === 1) [entry] = named;
  }
  // Typo forgiveness only for longer words, so "bat" never turns into "cat"
  if (!entry && k.length >= 6) entry = words.find((forms) => forms.some((f) => key(f)[0] === k[0] && near(key(f), k)));
  return entry ? { status: 'valid', id: key(entry[0]), name: entry[0] } : { status: 'unlisted', id: k };
}

module.exports = { key, check };
