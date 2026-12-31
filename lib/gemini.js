// Google's Gemini with a free key, for when Claude is not available. Speaks the Interactions API:
// https://ai.google.dev/gemini-api/docs/streaming
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const URL = 'https://generativelanguage.googleapis.com/v1beta/interactions?alt=sse';
const MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
const FILE = path.join(import.meta.dirname, '..', 'gemini-key.txt');
const WAITS = [5, 10, 20, 40]; // seconds before trying again when Gemini is busy or asks to slow down
const ROUNDS = 12;

/** The key, read each time so that adding it needs no restart. */
export function key() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  try { return fs.readFileSync(FILE, 'utf8').trim(); } catch { return ''; }
}

/** Calls onObject for each complete {...} in a text that arrives in pieces, however it is broken into lines. */
function objects(onObject) {
  let text = '', depth = 0, quoted = false, escaped = false;
  return (piece) => {
    for (const c of piece) {
      if (!depth && c !== '{') continue;
      text += c === '\n' || c === '\r' ? ' ' : c;
      if (escaped) escaped = false;
      else if (quoted) { if (c === '\\') escaped = true; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && !--depth) { onObject(text); text = ''; }
    }
  };
}

/** An error to show, with `retry` in seconds when the same request may work later (0: no advice on how much later). */
function failure(status, error, header) {
  const { code, message = '' } = error ?? {};
  const all = JSON.stringify(error ?? '');
  if (status === 401 || code === 'authentication' || /api key/i.test(message)) return new Error('Gemini did not accept the key in gemini-key.txt.');
  if (code === 'quota_exceeded' || /per ?day/i.test(all)) return new Error('The free Gemini requests for today are used up. They reset at midnight Pacific time.');
  const e = new Error(`Gemini: ${message || `answered with ${status}.`}`.slice(0, 300));
  if ([408, 429, 500, 502, 503, 504].includes(status) || /^(rate_limit_exceeded|too_many_requests|api_error|service_unavailable|deadline_exceeded|gateway_timeout)$/.test(code)) {
    e.retry = Math.min(65, Number(header) || Number(all.match(/retry(?:Delay"?:\s*"| in )([\d.]+)s/i)?.[1]) || 0);
  }
  return e;
}

/** Sends one request and returns the steps of the answer: thoughts, text and calls of the tool. */
async function send(body, onText, signal) {
  const r = await fetch(URL, { method: 'POST', headers: { 'x-goog-api-key': key(), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
    .catch((e) => { throw signal?.aborted ? e : new Error('Could not reach Gemini.'); });
  if (!r.ok) {
    const answer = await r.json().catch(() => null);
    throw failure(r.status, (Array.isArray(answer) ? answer[0] : answer)?.error, r.headers.get('retry-after'));
  }
  const steps = [];
  const on = (e) => {
    if (e.event_type === 'error') throw failure(0, e.error);
    if (e.event_type === 'step.start') steps[e.index] = { ...e.step };
    if (e.event_type !== 'step.delta') return;
    const step = steps[e.index], d = e.delta;
    if (d.type === 'text') {
      const part = (step.content ??= []).at(-1);
      if (part?.type === 'text') part.text += d.text; else step.content.push({ type: 'text', text: d.text });
      onText(d.text);
    } else if (d.type === 'thought_signature') step.signature = d.signature;
    else if (d.type === 'arguments_delta') step.arguments = (typeof step.arguments === 'string' ? step.arguments : '') + d.arguments;
  };
  let buf = '';
  for await (const piece of r.body.pipeThrough(new TextDecoderStream())) {
    buf += piece;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const l of lines) if (l.startsWith('data:') && !l.includes('[DONE]')) on(JSON.parse(l.slice(5)));
  }
  for (const s of steps) if (typeof s?.arguments === 'string') s.arguments = JSON.parse(s.arguments || '{}');
  return steps.filter(Boolean);
}

/**
 * The same as ask() in claude.js. tool: { name, description, inputSchema, run }. names: the names of White and Black,
 * which are left out of what is sent, because Google may use what free keys send.
 */
export async function ask({ system, prompt, effort, tool, names = [], onLine, signal }) {
  names.forEach((name, i) => {
    if (name?.length > 2) prompt = prompt.replace(new RegExp(`(?<![\\w-])${name.replace(/[^\w\s]/g, '\\$&')}(?![\\w-])`, 'gi'), ['White', 'Black'][i]);
  });
  const input = [{ type: 'user_input', content: prompt }];
  const body = {
    model: MODEL, store: false, stream: true, system_instruction: system, input,
    generation_config: { thinking_level: { low: 'low', medium: 'medium' }[effort] ?? 'high' },
    ...(tool && { tools: [{ type: 'function', name: tool.name, description: tool.description, parameters: tool.inputSchema }] }),
  };
  let full = '';
  for (let round = 0; round < ROUNDS; round++) {
    let steps;
    for (let n = 0; !steps; n++) {
      const before = full;
      const split = objects((o) => onLine?.(o));
      try {
        steps = await send(body, (t) => { full += t; split(t); }, signal);
      } catch (e) {
        if (e.retry === undefined || n >= WAITS.length || full !== before) throw e;
        await sleep(Math.max(e.retry, WAITS[n]) * 1000 * (1 + Math.random() / 4), null, { signal });
      }
    }
    const calls = steps.filter((s) => s.type === 'function_call');
    if (!calls.length || !tool) break;
    const results = await Promise.all(calls.map(async (c) => ({
      type: 'function_result', name: c.name, call_id: c.id,
      result: [{ type: 'text', text: await Promise.resolve(tool.run(c.arguments)).catch((e) => e.message) }],
    })));
    input.push(...steps, ...results);
  }
  return full;
}
