import { useEffect, useState } from "react"
import type { ReactNode } from "react"
import { flexRender, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable } from "@tanstack/react-table"
import type { ColumnDef, SortingState } from "@tanstack/react-table"
import { Empty, Pagination, SortIcon } from "@/components/common"

export function DataTable<T>({ data, columns, caption, pageSize = 10, footer, emptyDetail, emptyContent, onRowClick, tableClassName, preservePage = false }: {
  data: T[]; columns: ColumnDef<T>[]; caption: string; pageSize?: number; footer?: ReactNode;
  emptyDetail?: string; emptyContent?: ReactNode; tableClassName?: string; onRowClick?: (value: T) => void; preservePage?: boolean;
}) {
  const [sorting, setSorting] = useState<SortingState>([])
  const table = useReactTable({
    data, columns, state: { sorting }, onSortingChange: setSorting, enableSortingRemoval: true,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageSize } },
    autoResetPageIndex: !preservePage,
  })
  useEffect(() => {
    if (!preservePage) return
    const last = Math.max(0, Math.ceil(data.length / pageSize) - 1)
    if (table.getState().pagination.pageIndex > last) table.setPageIndex(last)
  }, [data.length, pageSize, preservePage, table])

  return <>
    <div className="table-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table className={["data-table", tableClassName].filter(Boolean).join(" ")}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          {table.getHeaderGroups().map(group => <tr key={group.id}>
            {group.headers.map(header => {
              const direction = header.column.getIsSorted()
              return <th key={header.id} scope="col" aria-sort={direction ? direction === "asc" ? "ascending" : "descending" : undefined}>
                {header.column.getCanSort()
                  ? <button type="button" onClick={header.column.getToggleSortingHandler()}>
                    {flexRender(header.column.columnDef.header, header.getContext())}<SortIcon />
                  </button>
                  : flexRender(header.column.columnDef.header, header.getContext())}
              </th>
            })}
          </tr>)}
        </thead>
        {data.length > 0 && <tbody>
          {table.getRowModel().rows.map(row => <tr key={row.id} className={onRowClick ? "clickable" : undefined} onClick={onRowClick ? e => {
            if (!(e.target as HTMLElement).closest("a, button, input, select")) onRowClick(row.original)
          } : undefined}>
            {row.getVisibleCells().map(cell => <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}
          </tr>)}
        </tbody>}
        {data.length > 0 && footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
    {data.length === 0 && (emptyContent ?? <Empty detail={emptyDetail} />)}
    {data.length > pageSize && <Pagination count={data.length} index={table.getState().pagination.pageIndex} size={pageSize}
      onPrev={table.previousPage} onNext={table.nextPage} />}
  </>
}
