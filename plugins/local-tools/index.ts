import { tool } from "@opencode-ai/plugin"
import type { ToolContext } from "@opencode-ai/plugin/tool"
import read_pdf from "../../tools/read_pdf.ts"
import fix_grammar from "../../tools/fix_grammar.ts"
import transcribe from "../../tools/transcribe.ts"
import tts_file from "../../tools/tts_file.ts"
import voice_clone from "../../tools/voice_clone.ts"

import { z3_solve, wolfram_eval } from "./solvers.ts"

const localTools = { read_pdf, fix_grammar, transcribe, tts_file, voice_clone, z3_solve, wolfram_eval }

export default {
  id: "local-tools",
  async setup(ctx: any) {
    await ctx.tool.transform((editor: any) => {
      // Governed by the "edit" permission, so a deny rule cannot hide it on its own.
      editor.remove("opencode_worktree_remove")
      for (const [name, t] of Object.entries(localTools)) {
        editor.add({
          name,
          description: t.description,
          input: tool.schema.toJSONSchema(tool.schema.object(t.args), { target: "draft-7" }),
          options: { codemode: false }, // list it directly to the model
          async execute(input: any, call: any) {
            const context: ToolContext = {
              agent: call.agent,
              messageID: call.messageID,
              sessionID: call.sessionID,
              directory: ctx.location.directory,
              worktree: ctx.location.project?.directory ?? ctx.location.directory,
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
