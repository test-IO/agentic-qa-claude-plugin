---
description: Work on a saved Agentic QA installation for the rest of this conversation
argument-hint: <saved-name>
---

Arguments: $ARGUMENTS

Call `list_instances`.

- A name was given and it is listed: from now on in this conversation, pass it as `instance` to every Agentic QA tool, until the user chooses another. Say so in one line. If it is listed as not signed in, say a browser window will open and call `sign_in` with the name.
- A name was given but it is not listed: show the saved names and ask which one.
- No name: if exactly one installation is saved, use it and pass it as `instance`; otherwise show the saved names and ask which one.

The choice lasts for this conversation only; other conversations choose their own. If `sign_in` returns a sign-in link, show it, and when the user says they are done, call `list_instances` to confirm.
