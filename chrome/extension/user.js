// Runs as part of the Chess.com page, where the name of the player signed in can be read, and leaves it for button.js.
const name = window.context?.user?.username;
if (typeof name === 'string' && name) document.documentElement.dataset.truereviewUser = name;
