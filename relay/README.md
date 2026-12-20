# Design Studio relay

This small server lets Claude design in the **Design Studio web version** (the editor that runs
in your browser at `https://<you>.github.io/design-studio/app/`).

```
Claude (custom connector, MCP)  ──►  relay  ──►  Design Studio tab in your browser
```

- Claude adds it as a **custom connector**, using the link the editor shows under **Claude**.
- The editor tab keeps a websocket open to the relay. Each tool call Claude makes is passed to
  the tab, which carries it out on the open design and sends the answer back.
- The relay **stores nothing**: no designs, images, keys or accounts. Each link holds a long
  random code that the browser makes, and only that browser tab answers it.
- It runs on Cloudflare Workers with one Durable Object per link. The free plan is enough.

## Put it online (free, about 5 minutes)

You need a free Cloudflare account: sign up at <https://dash.cloudflare.com/sign-up>.

```powershell
cd relay
npm install
npx wrangler login
npx wrangler deploy
```

- `npx wrangler login` opens your browser so you can sign in to Cloudflare. You only do this
  once.
- `npx wrangler deploy` prints the relay's address, for example
  `https://design-studio-relay.<your-name>.workers.dev`.

Then point the web editor at the relay:

- **Just for yourself:** in the web editor click **Claude → Relay server** and paste the address.
- **For everyone who uses your site:** build with the address baked in, then publish `docs/`:

  ```powershell
  $env:DS_RELAY_URL = "https://design-studio-relay.<your-name>.workers.dev"; npm run build
  ```

## Try it on your own PC

```powershell
cd relay
npm install
npx wrangler dev --port 8787
```

Serve the `docs` folder (for example `python -m http.server 8099` inside `docs`) and open
`http://127.0.0.1:8099/app/`. Click **Claude → Relay server**, enter `http://127.0.0.1:8787`,
then **Turn on**. The connector link it shows works with any MCP client that can reach your PC,
for example:

```powershell
claude mcp add --transport http design-studio http://127.0.0.1:8787/mcp/<code>
```

## Endpoints

| Path | Who | What |
|---|---|---|
| `POST /mcp/<code>` | Claude | MCP over Streamable HTTP, without sessions (initialize, tools/list, tools/call, ping) |
| `GET /editor/<code>` | the web editor | websocket that receives tool calls and sends back the results |
| `GET /` | anyone | "relay is running" text |

`<code>` is 24 to 64 characters of `A–Z a–z 0–9 - _`. The tool list in `src/tools.json` comes
from `src/mcp/tools.ts` and is rebuilt by `npm run build` in the main folder.
