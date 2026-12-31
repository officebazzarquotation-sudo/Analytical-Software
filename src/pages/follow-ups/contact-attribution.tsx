import { Mail, MessageCircle, Phone } from "lucide-react"
import { eventCommunicationMethods, type CommunicationMethod, type FollowUpEvent } from "@/domain/types"

const methodIcons = { "Phone Call": Phone, WhatsApp: MessageCircle, Email: Mail }

export function MethodLabel({ method }: { method: CommunicationMethod }) {
  const Icon = methodIcons[method]
  return <span className="contact-method-label"><Icon size={14} aria-hidden="true" />{method}</span>
}

export function ContactAttribution({ interaction, compact = false }: {
  interaction?: Pick<FollowUpEvent, "followUpBy" | "communicationMethod" | "communicationMethods"> | null
  compact?: boolean
}) {
  if (!interaction) return <span className="cell-note">Not contacted</span>
  const methods = eventCommunicationMethods(interaction)
  return <div className="contact-attribution">
    <span>{!compact && "Follow-up By: "}{interaction.followUpBy ?? "Not recorded"}</span>
    <span>{!compact && "Communication Method: "}{methods.length > 0
      ? <span className="inline-flex flex-wrap items-center gap-2">{methods.map(m => <MethodLabel key={m} method={m} />)}</span>
      : "Not recorded"}</span>
  </div>
}
