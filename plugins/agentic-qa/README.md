# Agentic QA for Claude

Connects Claude to your Agentic QA installations by their Server URL. Save one or several, sign in to each in the browser, and switch between them. Each installation keeps its own sign-in; this plugin only stores the URLs and your own sign-in on your computer.

## Install

**Claude Code** — needs Node.js 20 or newer (https://nodejs.org):

```
/plugin marketplace add test-IO/agentic-qa-claude-plugin
/plugin install agentic-qa@agentic-qa
```

Choose **Install for you (user scope)**: your installations and sign-ins are your own, and the plugin is then available in every folder. Local scope limits it to the current repository. Project scope turns it on for everyone in the repository, but each collaborator still adds the marketplace and installs the plugin themselves, and signs in with their own account.

Then restart Claude Code.

**Claude Desktop and Claude.ai** — open Customize > Plugins, click Add, choose Add marketplace > Add from a repository and enter `test-IO/agentic-qa-claude-plugin`, then install Agentic QA from the Discover tab. To install from a file instead, download `agentic-qa.zip` from the latest release and choose Add > Upload plugin; it is not tied to the marketplace, so a new version means uploading the newer zip. The plugin's tools run on your computer, so use them in Cowork or Claude Code, not in the Chat tab.

**Claude Desktop extension only** — download `agentic-qa.mcpb` from the latest release and open it. Desktop includes Node.js. It adds the tools without the skill and the `/agentic-qa:` commands.

Claude Code and the extension ask for an optional Server URL during installation. Leave it empty to give it to Claude later.

## Find the Server URL

In your Agentic QA installation, open the user menu at the top right, choose **User Settings**, open the **Connect AI Assistant** tab and copy the **Server URL** at the top. Only the URL is needed, not the setup steps on that tab.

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

## What runs on your computer

- Claude starts `dist/launch.cjs` with Node.js. It checks the Node.js version and loads `dist/server.cjs`, the plugin's MCP server, built from the TypeScript sources in the repository with esbuild and not minified. `dist/logo-128.png` is the logo on the sign-in page.
- The server connects only to the installations you add: the MCP URL you give it and the sign-in service that URL names in its OAuth metadata. It sends no telemetry and contacts no other host.
- Signing in opens your default browser (`open` on macOS, `xdg-open` on Linux, `rundll32 url.dll` on Windows) and listens on `127.0.0.1:53682`, or a free port if that one is taken, until the browser returns or 10 minutes pass.
- Sign-in tokens are saved in the folder below and sent only to the installation that issued them.

## Change the Server URL set at install

- Claude Code: `/plugin configure agentic-qa@agentic-qa`, or `echo '{"mcp_url":"https://…/mcp"}' | claude plugin configure agentic-qa@agentic-qa --values-stdin`. Restart Claude Code.
- Claude Desktop: Settings > Extensions > Agentic QA.

The configured URL is added once. Removing it with `remove_instance` keeps it removed until the setting changes; changing the setting replaces the instance it added.

## Update

- Claude Code: `/plugin marketplace update agentic-qa`, then `/plugin update agentic-qa@agentic-qa`, then restart. Third-party marketplaces do not update automatically unless you turn that on in `/plugin`.
- Claude Desktop and Claude.ai plugin: Check for updates on the marketplace under Customize > Plugins, or upload the newer `agentic-qa.zip`.
- Claude Desktop extension: open the newer `agentic-qa.mcpb`.

## Uninstall

Uninstalling cannot reach your installations, so sign out first: run `/agentic-qa:sign-out` or ask Claude to sign out of Agentic QA. Each installation then revokes your sign-in.

- Claude Code: `/plugin uninstall agentic-qa@agentic-qa` (and `/plugin marketplace remove agentic-qa`). Uninstalling from the last scope it is installed at also deletes the saved installations and sign-ins, unless you pass `--keep-data`.
- Claude Desktop extension: Settings > Extensions > Agentic QA > Uninstall, then delete the `~/.agentic-qa` folder.

If you uninstall without signing out, each sign-in still expires at its installation after 30 days without use.

## Where things are stored

| App | Folder | Removed on uninstall |
|---|---|---|
| Claude Code | the plugin's data folder, `~/.claude/plugins/data/agentic-qa-agentic-qa/` | yes |
| Claude Desktop | `~/.agentic-qa/` | no, delete it yourself |

Each folder holds `instances.json` (names, URLs, default) and `credentials.json` (sign-in tokens, readable only by you on macOS and Linux; on Windows your user profile's permissions apply). Claude Code and Claude Desktop keep separate lists.

An access token lasts one hour and is renewed automatically; each renewal replaces the saved refresh token, and the installation revokes the old one. A sign-in that is not used for 30 days is revoked by the installation, and Claude asks you to sign in again.

## License

Proprietary, see [LICENSE](LICENSE).
