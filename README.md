# OpenCode configuration

This directory is the global OpenCode config. Every `opencode` session reads it,
wherever it starts. This guide covers which settings live where, and how to run
OpenCode with different models and settings without editing `opencode.json`.

Branches include `macos` (this machine), `callisto` and `main`. The macOS config defines all four Callisto providers.

## What is in here

| Path                  | What it holds                                                                 |
|-----------------------|-------------------------------------------------------------------------------|
| `opencode.json`       | Generated global configuration read by OpenCode |
| `config/engines.json` | Engine models, per-agent exceptions, and defaults for plain OpenCode |
| Other `config/*.json` files | Shared agent definitions, providers, commands, permissions and global settings |
| `cli.json`            | Terminal UI settings (the theme)                                              |
| `AGENTS.md`           | Global rules sent to every agent (for example, use `read_pdf` for PDFs)       |
| `agents/*.md`         | Agents defined in Markdown with front matter (`bugfix`)                       |
| `prompts/*.md`        | System prompts that agents in `opencode.json` load with `{file:...}`          |
| `tools/*.ts`          | Custom tools: `read_pdf`, `fix_grammar`, `transcribe`, `tts_file`, `voice_clone` |
| `plugins/local-tools` | Plugin that registers the tools above                                         |
| `service.json`        | Credentials for the background service. Keep it private.                      |

Run `make` from this directory after a fresh checkout and after editing a JSON file in `config/`. It installs the locked dependencies for the local tools plugin and builds the configuration. The builder resolves the default engine and writes its agent models into the global configuration. Commit the generated `opencode.json` alongside the source changes so a fresh checkout is ready to use. OpenCode loads Markdown files in `agents/` and prompt references directly.

## Where the models run

The models run on callisto. OpenCode on the Mac reaches them through one SSH
connection, managed by the `llm` command in `~/.config/zsh/scripts/util.sh`.

| Engine    | Launch profile        | Model in OpenCode                 | Port on the Mac | Good for                    |
|-----------|-------------------|-----------------------------------|-----------------|-----------------------------|
| Ollama    | `ollama`          | `ollama/gpt-oss-32k:latest`       | 11435           | Default model, reliable tools |
|           |                   | `ollama/qwen3.8-64k:latest`       |                 | Reasoning, reviews, long documents |
|           |                   | `ollama/qwen3.8-32k:latest`       |                 | Research, hard coding       |
|           |                   | `ollama/mimo-v2.6-64k:latest`     |                 | Small model, quick Q&A      |
| llama.cpp | `qwen4`           | `llamacpp/qwen4-35b-a3b`          | 8080            | Agentic coding              |
| llama.cpp | `inkling`         | `llamacpp-inkling/inkling-2-mini` | 8081            | Code review, second opinion |
| Basalt    | `basalt`          | `basalt/qwen4-basalt`             | 8082            | Qwen4 on the Basalt engine  |

The Mac forwards port **11435** to Callisto’s Ollama on **11434**. Plain `opencode` and `fix_grammar` use this forward by default. The grammar tool honors `OLLAMA_HOST` when set.

The GPU holds **one engine at a time**. `llm up` and `llm use` stop the other
engines on callisto first, and wait for the GPU memory to be freed.

## 1. The `llm` command

```sh
llm use basalt             # log in, start Basalt, forward 8082, run opencode
llm use qwen4 run "Fix the failing test in tests/test_io.py"
llm use ollama             # opencode.json models, served by callisto's Ollama
llm status                 # connection, tunnels, GPU
llm down                   # stop every engine, close the connection
```

| Command                      | What it does                                                         |
|------------------------------|----------------------------------------------------------------------|
| `llm up <profile>`            | Connects if needed, stops the other engines, starts this one, forwards its port, waits until it answers (up to 3 minutes) |
| `llm use <profile> [args...]` | `llm up`, then runs opencode with that engine's model for this session |
| `llm status`                 | Whether you are connected, each tunnel's state (`ready`, `tunnel open, server not answering`, `no tunnel`), and on callisto: tmux sessions, loaded Ollama models, listening ports, GPU memory |
| `llm down`                   | Stops every engine on callisto and closes the connection, which removes all the tunnels |

**You log in once.** The first `llm up` or `llm use` opens the connection and asks
for your passwords (moons, then callisto). After that, switching engines only adds
a port forward to the open connection, so there is no new login until
`llm down`, or until the connection drops (for example, when the Mac sleeps).

**Switching engines** is one command. `llm use basalt` while qwen4 is running
stops llama.cpp, waits for the GPU memory, then starts Basalt.

### Using the same agents on different engines

`llm use` selects the session’s default model, small model and agent models
from `config/engines.json`. Agent names, prompts, permissions and slash
commands stay consistent. For example, start `llm use basalt` and run
`/reviewdeep paper.pdf`, or use the same command in `llm use qwen4`.

The research and reason agents can call `z3_solve` for SMT-LIB constraints and `wolfram_eval` for symbolic algebra on the Mac with any configured engine. Wolfram evaluations ask for approval and require a licensed local kernel.

Each launch profile needs only a `model`. Set `small_model` or `agent_model` when
their defaults differ, and use `overrides` for individual agents. Ollama
uses these fields to keep its specialized model choices. A named agent
variant such as `deep` is applied when the selected model defines it.
Inkling has no named variants and uses its model defaults.

Plain `opencode` uses the launch profile named by `default`. The
`plain_overrides` entry keeps the dedicated Inkling reviewer available
with plain OpenCode. An explicit `llm use` binds that reviewer to the
selected engine along with the other agents.

`/fixgrammar` sends its editing requests to the session engine through
Ollama’s native chat API or the llama.cpp/Basalt OpenAI-compatible API.
`/transcribe` continues to use local Whisper.

Server logs on callisto: `~/.llama-server.log` and `~/.basalt-server.log`. To
watch a server start, use `ssh callisto tmux attach -t llama` (or `-t basalt`).

### The older names

These still work, and now call `llm`:

| Old                          | Now                     |
|------------------------------|-------------------------|
| `ollama_tunnel`              | `llm up ollama`         |
| `llama_tunnel [model]`       | `llm up [model]` (default qwen4) |
| `opencode-llama [model] ...` | `llm use [model] ...` (default qwen4) |
| `ollama_tunnel_stop`, `llama_tunnel_stop` | `llm down` |

`llama_tunnel` now also starts the server, and the stop commands stop every
engine, since only one runs at a time anyway.

## 3. Changing settings for one session

OpenCode merges config from several places, with later ones winning:

1. `~/.config/opencode/opencode.json` (this directory)
2. The file named in `OPENCODE_CONFIG`
3. `opencode.json` in the project (git root, or the current directory)
4. JSON in `OPENCODE_CONFIG_CONTENT`

Objects are merged key by key. Set only the keys you want to change.

**Two rules:**

- **Use `--standalone`.** By default, opencode connects to a shared background
  service that read its config when it started, and it ignores the variables
  above. `--standalone` gives the session its own private server that reads
  them. `llm use` adds it for you.
- **Restart after you rebuild the configuration.** Without `--standalone`, run
  `opencode reload`, or `opencode service` to manage the background service.

Examples:

```sh
# Another default model for one session
OPENCODE_CONFIG_CONTENT='{"model":"ollama/qwen3.8-64k:latest"}' opencode --standalone

# A saved profile: put only the keys that change in a file
mkdir -p ~/.config/opencode/profiles
cat > ~/.config/opencode/profiles/review.json <<'EOF'
{ "model": "ollama/qwen3.8-64k:latest", "default_agent": "codereview" }
EOF
OPENCODE_CONFIG=~/.config/opencode/profiles/review.json opencode --standalone

# Settings for one repository: commit an opencode.json at its root
echo '{ "model": "llamacpp/qwen4-35b-a3b" }' > ~/src/project/opencode.json
```

If OpenCode does not pick up a setting, `opencode debug config` lists the config
sources it read, and `opencode debug agents` lists the agents it loaded.

## 4. Agents and commands

Agents share prompts, variants and permissions across engines. The table shows
the model choices for plain OpenCode.

| Agent               | Plain OpenCode model                      | Use                                   |
|---------------------|----------------------------|---------------------------------------|
| `research`          | qwen3.8-32k, `think`       | Discussion, notes and PDFs            |
| `reason`            | qwen3.8-64k, `deep`        | Maths, proofs, algorithms             |
| `reviewfast` / `reviewdeep` | qwen3.8-64k        | Peer review of a paper                |
| `codereview`        | qwen3.8-64k, `think`       | Read-only review of diffs or files    |
| `codereviewfast`    | gpt-oss-32k                | Fast read-only code review            |
| `codereviewinkling` | inkling-2-mini (llama.cpp) | Second-opinion code review            |
| `bugfix`            | qwen3.8-64k, `think`       | Fix bugs from command output          |
| `grammar`, `transcribe` | gpt-oss-32k            | Back `/fixgrammar` and `/transcribe`  |

Slash commands (in `config/commands.json` under `command`) run an agent with a
template: `/reviewfast`, `/reviewdeep`, `/codediff`, `/codereviewdeep`,
`/codereviewfast`, `/codereviewinkling`, `/fixgrammar`, `/transcribe`.

### Adding an agent

Add an entry under `agent` in `config/agents.json`. Put its reusable prompt
in `prompts/` and reference it with `"prompt": "{file:./prompts/name.md}"`.
Set `variant` if the role needs a particular thinking level. The engine
mapping supplies the model automatically.

For a Markdown agent, keep the prompt and front matter in `agents/<name>.md`
and register the same name in `config/agents.json` with an empty object
or a variant, as in `bugfix`. Run `make` after either change.

### Variants (thinking level)

Models with `variants` let you choose how much they think. The names are `fast`,
`low`, `think` and `deep`, and each model defines its own subset. Choose one with
an agent's `"variant"`, with `-m provider/model#variant`, or in the TUI.

## 5. Adding a model or provider

Add the model under `provider.<name>.models` in `config/providers.json`. For an
OpenAI-compatible server, copy an existing provider block, then change
`baseURL`, the model ID (the server's `--alias`) and `limit.context`. Keep
`limit.context` the same as the server's context size (`LLAMA_CTX` / `BASALT_CTX`
in the start scripts, 65536 by default). If the tunnel goes through a new port,
add the engine to `_llm_engine` in `util.sh` (and to the `start` case of the
callisto script inside `_llm_remote`).

## 6. Permissions

The global `permission` block asks before edits, shell commands and web access.
It denies `sudo`, `rm -rf`, `ssh`, `scp` and `git push`, and it blocks the `read`
tool on PDFs (use `read_pdf` instead). Agents can tighten these rules for
themselves. To approve everything not explicitly denied for one run, pass
`--auto`.

## Troubleshooting

| Symptom                                       | Fix                                                                 |
|-----------------------------------------------|---------------------------------------------------------------------|
| Not sure what is running                      | `llm status`                                                        |
| `did not become ready` or `exited while starting` | Read the server log on callisto; `ssh callisto tmux attach -t basalt` (or `-t llama`) |
| `tunnel open, server not answering`           | The engine was stopped, or another engine replaced it; `llm up <profile>` |
| The connection dropped (Mac slept)            | Run `llm up <profile>` or `llm use <profile>` again; it reconnects    |
| Ollama connection refused on Mac port 11435 | Run `llm use ollama` to start Callisto’s Ollama and open its tunnel |
| A model or setting is missing in the session  | Run with `--standalone`, or run `opencode reload`                   |
| `port ... is already in use` on callisto      | Someone else's server holds the port; `llm status` shows the listening ports |
