import { tool } from "@opencode-ai/plugin"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { existsSync, statSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const run = promisify(execFile)

// Wrapper script around Qwen3-TTS (venv + model under /opt/workspace/josewashere).
const SCRIPT = path.join(homedir(), ".local/bin/tts-file")
const SPEAKERS = ["aiden", "dylan", "eric", "ono_anna", "ryan", "serena", "sohee", "uncle_fu", "vivian"] as const

function resolve(p: string, dir: string) {
  p = p.trim()
  if (p === "~" || p.startsWith("~/")) p = path.join(homedir(), p.slice(1))
  return path.isAbsolute(p) ? p : path.resolve(dir, p)
}

export default tool({
  description:
    "Read a plain-text file (.txt, .md, ...) aloud with the local Qwen3-TTS model and save a .wav audio file " +
    "next to it (notes.txt -> notes.wav). Pass the file path directly; do NOT search the filesystem for it. " +
    "Takes roughly 0.8 s per second of audio on the GPU; loaded Ollama models are unloaded first if the GPU is full. " +
    "Call it once per file; it handles long files itself.",
  args: {
    path: tool.schema.string().describe("Path to the text file, e.g. ~/notes/talk.txt"),
    output: tool.schema.string().optional().describe("Output .wav path. Default: same folder and name as the input, .wav extension"),
    speaker: tool.schema.enum(SPEAKERS).optional().describe("Preset voice. Default ryan. English-native: ryan, aiden; others are best in their own language"),
    language: tool.schema.string().optional().describe("auto (default), english, spanish, chinese, french, german, italian, japanese, korean, portuguese, russian"),
    instruct: tool.schema.string().optional().describe('Speaking-style instruction, e.g. "slow and calm, like a lecture"'),
    overwrite: tool.schema.boolean().optional().describe("Overwrite the output file if it already exists. Default false"),
  },
  async execute(args, context) {
    const src = resolve(args.path, context.directory)
    if (!existsSync(src) || !statSync(src).isFile()) return `Error: file not found: ${src}`
    if (!existsSync(SCRIPT)) return `Error: TTS script missing: ${SCRIPT}`

    const out = args.output ? resolve(args.output, context.directory) : src.replace(/\.[^./]*$/, "") + ".wav"
    if (existsSync(out) && !args.overwrite) {
      return `Error: ${out} already exists. Ask the user, then call again with overwrite: true or a different output path.`
    }

    // Respect the user's edit permission (asks before creating the audio file when edit is "ask").
    const rel = path.relative(context.directory, out) || out
    await context.ask({ permission: "edit", patterns: [rel], always: ["*"], metadata: { filepath: out } })

    const cmd = [src, "-o", out, "--force"]
    if (args.speaker) cmd.push("--speaker", args.speaker)
    if (args.language) cmd.push("--language", args.language)
    if (args.instruct) cmd.push("--instruct", args.instruct)

    context.metadata({ title: `tts: ${path.basename(src)} -> ${path.basename(out)}` })
    try {
      const { stdout } = await run(SCRIPT, cmd, { maxBuffer: 16 * 1024 * 1024, signal: context.abort })
      return stdout.trim() || `Done: ${out}`
    } catch (e: any) {
      const err = String(e?.stderr || e?.message || e).trim().split("\n").slice(-15).join("\n")
      return `Error generating audio for ${src}:\n${err}`
    }
  },
})
