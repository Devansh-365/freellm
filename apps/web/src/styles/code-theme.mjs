// Syntax theme for every code block on the site: the landing page code tabs
// (Astro <Code>) and the docs (Starlight's Expressive Code). Built from the
// landing palette so code reads like an editor without leaving the blue,
// white and warm-black scheme. Code panels stay warm black in both themes.
export const codeTheme = {
  name: "freellm-halftone",
  type: "dark",
  colors: {
    "editor.background": "#1d1916",
    "editor.foreground": "#e9e9ec",
    "editor.selectionBackground": "#0420e866",
    "editorLineNumber.foreground": "#5b554e",
    "editorGroupHeader.tabsBackground": "#15120f",
    "editorGroupHeader.tabsBorder": "#2e2925",
    "tab.activeBackground": "#1d1916",
    "tab.activeForeground": "#e9e9ec",
    "tab.activeBorderTop": "#4d63ff",
    "tab.inactiveBackground": "#15120f",
    "tab.inactiveForeground": "#8f8880",
    "tab.border": "#2e2925",
    "titleBar.activeBackground": "#15120f",
    "titleBar.activeForeground": "#8f8880",
    "titleBar.border": "#2e2925",
    "terminal.background": "#1d1916",
    "terminal.foreground": "#e9e9ec",
    "panel.border": "#2e2925",
    focusBorder: "#4d63ff",
  },
  tokenColors: [
    { settings: { foreground: "#e9e9ec", background: "#1d1916" } },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "#85817b", fontStyle: "italic" },
    },
    {
      scope: [
        "keyword",
        "storage",
        "storage.type",
        "storage.modifier",
        "keyword.control",
        "keyword.operator.new",
      ],
      settings: { foreground: "#8fa0ff" },
    },
    {
      scope: ["string", "punctuation.definition.string", "string.quoted"],
      settings: { foreground: "#f3c98b" },
    },
    {
      scope: ["constant.numeric", "constant.language", "constant.character.escape"],
      settings: { foreground: "#ffa477" },
    },
    {
      scope: [
        "entity.name.function",
        "support.function",
        "meta.function-call.generic",
        "variable.function",
      ],
      settings: { foreground: "#ffffff" },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "support.class",
        "support.type",
        "entity.name.import",
      ],
      settings: { foreground: "#7fdcc0" },
    },
    {
      scope: [
        "variable.parameter",
        "variable.parameter.function-call",
        "meta.object-literal.key",
        "support.type.property-name",
        "meta.function-call.arguments variable.parameter",
      ],
      settings: { foreground: "#c8cff9" },
    },
    {
      scope: ["punctuation", "meta.brace", "keyword.operator"],
      settings: { foreground: "#aaa59f" },
    },
    {
      scope: ["variable.parameter.option", "constant.other.option"],
      settings: { foreground: "#8fa0ff" },
    },
  ],
};
