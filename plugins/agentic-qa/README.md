# Agentic QA for Claude

Connects Claude to your Agentic QA installations by their Server URL. Save one or several and sign in to each in the browser. Each conversation chooses which installation it works on, so one can work on production while another works on staging. Each installation keeps its own sign-in; this plugin only stores the URLs and your own sign-in on your computer.

## Install

**Claude Code** — needs Node.js 20 or newer (https://nodejs.org):

```
/plugin marketplace add test-IO/agentic-qa-claude-plugin
/plugin install agentic-qa@agentic-qa
```

Choose **Install for you (user scope)**: your installations and sign-ins are your own, and the plugin is then available in every folder. Local scope limits it to the current repository. Project scope turns it on for everyone in the repository, but each collaborator still adds the marketplace and installs the plugin themselves, and signs in with their own account.

Then restart Claude Code.

**Claude desktop app, Cowork (macOS and Windows)** — needs Node.js 20 or newer (https://nodejs.org); the app does not bring its own for plugins. The steps are the same on both systems:

1. Open **Plugins** in the sidebar. Older versions call it **Customize**: open it, then **Plugins**.
2. Click **Add**, choose **Add marketplace** and enter `test-IO/agentic-qa-claude-plugin`.
3. Find **Agentic QA** in the marketplace and install it, then start a new Cowork task.

**Plugins** in the sidebar (also under **Settings > Plugins**) lists your plugins, connectors and Desktop extensions; the steps below start there.

To install from a file instead, download `agentic-qa.zip` from the latest release and choose **Add > Upload plugin**; it is not tied to the marketplace, so a new version means uploading the newer zip.

**Where the tools work:** the plugin's server runs on your computer, so its tools work in Cowork and in Claude Code, not in regular chats. Claude lists it as the local MCP server `agentic-qa-proxy`. Install the plugin in each place you use it: an install from the **Plugins** page covers Cowork, and Claude Code, in the terminal or in the desktop app's Code tab, needs its own install with the commands above. The saved installations and sign-ins are shared, so you sign in to each installation only once.

**Regular chats (desktop app, web and mobile)** — a plugin cannot start its server in a chat, so add the installation as a custom connector instead:

1. Open **Settings > Connectors**, choose **Add custom connector**, name it Agentic QA and enter the Server URL (see [Find the Server URL](#find-the-server-url)).
2. Choose **Connect** and sign in with your Agentic QA account.
3. In a chat, turn Agentic QA on from the **+** button.

**Add custom connector** greyed out, with "Ask an organization owner to add custom connectors": in your organization only owners add connectors. An owner adds it once for everyone in **Organization settings > Connectors** (**Add > Custom**, with the Server URL). Each member then finds Agentic QA, marked **Custom**, under **Customize > Connectors** and chooses **Connect** to sign in with their own Agentic QA account.

A connector reaches one installation: add one per installation, each with its own name. Claude connects to it from Anthropic's cloud, so the installation must be reachable from the internet.

**Claude Desktop extension, instead of the plugin** — download `agentic-qa.mcpb` from the latest release and open it. Claude Desktop runs extensions with its own Node.js, so it needs no Node.js install. It adds the same tools, without the skill and the commands. Install either the plugin or the extension, not both: with both, every tool is there twice.

Claude Code and the extension ask for an optional Server URL during installation; in the Claude desktop app, the plugin's page has it on its **Settings** tab. Leave it empty to give it to Claude later.

**If the tools do not show up:** in a regular chat they never do; use a Cowork task, or the connector above. Otherwise Node.js 20 or newer must be installed (`node --version`). Restart Claude Code, or quit and reopen the desktop app and start a new Cowork task. In Claude Code, `/mcp` shows the error of `plugin:agentic-qa:agentic-qa-proxy`. In the desktop app, **Plugins** in the sidebar should list **agentic-qa plugin: agentic-qa-proxy** as a local MCP server, and the logs in `~/Library/Logs/Claude` (macOS) or `%APPDATA%\Claude\logs` (Windows) say why it did not start.

## Find the Server URL

In your Agentic QA installation, open the user menu at the top right, choose **User Settings**, open the **Connect AI Assistant** tab and copy the **Server URL** at the top. Only the URL is needed, not the setup steps on that tab.

## Use

In a Cowork task or Claude Code, ask Claude to connect, for example "Connect to Agentic QA at https://…/mcp", or run `/agentic-qa:connect`. It explains where to find the URL and asks for it; `/agentic-qa:connect <url>` adds it directly, and `/agentic-qa:sign-out` signs out. In the Claude desktop app, pick these commands from the `/` menu, where they are listed as `/connect` and `/sign-out`. A browser window opens once per installation to sign in.

With several installations saved, tell Claude which one to work on, such as "use staging"; the choice lasts for the conversation.

| Tool | What it does |
|---|---|
| `list_instances` | Saved installations, sign-in and tool state |
| `add_instance` | Save a URL and sign in |
| `remove_instance` | Forget an installation and revoke its sign-in |
| `sign_in` | Sign in again |
| `sign_out` | Sign out of one or every installation and revoke the sign-in there; the URLs stay saved |

All other tools come from your installations and appear after sign-in. Each takes an `instance` argument naming the installation to run on; Claude passes the one you chose in the conversation, and asks which when several are saved and you have not chosen one. Every result ends with the installation it came from, such as `From Agentic QA "staging" (mcp-staging.example.com)`.

**Working over SSH or in a container:** the browser cannot reach the sign-in listener on the remote machine, so the page it ends on after signing in does not load. Copy that page's address (it starts with `http://127.0.0.1:53682/callback`) and paste it to Claude; it finishes the sign-in. Alternatively forward the port before signing in: `ssh -L 53682:127.0.0.1:53682 <host>`.

## What runs on your computer

- Claude starts `dist/launch.cjs` with Node.js. It checks the Node.js version and loads `dist/server.cjs`, the plugin's MCP server, built from the TypeScript sources in the repository with esbuild and not minified. `dist/logo-128.png` is the logo on the sign-in page.
- The server connects only to the installations you add: the MCP URL you give it and the sign-in service that URL names in its OAuth metadata. It sends no telemetry and contacts no other host.
- Signing in opens your default browser (`open` on macOS, `xdg-open` on Linux, `rundll32 url.dll` on Windows) and listens on `127.0.0.1:53682`, or a free port if that one is taken, until the browser returns or 10 minutes pass.
- Sign-in tokens are saved in the folder below and sent only to the installation that issued them.

## Change the Server URL set at install

- Claude Code: `/plugin configure agentic-qa@agentic-qa`, or `echo '{"mcp_url":"https://…/mcp"}' | claude plugin configure agentic-qa@agentic-qa --values-stdin`. Restart Claude Code.
- Claude desktop app plugin: open Agentic QA on the **Plugins** page and change it on the **Settings** tab.
- Only if you installed `agentic-qa.mcpb` as a Desktop extension: open it in **Plugins** (**Settings > Extensions** in older versions).

The configured URL is added once. Removing it with `remove_instance` keeps it removed until the setting changes; changing the setting replaces the instance it added.

## Update

- Claude Code: `/plugin marketplace update agentic-qa`, then `/plugin update agentic-qa@agentic-qa`, then restart. Third-party marketplaces do not update automatically unless you turn that on in `/plugin`.
- Claude desktop app plugin: in **Plugins**, open the **⋯** menu next to Agentic QA and choose **Check for updates**, or click **Update** on the plugin's page. If you uploaded `agentic-qa.zip`, upload the newer one.
- Only if you installed `agentic-qa.mcpb`: open the newer `agentic-qa.mcpb`.

## Uninstall

Uninstalling cannot reach your installations, so sign out first: ask Claude to sign out of Agentic QA, or run `/agentic-qa:sign-out` (`/sign-out` in the Claude desktop app). Each installation then revokes your sign-in.

- Claude Code: `/plugin uninstall agentic-qa@agentic-qa` (and `/plugin marketplace remove agentic-qa`).
- Claude desktop app plugin: in **Plugins**, open the **⋯** menu next to Agentic QA and choose **Remove**.
- Only if you installed `agentic-qa.mcpb` as a Desktop extension: remove it from its **⋯** menu in **Plugins** (**Settings > Extensions** in older versions). The plugin itself is never listed under Extensions.
- Only if you added a custom connector for chats: remove it in **Settings > Connectors**. Signing out of the plugin does not sign the connector out.

Then delete the `~/.agentic-qa` folder; uninstalling leaves it in place.

If you uninstall without signing out, each sign-in still expires at its installation after 30 days without use.

## Where things are stored

Everything is saved in `~/.agentic-qa/` in your home folder (`%USERPROFILE%\.agentic-qa\` on Windows): `instances.json` (names and URLs) and `credentials.json` (sign-in tokens, readable only by you on macOS and Linux; on Windows your user profile's permissions apply). Claude Code, Cowork sessions and the extension share it, so an installation added in one is there in every new session. `list_instances` shows the folder.

An access token lasts one hour and is renewed automatically; each renewal replaces the saved refresh token, and the installation revokes the old one. A sign-in that is not used for 30 days is revoked by the installation, and Claude asks you to sign in again.

## License

Proprietary, see [LICENSE](LICENSE).
