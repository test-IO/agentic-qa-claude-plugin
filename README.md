# Agentic QA for Claude

Connects Claude to your Agentic QA installations by their Server URL. Save one or several, sign in to each in the browser, and switch between them. Each installation keeps its own sign-in; this package only stores the URLs and your own sign-in on your computer.

## Install

**Claude Code** — needs Node.js 20 or newer (https://nodejs.org):

```
/plugin marketplace add <repository URL>
/plugin install agentic-qa@agentic-qa
```

Choose **Install for you (user scope)**: your installations and sign-ins are your own, and the plugin is then available in every folder. Local scope limits it to the current repository. Project scope turns it on for everyone in the repository, but each collaborator still adds the marketplace and installs the plugin themselves, and signs in with their own account.

Then restart Claude Code.

**Claude Desktop** — download `agentic-qa.mcpb` from the latest release and open it. Desktop includes Node.js.

Both ask for an optional Server URL during installation. Leave it empty to give it to Claude later.

## Find the Server URL

In your Agentic QA installation, open the user menu at the top right, choose **Connect AI Assistant** and copy the **Server URL** at the top. Only the URL is needed, not the setup steps on that page. On installations without that menu item, an administrator finds it under Admin: Settings > Connect AI Assistant.

## Use

Ask Claude to connect, or run `/agentic-qa:connect`. It explains where to find the URL and asks for it; `/agentic-qa:connect <url>` adds it directly, `/agentic-qa:use <name>` switches, and `/agentic-qa:sign-out` signs out. A browser window opens once per installation to sign in.

| Tool | What it does |
|---|---|
| `list_instances` | Saved installations, the default, the active one, sign-in and tool state |
| `add_instance` | Save a URL, sign in, make it active (the first one becomes the default) |
| `use_instance` | Switch for this session, optionally make it the default |
| `remove_instance` | Forget an installation and revoke its sign-in |
| `sign_in` | Sign in again |
| `sign_out` | Sign out of one or every installation and revoke the sign-in there; the URLs stay saved |

All other tools come from the active installation and appear after sign-in.

**Working over SSH or in a container:** the browser cannot reach the sign-in listener on the remote machine, so the page it ends on after signing in does not load. Copy that page's address (it starts with `http://127.0.0.1:53682/callback`) and paste it to Claude; it finishes the sign-in. Alternatively forward the port before signing in: `ssh -L 53682:127.0.0.1:53682 <host>`.

## Change the Server URL set at install

- Claude Code: `/plugin configure agentic-qa@agentic-qa`, or `echo '{"mcp_url":"https://…/mcp"}' | claude plugin configure agentic-qa@agentic-qa --values-stdin`. Restart Claude Code.
- Claude Desktop: Settings > Extensions > Agentic QA.

The configured URL is added once. Removing it with `remove_instance` keeps it removed until the setting changes; changing the setting replaces the instance it added.

## Update

- Claude Code: `/plugin marketplace update agentic-qa`, then `/plugin update agentic-qa@agentic-qa`, then restart. Third-party marketplaces do not update automatically unless you turn that on in `/plugin`.
- Claude Desktop: open the newer `agentic-qa.mcpb`.

## Uninstall

Uninstalling cannot reach your installations, so sign out first: run `/agentic-qa:sign-out` or ask Claude to sign out of Agentic QA. Each installation then revokes your sign-in.

- Claude Code: `/plugin uninstall agentic-qa@agentic-qa` (and `/plugin marketplace remove agentic-qa`). Uninstalling from the last scope it is installed at also deletes the saved installations and sign-ins, unless you pass `--keep-data`.
- Claude Desktop: Settings > Extensions > Agentic QA > Uninstall, then delete the `~/.agentic-qa` folder.

If you uninstall without signing out, each sign-in still expires at its installation after 30 days without use.

## Where things are stored

| App | Folder | Removed on uninstall |
|---|---|---|
| Claude Code | the plugin's data folder, `~/.claude/plugins/data/agentic-qa-agentic-qa/` | yes |
| Claude Desktop | `~/.agentic-qa/` | no, delete it yourself |

Each folder holds `instances.json` (names, URLs, default) and `credentials.json` (sign-in tokens, readable only by you on macOS and Linux; on Windows your user profile's permissions apply). Claude Code and Claude Desktop keep separate lists. Earlier versions used `~/.testinator/`; its files move to the new folder on the first start.

An access token lasts one hour and is renewed automatically; each renewal replaces the saved refresh token, and the installation revokes the old one. A sign-in that is not used for 30 days is revoked by the installation, and Claude asks you to sign in again.

## Develop

```
npm install
npm run build          # bundles src/ into dist/, which is committed so the plugin installs without a build step
npm run check:dist     # fails if dist/ is out of date with src/
npm run typecheck
npm test
npm run set-version -- 0.3.0   # bumps package.json, the lock file, plugin.json, marketplace.json and manifest.json, then rebuilds
npm run check:version  # fails if shipped files changed since the last v* tag without a version bump
npm run pack:mcpb
```

Releases: push a `v<version>` tag; CI builds `agentic-qa.mcpb` and attaches it to a GitHub release. Users installed from the marketplace only receive a change when the version changes.

Local testing against a development stack: plain `http://` is accepted for `localhost` and `127.0.0.1`, so `localhost:3004` works as a URL. `AGENTIC_QA_HOME` sets the state folder when you run `dist/launch.cjs` yourself; the Claude Code plugin sets it to its data folder.

Sign-in uses the installation's dynamic client registration, PKCE and a loopback redirect on `http://127.0.0.1:53682/callback` (any free port if that one is taken; the installation accepts any port on 127.0.0.1).
