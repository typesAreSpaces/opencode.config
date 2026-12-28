import { tool } from "@opencode-ai/plugin"
import { readFile, writeFile, rename, stat } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"

// ---- Tunables (env overrides) -------------------------------------------------
// The launcher supplies an OpenAI-compatible endpoint for llama.cpp and Basalt.
// Do NOT pass num_ctx: changing it forces Ollama to reload the model.
const HOST = (process.env.OLLAMA_HOST ?? "http://127.0.0.1:11435").replace(/\/$/, "").replace(/^(?!https?:\/\/)/, "http://")
const baseURL = process.env.FIXGRAMMAR_BASE_URL?.replace(/\/$/, "")
const endpoint = baseURL ? `${baseURL}/chat/completions` : `${HOST}/api/chat`
const MODEL = process.env.FIXGRAMMAR_MODEL ?? "gpt-oss-32k:latest"
const CONCURRENCY = Number(process.env.FIXGRAMMAR_CONCURRENCY ?? 4) // extra requests just queue if OLLAMA_NUM_PARALLEL is lower
const CHUNK_CHARS = Number(process.env.FIXGRAMMAR_CHUNK_CHARS ?? 3500) // ~900 tokens per request
const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_REPORT_LINES = 30

const SYSTEM = `You are a copy editor. Fix ONLY spelling, typos, grammar, punctuation and agreement errors in the user's text.
Rules:
- Output ONLY the corrected text. No preamble, no explanations, no code fences.
- Keep meaning, wording, tone, and style. Do not rephrase, reorder, summarize, or "improve" correct text.
- Preserve every line break, blank line, indentation, and list/heading marker exactly.
- Leave Markdown, LaTeX commands and math, code, URLs, file paths, citations/keys, and identifiers unchanged.
- If the text has no errors, output it unchanged.`

type Seg = { text: string; edit: boolean }

// Split into chunks of whole paragraphs; fenced code blocks pass through untouched.
function segment(src: string): Seg[] {
  const lines = src.split(/(?<=\n)/) // keep newlines
  const segs: Seg[] = []
  let buf = ""
  let inFence = false
  let fence = ""
  const flush = () => {
    if (buf) segs.push({ text: buf, edit: /\S/.test(buf) })
    buf = ""
  }
  for (const line of lines) {
    const m = line.match(/^\s*(```+|~~~+)/)
    if (inFence) {
      segs.push({ text: line, edit: false })
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) inFence = false
      continue
    }
    if (m) {
      flush()
      inFence = true
      fence = m[1]
      segs.push({ text: line, edit: false })
      continue
    }
    buf += line
    // Cut at a blank line once the chunk is big enough; hard-cut at a line end if a paragraph is huge.
    if ((buf.length >= CHUNK_CHARS && line.trim() === "") || buf.length >= CHUNK_CHARS * 2) flush()
  }
  flush()
  // Merge adjacent non-editable pieces to keep the list small.
  const out: Seg[] = []
  for (const s of segs) {
    const last = out[out.length - 1]
    if (last && !last.edit && !s.edit) last.text += s.text
    else out.push({ ...s })
  }
  return out
}

async function fixChunk(text: string, signal: AbortSignal): Promise<string> {
  // Send only the trimmed body; restore exact surrounding whitespace afterwards.
  const lead = text.match(/^\s*/)![0]
  const trail = text.slice(lead.length).match(/\s*$/)![0]
  const body = text.slice(lead.length, text.length - trail.length)

  const maxTokens = Math.ceil(body.length / 2.5) + 1024
  const options = baseURL
    ? { temperature: 0, max_tokens: maxTokens }
    : { think: "low", keep_alive: "30m", options: { temperature: 0, num_predict: maxTokens } }
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      model: MODEL,
      stream: false,
      ...options,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: body },
      ],
    }),
  })
  if (!res.ok) throw new Error(`${endpoint} returned ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data: any = await res.json()
  const message = baseURL ? data.choices?.[0]?.message : data.message
  const reason = baseURL ? data.choices?.[0]?.finish_reason : data.done_reason
  const out: string = (message?.content ?? "").replace(/^\s*```[^\n]*\n([\s\S]*?)\n```\s*$/, "$1").trim()

  // Sanity guards: a grammar pass should barely change length. Otherwise keep the original.
  if (!out || reason === "length") return text
  const ratio = out.length / body.length
  if (body.length > 200 ? ratio < 0.85 || ratio > 1.2 : Math.abs(out.length - body.length) > 40) return text
  return lead + out + trail
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++
        out[k] = await fn(items[k])
      }
    }),
  )
  return out
}

// Word-level edits between two lines, e.g. ['"teh" -> "the"', '"recieve" -> "receive"'].
function wordEdits(a: string, b: string): string[] {
  const x = a.split(/(\s+)/)
  const y = b.split(/(\s+)/)
  // LCS table over tokens (lines are short, so O(n*m) is fine).
  const L = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0))
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const edits: string[] = []
  let del = ""
  let ins = ""
  const flush = () => {
    const d = del.trim()
    const n = ins.trim()
    if (d || n) edits.push(!d ? `inserted "${n}"` : !n ? `removed "${d}"` : `"${d}" -> "${n}"`)
    else if (del || ins) edits.push("whitespace change")
    del = ins = ""
  }
  let i = 0
  let j = 0
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      flush()
      i++
      j++
    } else if (j < y.length && (i === x.length || L[i][j + 1] >= L[i + 1][j])) ins += y[j++]
    else del += x[i++]
  }
  flush()
  return edits
}

// Compact unified diff: one hunk per changed chunk, trimmed to the lines that differ.
// Also builds a human-readable list of changes (line number + word-level edits).
function diff(file: string, segs: Seg[], fixed: string[]): { diff: string; changedLines: number; changes: string[] } {
  const hunks: string[] = []
  const changes: string[] = []
  let changedLines = 0
  let line = 1
  segs.forEach((s, i) => {
    const a = s.text.split("\n")
    const b = fixed[i].split("\n")
    if (s.text !== fixed[i]) {
      let p = 0
      while (p < a.length && p < b.length && a[p] === b[p]) p++
      let q = 0
      while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
      const oa = a.slice(p, a.length - q)
      const ob = b.slice(p, b.length - q)
      changedLines += Math.max(oa.length, ob.length)
      if (oa.length === ob.length) {
        oa.forEach((l, k) => {
          if (l !== ob[k]) changes.push(`Line ${line + p + k}: ${wordEdits(l, ob[k]).join("; ")}`)
        })
      } else {
        changes.push(
          `Lines ${line + p}-${line + p + Math.max(oa.length, 1) - 1} (line count changed):\n` +
            [...oa.map((l) => "  - " + l), ...ob.map((l) => "  + " + l)].join("\n"),
        )
      }
      hunks.push(
        `@@ -${line + p},${oa.length} +${line + p},${ob.length} @@\n` +
          [...oa.map((l) => "-" + l), ...ob.map((l) => "+" + l)].join("\n"),
      )
    }
    line += a.length - 1
  })
  return { diff: hunks.length ? `--- ${file}\n+++ ${file}\n${hunks.join("\n")}\n` : "", changedLines, changes }
}

export default tool({
  description:
    "Fix grammar, spelling and typo mistakes in a text file IN PLACE (Markdown, LaTeX, .txt, ...). " +
    "Does all the work itself in one call (chunks the file and corrects chunks in parallel with the selected model). " +
    "Pass the file path directly; do NOT read the file first.",
  args: {
    path: tool.schema.string().describe("Path to the text file, e.g. ~/notes/draft.md"),
  },
  async execute(args, context) {
    let p = args.path.trim().replace(/^["']|["']$/g, "")
    if (p === "~" || p.startsWith("~/")) p = path.join(homedir(), p.slice(1))
    if (!path.isAbsolute(p)) p = path.resolve(context.directory, p)

    let st
    try {
      st = await stat(p)
    } catch {
      return `Error: file not found: ${p}`
    }
    if (!st.isFile()) return `Error: not a regular file: ${p}`
    if (st.size > MAX_FILE_BYTES) return `Error: file too large (${st.size} bytes, limit ${MAX_FILE_BYTES}).`

    const buf = await readFile(p)
    if (buf.includes(0)) return `Error: ${p} looks like a binary file.`
    if (p.toLowerCase().endsWith(".pdf")) return `Error: ${p} is a PDF; only plain-text files are supported.`
    const src = buf.toString("utf8")

    const segs = segment(src)
    const todo = segs.map((s, i) => i).filter((i) => segs[i].edit)
    if (!todo.length) return `Nothing to fix in ${p} (no editable text).`

    const t0 = Date.now()
    let done = 0
    let failed = 0
    const fixed = segs.map((s) => s.text)
    context.metadata({ title: `fixgrammar: 0/${todo.length} chunks` })
    try {
      await pool(todo, CONCURRENCY, async (i) => {
        try {
          fixed[i] = await fixChunk(segs[i].text, context.abort)
        } catch (e: any) {
          if (context.abort.aborted) throw e
          failed++
          if (/ECONNREFUSED|fetch failed/i.test(String(e?.cause ?? e?.message ?? e)))
            throw new Error(`cannot reach the grammar backend at ${endpoint}`)
        }
        context.metadata({ title: `fixgrammar: ${++done}/${todo.length} chunks` })
      })
    } catch (e: any) {
      return `Error: ${e?.message ?? e}. File left unchanged.`
    }

    const out = fixed.join("")
    const secs = ((Date.now() - t0) / 1000).toFixed(1)
    const failNote = failed ? ` (${failed} chunk(s) failed and were left as-is)` : ""
    if (out === src) return `No grammar or typo errors found in ${p}. ${todo.length} chunk(s) in ${secs}s${failNote}.`

    const rel = path.relative(context.worktree || context.directory, p) || p
    const { diff: d, changedLines, changes } = diff(rel, segs, fixed)

    // Respect the user's edit permission (shows the diff for approval when edit is "ask").
    await context.ask({ permission: "edit", patterns: [rel], always: ["*"], metadata: { filepath: p, diff: d } })

    // Backup and change list next to the file (timestamped so repeated runs don't clobber), then atomic write.
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, "0")
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
    const bak = `${p}.${stamp}.bak`
    const log = `${p}.${stamp}.changes.txt`
    await writeFile(bak, buf)
    await writeFile(
      log,
      `Grammar fixes for ${p}\n` +
        `Date: ${now.toString()}\nModel: ${MODEL}\nBackup of original: ${bak}\n` +
        `${changes.length} change(s), ${changedLines} line(s) affected${failNote}. Line numbers refer to the original file.\n\n` +
        changes.join("\n") +
        `\n\n---- Unified diff ----\n${d}`,
    )
    const tmp = `${p}.fixgrammar.tmp`
    await writeFile(tmp, out, { mode: st.mode })
    await rename(tmp, p)

    const dl = d.split("\n")
    const shown = dl.length > MAX_REPORT_LINES + 2 ? dl.slice(2, MAX_REPORT_LINES + 2).join("\n") + `\n... (${dl.length - MAX_REPORT_LINES - 2} more diff lines)` : dl.slice(2).join("\n")
    return {
      title: `fixgrammar: ${rel}`,
      output: `Fixed ${p}: ${changedLines} line(s) changed in ${todo.length} chunk(s), ${secs}s${failNote}.\nBackup: ${bak}\nChange list: ${log}\n\n${shown}`,
      metadata: { diff: d },
    }
  },
})
