import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { tool } from "@opencode-ai/plugin"

function run(binary: string, args: string[], cwd: string, signal: AbortSignal, input = "") {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(binary, args, {
      cwd, signal, timeout: 30_000, killSignal: "SIGKILL", maxBuffer: 256 * 1024,
    }, (error, stdout, stderr) => {
      const output = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n")
      if (error) reject(new Error(output || error.message))
      else resolve(output || "(no output)")
    })
    child.stdin?.on("error", error => {
      if ((error as NodeJS.ErrnoException).code !== "EPIPE") reject(error)
    })
    child.stdin?.end(input)
  })
}

// Accept ordinary constraint queries. Z3 extensions such as include and
// set-option can access files, which would exceed these profiles' permissions.
const commands = new Set([
  "set-logic", "declare-sort", "define-sort", "declare-const", "declare-fun",
  "define-fun", "declare-datatype", "declare-datatypes", "assert", "push", "pop",
  "check-sat", "check-sat-assuming", "get-model", "get-value", "get-info",
  "maximize", "minimize", "get-objectives",
])

function constraintQuery(input: string) {
  const query = input.replace(/;[^\r\n]*/g, "")
  if (/[^\x20-\x7e\t\r\n]|["|\\]/.test(query)) {
    throw new Error("Use plain SMT-LIB symbols without quoted identifiers or string literals.")
  }
  let depth = 0
  let expectCommand = false
  for (const token of query.match(/\(|\)|[^\s()]+/g) ?? []) {
    if (expectCommand && !commands.has(token)) throw new Error("Unsupported SMT-LIB command: " + token)
    expectCommand = false
    if (token === "(") expectCommand = depth++ === 0
    else if (token === ")") depth--
    else if (!depth) throw new Error("Expected a parenthesized SMT-LIB command.")
    if (depth < 0) throw new Error("Unbalanced parentheses.")
  }
  if (depth || !query.trim()) throw new Error("Expected complete SMT-LIB commands.")
  return query
}

export const z3_solve = tool({
  description: "Solve SMT-LIB constraints with Z3. Include (check-sat) and optionally (get-model) or (get-value ...). Use plain symbols. File commands, options and string literals are unsupported.",
  args: { smtlib: tool.schema.string().min(1).max(65536) },
  async execute({ smtlib }, context) {
    await context.ask({ permission: "z3_solve", patterns: ["*"], always: ["*"], metadata: { smtlib } })
    return run("z3", ["-in", "-smt2"], context.directory, context.abort, constraintQuery(smtlib))
  },
})

export const wolfram_eval = tool({
  description: "Evaluate a Wolfram Language expression locally for exact symbolic calculations. Show the expression for approval before running it.",
  args: { expression: tool.schema.string().min(1).max(65536) },
  async execute({ expression }, context) {
    await context.ask({ permission: "wolfram_eval", patterns: [expression], always: ["*"], metadata: { expression } })
    const bundled = "/Applications/Mathematica.app/Contents/MacOS/wolframscript"
    return run(existsSync(bundled) ? bundled : "wolframscript", ["-code", expression], context.directory, context.abort)
  },
})
