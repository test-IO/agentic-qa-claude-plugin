---
description: Connect to an Agentic QA installation, or choose a saved one for this conversation
argument-hint: [server-url | saved-name] [name]
---

Arguments: $ARGUMENTS

If the agentic-qa tools (`list_instances`, `add_instance`) are not available at all, the plugin's server did not start. In Claude Code: run `node --version`; if Node.js is missing or older than 20, tell the user to install it from https://nodejs.org and restart Claude Code; otherwise ask them to open `/mcp` and read the error of `plugin:agentic-qa:agentic-qa-proxy`. In the Claude desktop app: Node.js 20 or newer must be installed (https://nodejs.org); then quit and reopen the app and start a new chat. Plugins in the sidebar (or Settings > Plugins) should list "agentic-qa plugin: agentic-qa-proxy" as a local MCP server, and the app's logs (~/Library/Logs/Claude on macOS, %APPDATA%\Claude\logs on Windows) say why it did not start. Then stop.

1. If the first argument contains ".", ":" or "/", call `add_instance` with it exactly as given (the server adds https:// and /mcp when missing), and the second argument as the name if there is one. From then on, work on that installation in this conversation.
2. If the first argument is a single word, it names a saved installation: call `list_instances`. If that name is listed, say that this conversation now works on it and, if it is not signed in, call `sign_in` with it. If it is not listed, show the saved names and ask which one.
3. With no arguments, call `list_instances`:
   - Nothing saved: show the steps it returns and ask the user to paste the Server URL.
   - One saved and signed in with tools loaded: say it is connected and that a Server URL can be pasted to add another. End the reply there.
   - Several saved: name them and ask which one to work on in this conversation, unless the user already chose one. End the reply there.
   - The installation to use is not signed in: say a browser window will open and call `sign_in` with its name.
4. When the user sends a URL, call `add_instance` with it.

`add_instance` and `sign_in` open a browser window for sign-in; say so in the same message as the call. Follow what each result says.
