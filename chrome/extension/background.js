// Starts Chess Review if it is not running yet, and opens the game in it. The Chrome version uses this file too.
const api = globalThis.browser ?? chrome;
const APP = 'http://localhost:5174/';
const running = () => fetch(APP, { cache: 'no-store' }).then(() => true, () => false);

/** Resolves with nothing, or with what went wrong. */
async function open({ link, user }) {
  if (!await running()) {
    const answer = await api.runtime.sendNativeMessage('chess_review', {}).catch(() => null);
    if (!answer) return 'Run "Set up TrueReview.cmd" in the Chess Review folder first.';
    if (answer.error) return answer.error;
  }
  await api.tabs.create({ url: `${APP}#${new URLSearchParams({ import: link, ...(user && { user }) })}` });
}

api.runtime.onMessage.addListener((message, _sender, reply) => {
  open(message).then(reply, (e) => reply(e.message));
  return true; // the answer comes later
});
