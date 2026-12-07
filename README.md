# Quotacast

See how much of your Claude Code, Codex and Antigravity quota is left across all your
accounts, and when it runs out. It runs locally on your Mac: no proxy, no CLIProxy, no
server, no sign-in.

![Dashboard with the combined forecast](docs/screenshots/dashboard.png)

| Accounts | Menu bar |
| --- | --- |
| ![Per-account limits](docs/screenshots/accounts.png) | ![Menu bar popover](docs/screenshots/popover.png) |

The screenshots use the built-in demo data, not real accounts.

## How it works

Quotacast reads the logins already on your Mac and asks each provider for its usage:

- **Claude Code**: every `~/.claude*` config folder, using its Keychain entry
  (`Claude Code-credentials`, or `Claude Code-credentials-<sha256(dir)[:8]>` for extra
  folders), then `api.anthropic.com/api/oauth/usage` (and `/api/oauth/profile` once, for the
  account's email).
- **Codex**: `~/.codex/auth.json`, then `chatgpt.com/backend-api/wham/usage`.
- **Antigravity**: runs the Antigravity CLI that T3 Code installs, with `usage --json`.
  That CLI only reads a token from a file, so the token from T3's Antigravity profile is
  copied into a throwaway folder for the run and deleted after. If that token has expired it
  skips the run, since the CLI would refresh it.

It polls every 5 minutes and appends each account's weekly remaining to a local history
file. From that history it works out a burn rate (averaged over 1, 3, 6 or 24 hours) and
forecasts each provider's pool: it spends accounts in order of their weekly reset, adds each
one back to 100% when it resets, and marks when the pool runs dry.

On first run the history is rebuilt from local logs, so the chart isn't empty on day one.
Codex logs record the real percentages, so its history is exact. Claude Code and Antigravity
logs only have token counts and step times, so their history is today's real percentage
spread back over that activity.

The same logs give:

- **Usage by session**: which Claude Code, Codex and Antigravity sessions (and T3 Code
  threads) used the most of each account's week.
- **Usage view**: tokens, cost at API list prices and agent time over 24h to 90 days, by
  provider and model, with the model mix, cache hit rate and a weekday × hour heatmap.

## Privacy

- No proxy and no server: everything runs on your Mac.
- Your history stays local, in `~/Library/Application Support/Quotacast/` (or `data/` for the
  dev server). Nothing is uploaded anywhere.
- Each token is only ever sent to its own provider (Anthropic's token to Anthropic, OpenAI's
  to OpenAI, Antigravity's through its own CLI). Tokens stay in the local collector process
  and never reach the browser page.
- Tokens are never refreshed, because Claude Code and Codex rotate refresh tokens and
  refreshing would sign the real apps out. If one has expired, its row says so; opening that
  app once fixes it.

> [!IMPORTANT]
> The usage endpoints Quotacast reads are unofficial and undocumented. They may change or
> break without notice, and this project isn't affiliated with Anthropic, OpenAI or Google.

## Run it

Needs macOS and Node 22.18+. The packaged menu bar app is built for Apple silicon.

    npm install
    npm run dev          # http://localhost:5181

Open <http://localhost:5181/?demo> to try it with made-up accounts.

### Menu bar app

    npm run app          # build and run with Electron
    npm run app:package  # writes out/Quotacast-darwin-arm64/Quotacast.app

It lives in the menu bar with no Dock icon. The gauge's needle is the average share left
across providers. Click it for a popover with each provider's pool, a one-day history and a
two-day projection, and each account's windows. Right-click for Open at Login and Quit.

It notifies you when an account is usable again after a cooldown, a weekly limit resets,
a provider drops below 20%, or a login stops loading.

Data lives in `~/Library/Application Support/Quotacast/` (the dev server uses `data/`).

## Development

    npm test             # forecast, session split and usage counting
    npm run shots        # with npm run dev running: regenerates docs/screenshots

## License

MIT, see [LICENSE](LICENSE).

Inspired by the quota dashboard [Theo](https://x.com/theo/status/2129472567857852581) shared.
