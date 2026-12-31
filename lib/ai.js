// Every request for Claude goes through here. When Claude is not installed or not signed in, Gemini answers instead,
// if there is a key for it.
import * as claude from './claude.js';
import * as gemini from './gemini.js';

const PAUSE = 5 * 60 * 1000; // how long to go straight to Gemini before trying Claude again
let until = 0;

/** Whether Gemini is standing in for Claude at the moment. */
export const standIn = () => Date.now() < until && gemini.key() !== '';

/** Sends one prompt and calls onLine for every complete line of the reply as it streams. Resolves with the full text. */
export async function ask(request) {
  if (standIn()) return gemini.ask(request);
  try {
    return await claude.ask(request);
  } catch (e) {
    if (!e.unavailable) throw e;
    if (!gemini.key()) throw new Error(`${e.message} Or save a free Gemini key as gemini-key.txt in the app's folder.`);
    until = Date.now() + PAUSE;
    return gemini.ask(request);
  }
}
