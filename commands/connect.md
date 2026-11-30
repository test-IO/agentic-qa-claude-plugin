---
description: Connect to an Agentic QA installation, or switch to a saved one
argument-hint: [server-url | saved-name] [name]
---

Arguments: $ARGUMENTS

If the agentic-qa tools (`list_instances`, `add_instance`) are not available at all, the plugin's server did not start: run `node --version`; if Node.js is missing or older than 20, tell the user to install it from https://nodejs.org and restart Claude Code. Otherwise ask them to open `/mcp` and read the agentic-qa error. Then stop.

1. If the first argument contains ".", ":" or "/", call `add_instance` with it exactly as given (the server adds https:// and /mcp when missing), and the second argument as the name if there is one.
2. If the first argument is a single word, call `use_instance` with it. If it answers "No instance named", show the saved names it lists and ask which one.
3. With no arguments, call `list_instances`:
   - Nothing saved: show the steps it returns and ask the user to paste the Server URL.
   - Active instance signed in with tools loaded: say which one is connected, name the other saved ones, and say a Server URL can be pasted to add another. Do not ask a question.
   - Active instance not signed in: say a browser window will open and call `sign_in`.
4. When the user sends a URL, call `add_instance` with it.

`add_instance`, `use_instance` and `sign_in` open a browser window for sign-in; say so in the same message as the call. Follow what each result says.
