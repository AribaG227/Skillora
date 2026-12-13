// Run before deploying:  node scripts/security-check.js
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const skip = new Set(['node_modules', '.git']);
let problems = 0;
const fail = (m) => { problems++; console.error('FAIL  ' + m); };
const ok = (m) => console.log('ok    ' + m);

function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    if (skip.has(f)) continue;
    const p = path.join(dir, f), s = fs.statSync(p);
    if (s.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const files = walk(root);
const rel = (p) => path.relative(root, p);

const gi = fs.existsSync(path.join(root, '.gitignore')) ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim()) : [];
gi.includes('.env') ? ok('.gitignore contains .env') : fail('.gitignore must contain .env');

const keyLike = /pt_(live|test)_[A-Za-z0-9]{8,}/;
const leaks = files.filter((f) => !/\.env$/.test(f) && keyLike.test(fs.readFileSync(f, 'utf8')));
leaks.length ? leaks.forEach((f) => fail('key-like string found in ' + rel(f))) : ok('no key-like strings in any committed file');

const front = files.filter((f) => rel(f).startsWith('frontend' + path.sep));
const bad = front.filter((f) => /ADAPTION_API_KEY|api\.prod\.adaptionlabs\.ai|Bearer /.test(fs.readFileSync(f, 'utf8')));
bad.length ? bad.forEach((f) => fail('frontend references the Adaption API or key: ' + rel(f))) : ok('frontend never references the key or the Adaption API URL');

const back = files.filter((f) => rel(f).startsWith('backend' + path.sep) && f.endsWith('.js') && !rel(f).includes('tests'));
const hard = back.filter((f) => /ADAPTION_API_KEY\s*=\s*['"`]/.test(fs.readFileSync(f, 'utf8')));
hard.length ? hard.forEach((f) => fail('hard-coded key assignment in ' + rel(f))) : ok('backend reads the key only from process.env');

const logs = back.filter((f) => /console\.\w+\([^)]*(req\.body|process\.env\.ADAPTION_API_KEY|Authorization)/.test(fs.readFileSync(f, 'utf8')));
logs.length ? logs.forEach((f) => fail('possible logging of secrets/body in ' + rel(f))) : ok('no logging of request bodies or the key');

const storage = front.filter((f) => /localStorage\.setItem\([^)]*(KEY|key)/.test(fs.readFileSync(f, 'utf8')));
storage.length ? storage.forEach((f) => fail('key in browser storage: ' + rel(f))) : ok('no key in browser storage');

fs.existsSync(path.join(root, 'backend', '.env.example')) ? ok('backend/.env.example exists') : fail('missing backend/.env.example');
console.log(problems ? `\n${problems} problem(s) found.` : '\nAll security checks passed.');
process.exit(problems ? 1 : 0);
