// Firefox or Chrome runs this when the TrueReview button is pressed and Chess Review is not running. It starts it and answers when it is ready.
import { execFile } from 'node:child_process';
import path from 'node:path';

const URL = 'http://127.0.0.1:5174/';
const ROOT = path.join(import.meta.dirname, '..', '..');
const running = () => fetch(URL).then(() => true, () => false);

/** The browser ends every program that this one starts, so Windows is asked to start the app instead. It gets no window. */
const START = `$ErrorActionPreference = 'Stop'
$look = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:APP_COMMAND; CurrentDirectory = $env:APP_FOLDER; ProcessStartupInformation = $look }
exit $r.ReturnValue`;
const start = () => new Promise((ok, no) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', START], {
    windowsHide: true, env: { ...process.env, APP_COMMAND: `"${process.execPath}" "${path.join(ROOT, 'server.js')}"`, APP_FOLDER: ROOT },
  }, (e) => (e ? no(e) : ok()));
});

function answer(message) {
  const data = Buffer.from(JSON.stringify(message));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(data.length);
  process.stdout.write(Buffer.concat([size, data]), () => process.exit());
}

try {
  if (!await running()) {
    await start();
    const end = Date.now() + 15000;
    while (!await running()) {
      if (Date.now() > end) throw new Error('no answer');
      await new Promise((ok) => setTimeout(ok, 150));
    }
  }
  answer({ ok: true });
} catch {
  answer({ error: 'Chess Review could not start. Open "Chess Review.cmd" to see why.' });
}
