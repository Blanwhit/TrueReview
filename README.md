# Chess Review

Double-click `Chess Review.cmd`, or run `npm install` once and then `npm start`, and open http://localhost:5174.

Works with Chess.com and Lichess usernames. Stockfish runs locally for the evaluations. The explanations and chat come from the Claude Code installed on this computer, using its claude.ai login. API keys are removed from its environment, and a request that would use one is stopped.

When Claude Code is not installed or not signed in, Google's Gemini writes everything instead. Create a free key at https://aistudio.google.com/apikey and save it as `gemini-key.txt` in this folder. A key from a project without billing can't cost anything. Its daily limit is shown at https://aistudio.google.com/rate-limit; a game takes about 14 requests. Google may use what is sent with a free key, so player names are left out. The free version is for people aged 18 or older. With Gemini, the level of a game comes from the measured comparison described below, and Gemini judges the gap between the players.

## TrueReview button for Firefox and Chrome

Adds a TrueReview button to finished games on Chess.com (next to Game Review) and Lichess (under Analysis board). It starts this app if it is not running and opens the game in it.

1. Run `Set up TrueReview.cmd` once, and again if this folder moves.
2. Add the extension to your browser, as below.

Chrome (and Edge, at `edge://extensions`): open `chrome://extensions`, turn on Developer mode, choose Load unpacked and pick the `chrome/extension` folder.

Firefox:

1. To try it, open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on and pick `firefox/extension/manifest.json`. It stays until Firefox closes.
2. To keep it, Firefox needs it signed by Mozilla, which is free: at https://addons.mozilla.org/developers/addon/submit/distribution choose "On your own", upload `firefox/TrueReview.zip`, then download the signed file and open it in Firefox. After a change to the extension, upload the new zip as a new version of it.

Both share the code in `firefox/extension`. After a change there, `Set up TrueReview.cmd` copies it for Chrome.

The app keeps running in the background, without a window, until the computer restarts.

## How it works

Accuracy is the plain average of a score for each move, set by how much winning chance Stockfish says it gave away. The Elo is Claude's estimate from the moves, its notes on them, and how hard each decision was (measured by how deep Stockfish must look to see an error, and whether only one move was good), made without seeing names, ratings or accuracy. It compares the game with 15 reference games (`lib/references.json`) and starts from a measured comparison with 787 Chess.com games of known rating (`lib/known-games.json`), which also uses the time spent per move and the time control. A curve for blitz and one for rapid, fitted on 480 games, then keep the average estimate for each rating near that rating, at the cost of more scatter for single games. Each player is judged on their own moves, with no limit on how far apart the two ratings can be. On 30 Chess.com games between equally rated players, a single estimate missed by 347 points on average. On 36 Lichess games between players rated about 850 apart, the estimates were 395 apart on average, up to 1230, with the right player ahead in 92%; the stronger player still comes out too low. The Lichess number is converted from the Chess.com one.

Clock times come from the game record. Time trouble means under a tenth of the starting time, but at least 10 and at most 60 seconds. The board sounds are the files in `public/sounds/`.

Opening names and the remarks on openings are written by Claude, with the site's own name for the opening as a guide. A recommended move must be one of Stockfish's three best.

Moves played on the board that are not the game's become side lines in the move list. Claude grades them like the game's own moves, and they are saved with the review.

"Import game" takes a Chess.com or Lichess game link, or a PGN. The same PGN pasted again opens the saved review. Only finished games of standard chess from the normal starting position can be reviewed.

The player search suggests any player on Lichess. Chess.com has no public search, so there it suggests titled players and streamers (kept in `cache/` for a week), players from your games, and the exact name typed.

Finished reviews are saved in `data/`. Delete a file there to review that game again.

| Variable | Default | |
|---|---|---|
| `REVIEW_MODEL` / `CHAT_MODEL` | `opus` | `haiku` uses the least of your plan, `opus` the most |
| `REVIEW_EFFORT` / `CHAT_EFFORT` | `high` | `low` to `max`, for Claude only |
| `CLAUDE_BIN` | found automatically | path to the Claude executable |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | another Gemini model |
| `PORT` | `5174` | |

Keys: left/right for moves, up/down for the sentences of a note, space to play a line.
