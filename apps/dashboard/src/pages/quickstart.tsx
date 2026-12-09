import { type CodeLang, highlightLines } from "@/lib/highlight";
import { cn } from "@/lib/utils";
import { Check, Copy } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";

const BASE_URL = `${window.location.origin}/api/v1`;

function CopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    toast.success("Copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      type="button"
      onClick={copy}
      className="ml-auto flex items-center gap-1.5 px-4 font-mono text-xs text-[#8f8880] transition-colors duration-150 hover:text-[#e9e9ec] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4d63ff]"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-[#7fdcc0]" aria-hidden="true" /> Copied
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" aria-hidden="true" /> Copy
        </>
      )}
    </button>
  );
}

/** Lines that hold what you change: the base URL and the model. */
function isKeyLine(line: string) {
  return line.includes(BASE_URL) || /^\s*"?model"?\s*[=:]/.test(line);
}

function CodeBlock({ code, lang }: { code: string; lang: CodeLang }) {
  const source = code.split("\n");
  const lines = highlightLines(code, lang);
  return (
    <pre className="code-panel overflow-x-auto py-4 font-mono text-[13px] leading-[1.75]">
      <code>
        {lines.map((line) => (
          <Fragment key={line.n}>
            <span
              className={cn("code-line", isKeyLine(source[line.n - 1] ?? "") && "code-line-hl")}
            >
              {line.tokens.map((t, i) =>
                t.kind ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: tokens are static and never reorder
                  <span key={i} className={`tok-${t.kind}`}>
                    {t.text}
                  </span>
                ) : (
                  t.text
                ),
              )}
            </span>
            {"\n"}
          </Fragment>
        ))}
      </code>
    </pre>
  );
}

function Section({
  step,
  title,
  children,
}: { step: number; title: string; children: React.ReactNode }) {
  return (
    <div className="relative pl-10 md:pl-12 min-w-0">
      <div className="absolute left-0 top-0 flex h-7 w-7 items-center justify-center bg-primary">
        <span className="font-pixel text-sm leading-none text-primary-foreground">{step}</span>
      </div>
      <h2 className="mb-3 text-base font-semibold tracking-tight">{title}</h2>
      {children}
    </div>
  );
}

const tabs = [
  { id: "python", label: "Python", lang: "python" },
  { id: "typescript", label: "TypeScript", lang: "typescript" },
  { id: "curl", label: "curl", lang: "bash" },
  { id: "streaming", label: "Streaming", lang: "python" },
] as const;

type TabId = (typeof tabs)[number]["id"];

const codeByTab: Record<TabId, string> = {
  python: `from openai import OpenAI

client = OpenAI(
    api_key="not-needed",     # Your key, if the gateway requires one
    base_url="${BASE_URL}",
)

response = client.chat.completions.create(
    model="free",             # or "free-fast", "free-smart"
    messages=[
        {"role": "user", "content": "Hello! Who are you?"}
    ],
)

print(response.choices[0].message.content)`,

  typescript: `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: "not-needed",
  baseURL: "${BASE_URL}",
  dangerouslyAllowBrowser: true,  // Remove if using from a server
});

const response = await client.chat.completions.create({
  model: "free",
  messages: [
    { role: "user", content: "Hello! Who are you?" },
  ],
});

console.log(response.choices[0].message.content);`,

  curl: `curl ${BASE_URL}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer not-needed" \\
  -d '{
    "model": "free",
    "messages": [
      {"role": "user", "content": "Hello! Who are you?"}
    ]
  }'`,

  streaming: `from openai import OpenAI

client = OpenAI(api_key="not-needed", base_url="${BASE_URL}")

response = client.chat.completions.create(
    model="free-fast",
    messages=[{"role": "user", "content": "Tell me a story."}],
    stream=True,
)

for chunk in response:
    if chunk.choices[0].delta.content:
        print(chunk.choices[0].delta.content, end="", flush=True)`,
};

export default function Quickstart() {
  const [activeTab, setActiveTab] = useState<TabId>("python");

  return (
    <div className="space-y-10 animate-in fade-in duration-500 min-w-0">
      <div>
        <h1 className="font-pixel text-[2.5rem] leading-none tracking-tight">Quickstart</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Point your existing OpenAI SDK at FreeLLM. No other changes needed.
        </p>
      </div>

      <div className="space-y-8">
        <Section step={1} title="Gateway endpoint">
          <p className="text-sm text-muted-foreground mb-3">
            All requests go to this base URL. It's fully OpenAI-compatible.
          </p>
          <div className="flex items-center gap-3 px-4 py-3.5 border border-border bg-card font-mono text-sm overflow-hidden">
            <span className="text-muted-foreground text-xs shrink-0">base_url</span>
            <span className="text-link font-medium truncate">{BASE_URL}</span>
          </div>
        </Section>

        <div className="ml-10 h-px bg-border md:ml-12" />

        <Section step={2} title="Choose a model">
          <p className="text-sm text-muted-foreground mb-3">
            Use a meta-model that auto-selects the best available free provider, or pick a specific
            one.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {[
              {
                id: "free",
                desc: "Rotates across all configured providers",
                note: "Best for reliability",
              },
              {
                id: "free-fast",
                desc: "Groq → Cloudflare → Gemini → NVIDIA NIM → Amazon Nova → OpenRouter → Z.ai → Requesty → Kilo → Ollama",
                note: "Optimized for speed",
              },
              {
                id: "free-smart",
                desc: "Gemini → NVIDIA NIM → Groq → Cloudflare → Amazon Nova → OpenRouter → Z.ai → Requesty → Kilo → Ollama",
                note: "Optimized for quality",
              },
            ].map((m) => (
              <div
                key={m.id}
                className="space-y-1.5 border border-border bg-card p-4 transition-colors duration-150 hover:border-muted-foreground/50"
              >
                <p className="font-mono text-sm font-semibold text-link">{m.id}</p>
                <p className="text-xs text-muted-foreground leading-relaxed">{m.desc}</p>
                <p className="text-[11px] text-muted-foreground">{m.note}</p>
              </div>
            ))}
          </div>
        </Section>

        <div className="ml-10 h-px bg-border md:ml-12" />

        <Section step={3} title="Make a request">
          <div className="max-w-full overflow-hidden border border-[#2e2925] bg-[#1d1916]">
            {/* Editor-style tabs, as in the landing page code panel */}
            <div className="flex border-b border-[#2e2925] bg-[#15120f]">
              <div role="tablist" aria-label="Language" className="flex overflow-x-auto">
                {tabs.map((tab) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      type="button"
                      role="tab"
                      id={`tab-${tab.id}`}
                      aria-selected={selected}
                      aria-controls="code-panel"
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={cn(
                        "relative shrink-0 border-r border-[#2e2925] px-4 py-2.5 font-mono text-xs transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#4d63ff]",
                        selected
                          ? "bg-[#1d1916] text-[#e9e9ec] shadow-[inset_0_2px_0_#4d63ff]"
                          : "text-[#8f8880] hover:text-[#e9e9ec]",
                      )}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <CopyButton code={codeByTab[activeTab]} />
            </div>

            <div role="tabpanel" id="code-panel" aria-labelledby={`tab-${activeTab}`}>
              <CodeBlock
                code={codeByTab[activeTab]}
                lang={tabs.find((t) => t.id === activeTab)?.lang ?? "python"}
              />
            </div>
          </div>
        </Section>
      </div>

      <div className="border border-border bg-card p-4 font-mono text-sm text-muted-foreground">
        <span className="text-foreground font-medium">Note: </span>
        The Authorization header only matters when the gateway has FREELLM_API_KEY or virtual keys
        configured. Then pass one of those keys as the API key. Otherwise any string works. Provider
        API keys are configured server-side via environment variables.
      </div>
    </div>
  );
}
