import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import { codeTheme } from "./src/styles/code-theme.mjs";

export default defineConfig({
  site: "https://freellms.vercel.app",
  integrations: [
    starlight({
      title: "FreeLLM",
      description:
        "OpenAI-compatible gateway aggregating 10 free LLM providers with automatic failover, multi-key rotation, and a real-time dashboard.",
      // Same blue mark as the landing page's sticky bar, with the name beside it.
      logo: {
        src: "./src/assets/brand-mark.svg",
      },
      favicon: "/favicon.svg",
      head: [
        {
          tag: "link",
          attrs: {
            rel: "preload",
            href: "/fonts/geist-pixel/GeistPixel-Square.woff2",
            as: "font",
            type: "font/woff2",
            crossorigin: "",
          },
        },
        {
          tag: "link",
          attrs: { rel: "preconnect", href: "https://fonts.googleapis.com" },
        },
        {
          tag: "link",
          attrs: {
            rel: "preconnect",
            href: "https://fonts.gstatic.com",
            crossorigin: "",
          },
        },
        {
          tag: "link",
          attrs: {
            rel: "stylesheet",
            href: "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800;900&family=Geist+Mono:wght@400;500;600&display=swap",
          },
        },
      ],
      social: {
        github: "https://github.com/Devansh-365/freellm",
      },
      customCss: ["./src/styles/theme.css"],
      expressiveCode: {
        themes: [codeTheme],
        styleOverrides: {
          borderRadius: "0px",
          borderColor: "#2e2925",
          codeFontFamily: "'Geist Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
          uiFontFamily: "'Geist Mono', ui-monospace, 'SFMono-Regular', Menlo, monospace",
          frames: {
            shadowColor: "transparent",
          },
        },
      },
      sidebar: [
        {
          label: "Getting Started",
          items: [
            { label: "Introduction", slug: "introduction" },
            { label: "Quickstart", slug: "quickstart" },
          ],
        },
        {
          label: "Integration",
          items: [{ label: "Browser integration", slug: "browser-integration" }],
        },
        {
          label: "Features",
          items: [
            { label: "Multi-Key Rotation", slug: "features/multi-key" },
            { label: "Response Caching", slug: "features/caching" },
            { label: "Token Usage Tracking", slug: "features/token-usage" },
            { label: "Meta-Models", slug: "features/meta-models" },
            { label: "Circuit Breakers", slug: "features/circuit-breakers" },
          ],
        },
        {
          label: "Reference",
          items: [
            { label: "API Reference", slug: "reference/api" },
            { label: "Providers", slug: "reference/providers" },
            { label: "Configuration", slug: "reference/configuration" },
          ],
        },
        {
          label: "Trust",
          items: [
            { label: "Security and dependencies", slug: "security" },
            { label: "Privacy and training", slug: "privacy" },
            { label: "Benchmarks", slug: "benchmarks" },
          ],
        },
        {
          label: "Compare",
          items: [{ label: "vs Other Gateways", slug: "comparison" }],
        },
      ],
      components: {
        // Segmented system / light / dark control instead of a dropdown.
        ThemeSelect: "./src/components/docs/ThemeSelect.astro",
      },
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      lastUpdated: true,
    }),
  ],
});
