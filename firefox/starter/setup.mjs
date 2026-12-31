// Tells Firefox and Chrome where the starter is. Run again after moving the folder.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const root = path.join(here, '..', '..');
const run = path.join(here, 'chess_review.cmd');
fs.writeFileSync(run, `@echo off\r\nchcp 65001 >nul\r\n"${process.execPath}" "%~dp0host.mjs"\r\n`);

function register(browser, file, allowed) {
  const about = path.join(here, file);
  fs.writeFileSync(about, JSON.stringify({ name: 'chess_review', description: 'Starts Chess Review', path: run, type: 'stdio', ...allowed }, null, 2));
  execFileSync('reg', ['add', `HKCU\\Software\\${browser}\\NativeMessagingHosts\\chess_review`, '/ve', '/t', 'REG_SZ', '/d', about, '/f'], { stdio: 'ignore' });
}
register('Mozilla', 'chess_review.json', { allowed_extensions: ['truereview@chess-review.local'] });
register('Google\\Chrome', 'chrome.json', { allowed_origins: ['chrome-extension://icodgfcpdhcninbbfgoebgmeoddfgjad/'] }); // Edge looks there too

for (const f of ['background.js', 'button.js', 'button.css']) fs.copyFileSync(path.join(root, 'firefox', 'extension', f), path.join(root, 'chrome', 'extension', f));
console.log('Done. The TrueReview button can start Chess Review now.');
