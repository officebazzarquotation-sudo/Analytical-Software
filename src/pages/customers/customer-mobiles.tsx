import { useState } from "react"
import { Copy, Pencil } from "lucide-react"
import { messageOf, useDemo } from "@/app/demo-provider"
import { Field } from "@/components/common"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { parseMobileNumbers } from "@/domain/follow-ups/follow-ups"
import type { Customer } from "@/domain/types"

export function CustomerMobiles({ customer, onFeedback }: { customer: Customer; onFeedback: (message: string) => void }) {
  async function copy(number: string) {
    try {
      await navigator.clipboard.writeText(number)
      onFeedback("Copied " + number + ".")
    } catch {
      onFeedback("Could not copy the mobile number. Select and copy it manually.")
    }
  }

  if (!customer.mobileNumbers?.length) return <span className="customer-muted">Not available</span>
  return <ul className="customer-mobiles">{customer.mobileNumbers.map(number => <li key={number}>
    <span>{number}</span><Button variant="ghost" size="icon-sm" aria-label={"Copy " + number + " for " + customer.name}
      onClick={() => void copy(number)}><Copy /></Button>
  </li>)}</ul>
}

export function EditCustomerMobiles({ customer, onSaved }: { customer: Customer; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="outline" size="sm"><Pencil /> Edit Mobile Number</Button></DialogTrigger>
    {open && <MobileEditor customer={customer} onSaved={() => { setOpen(false); onSaved() }} />}
  </Dialog>
}

function MobileEditor({ customer, onSaved }: { customer: Customer; onSaved: () => void }) {
  const { repository, commit } = useDemo()
  const [before] = useState(() => customer.mobileNumbers ?? [])
  const [text, setText] = useState(() => before.join("\n"))
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function save() {
    const numbers = parseMobileNumbers(text)
    if (!numbers.success) { setError(numbers.error.issues[0].message); return }
    setError("")
    setBusy(true)
    try {
      commit(await repository.saveCustomerMobiles(customer.id, { before, after: numbers.data }))
      onSaved()
    } catch (problem) { setError(messageOf(problem)); setBusy(false) }
  }

  return <DialogContent>
    <DialogHeader><DialogTitle>Edit mobile numbers</DialogTitle><DialogDescription>
      Enter one number per line for {customer.name}. Clear the field to remove saved numbers.
    </DialogDescription></DialogHeader>
    <form className="form-grid" onSubmit={event => { event.preventDefault(); void save() }}>
      <Field label="Mobile numbers" error={error}>
        <textarea className="control" rows={4} value={text} aria-invalid={Boolean(error)} onChange={event => setText(event.target.value)} />
      </Field>
      <DialogFooter>
        <DialogClose asChild><Button type="button" variant="outline" disabled={busy}>Cancel</Button></DialogClose>
        <Button type="submit" disabled={busy}>Save mobile numbers</Button>
      </DialogFooter>
    </form>
  </DialogContent>
}
