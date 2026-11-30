export type ConnectionStatus =
  | { readonly state: "disabled"; readonly reason: string }
  | { readonly state: "connecting" }
  | {
      readonly state: "connected"
      readonly version: string
      readonly projectId: string
      readonly projectName: string
    }
  | { readonly state: "unreachable"; readonly message: string }
  | { readonly state: "unauthorized"; readonly message: string }
  | { readonly state: "unexpected"; readonly message: string }

/** Where the plugin's features read and publish the connection status. */
export function statusStore(initial: ConnectionStatus) {
  const state = { current: initial }
  return {
    current: () => state.current,
    set: (next: ConnectionStatus) => {
      state.current = next
    },
  }
}

export type StatusStore = ReturnType<typeof statusStore>
