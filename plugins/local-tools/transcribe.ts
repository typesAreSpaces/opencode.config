import type { ToolContext } from "./index"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { existsSync, statSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const run = promisify(execFile)

// Wrapper script: Whisper large-v3-turbo (cached), run with the F5-TTS venv under /opt/workspace/josewashere/ollama.
const SCRIPT = path.join(homedir(), ".local/bin/transcribe")
const MAX_RETURN = 8000 // chars of transcript returned to the model; the full text is always in the .txt

function resolve(p: string, dir: string) {
  p = p.trim().replace(/^["']|["']$/g, "")
  if (p === "~" || p.startsWith("~/")) p = path.join(homedir(), p.slice(1))
  return path.isAbsolute(p) ? p : path.resolve(dir, p)
}

export default {
  name: "transcribe",
  description:
    "Transcribe the speech in an audio file (.wav, .mp3, .flac, .ogg, .aiff) to text with the local Whisper " +
    "large-v3-turbo model, saving a .txt next to it (talk.mp3 -> talk.txt) and returning the text. " +
    "Pass the file path directly; do NOT search the filesystem for it. Takes a few seconds per minute of audio " +
    "on the GPU; loaded Ollama models are unloaded first if the GPU is full. Call it once per file.",
  input: {
    type: "object",
    properties: {
      path: { type: "string", description: "Path to the audio file, e.g. ~/recordings/meeting.mp3" },
      output: { type: "string", description: "Output .txt path. Default: same folder and name as the audio, .txt extension" },
      language: { type: "string", description: "Spoken language, e.g. english, spanish. Omit unless the user names one (auto-detected by default)" },
      timestamps: { type: "boolean", description: "Put each segment on its own line with a [mm:ss] start time. Default false" },
      translate: { type: "boolean", description: "Translate the speech to English instead of transcribing it. Default false" },
      overwrite: { type: "boolean", description: "Overwrite the output file if it already exists. Default false" },
    },
    required: ["path"],
    additionalProperties: false,
  },
  async execute(args: { path: string; output?: string; language?: string; timestamps?: boolean; translate?: boolean; overwrite?: boolean }, context: ToolContext) {
    const src = resolve(args.path, context.directory)
    if (!existsSync(src) || !statSync(src).isFile()) return `Error: audio file not found: ${src}`
    if (!existsSync(SCRIPT)) return `Error: transcribe script missing: ${SCRIPT}`

    const out = args.output ? resolve(args.output, context.directory) : src.replace(/\.[^./]*$/, "") + ".txt"
    if (out === src) return `Error: the output path is the audio file itself: ${out}`
    if (existsSync(out) && !args.overwrite) {
      return `Error: ${out} already exists. Ask the user, then call again with overwrite: true or a different output path.`
    }

    // Respect the user's edit permission (asks before creating the text file when edit is "ask").
    const rel = path.relative(context.directory, out) || out
    await context.ask({ permission: "edit", patterns: [rel], always: ["*"], metadata: { filepath: out } })

    const cmd = [src, "-o", out, "--force"]
    if (args.language) cmd.push("--language", args.language)
    if (args.timestamps) cmd.push("--timestamps")
    if (args.translate) cmd.push("--translate")

    context.metadata({ title: `transcribe: ${path.basename(src)} -> ${path.basename(out)}` })
    try {
      const { stdout } = await run(SCRIPT, cmd, { maxBuffer: 64 * 1024 * 1024, signal: context.abort })
      const text = stdout.trim() || `Done: ${out}`
      return text.length > MAX_RETURN
        ? text.slice(0, MAX_RETURN) + `\n\n[... transcript truncated here; the full text is in ${out}]`
        : text
    } catch (e: any) {
      const err = String(e?.stderr || e?.message || e).trim().split("\n").slice(-15).join("\n")
      return `Error transcribing ${src}:\n${err}`
    }
  },
}
