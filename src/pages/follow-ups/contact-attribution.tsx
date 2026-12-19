import { Mail, MessageCircle, Phone } from "lucide-react"
import type { CommunicationMethod, FollowUpEvent } from "@/domain/types"

const methodIcons = { "Phone Call": Phone, WhatsApp: MessageCircle, Email: Mail }

export function MethodLabel({ method }: { method: CommunicationMethod }) {
  const Icon = methodIcons[method]
  return <span className="contact-method-label"><Icon size={14} aria-hidden="true" />{method}</span>
}

export function ContactAttribution({ interaction, compact = false }: {
  interaction?: Pick<FollowUpEvent, "followUpBy" | "communicationMethod"> | null
  compact?: boolean
}) {
  if (!interaction) return <span className="cell-note">Not contacted</span>
  return <div className="contact-attribution">
    <span>{!compact && "Follow-up By: "}{interaction.followUpBy ?? "Not recorded"}</span>
    <span>{!compact && "Communication Method: "}{interaction.communicationMethod
      ? <MethodLabel method={interaction.communicationMethod} /> : "Not recorded"}</span>
  </div>
}
