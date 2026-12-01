import { Plugin } from "@opencode/plugin/tui"
import { CostDialog } from "./src/features/cost-dialog/dialog.js"

// A terminal UI plugin only: it reads what the server already records and never calls a model, so nothing it shows
// enters the conversation.
export default Plugin.define({
  id: "opencode.session-cost",
  setup(context) {
    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "session-cost.show",
              title: "Session cost",
              description: "Tokens by model for this session: input, output, reasoning and cache, with cost and time",
              group: "Session",
              slash: { name: "cost" },
              palette: true,
              run() {
                const route = context.ui.router.current()
                if (route.type !== "session") {
                  context.ui.toast.show({ message: "Open a session first to see what it used.", variant: "info" })
                  return
                }
                context.ui.dialog.show(() => <CostDialog context={context} sessionID={route.sessionID} />)
                context.ui.dialog.set({ size: "xlarge" })
              },
            },
          ],
        }))
        return null
      },
    })
  },
})
