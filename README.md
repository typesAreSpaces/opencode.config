# OpenCode configuration

This directory is the global OpenCode config. Every `opencode` session reads it,
wherever it starts. This guide covers which settings live where, and how to run
OpenCode with different models and settings without editing `opencode.json`.

Branches include `macos` (this machine), `callisto` and `main`. The macOS config defines all four Callisto providers.

## What is in here

| Path                  | What it holds                                                                 |
|-----------------------|-------------------------------------------------------------------------------|
| `opencode.json`       | Providers and models, the default model, agents, slash commands, permissions |
| `cli.json`            | Terminal UI settings (the theme)                                              |
| `AGENTS.md`           | Global rules sent to every agent (for example, use `read_pdf` for PDFs)       |
| `agents/*.md`         | Agents defined in Markdown with front matter (`bugfix`)                       |
| `prompts/*.md`        | System prompts that agents in `opencode.json` load with `{file:...}`          |
| `tools/*.ts`          | Custom tools: `read_pdf`, `fix_grammar`, `transcribe`, `tts_file`, `voice_clone` |
| `plugins/local-tools` | Plugin that registers the tools above                                         |
| `service.json`        | Credentials for the background service. Keep it private.                      |

## Where the models run

The models run on callisto. OpenCode on the Mac reaches them through one SSH
connection, managed by the `llm` command in `~/.config/zsh/scripts/util.sh`.

| Engine    | `llm` name        | Model in OpenCode                 | Port on the Mac | Good for                    |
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
| `llm up <engine>`            | Connects if needed, stops the other engines, starts this one, forwards its port, waits until it answers (up to 3 minutes) |
| `llm use <engine> [args...]` | `llm up`, then runs opencode with that engine's model for this session |
| `llm status`                 | Whether you are connected, each tunnel's state (`ready`, `tunnel open, server not answering`, `no tunnel`), and on callisto: tmux sessions, loaded Ollama models, listening ports, GPU memory |
| `llm down`                   | Stops every engine on callisto and closes the connection, which removes all the tunnels |

**You log in once.** The first `llm up` or `llm use` opens the connection and asks
for your passwords (moons, then callisto). After that, switching engines only adds
a port forward to the open connection, so there is no new login until
`llm down`, or until the connection drops (for example, when the Mac sleeps).

**Switching engines** is one command. `llm use basalt` while qwen4 is running
stops llama.cpp, waits for the GPU memory, then starts Basalt.

**What `llm use` changes in opencode** (for that session only; `opencode.json` is
not edited):

- `qwen4`, `inkling`, `basalt`: sets `model` and `small_model` to the engine's
  model.
- `ollama`: points the `ollama` provider at port 11435. Models and agents stay as
  configured.

The other arguments go to opencode:

```sh
llm use inkling run "Review src/main.c"
llm use basalt models         # lists basalt/qwen4-basalt
llm use qwen4 ~/src/project   # start in a directory
```

Agents keep the model set in `opencode.json`. For example, `research` still asks
for `ollama/...`. Under `llm use qwen4` that model isn't available, because
switching engines stops Callisto's Ollama. Use the
default agent (Build/Plan) with the llama.cpp and Basalt engines, or use
`llm use ollama` for the Ollama agents.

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
- **Restart after you edit `opencode.json`.** Without `--standalone`, run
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

Agents set a model, variant, prompt and permissions. Primary agents defined
here:

| Agent               | Model                      | Use                                   |
|---------------------|----------------------------|---------------------------------------|
| `research`          | qwen3.8-32k, `think`       | Discussion, notes and PDFs            |
| `reason`            | qwen3.8-64k, `deep`        | Maths, proofs, algorithms             |
| `reviewfast` / `reviewdeep` | qwen3.8-64k        | Peer review of a paper                |
| `codereview`        | qwen3.8-64k, `think`       | Read-only review of diffs or files    |
| `codereviewfast`    | gpt-oss-32k                | Fast read-only code review            |
| `codereviewinkling` | inkling-2-mini (llama.cpp) | Second-opinion code review            |
| `bugfix`            | qwen3.8-64k, `think`       | Fix bugs from command output          |
| `grammar`, `transcribe` | gpt-oss-32k            | Back `/fixgrammar` and `/transcribe`  |

Slash commands (in `opencode.json` under `command`) run an agent with a
template: `/reviewfast`, `/reviewdeep`, `/codediff`, `/codereviewdeep`,
`/codereviewfast`, `/codereviewinkling`, `/fixgrammar`, `/transcribe`.

`codereviewinkling` needs the llama.cpp Inkling server: start it with
`llm up inkling`. The Ollama agents need `llm use ollama`.

### Adding an agent

Add one in either form. To make a Markdown agent, add a file to `agents/`. The
file name is the agent's name:

```markdown
---
description: Explain unfamiliar code without editing it.
mode: primary
model: ollama/gpt-oss-32k:latest
---
Explain what the code does, step by step. Never edit files.
```

To add a JSON agent, add it under `agent` in `opencode.json`, and keep long
prompts in `prompts/` with `"prompt": "{file:./prompts/name.md}"`.

### Variants (thinking level)

Models with `variants` let you choose how much they think. The names are `fast`,
`low`, `think` and `deep`, and each model defines its own subset. Choose one with
an agent's `"variant"`, with `-m provider/model#variant`, or in the TUI.

## 5. Adding a model or provider

Add the model under `provider.<name>.models` in `opencode.json`. For an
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
| `tunnel open, server not answering`           | The engine was stopped, or another engine replaced it; `llm up <engine>` |
| The connection dropped (Mac slept)            | Run `llm up <engine>` or `llm use <engine>` again; it reconnects    |
| Ollama connection refused on Mac port 11435 | Run `llm use ollama` to start Callisto’s Ollama and open its tunnel |
| A model or setting is missing in the session  | Run with `--standalone`, or run `opencode reload`                   |
| `port ... is already in use` on callisto      | Someone else's server holds the port; `llm status` shows the listening ports |
