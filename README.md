# whatsmyagentdoing — lodossw fork

**English** · [한국어](README.ko.md)

A dashboard that shows what the AI coding agents on all your computers (Claude Code, Codex, OpenCode, Hermes, Gemini, Grok, …) are **doing right now**, as a little office. It works from your phone too.

- Lineage: [Charonyuu/whatsmyagentdoing](https://github.com/Charonyuu/whatsmyagentdoing) (MIT) → [millo0o's cute-office](https://github.com/millo0o/whatsmyagentdoing/tree/cute-office) (pastel 2D office, hand-drawn characters) → this fork
- Working branch: **`lodossw-dev`**. `main` stays a copy of the original.
- Original docs (every original feature): [docs/README.upstream.md](docs/README.upstream.md)

> **View only.** Sending messages to agents is commented out in the code for security. Give instructions to an orchestrator through Claude Code Remote Control; use this dashboard to watch the work.

---

## Quick start (first time)

**1. Install** (once)
- **Node.js**: the LTS version from https://nodejs.org. Check with `node --version` in a terminal (v18+ works, v22.13+ recommended)
- **git**: on a Mac, typing `git --version` in Terminal offers to install it. Windows: https://git-scm.com
- (To watch from your phone) **Tailscale**: https://tailscale.com on the computer and the phone, signed in to the same account

**2. Download** (once) — in Terminal (PowerShell on Windows)

```bash
git clone -b lodossw-dev https://github.com/lodosswkor/whatsmyagentdoing
```

**3. Run** — every time

```bash
cd whatsmyagentdoing
node bin/cli.js
```

Your browser opens `http://localhost:4545` and your agents show up in the office. That's it.

**4. Stop**: `Ctrl + C` in that terminal, or `node bin/cli.js --stop` from another one

**5. Watch from your phone** (optional)
1. Open `http://localhost:4545/#settings` → **Turn on remote access**
2. Scan the QR code with the phone (Tailscale on)
3. It first says "Not allowed yet" → on the computer, All settings → **Allowed devices** → **Allow** → reload on the phone

**6. Update**: All settings → **Updates** → "Update now" (or `git pull` in the folder, then run again)

**If you get stuck**
- `Already running at …`: it's already on. Open that address, or to change options run `node bin/cli.js --stop` and start again
- No agents shown: older sessions are hidden. `node bin/cli.js --hours 240` shows the last 10 days
- It stops when the terminal closes: keep it running with `nohup node bin/cli.js --no-open > /dev/null 2>&1 &` (Mac · Linux)

---

## What's different from the original

| Feature | |
|---|---|
| **Offices per project** | One office per git repository (folder). Can also split by cmux workspace / tmux session / herdr workspace, or by computer |
| **Agent names** | `claude --agent store-fe-agent` names, cmux/tmux/herdr tab names, subagent types. When an agent was restarted, only its newest session stays |
| **Which agents are running** | Claude's session registry (`~/.claude/sessions`), the process list, cmux · tmux · herdr |
| **Several computers on one page** | Add other computers and their agents join this page |
| **Remote view (read-only)** | Tailscale only, with a link (token) **and** an approved device of your own |
| **All settings page** | Remote access, allowed devices, other computers, design sets, characters, updates on one page |
| **Design sets** | 2D (a group of characters) or 3D (Office, Café, Castle, Haunted Hollow, Pirate Cove, Space Station, Neon Arcade, Christmas Cabin) |
| **Characters** | Upload and remove character sheets from the page |
| **Hub mode** | `--hub` for an always-on box that runs no agents and only gathers the others |
| **Updates** | Follow this fork's branch (`git pull`), not the original |
| **List view** | The card list is back next to the office (Office / List) |
| **Light when idle** | Pollers rest while nobody is looking |
| **Korean and English** | This fork's screens follow the page language (Korean or English) |

---

## Install and run

Node.js **18+** (**22.13+** to include OpenCode and Hermes). No `npm install` needed.

```bash
git clone -b lodossw-dev https://github.com/lodosswkor/whatsmyagentdoing
cd whatsmyagentdoing
node bin/cli.js            # opens http://localhost:4545
```

| Option | |
|---|---|
| `--hours <n>` | Sessions active in the last n hours (default 24). `--hours 240` to include agents left running for days |
| `--no-open` | Don't open the browser |
| `--remote` | Turn on remote access (or turn it on in All settings; the choice is remembered) |
| `--hub` | Hub mode (below) |
| `--private` | Hide prompts, replies and titles; status only |
| `--stop` | Stop a running dashboard |
| `-p, --port <n>` | Port (default 4545) |

If a dashboard is already running, new options don't apply: `node bin/cli.js --stop` first.

**All settings**: Settings (top right) → **All settings**, or `http://localhost:4545/#settings`. Only on the computer running the dashboard (not on your phone or other computers).

---

## Offices and names

- Two menus: **💻 computer** (shown once other computers are added) → **🏢 office** inside it. The 🏢 menu also chooses how to split:
  - 📁 Project folder (default): the git repository a session's folder belongs to. Sessions in hidden folders (`~/.claude-mem` …) or your home folder go to **Other**
  - 🪟 Terminal group: cmux workspace · tmux session · herdr workspace
- Pin one in the address: `?pc=macmini-home&office=eland-apps`, `?by=terminal&office=ELAND-APPS`
- A session's name, first found: your own name (✏️) → terminal tab → `--agent` name → subagent type → conversation title → folder

### Support

| | Offices · names · running |
|---|---|
| Claude Code, Codex, OpenCode, Hermes, Gemini, Grok (CLI) | ✅ macOS · Linux |
| cmux / tmux | ✅ tab / window names, groups |
| herdr | ✅ macOS · Linux · **Windows** (uses only what herdr itself reports) |
| Plain terminal windows, GUI apps | Status and names, no terminal info |

---

## Remote view (phone, iPad)

**Read-only**: other devices see status and conversations; even renaming and hiding are refused.

1. All settings → **Turn on remote access**
2. With the phone on Tailscale, **scan the QR code**
3. A new device first sees "🔒 Not allowed yet" → All settings → **Allowed devices** → **Allow**
4. Reload on the phone. Add it to the home screen to use it like an app

How it is reached

- Default: straight over the tailnet (`http://<this-computer>.<tailnet>.ts.net:4545`). Nothing to set up
- For HTTPS: Tailscale admin console **DNS → HTTPS Certificates → Enable**, then `tailscale serve --bg 4545`. Links switch to `https://…ts.net` and the direct tailnet listener closes
- **Don't use Funnel (public internet).**

### Security layers

| Layer | |
|---|---|
| Tailscale | Only tailnet devices can connect |
| Link (token) | Without it: 401. **New link** in All settings retires every old link |
| Allowed devices | `tailscale whois` names the device and account. Only your account's approved devices pass; other accounts never do |
| This computer only | Handing out links, allowing devices, adding computers, characters, design sets, update and shutdown: localhost only |
| No sending | All code that types into agents is commented out. The last version with it is tagged `send-feature` |

The link is a key: don't paste it into chats; if in doubt, make a new link or **block** the device.

---

## Several computers on one page

The gathering computer (main) fetches the others' status.

1. On each computer: run this fork, All settings → turn on remote access → **Copy link**
2. On the main computer: All settings → **Other computers** → add a name and the link
3. On each computer: All settings → Allowed devices → **allow the main computer** when it shows up as waiting
4. Pick a computer in the 💻 menu, then an office in the 🏢 menu. Your phone only needs the main computer's link

- Adding each other doesn't duplicate anything (what another computer merged is never passed on).
- A computer that is off drops out after a minute and shows 🔴 in All settings.
- Links are stored only in `~/.whatsmyagentdoing/machines.json` (mode 600).

### Hub mode (`--hub`)

Only for an **always-on box** that runs no agents (Linux server, mini PC). With a few Macs, adding the others to the Mac you use most is enough.

```bash
node bin/cli.js --hub --no-open
```

- Reads no agent logs of its own and makes no stand-in characters
- Remote access turns on by itself
- Headless server: `ssh -L 4545:localhost:4545 <server>` and open All settings in your own browser

---

## Design sets and characters

All settings → **Design sets**: pick one and the office changes. The choice is per computer (`~/.whatsmyagentdoing/design.json`) and phones see the same.

- **2D**: the pastel 2D office with a group of characters (by the **set name** given when uploading) or the built-in characters
- **3D**: Office 3D plus 7 themes you download from the page (Café, Castle, Haunted Hollow, Pirate Cove, Space Station, Neon Arcade, Christmas Cabin)
- Your own characters appear **only in 2D**
- No choice: 2D with every registered character (a hub needn't pick)

All settings → **Characters**: a direction sheet (front, left, right, back in 4 columns), a walk sheet (4 frames walking left), the number of characters (rows) and a set name. PNG, JPG and WebP only. Sheet format and image-generation prompts: [CHARACTERS.md](CHARACTERS.md).

`assets/chars/` is not committed. Use **other people's characters for yourself only**.

---

## Updates

All settings → **Updates**: when the remote branch this clone follows (`origin/lodossw-dev`) has new commits, it says so; the button runs `git pull --ff-only` and restarts the server. It does not compare with the original.

A clone made from `cute-office` switches once:

```bash
git fetch origin && git checkout -b lodossw-dev --track origin/lodossw-dev
```

New things from the original (themes …) are taken into `main` with GitHub "Sync fork", then brought to `lodossw-dev` as needed.

---

## Where things are kept (`~/.whatsmyagentdoing/`)

| File | |
|---|---|
| `remote-token`, `remote-token-read` | Remote link tokens (600) |
| `remote-on` | Remote access is on |
| `devices.json` | Allowed devices (600) |
| `machines.json` | Other computers and their links (600) |
| `design.json` | Chosen design set |
| `scenes/` | Downloaded 3D themes |

---

## Development

```bash
npm run test:server      # remote, read-only, local-only, relaying
npm run test:terminals   # Claude registry, process list, cmux, tmux (real server), herdr (real server)
npm run test:machines    # several computers
npm run test:devices     # allowed devices
npm run test:chars       # character uploads
npm run test:watcher     # original log watching (one OMP case already failed upstream)
```

tmux and herdr tests run only when installed, each on its own socket / session, never touching the ones you use.

---

## Limits

- Logs are written per block, so "Writing reply" is not live typing.
- A running agent is tied to its session by the session id on its command line, else "the newest session of that agent in that folder". Two of the same agent in one folder can't be told apart, so neither is tied.
- The process list is macOS and Linux only. On Windows, terminal info comes only from herdr.
- Log formats aren't public APIs and may change with agent updates.

## License

MIT. Original copyright (c) 2026 cheoyu ([LICENSE](LICENSE)). 3D models by [Kenney](https://kenney.nl), CC0.
