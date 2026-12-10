---
description: Sign out of Agentic QA and revoke the sign-in at each installation
argument-hint: "[saved-name]"
---

Arguments: $ARGUMENTS

Call `sign_out`, with `name` set if the arguments name a saved instance. If it answers "No instance named", show the names it lists and ask which one.

Show the result line by line. If an installation could not be reached, say that its sign-in expires there after 30 days without use.

If the user is signing out before uninstalling, tell them the next step: in Claude Code run `/plugin uninstall agentic-qa@agentic-qa`; in the Claude desktop app open Plugins in the sidebar (or Settings > Plugins), then the ⋯ menu next to Agentic QA, and choose Remove; only if they also installed agentic-qa.mcpb as a Desktop extension, remove that the same way (Settings > Extensions in older versions); only if they also added Agentic QA as a custom connector for chats, remove it in Settings > Connectors, because this sign-out does not reach it. Then delete the `~/.agentic-qa` folder, which holds the saved installations.
