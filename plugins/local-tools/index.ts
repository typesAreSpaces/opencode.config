// OpenCode 2 plugin: the local tools (read_pdf, fix_grammar, transcribe), plus a hook
// that applies each agent's temperature / top_p / reasoningEffort from opencode.json.
// (OpenCode 2 keeps those agent fields but does not send them to the model by itself.)
import readPdf from "./read_pdf"
import fixGrammar from "./fix_grammar"
import transcribe from "./transcribe"

export type ToolContext = {
  directory: string
  worktree?: string
  readonly abort: AbortSignal
  metadata(update: Record<string, any>): void
  ask(request: { permission: string; patterns: string[]; always: string[]; metadata?: Record<string, any> }): Promise<void>
}

const TOOLS: any[] = [readPdf, fixGrammar, transcribe]

export default {
  id: "local-tools",
  async setup(ctx: any) {
    await ctx.tool.transform((editor: any) => {
      // Governed by the "edit" permission, so a deny rule cannot hide it on its own.
      editor.remove("opencode_worktree_remove")
      for (const t of TOOLS) {
        editor.add({
          name: t.name,
          description: t.description,
          input: t.input,
          options: { codemode: false }, // list it directly to the model
          async execute(input: any, call: any) {
            const context: ToolContext = {
              directory: ctx.location.directory,
              worktree: ctx.location.project?.directory,
              get abort() {
                return call.signal
              },
              metadata: (update) => void Promise.resolve(call.progress(update)).catch(() => {}),
              ask: (r) =>
                ctx.permission.assert({
                  sessionID: call.sessionID,
                  agent: call.agent,
                  source: { type: "tool", messageID: call.messageID, id: call.id },
                  action: r.permission,
                  resources: r.patterns,
                  save: r.always,
                  metadata: r.metadata,
                }),
            }
            const result = await t.execute(input, context)
            return typeof result === "string" ? { content: result } : { content: result.output, metadata: result.metadata }
          },
        })
      }
    })

    await ctx.session.hook("context", async (event: any) => {
      const listed = await ctx.agent.list()
      const agents: any[] = Array.isArray(listed) ? listed : (listed?.data ?? [])
      const body = agents.find((a) => a.id === event.agent)?.request?.body ?? {}
      if (body.temperature !== undefined) event.options.temperature ??= body.temperature
      if (body.top_p !== undefined) event.options.topP ??= body.top_p
      if (body.reasoningEffort !== undefined) event.options.reasoningEffort ??= body.reasoningEffort
    })
  },
}
