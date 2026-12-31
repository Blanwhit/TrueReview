// Runs the locally installed Claude Code with its own claude.ai login. Never uses an API key.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const EXE = process.platform === 'win32' ? 'claude.exe' : 'claude';

function newest(dir, filter, tail) {
  try {
    return fs.readdirSync(dir).filter(filter)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((d) => path.join(dir, d, ...tail)).filter(fs.existsSync);
  } catch { return []; }
}

export function find() {
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), path.join(HOME, '.local', 'bin')];
  const candidates = [process.env.CLAUDE_BIN, ...dirs.filter(Boolean).map((d) => path.join(d, EXE))];
  for (const editor of ['.vscode', '.cursor', '.vscode-insiders']) {
    candidates.push(...newest(path.join(HOME, editor, 'extensions'),
      (d) => d.startsWith('anthropic.claude-code-'), ['resources', 'native-binary', EXE]));
  }
  return candidates.find((c) => c && fs.existsSync(c));
}

// Dropping every ANTHROPIC_* / CLAUDE* variable leaves only the stored subscription login.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|CLAUDE|AI_AGENT|AWS_|GOOGLE_|GEMINI_)/i.test(k)));
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-review-'));
process.on('exit', () => fs.rmSync(cwd, { recursive: true, force: true }));

/** An error that means Claude can't be used here at all, so something else may answer instead. */
const unavailable = (message) => Object.assign(new Error(message), { unavailable: true });
const LOGIN = 'Claude is not signed in. Run "claude auth login" and choose your Claude subscription.';

/**
 * Sends one prompt and calls onLine for every complete line of the reply as it streams.
 * Resolves with the full text.
 */
export function ask({ system, prompt, model, effort, mcp, onLine, signal }) {
  const bin = find();
  if (!bin) return Promise.reject(unavailable('Claude Code was not found. Install it, or set CLAUDE_BIN to its path.'));
  const args = ['-p', '--model', model, '--effort', effort, '--system-prompt', system,
    '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
    '--output-format', 'stream-json', '--include-partial-messages', '--verbose'];
  if (mcp) args.push('--mcp-config', JSON.stringify({ mcpServers: mcp.servers }), '--allowedTools', mcp.allow.join(','));

  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, env, windowsHide: true, signal, stdio: ['pipe', 'pipe', 'pipe'] });
    let raw = '', line = '', full = '', err = '', result, refused;
    const flush = () => { const l = line.trim(); line = ''; if (l) onLine?.(l); };

    p.stdout.setEncoding('utf8').on('data', (d) => {
      raw += d;
      let i;
      while ((i = raw.indexOf('\n')) >= 0) {
        const s = raw.slice(0, i);
        raw = raw.slice(i + 1);
        let m;
        try { m = JSON.parse(s); } catch { continue; }
        if (m.type === 'system' && m.subtype === 'init' && m.apiKeySource && m.apiKeySource !== 'none') {
          refused = 'Claude tried to use an API key, so the request was stopped.';
          p.kill();
        }
        if (m.type === 'result') result = m;
        if (m.type !== 'stream_event') continue;
        if (m.event.type === 'content_block_stop') flush();
        const text = m.event.delta?.type === 'text_delta' ? m.event.delta.text : '';
        if (!text) continue;
        full += text;
        const parts = (line + text).split('\n');
        line = parts.pop();
        for (const l of parts) if (l.trim()) onLine?.(l.trim());
      }
    });
    p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', () => {
      flush();
      if (refused) return reject(unavailable(refused));
      if (result && !result.is_error) return resolve(full);
      const why = (result?.result || err || 'Claude stopped unexpectedly.').trim();
      reject(/not logged in|\/login|authenticat|does not have access/i.test(why) ? unavailable(LOGIN) : new Error(why.slice(0, 300)));
    });
    p.stdin.on('error', () => {});
    p.stdin.end(prompt);
  });
}
