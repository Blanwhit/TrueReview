// Board sounds, played from the files in /sounds.
const NAMES = ['game-start', 'game-end', 'capture', 'castle', 'premove', 'move-self', 'move-opponent', 'move-check', 'promote', 'notify', 'illegal', 'tenseconds'];
const files = Object.fromEntries(NAMES.map((n) => [n, fetch(`/sounds/${n}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)]));
const ready = {};
let audio;

export const soundOn = () => localStorage.sound !== 'off';
export function toggleSound() {
  if (soundOn()) localStorage.sound = 'off'; else { delete localStorage.sound; play('move-self'); }
}

/** Plays the named sounds together. */
export async function play(...names) {
  // Browsers allow sound only after the first click or key press.
  if (!soundOn() || !navigator.userActivation?.hasBeenActive) return;
  audio ??= new AudioContext();
  audio.resume();
  const sounds = await Promise.all(names.map((n) => (ready[n] ??= files[n].then((b) => b && audio.decodeAudioData(b)).catch(() => null))));
  for (const buffer of sounds) {
    if (!buffer) continue;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.start();
  }
}

/** The sound of a move, given in SAN. */
export function moveSound(san, mine, premoved) {
  if (/[+#]/.test(san)) return 'move-check';
  if (san.includes('=')) return 'promote';
  if (san.startsWith('O-O')) return 'castle';
  if (san.includes('x')) return 'capture';
  return premoved ? 'premove' : mine ? 'move-self' : 'move-opponent';
}
