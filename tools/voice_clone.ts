import { tool } from "@opencode-ai/plugin"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { existsSync, statSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const run = promisify(execFile)

// Wrapper script: F5-TTS / Qwen3-TTS Base voice cloning (venvs + models under /opt/workspace/josewashere/ollama).
const SCRIPT = path.join(homedir(), ".local/bin/asmr-clone")

function resolve(p: string, dir: string) {
  p = p.trim().replace(/^["']|["']$/g, "")
  if (p === "~" || p.startsWith("~/")) p = path.join(homedir(), p.slice(1))
  return path.isAbsolute(p) ? p : path.resolve(dir, p)
}

export default tool({
  description:
    "Clone the voice and ASMR style (whisper, pacing, softness) of a speaker from a sample .wav recording, " +
    "and use it to read a text file aloud, saving a .wav (story.txt -> story_asmr.wav next to the text). " +
    "Pass both paths directly; do NOT search the filesystem for them. The sample is transcribed automatically. " +
    "Takes roughly 0.4-1 s per second of audio on the GPU; loaded Ollama models are unloaded first if the GPU is full. " +
    "Call it once; it handles long texts itself.",
  args: {
    sample: tool.schema.string().describe("Path to the sample ASMR recording of the speaker (.wav)"),
    text: tool.schema.string().describe("Path to the text file to read (.txt)"),
    output: tool.schema.string().optional().describe("Output .wav path. Default: <text name>_asmr.wav next to the text file"),
    engine: tool.schema.enum(["f5", "qwen"]).optional().describe("TTS model. f5 (default) copies the sample's pacing and whisper most closely; qwen is an alternative to compare"),
    refText: tool.schema.string().optional().describe("Exact words spoken in the sample, only if the user provides them (default: transcribed automatically)"),
    language: tool.schema.string().optional().describe("Language of the text, qwen engine only. Omit unless the user names one (auto-detected by default)"),
    speed: tool.schema.number().optional().describe("Speaking speed, f5 engine only. Default 0.9 (slightly slow); lower is slower, e.g. 0.8"),
    pause: tool.schema.number().optional().describe("Seconds of silence between sentences. Default 1.0"),
    paraPause: tool.schema.number().optional().describe("Seconds of silence between paragraphs. Default 2.2"),
    overwrite: tool.schema.boolean().optional().describe("Overwrite the output file if it already exists. Default false"),
  },
  async execute(args, context) {
    const sample = resolve(args.sample, context.directory)
    const src = resolve(args.text, context.directory)
    for (const [p, what] of [[sample, "sample audio"], [src, "text file"]] as const) {
      if (!existsSync(p) || !statSync(p).isFile()) return `Error: ${what} not found: ${p}`
    }
    if (!/\.wav$/i.test(sample)) return `Error: the sample must be a .wav file: ${sample}`
    if (!existsSync(SCRIPT)) return `Error: ASMR script missing: ${SCRIPT}`

    const out = args.output ? resolve(args.output, context.directory) : src.replace(/\.[^./]*$/, "") + "_asmr.wav"
    if (existsSync(out) && !args.overwrite) {
      return `Error: ${out} already exists. Ask the user, then call again with overwrite: true or a different output path.`
    }

    // Respect the user's edit permission (asks before creating the audio file when edit is "ask").
    const rel = path.relative(context.directory, out) || out
    await context.ask({ permission: "edit", patterns: [rel], always: ["*"], metadata: { filepath: out } })

    const cmd = [sample, src, "-o", out, "--force"]
    if (args.engine) cmd.push("--engine", args.engine)
    if (args.refText) cmd.push("--ref-text", args.refText)
    if (args.language) cmd.push("--language", args.language)
    if (args.speed !== undefined) cmd.push("--speed", String(args.speed))
    if (args.pause !== undefined) cmd.push("--pause", String(args.pause))
    if (args.paraPause !== undefined) cmd.push("--para-pause", String(args.paraPause))

    context.metadata({ title: `asmr: ${path.basename(sample)} + ${path.basename(src)} -> ${path.basename(out)}` })
    try {
      const { stdout } = await run(SCRIPT, cmd, { maxBuffer: 16 * 1024 * 1024, signal: context.abort })
      return stdout.trim() || `Done: ${out}`
    } catch (e: any) {
      const err = String(e?.stderr || e?.message || e).trim().split("\n").slice(-15).join("\n")
      return `Error generating ASMR audio for ${src}:\n${err}`
    }
  },
})
