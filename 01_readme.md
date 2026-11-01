Keeping a "save as markdown" link on my toolbar so I can keep local copies of my AI chats.

📗.md

Supports: ChatGPT, Perplexity, DeepSeek, OpenRouter, Claude, Gemini, Google AI Studio, X.com, Grok, Microsoft Copilot, Microsoft 365 Copilot, Teams (meeting transcripts), Slack Threads, WhatsApp Web, YouTube (video transcripts, words only), Z.ai, and Qwen!

**Want to test first?** Copy the line from bookmarklet/bookmarklet_minified.txt WITHOUT the first "j" (i.e. `avascript:...`), type `j` in Chrome's address bar, paste, and hit Enter. (Chrome blocks pasting `javascript:` for security.)

## How it's built

- `bookmarklet_source.js` is the readable source. Each supported site has its own `else if (hostname...)` branch that grabs that site's conversation (some via the site's own API, most by scraping the DOM) and turns it into Markdown.
- `bookmarklet_minified.txt` is the thing you actually put on the toolbar: the source minified by `create_bookmarklet.js` (terser) with `javascript:` prepended. Regenerate it with `node create_bookmarklet.js` (or `make`) from this folder after editing the source.

## Heads-up: Chrome "escapes" bookmarklet characters

A bookmarklet is just a `javascript:` URL, so the browser applies URL rules to it. Two of those rules have bitten us, and both look like Chrome "eating" or "escaping" characters:

1. **Pasting `javascript:` is blocked.** Chrome strips a leading `javascript:` when you paste it into the address bar (anti self-XSS). That is why the "test first" trick above pastes `avascript:...` and has you type the `j` yourself.

2. **`%` followed by two hex digits gets URL-decoded.** Before the browser runs a `javascript:` URL, it percent-decodes it. So `%50` becomes the character `P` (0x50 = "P"), `%20` becomes a space, and so on. This silently rewrites the code.

   This is exactly what broke us, via the JavaScript remainder/modulo operator. Source like `scrollIterations % 50` is harmless while the space is there, but minification removes the space and turns it into `scrollIterations%50`. The browser then decodes `%50` to `P`, leaving `scrollIterationsP` and a dead bookmarklet. (This is an old, well-known bookmarklet trap; the brute-force fix is to write the percent itself as `%25`, e.g. `%2550`.)

   Our fix keeps the *minified* output from ever placing a `%` right before two hex digits. The WhatsApp branch does this by parking the number in a variable, so the modulo minifies to `h%g` (operator + 1-char variable) instead of `h%50`:

```js
const statusUpdateInterval = 50; // keep "50" out of the "%NN" slot after minify
// ...
if (scrollIterations % statusUpdateInterval === 0) { /* ... */ }
```

   `create_bookmarklet.js` guards this automatically: it refuses to write `bookmarklet_minified.txt` (and exits with an error) if the output contains any `%`-plus-two-hex-digits sequence, so the bug cannot quietly creep back in.

Note: ordinary characters (spaces, punctuation, emoji like the 📗 in the toolbar label) round-trip fine in practice. The specific landmine is `%` sitting next to two hex digits.

## Site notes (things we found out the hard way)

### ChatGPT (checked Nov 2026, bookmarklet v3.10.0)

ChatGPT now answers HTTP 429 (rate limit) quickly, so the ChatGPT branch tries four sources in order and retries:

1. **Backend API**: `GET /api/auth/session`, then `GET /backend-api/conversation/<id>` with the session's bearer token. Complete, any length. Up to 5 attempts in total: it retries on HTTP 429, any 5xx, or a network error (wait = the larger of the server's `Retry-After` and 2/4/8/16 seconds, at most 30 seconds per wait; a progress box in the page corner shows the wait). Real 429s seen on this endpoint: `Retry-After` of 4 s, 6 s and 14 s (the 14 s one came on the very first request for the "Translate PowerPoint to Japanese" chat while its page was showing "Could not load"; the retry then succeeded).
2. **React fiber state**: needs `[data-message-id]` elements, which the current page no longer has (checked: 0 of them on a rendered page). Kept because it costs nothing.
3. **Modern DOM** (turns are `[data-turn-key]` elements): used when the API will not answer. Scrolls to load every turn, then reads each turn while it is on screen. Took about 20 to 50 seconds in our tests (chats of 5 to 19 turns).
4. **Legacy DOM** (`div[data-message-author-role]`): last resort.

When the API worked, the file name comes from the API's conversation title (a throttled page shows the title "New chat").

**Throttled page.** After many reloads the page's own requests get 429 and it shows "Could not load this ChatGPT conversation" with no turns in the DOM. The API strategy can still work at that moment (it uses a different endpoint, though that one is rate limited too), which is why it goes first. If the API and the page are both throttled you get an alert (with the API's failure reason) and no download: wait a few minutes and run it again.

**How the page lazy loads older messages.** Not a websocket: plain HTTP, `GET /backend-api/conversations/<id>/messages?before=<message-id>&num_turns=10&include_has_versions=true` (note the plural `conversations`), started about 25 ms after the thread is scrolled to its top, taking about 3 to 5 seconds per batch of 10 turns. Only the turns near the viewport exist in the DOM at any time. The page does not retry a failed older-turn request by itself (checked with a simulated 429: waiting, scrolling and focus events did not trigger another request), so the modern-DOM strategy gives up after a bounded time; the file then starts with an "INCOMPLETE" warning and an alert is shown.

**DOM export limits** (also stated at the top of such files): your messages and the answers shown on screen only; work steps hidden behind "Worked for ..." and file attachments are not included; your own messages are the rendered text (markdown already applied, so backticks, trailing backslashes and repeated spaces you typed may be missing); links and inline images keep their URLs.

**API export quirks** (not changed since v3.8.0): it contains every text message the model wrote, including short "commentary" notes between tool calls, and in agentic chats the final answer can be present twice, as two pieces and again as the whole message (seen exactly so in an 11-turn test chat: four whole answers equal two other sections joined). A filter for that is possible but not implemented.

### YouTube (v3.9.0 and later)

Saves the transcript as plain words (no timestamps; sound tags such as [Music] are dropped) under a heading line that links to the video. It is read from YouTube's own transcript panel: the bookmarklet clicks "Show transcript" in the video description (the video must have one), waits for the lines, reads them and closes the panel again. Direct fetches no longer work: the `timedtext` URL in the player data returns an empty body (it needs a proof-of-origin token) and `POST /youtubei/v1/get_transcript` returns HTTP 400. The page keeps a hidden second copy of the transcript panel that would duplicate every line, so only the expanded panel is read.
