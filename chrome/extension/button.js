// Puts a TrueReview button next to every Game Review button on Chess.com. On Lichess it goes under Analysis board when a
// game ends, and under the game's details on the analysis page. The Chrome version uses this file too.
const api = globalThis.browser ?? chrome;

const chessCom = {
  after: '.game-over-modal-shell-buttons a[href*="tab=review"], .game-over-modal-shell-buttons [class*="game-over-primary-cta"], .game-review-buttons-component > [class*="cc-button-primary"]',

  /** The link of the game that a button belongs to. Where the button has no address, the page's own has the game. */
  link(review) {
    const GAME = /\/(?:game|live|daily)\/(?:(?:game|live|daily)\/)?(\d+)/;
    const near = [...document.querySelectorAll('a[href*="/analysis/game/"]')].map((a) => a.getAttribute('href'));
    const path = [review.getAttribute('href') ?? '', location.pathname, ...near].find((p) => GAME.test(p));
    return path && `https://www.chess.com/game/${/daily/.test(path) ? 'daily' : 'live'}/${path.match(GAME)[1]}`;
  },

  /** Who to show at the bottom of the board: the player signed in, or the one at the bottom here. */
  me() {
    const name = (side) => document.querySelector(`.player-${side} [data-test-element="user-tagline-username"], .player-${side} .cc-user-username-component`)?.textContent.trim();
    // The page's own data, which Firefox lets this script read and Chrome only the one in user.js.
    const own = window.wrappedJSObject?.context?.user?.username ?? document.documentElement.dataset.truereviewUser;
    const both = [name('bottom'), name('top')];
    return typeof own === 'string' && own ? both.find((n) => n?.toLowerCase() === own.toLowerCase()) : both[0];
  },
};

const lichess = {
  // Analysis board is the only link there that has a move number after the #.
  after: '.follow-up > a.fbt[href*="#"], .analyse__side .game__meta:has(> .status) > :nth-last-child(1 of :not(.truereview))',

  link(near) {
    // A player's own address has four more characters, which are private.
    const id = (near.getAttribute('href') ?? location.pathname).match(/^\/(?:game\/)?(\w{8})(?:\w{4})?(?![\w-])/)?.[1];
    return id && `https://lichess.org/${id}`;
  },

  me() {
    const names = ['white', 'black'].map((c) => document.querySelector(`.game__meta__players .player.${c} a[href^="/@/"]`)?.getAttribute('href').split('/')[2]);
    const own = document.body.dataset.user;
    const name = own ? names.find((n) => n?.toLowerCase() === own.toLowerCase()) : names[document.querySelector('.cg-wrap.orientation-black') ? 1 : 0];
    return name && `lichess:${name}`;
  },
};

const SITE = location.hostname === 'lichess.org' ? lichess : chessCom;

const ICON = ['M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22z', 'M6.5 12.5l3.7 3.7 7.300-8'];
function icon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  ICON.forEach((d, i) => {
    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', i ? 'none' : '#fff');
    if (i) for (const [k, v] of [['stroke', '#d48a22'], ['stroke-width', 3], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) p.setAttribute(k, v);
    svg.append(p);
  });
  return svg;
}

function add(review) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'truereview';
  if (SITE === chessCom) b.style.height = `${review.offsetHeight || 56}px`;
  b.append(icon(), 'TrueReview');
  b.onclick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    b.disabled = true;
    b.classList.remove('failed');
    b.lastChild.data = 'Opening…';
    const link = SITE.link(review);
    let error;
    try {
      error = link ? await api.runtime.sendMessage({ link, user: SITE.me() }) : 'This game can\'t be opened.';
    } catch {
      error = 'Reload this page and try again.'; // the extension was updated since the page was opened
    }
    b.disabled = false;
    b.lastChild.data = error || 'TrueReview';
    b.classList.toggle('failed', !!error);
  };
  review.classList.add('truereviewed');
  review.after(b);
}

let due = false;
function look() {
  due = false;
  const reviews = [...document.querySelectorAll(SITE.after)].filter((r) => !r.classList.contains('truereview'));
  for (const r of reviews) if (!r.nextElementSibling?.classList.contains('truereview')) add(r);
  for (const b of document.querySelectorAll('.truereview')) if (!reviews.includes(b.previousElementSibling)) b.remove();
}
new MutationObserver(() => { if (!due) { due = true; setTimeout(look, 100); } }).observe(document.documentElement, { childList: true, subtree: true });
look();
