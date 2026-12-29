// Loads the answer database. To add answers, edit server/data/<category>.txt:
// one answer per line, "|" between spellings of the SAME answer. A new .txt file is a new category.
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, 'data');
module.exports = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().map((file) => {
  const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const name = lines.find((l) => l.startsWith('# name:'))?.slice(7).trim() || path.basename(file, '.txt');
  const words = lines.filter((l) => !l.startsWith('#')).map((l) => l.split('|').map((f) => f.trim()).filter(Boolean));
  return [name, { desi: lines.includes('# desi'), words }];
}));
