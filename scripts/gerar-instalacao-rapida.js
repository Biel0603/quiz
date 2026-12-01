// Gera a pasta instalacao-rapida/ com apenas 2 arquivos para colar no Apps Script:
// Code.gs e Index.html (com CSS e JavaScript embutidos). Execute: node scripts/gerar-instalacao-rapida.js
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'src');
const out = path.join(__dirname, '..', 'instalacao-rapida');
fs.mkdirSync(out, { recursive: true });
const read = (f) => fs.readFileSync(path.join(src, f), 'utf8');
let index = read('Index.html')
  .replace("<?!= include('CSS'); ?>", () => read('CSS.html').trim())
  .replace("<?!= include('JavaScript'); ?>", () => read('JavaScript.html').trim());
if (/include\(/.test(index)) throw new Error('include() restante no Index.html');
fs.writeFileSync(path.join(out, 'Index.html'), index);
fs.copyFileSync(path.join(src, 'Code.gs'), path.join(out, 'Code.gs'));
console.log('Gerado: instalacao-rapida/Code.gs e instalacao-rapida/Index.html');
