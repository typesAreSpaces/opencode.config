# OpenCode on Callisto

This branch configures OpenCode sessions started on Callisto, including over SSH.
OpenCode reads the checked-in `opencode.json` directly.

| Edit | To change |
| --- | --- |
| `config/defaults.json` | Default model and global settings |
| `config/providers.json` | Provider endpoints, models and variants |
| `config/agents.json` | Agent prompts, model assignments and permissions |
| `config/commands.json` | Slash commands and their templates |
| `config/permissions.json` | Global permission rules |

After editing a JSON fragment, run `make` in this directory and commit the
regenerated `opencode.json` alongside the source changes. The build uses Node.js
and requires no npm packages. Each top-level setting belongs to one fragment.
Shared prompt text lives in `prompts/`.
