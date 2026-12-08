# Marvel AI

A chat assistant styled like a comic book. Ask it about Marvel films and comics, or about code, homework, writing and anything else you would ask ChatGPT or Gemini. It streams answers from OpenAI or Google Gemini, whichever key you give it.

Built by Divyansh Khatter. Fan project, not affiliated with Marvel or Disney.

## What's on the page

- **Intro.** Comic panels flip faster and faster, then a red wash brings in the title card. It plays once per browser session; Esc or "Skip intro" jumps past it.
- **3D shield.** A round shield with a raised star, built in Three.js, with six gems orbiting it. It tilts toward the cursor, spins while an answer streams, and rings if you click it. During a chat it moves into the right margin, or hides when the screen is too narrow.
- **Chat.** Streaming replies, Markdown with tables and code blocks, a copy button on every code block, a stop button, and retry on errors. The conversation is saved in your browser's localStorage.
- **Controls.** New chat, sound on/off (all sound is synthesised with the Web Audio API, so there are no audio files), and a "Calm" mode that turns off animation. Calm mode starts on automatically if your system asks for reduced motion.

## Run it locally

```bash
npm install
cp .env.example .env   # then put your key in .env
npm start
```

Open http://localhost:3000.

## API keys

On Vercel the site works with no key: it falls back to Vercel AI Gateway, which authenticates with the OIDC token Vercel attaches to every request, and uses `google/gemini-3-flash`. Gateway usage is billed to the Vercel team, and the free tier includes monthly credit.

To use your own provider account instead, set one of these in `.env` locally or under **Project Settings → Environment Variables** on Vercel:

| Variable | What it does |
|---|---|
| `OPENAI_API_KEY` | OpenAI key from https://platform.openai.com/api-keys. The account needs billing credit. |
| `GEMINI_API_KEY` | Google Gemini key from https://aistudio.google.com/apikey. Has a free tier. |
| `OPENAI_MODEL` | Optional. Defaults to `gpt-4o`. |
| `GEMINI_MODEL` | Optional. Defaults to `gemini-2.5-flash`. |
| `AI_GATEWAY_API_KEY` | Optional. Lets the AI Gateway fallback work outside Vercel, for example on your own machine. |
| `GATEWAY_MODEL` | Optional. Defaults to `google/gemini-3-flash`. Any model ID from the AI Gateway catalogue works. |
| `AI_PROVIDER` | Optional, `openai` or `gemini`: which one to try first when both keys are set. If the first one fails before sending any text, the server tries the other. |

After changing a variable on Vercel, redeploy so the new value is used. The status label in the top bar reads "Online" when the server has a key and "No API key" when it does not.

## Security

- Keys stay on the server and are never sent to the browser. `.env` is in `.gitignore`.
- `/api/chat` accepts only `user` and `assistant` messages, so a visitor cannot overwrite the system prompt. Messages are capped at 8,000 characters each and 60,000 per conversation, and request bodies at 200 KB.
- Each IP gets 20 requests a minute. Cross-site POSTs are rejected.
- Helmet sets a strict Content Security Policy: scripts load only from this site, which is why Three.js, marked and DOMPurify are copied into `public/vendor` and not loaded from a CDN. `vercel.json` sends the same headers for static files on Vercel.
- Model output is rendered with marked and cleaned with DOMPurify before it reaches the page.
- Upstream errors are logged on the server; visitors see a short message without provider details.

## Files

```
server.js            Express server, OpenAI/Gemini streaming, validation, rate limit
vercel.json          Security headers for static files on Vercel
public/index.html    Markup for the intro and the chat
public/style.css     Comic-print styles
public/app.js        Intro, Three.js scene, sound, chat client
public/vendor/       three.js, marked, DOMPurify (copied from node_modules)
```

To update the vendored libraries after `npm update`, run `npm run vendor`.
