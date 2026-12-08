# Agentic QA for Claude

The `agentic-qa` plugin marketplace, and the source of the Agentic QA plugin for Claude Code and the Agentic QA extension for Claude Desktop. The plugin connects Claude to any Agentic QA installation by its Server URL. How to install and use it: [plugins/agentic-qa/README.md](plugins/agentic-qa/README.md).

```
/plugin marketplace add test-IO/agentic-qa-claude-plugin
/plugin install agentic-qa@agentic-qa
```

## Layout

| Path | What it is |
|---|---|
| `plugins/agentic-qa/` | The plugin Claude installs: manifest, MCP server entry, commands, skill, and the built server in `dist/`. Nothing else in the repository is shipped to Claude Code. |
| `.claude-plugin/marketplace.json` | The marketplace that lists the plugin |
| `manifest.json` | The Claude Desktop extension (`.mcpb`); it runs the same `plugins/agentic-qa/dist/` |
| `agentic-qa.zip` (release asset) | `plugins/agentic-qa/` as committed, for Claude's Upload plugin |
| `src/`, `tests/`, `build.mjs`, `scripts/` | Sources, tests, build and release scripts |

## Develop

```
npm install
npm run build          # bundles src/ into plugins/agentic-qa/dist/, which is committed so the plugin installs without a build step
npm run check:dist     # fails if plugins/agentic-qa/dist/ is out of date with src/
npm run typecheck
npm test
npm run set-version -- 0.3.0   # bumps package.json, the lock file, plugin.json, marketplace.json and manifest.json, then rebuilds
npm run check:version  # fails if shipped files changed since the last v* tag without a version bump
npm run pack:mcpb
npm run pack:plugin    # zips plugins/agentic-qa/ as committed at HEAD into agentic-qa.zip
claude plugin validate plugins/agentic-qa
```

Releases: raise the version with `npm run set-version` and push to `main`. Once the tests pass, CI tags `v<version>`, builds `agentic-qa.mcpb` and `agentic-qa.zip` and attaches both to a GitHub release; a version that already has a tag is skipped. Users installed from the marketplace only receive a change when the version changes.

Local testing against a development stack: plain `http://` is accepted for `localhost` and `127.0.0.1`, so `localhost:3004` works as a URL. State lives in `~/.agentic-qa` in every app; `AGENTIC_QA_HOME` sets another folder when you run `plugins/agentic-qa/dist/launch.cjs` yourself. The plugin passes its data folder as `AGENTIC_QA_LEGACY_HOME`, from which installations saved by versions before 0.2.9 are moved once.

Sign-in uses the plugin's client id `agentic-qa-plugin`, which every installation registers in advance, PKCE and a loopback redirect on `http://127.0.0.1:53682/callback` (any free port if that one is taken; the installation accepts any port on 127.0.0.1).

## License

Proprietary, see [LICENSE](LICENSE).
