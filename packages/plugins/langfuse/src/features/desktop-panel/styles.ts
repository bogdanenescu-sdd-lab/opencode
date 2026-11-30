// The panel's stylesheet. It uses the app's design tokens, so it follows the user's theme: text, borders and layers by
// role, and the state colours for outcomes. A string rather than a .css import, so the same module loads in the bundle
// and in tests.

export const panelCss = `
[data-component="langfuse-panel"] {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  height: 100%;
  overflow-y: auto;
  color: var(--v2-text-text-base);
  font-size: 13px;
  line-height: var(--line-height-base);
}
[data-component="langfuse-panel"] :is(h2, p, ul) { margin: 0; padding: 0; }
[data-component="langfuse-panel"] ul { list-style: none; }
[data-slot="langfuse-header"] { display: flex; flex-direction: column; gap: 2px; }
[data-slot="langfuse-title"] { display: flex; align-items: baseline; gap: 8px; font-size: 14px; font-weight: 600; }
[data-slot="langfuse-muted"] { color: var(--v2-text-text-muted); }
[data-slot="langfuse-faint"] { color: var(--v2-text-text-faint); font-size: 12px; }
[data-slot="langfuse-totals"] { display: flex; flex-direction: column; gap: 2px; padding-top: 12px; border-top: 0.5px solid var(--v2-border-border-base); }
[data-slot="langfuse-turns"] { display: flex; flex-direction: column; border-top: 0.5px solid var(--v2-border-border-base); }
[data-slot="langfuse-turn"] { display: grid; grid-template-columns: 16px 1fr auto; gap: 2px 8px; align-items: center; padding: 8px 0; border-bottom: 0.5px solid var(--v2-border-border-muted); }
[data-slot="langfuse-turn-main"] { display: flex; flex-wrap: wrap; gap: 0 8px; min-width: 0; }
[data-slot="langfuse-turn-actions"] { display: flex; gap: 4px; align-items: center; }
[data-slot="langfuse-turn-detail"] { grid-column: 2 / 3; color: var(--v2-text-text-muted); font-size: 12px; overflow-wrap: anywhere; }
[data-slot="langfuse-actions"] { display: flex; gap: 8px; flex-wrap: wrap; }
[data-slot="langfuse-notice"] { color: var(--v2-text-text-muted); }
[data-tone="ok"] { color: var(--v2-state-fg-success); }
[data-tone="warning"] { color: var(--v2-state-fg-warning); }
[data-tone="error"] { color: var(--v2-state-fg-danger); }
[data-tone="muted"] { color: var(--v2-text-text-muted); }
`
