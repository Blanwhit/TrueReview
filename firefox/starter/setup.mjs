// Tells Firefox and Chrome where the starter is. Run again after moving the folder.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { find } from '../../lib/claude.js';
import { key } from '../../lib/gemini.js';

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

console.log(`
Setup is done. Now add the button to your browser.

CHROME
  1. Open chrome://extensions and turn on "Developer mode" at the top right.
  2. Click "Load unpacked" and choose this folder:
     ${path.join(root, 'chrome', 'extension')}

FIREFOX
  1. Open about:debugging#/runtime/this-firefox
  2. Click "Load Temporary Add-on" and choose this file:
     ${path.join(root, 'firefox', 'extension', 'manifest.json')}
     Firefox forgets it when it closes. The README tells how to keep it.

Then reload Chess.com or Lichess. The orange TrueReview button shows up when a game is over.
`);
if (!find() && !key()) {
  console.log(`ONE MORE THING: the reviews need an AI, and none was found.
  Get a free key at https://aistudio.google.com/apikey and save it in Notepad as
  ${path.join(root, 'gemini-key.txt')}
`);
}
