const test = require('node:test');
const assert = require('node:assert');
const bank = require('../server/words');
const { check, key } = require('../server/validate');

const run = (category, answer, letter = answer.trim()[0]?.toUpperCase() || 'A', people = false) => check(answer, letter, bank[category].words, people);
const expect = (status, cases) => () => {
  for (const [category, answer, letter] of cases) assert.strictEqual(run(category, answer, letter).status, status, `${category}: "${answer}"`);
};
const same = (category, forms) => () => assert.strictEqual(new Set(forms.map((f) => run(category, f).id)).size, 1, forms.join(' / '));

test('legitimate answers', expect('valid', [['Animals', 'Zebra'], ['Cities', 'Jaipur'], ['Food', 'Samosa'], ['Sports', 'Table Tennis'], ['Professions', 'Teacher']]));
test('case, spacing and punctuation are ignored', same('Sports', ['Table Tennis', 'table-tennis', '  TABLETENNIS  ']));
test('aliases share one id', same('Cities', ['Bangalore', 'Bengaluru']));
test('transliterations share one id', same('Street Food', ['Pani Puri', 'paani poori', 'panipuri']));
test('Hindi names', expect('valid', [['Animals', 'haathi'], ['Animals', 'sher'], ['Animals', 'bagh']]));
test('plurals and long-word typos', expect('valid', [['Animals', 'tigers'], ['Animals', 'elefant'], ['Animals', 'girafe']]));
test('wrong category', expect('unlisted', [['Animals', 'Pizza'], ['Cities', 'Guitar'], ['Food', 'London']]));
test('a typo never crosses to another first letter', expect('unlisted', [['Animals', 'carrot'], ['Animals', 'bot']]));
test('wrong letter', expect('letter', [['Animals', 'Zebra', 'A'], ['Food', 'Samosa', 'P']]));
test('empty and symbol-only', expect('empty', [['Animals', '', 'A'], ['Animals', '   ', 'A'], ['Animals', '!!!', 'A'], ['Animals', 'शेर', 'S']]));
test('unambiguous surname counts, shared surname does not', () => {
  assert.strictEqual(run('Cricketers', 'Kohli', 'K', true).id, run('Cricketers', 'Virat Kohli').id);
  assert.strictEqual(run('Cricketers', 'Sharma', 'S', true).status, 'unlisted');
});
test('different answers never share an id (duplicate scoring)', () => {
  assert.notStrictEqual(run('Animals', 'camel').id, run('Animals', 'cat').id);
});
test('database integrity: every category loads and has no clashing entries', () => {
  assert.ok(Object.keys(bank).length >= 13);
  for (const [name, { words }] of Object.entries(bank)) {
    assert.ok(words.length >= 20, `${name} is too small`);
    const owner = new Map();
    words.forEach((forms, i) => forms.forEach((f) => {
      const k = key(f);
      assert.ok(!owner.has(k) || owner.get(k) === i, `${name}: "${f}" clashes`);
      owner.set(k, i);
    }));
  }
});
