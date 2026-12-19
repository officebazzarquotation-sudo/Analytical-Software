import { Link } from "react-router-dom"
import { Empty } from "@/components/common"

export const categoryUrl = (id: string, tab = "categories") => "/products?tab=" + tab + "&category=" + encodeURIComponent(id)
export const productUrl = (id: string, customer = "") => "/products/" + encodeURIComponent(id) +
  (customer ? "?customer=" + encodeURIComponent(customer) : "")

export function RankedList({ rows, empty = "No products match this view." }: {
  rows: { name: string; to: string; value: string; detail?: string }[]; empty?: string
}) {
  if (!rows.length) return <Empty title="No results" detail={empty} />
  return <ul className="analytics-rank">{rows.map(row => <li key={row.to}>
    <div><Link className="table-link" to={row.to}>{row.name}</Link>{row.detail && <small className="cell-note">{row.detail}</small>}</div>
    <span>{row.value}</span>
  </li>)}</ul>
}
