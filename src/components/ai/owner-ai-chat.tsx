import { useEffect, useRef, useState } from "react"
import {
  AlertTriangle, CalendarClock, CalendarRange, Check, ClipboardList, Copy, Database,
  Maximize2, MessageSquareText, Minimize2, Package, PhoneCall, PhoneOff, RotateCcw,
  Send, Sparkles, TrendingUp, UsersRound, X,
} from "lucide-react"

interface StarterPromptItem {
  label: string
  description: string
  prompt: string
  icon?: typeof TrendingUp
  tone?: "blue" | "cyan" | "violet" | "amber" | "green" | "red"
}

interface SourceCitation {
  tool: string
  label: string
  rowCount?: number
}

interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  sources?: SourceCitation[]
  elapsedMs?: number
  model?: string
}

const OWNER_STARTER_ITEMS: StarterPromptItem[] = [
  {
    label: "FY Sales Comparison",
    description: "Compare FY 2024–25, 2025–26 & 2026–27 totals",
    prompt: "Compare FY 2024–25, FY 2025–26, and FY 2026–27 gross, GST, and net sales with invoice counts and YoY growth.",
    icon: TrendingUp,
    tone: "blue",
  },
  {
    label: "Monthly Breakdown",
    description: "FY 2026–27 month-by-month sales & invoices",
    prompt: "Show the monthly gross, GST, and net sales breakdown with invoice counts for FY 2026–27.",
    icon: CalendarRange,
    tone: "cyan",
  },
  {
    label: "Top 10 Customers",
    description: "Highest-billing accounts this financial year",
    prompt: "List the top 10 customers in FY 2026–27 by net sales with invoice counts, gross sales, and cities.",
    icon: UsersRound,
    tone: "violet",
  },
  {
    label: "Best-Selling Products",
    description: "Top products by verified item sales value",
    prompt: "Show the top 10 products by verified item sales value in FY 2026–27 with total quantities and customer counts.",
    icon: Package,
    tone: "green",
  },
  {
    label: "Overdue Repeat Buyers",
    description: "Past the fixed 7-day grace period",
    prompt: "Which recurring customers are overdue after the fixed 7-day grace period and need immediate follow-up? Include their last purchase date and overdue days.",
    icon: AlertTriangle,
    tone: "amber",
  },
  {
    label: "Missing Phone Numbers",
    description: "Top spenders without a contact number",
    prompt: "List the top 10 highest-billing customers who are missing mobile numbers in the database.",
    icon: PhoneOff,
    tone: "red",
  },
]

const OWNER_QUICK_CHIPS = [
  "December 2026 sales",
  "City-wise sales summary",
  "Follow-up status overview",
]

const STAFF_STARTER_ITEMS: StarterPromptItem[] = [
  {
    label: "Overdue Follow-ups",
    description: "Past the fixed 7-day grace period",
    prompt: "Which recurring customers are overdue after the fixed 7-day grace period? Include mobile numbers, last purchase date, expected date, grace end date, and overdue days.",
    icon: AlertTriangle,
    tone: "amber",
  },
  {
    label: "Callbacks Due Today",
    description: "Today's & overdue scheduled callbacks",
    prompt: "Show all callbacks due today and any overdue callbacks with customer names, mobile numbers, staff name, and last response.",
    icon: CalendarClock,
    tone: "blue",
  },
  {
    label: "Quotation & Order",
    description: "Open quotation & order follow-ups",
    prompt: "List active quotation required, quotation sent, and order expected follow-ups with customer contact numbers and last contact dates.",
    icon: ClipboardList,
    tone: "violet",
  },
  {
    label: "Missing Phone Numbers",
    description: "Recent customers without contacts",
    prompt: "Show recent customers who are missing mobile numbers so I can collect and update their contacts.",
    icon: PhoneOff,
    tone: "red",
  },
  {
    label: "Follow-up Overview",
    description: "Queue counts, staff & methods",
    prompt: "Give me a follow-up overview with task counts by status, callbacks, marketer breakdown, and communication methods.",
    icon: PhoneCall,
    tone: "green",
  },
  {
    label: "Draft WhatsApp",
    description: "Polite reorder & check-in template",
    prompt: "Draft a polite WhatsApp follow-up message for a recurring customer to check if they need office supplies or a quotation.",
    icon: MessageSquareText,
    tone: "cyan",
  },
]

const STAFF_QUICK_CHIPS = [
  "Upcoming scheduled callbacks",
  "Recent follow-up history",
  "Customers with wrong number",
]

interface AiChatConfig {
  endpoint: string
  title: string
  subtitle: string
  welcomeTitle: string
  welcomeDetail: string
  placeholder: string
  openLabel: string
  closeLabel: string
  fabTitle: string
  loadingLabel: string
  starterPrompts: string[]
  starterItems?: StarterPromptItem[]
  quickChips?: string[]
  variant: "owner" | "staff"
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g
  let last = 0
  let match: RegExpExecArray | null
  let idx = 0
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    const token = match[0]
    if (token.startsWith("**")) {
      nodes.push(<strong key={idx++}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith("`")) {
      nodes.push(<code key={idx++} className="ai-inline-code">{token.slice(1, -1)}</code>)
    } else if (token.startsWith("*")) {
      nodes.push(<em key={idx++}>{token.slice(1, -1)}</em>)
    }
    last = match.index + token.length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim())
}

function isSeparatorRow(line: string): boolean {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)
}

function MarkdownText({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n")
  const blocks: React.ReactNode[] = []
  let i = 0
  let key = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    // Markdown table
    if (line.includes("|") && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const headers = splitTableRow(line)
      i += 2
      const bodyRows: string[][] = []
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        bodyRows.push(splitTableRow(lines[i]))
        i++
      }
      blocks.push(
        <div key={key++} className="ai-table-wrap">
          <table className="ai-table">
            <thead>
              <tr>{headers.map((h, ci) => <th key={ci}>{renderInline(h)}</th>)}</tr>
            </thead>
            <tbody>
              {bodyRows.map((row, ri) => (
                <tr key={ri}>{headers.map((_, ci) => <td key={ci}>{renderInline(row[ci] ?? "")}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // Horizontal rule
    if (/^\s*-{3,}\s*$/.test(line)) {
      blocks.push(<hr key={key++} className="ai-hr" />)
      i++
      continue
    }

    // Heading
    const heading = line.match(/^#{1,3}\s+(.+)$/)
    if (heading) {
      blocks.push(<h4 key={key++} className="ai-heading">{renderInline(heading[1])}</h4>)
      i++
      continue
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""))
        i++
      }
      blocks.push(
        <ul key={key++} className="ai-list">
          {items.map((item, li) => <li key={li}>{renderInline(item)}</li>)}
        </ul>,
      )
      continue
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""))
        i++
      }
      blocks.push(
        <ol key={key++} className="ai-list ai-list-ordered">
          {items.map((item, li) => <li key={li}>{renderInline(item)}</li>)}
        </ol>,
      )
      continue
    }

    // Paragraph (gather consecutive plain lines)
    const para: string[] = [line]
    i++
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*-{3,}\s*$/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isSeparatorRow(lines[i + 1]))
    ) {
      para.push(lines[i])
      i++
    }
    blocks.push(<p key={key++} className="ai-para">{renderInline(para.join(" "))}</p>)
  }

  return <div className="ai-markdown">{blocks}</div>
}

function AiChatWidget({ config }: { config: AiChatConfig }) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const FabIcon = config.variant === "staff" ? PhoneCall : Sparkles

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  useEffect(() => {
    if (!scrollRef.current) return
    const lastMsg = messages[messages.length - 1]
    if (!loading && lastMsg?.role === "assistant") {
      const el = scrollRef.current.querySelector(`[data-msg-id="${lastMsg.id}"]`) as HTMLElement | null
      if (el) {
        scrollRef.current.scrollTop = Math.max(0, el.offsetTop - 12)
        return
      }
    }
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages, loading, open])

  async function sendMessage(rawText?: string) {
    const text = (rawText ?? input).trim()
    if (!text || loading) return
    setError("")
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: text }
    const nextHistory = [...messages, userMsg]
    setMessages(nextHistory)
    setInput("")
    setLoading(true)

    try {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 45_000)
      let response: Response
      try {
        response = await fetch(config.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: nextHistory.slice(-16).map(m => ({ role: m.role, content: m.content })),
          }),
          signal: controller.signal,
        })
      } finally {
        window.clearTimeout(timer)
      }
      const payload = await response.json().catch(() => ({})) as {
        reply?: string
        sources?: SourceCitation[]
        elapsedMs?: number
        model?: string
        error?: string
      }
      if (response.status === 401) {
        throw new Error("Your session expired or another account signed in from this browser. Refresh and sign in again (use Incognito or a separate browser profile to keep Owner and Staff open together).")
      }
      if (!response.ok || !payload.reply) {
        throw new Error(payload.error || "Unable to get a response from the AI assistant.")
      }
      setMessages(prev => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: payload.reply!,
          sources: payload.sources,
          elapsedMs: payload.elapsedMs,
          model: payload.model,
        },
      ])
    } catch (problem) {
      if (problem instanceof Error && problem.name === "AbortError") {
        setError("The AI assistant took too long to respond. Please retry or try a simpler follow-up question.")
      } else {
        setError(problem instanceof Error ? problem.message : "AI assistant request failed.")
      }
    } finally {
      setLoading(false)
    }
  }

  function copyReply(id: string, text: string) {
    void navigator.clipboard?.writeText(text)
    setCopiedId(id)
    window.setTimeout(() => setCopiedId(current => (current === id ? null : current)), 1800)
  }

  const isStaff = config.variant === "staff"

  return <>
    {open && (
      <section
        className={"ai-chat-panel" + (expanded ? " ai-chat-expanded" : "") + (isStaff ? " ai-chat-staff" : "")}
        role="dialog"
        aria-label={config.title}
        onKeyDown={e => { if (e.key === "Escape") setOpen(false) }}
      >
        <header className={"ai-chat-header" + (isStaff ? " ai-chat-header-staff" : "")}>
          <div className="ai-chat-title">
            <span className={"ai-chat-avatar" + (isStaff ? " ai-chat-avatar-staff" : "")}><FabIcon size={16} /></span>
            <div>
              <strong>{config.title}</strong>
              <small><Database size={11} /> {config.subtitle}</small>
            </div>
          </div>
          <div className="ai-chat-actions">
            {messages.length > 0 && (
              <button
                type="button"
                className="ai-icon-btn"
                title="Clear conversation"
                aria-label="Clear conversation"
                onClick={() => { setMessages([]); setError("") }}
              >
                <RotateCcw size={15} />
              </button>
            )}
            <button
              type="button"
              className="ai-icon-btn"
              title={expanded ? "Compact view" : "Expand view"}
              aria-label={expanded ? "Compact view" : "Expand view"}
              onClick={() => setExpanded(v => !v)}
            >
              {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button
              type="button"
              className="ai-icon-btn"
              title="Close assistant"
              aria-label="Close assistant"
              onClick={() => setOpen(false)}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="ai-chat-body" ref={scrollRef}>
          {messages.length === 0 && (
            <div className={"ai-welcome" + (config.starterItems ? " ai-welcome-rich" : "")}>
              <div className={"ai-welcome-icon" + (isStaff ? " ai-welcome-icon-staff" : "")}><FabIcon size={22} /></div>
              <h3>{config.welcomeTitle}</h3>
              <p>{config.welcomeDetail}</p>
              {config.starterItems ? (
                <>
                  <div className="ai-starter-grid">
                    {config.starterItems.map(item => {
                      const ItemIcon = item.icon ?? Sparkles
                      return (
                        <button
                          key={item.label}
                          type="button"
                          className="ai-starter-card"
                          onClick={() => void sendMessage(item.prompt)}
                        >
                          <span className={"ai-starter-icon ai-tone-" + (item.tone ?? "blue")}>
                            <ItemIcon size={15} />
                          </span>
                          <span className="ai-starter-text">
                            <strong>{item.label}</strong>
                            <small>{item.description}</small>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  {config.quickChips && config.quickChips.length > 0 && (
                    <div className="ai-quick-row">
                      <span className="ai-quick-label">Quick ask</span>
                      <div className="ai-chips ai-chips-compact">
                        {config.quickChips.map(prompt => (
                          <button
                            key={prompt}
                            type="button"
                            className="ai-chip"
                            onClick={() => void sendMessage(prompt)}
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="ai-chips">
                  {config.starterPrompts.map(prompt => (
                    <button
                      key={prompt}
                      type="button"
                      className="ai-chip"
                      onClick={() => void sendMessage(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {messages.map(msg => (
            <div key={msg.id} data-msg-id={msg.id} className={"ai-msg ai-msg-" + msg.role}>
              <div className="ai-bubble">
                {msg.role === "assistant"
                  ? <MarkdownText text={msg.content} />
                  : <p className="ai-para">{msg.content}</p>}
              </div>
              {msg.role === "assistant" && (
                <div className="ai-meta">
                  <div className="ai-sources">
                    {msg.sources?.slice(0, 4).map((s, si) => (
                      <span key={si} className="ai-source-badge" title={s.tool}>
                        <Database size={10} />
                        {s.label}{typeof s.rowCount === "number" ? ` · ${s.rowCount}` : ""}
                      </span>
                    ))}
                  </div>
                  <div className="ai-meta-right">
                    {typeof msg.elapsedMs === "number" && (
                      <span className="ai-time">{(msg.elapsedMs / 1000).toFixed(1)}s</span>
                    )}
                    <button
                      type="button"
                      className="ai-copy-btn"
                      aria-label="Copy answer"
                      onClick={() => copyReply(msg.id, msg.content)}
                    >
                      {copiedId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="ai-msg ai-msg-assistant">
              <div className="ai-bubble ai-thinking">
                <span className="ai-dot" /><span className="ai-dot" /><span className="ai-dot" />
                <span>{config.loadingLabel}</span>
              </div>
            </div>
          )}

          {error && <div className="ai-error" role="alert">{error}</div>}
        </div>

        <form
          className="ai-chat-input-bar"
          onSubmit={e => { e.preventDefault(); void sendMessage() }}
        >
          <textarea
            ref={inputRef}
            className="ai-input"
            rows={1}
            placeholder={config.placeholder}
            value={input}
            disabled={loading}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                void sendMessage()
              }
            }}
          />
          <button
            type="submit"
            className={"ai-send-btn" + (isStaff ? " ai-send-btn-staff" : "")}
            disabled={loading || !input.trim()}
            aria-label="Send message"
          >
            <Send size={16} />
          </button>
        </form>
      </section>
    )}

    <button
      type="button"
      className={"ai-fab" + (isStaff ? " ai-fab-staff" : "") + (open ? " ai-fab-open" : "")}
      aria-label={open ? config.closeLabel : config.openLabel}
      aria-expanded={open}
      title={config.fabTitle}
      onClick={() => setOpen(v => !v)}
    >
      {open ? <X size={24} /> : <FabIcon size={23} />}
    </button>
  </>
}

export function OwnerAiChat() {
  return <AiChatWidget config={{
    endpoint: "/__ob/api/ai/chat",
    title: "OB AI Assistant",
    subtitle: "Owner-only · Live Neon RAG",
    welcomeTitle: "Your business, on demand",
    welcomeDetail: "Pick a starting analysis below, or ask about any customer, product, city, GST figure, or follow-up.",
    placeholder: "Ask about sales, customers, products, follow-ups…",
    openLabel: "Open AI Database Assistant",
    closeLabel: "Close AI Database Assistant",
    fabTitle: "AI Database Assistant (Owner only)",
    loadingLabel: "Querying Neon database…",
    starterPrompts: [],
    starterItems: OWNER_STARTER_ITEMS,
    quickChips: OWNER_QUICK_CHIPS,
    variant: "owner",
  }} />
}

export function StaffAiChat() {
  return <AiChatWidget config={{
    endpoint: "/__ob/api/ai/staff-chat",
    title: "Follow-up AI Assistant",
    subtitle: "Staff-only · Follow-ups & contacts",
    welcomeTitle: "Follow-up help, fast",
    welcomeDetail: "Pick a starting task below, or ask about any customer's contact, 7-day grace cycle, or conversation history. No sales or pricing data.",
    placeholder: "Ask about callbacks, overdue follow-ups, contacts…",
    openLabel: "Open Follow-up AI Assistant",
    closeLabel: "Close Follow-up AI Assistant",
    fabTitle: "Follow-up AI Assistant (Staff only)",
    loadingLabel: "Checking follow-up records…",
    starterPrompts: [],
    starterItems: STAFF_STARTER_ITEMS,
    quickChips: STAFF_QUICK_CHIPS,
    variant: "staff",
  }} />
}
