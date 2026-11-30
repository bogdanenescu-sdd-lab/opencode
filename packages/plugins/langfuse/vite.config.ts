import { gui } from "@opencode/plugin/gui/vite"
import { defineConfig } from "vite"

// Builds the desktop app's panel: src/gui.tsx to gui/gui-experimental.cjs. The built file is committed, because the
// plugin is installed from Git and OpenCode loads the file as it is. Run `bun run build:gui` after changing the panel.
// esbuild warns once per file that the JSX import source pragma needs React's automatic transform. The warning is
// harmless: the pragma is for TypeScript, which checks this file's JSX as Solid's while the terminal view's is
// OpenTUI's, and the Solid compiler produces the code.
export default defineConfig({ plugins: [gui({ outFile: "gui/gui-experimental.cjs" })] })
