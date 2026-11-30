---
description: Switch to a saved Agentic QA installation
argument-hint: <saved-name> [default]
---

Arguments: $ARGUMENTS

A name was given: call `use_instance` with it, and pass `make_default: true` if the arguments also say "default". If it answers "No instance named", show the names it lists and ask which one.

No name: call `list_instances`. If exactly one other instance is saved, switch to it; otherwise ask which one.

`use_instance` may open a browser window to sign in; say so in the same message as the call. If the result contains a sign-in link, show it, and when the user says they are done, call `list_instances` to confirm.
