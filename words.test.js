const test = require('node:test');
const assert = require('node:assert');
const bank = require('../server/words');
const { check } = require('../server/validate');

const run = (category, answer, letter = answer[0].toUpperCase()) => check(answer, letter, bank[category].words);

test('spelling variants share one answer', () => {
  const ids = ['Pani Puri', 'paani poori', 'panipuri'].map((a) => run('Street Food', a).id);
  assert.strictEqual(new Set(ids).size, 1);
});
test('typos are forgiven on long words only', () => {
  assert.strictEqual(run('Animals', 'elefant').status, 'valid');
  assert.strictEqual(run('Animals', 'girafe').status, 'valid');
  assert.strictEqual(run('Animals', 'bot').status, 'unlisted');
});
test('plurals, Hindi names and unambiguous surnames', () => {
  assert.strictEqual(run('Animals', 'tigers').status, 'valid');
  assert.strictEqual(run('Animals', 'haathi').status, 'valid');
  assert.strictEqual(check('Kohli', 'K', bank.Cricketers.words, true).id, run('Cricketers', 'Virat Kohli').id);
  assert.strictEqual(check('Sharma', 'S', bank.Cricketers.words, true).status, 'unlisted');
});
test('wrong letter, empty and wrong category are rejected or flagged', () => {
  assert.strictEqual(run('Street Food', 'Samosa', 'P').status, 'letter');
  assert.strictEqual(run('Animals', '   ', 'P').status, 'empty');
  assert.strictEqual(run('Animals', 'Pizza').status, 'unlisted');
});
