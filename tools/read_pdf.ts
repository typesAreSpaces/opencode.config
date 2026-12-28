import { tool } from "@opencode-ai/plugin"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const run = promisify(execFile)

// Rough guard so one PDF can't blow past the model's context window.
const MAX_CHARS = 60_000 // ~15k tokens (fits 64k ctx alongside reasoning + output)

export default tool({
  description:
    "Extract the text of a PDF file (papers, reports, etc.) using pdftotext. " +
    "Pass the file path directly; do NOT search the filesystem for it. " +
    "Supports ~ and paths relative to the current project. " +
    "Use firstPage/lastPage to read long PDFs in chunks.",
  args: {
    path: tool.schema.string().describe("Path to the PDF, e.g. /home/me/Documents/paper.pdf or ~/Documents/paper.pdf"),
    firstPage: tool.schema.number().int().positive().optional().describe("First page to extract (1-based)"),
    lastPage: tool.schema.number().int().positive().optional().describe("Last page to extract (inclusive)"),
    layout: tool.schema.boolean().optional().describe("Preserve column layout (useful for tables; uses more tokens). Default false."),
  },
  async execute(args, context) {
    let p = args.path.trim()
    if (p === "~" || p.startsWith("~/")) p = path.join(homedir(), p.slice(1))
    if (!path.isAbsolute(p)) p = path.resolve(context.directory, p)

    if (!existsSync(p)) return `Error: file not found: ${p}`

    let pages = "unknown"
    try {
      const { stdout } = await run("pdfinfo", [p])
      pages = stdout.match(/^Pages:\s+(\d+)/m)?.[1] ?? pages
    } catch {}

    const cmd = ["-enc", "UTF-8"]
    if (args.layout) cmd.push("-layout")
    if (args.firstPage) cmd.push("-f", String(args.firstPage))
    if (args.lastPage) cmd.push("-l", String(args.lastPage))
    cmd.push(p, "-")

    let text: string
    try {
      const { stdout } = await run("pdftotext", cmd, { maxBuffer: 64 * 1024 * 1024, signal: context.abort })
      text = stdout
    } catch (e: any) {
      return `Error running pdftotext on ${p}: ${e?.stderr || e?.message || e}`
    }

    if (!text.trim()) {
      return `No extractable text in ${p} (${pages} pages). It may be a scanned/image-only PDF.`
    }

    const range = args.firstPage || args.lastPage ? ` (pages ${args.firstPage ?? 1}-${args.lastPage ?? pages})` : ""
    let header = `PDF: ${p}\nTotal pages: ${pages}${range}\n`
    if (text.length > MAX_CHARS) {
      text = text.slice(0, MAX_CHARS)
      header += `NOTE: output truncated to ${MAX_CHARS} characters. Call again with firstPage/lastPage to read the rest.\n`
    }
    return `${header}\n${text}`
  },
})
