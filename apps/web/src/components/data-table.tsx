"use client";

import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type RowSelectionState,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Checkbox, Skeleton } from "@/components/ui/core";
import { cn } from "@/lib/format";

export type { ColumnDef };

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    align?: "left" | "right" | "center";
    className?: string;
    footer?: ReactNode;
    sticky?: boolean;
  }
}

/**
 * Dense data table (TanStack Table): client-side sorting, optional row selection, a totals row and
 * a sticky first column so wide metric tables stay readable on small screens.
 */
export function DataTable<T>({
  data,
  columns,
  loading,
  getRowId,
  selection,
  onSelectionChange,
  initialSort = [],
  empty,
  footer,
  rowClassName,
  onRowClick,
  className,
  maxHeight,
}: {
  data: T[] | undefined;
  columns: ColumnDef<T, unknown>[];
  loading?: boolean;
  getRowId: (row: T) => string;
  selection?: RowSelectionState;
  onSelectionChange?: (s: RowSelectionState) => void;
  initialSort?: SortingState;
  empty?: ReactNode;
  footer?: boolean;
  rowClassName?: (row: T) => string | undefined;
  onRowClick?: (row: T) => void;
  className?: string;
  maxHeight?: string;
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSort);
  const selectable = Boolean(onSelectionChange);
  const allColumns: ColumnDef<T, unknown>[] = selectable
    ? [
        {
          id: "_select",
          enableSorting: false,
          size: 36,
          header: ({ table }) => (
            <Checkbox
              label="Select all rows"
              checked={table.getIsAllRowsSelected()}
              indeterminate={table.getIsSomeRowsSelected()}
              onChange={(v) => table.toggleAllRowsSelected(v)}
            />
          ),
          cell: ({ row }) => <Checkbox label="Select row" checked={row.getIsSelected()} disabled={!row.getCanSelect()} onChange={(v) => row.toggleSelected(v)} />,
          meta: { className: "w-9 min-w-9 max-w-9" },
        },
        ...columns,
      ]
    : columns;
  const table = useReactTable({
    data: data ?? [],
    columns: allColumns,
    state: { sorting, rowSelection: selection ?? {} },
    onSortingChange: setSorting,
    enableRowSelection: selectable,
    onRowSelectionChange: (updater) => onSelectionChange?.(typeof updater === "function" ? updater(selection ?? {}) : updater),
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    sortDescFirst: true,
  });

  // The selection column is 36px wide; a sticky name column sits right after it.
  const stickyStyle = (sticky: boolean | undefined, index: number) =>
    selectable && index === 0 ? { left: 0 } : sticky ? { left: selectable ? 36 : 0 } : undefined;
  const alignCls = (a?: string) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");

  return (
    <div className={cn("overflow-auto", className)} style={maxHeight ? { maxHeight } : undefined}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-10">
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((h, i) => {
                const meta = h.column.columnDef.meta;
                const sorted = h.column.getIsSorted();
                const canSort = h.column.getCanSort();
                return (
                  <th
                    key={h.id}
                    scope="col"
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                    className={cn(
                      "whitespace-nowrap border-b border-line bg-gray-50/95 px-3 py-2 text-xs font-medium text-muted backdrop-blur",
                      alignCls(meta?.align),
                      (meta?.sticky || (selectable && i === 0)) && "sticky z-20",
                      meta?.className,
                    )}
                    style={stickyStyle(meta?.sticky, i)}
                  >
                    {h.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        onClick={h.column.getToggleSortingHandler()}
                        className={cn("inline-flex items-center gap-1 hover:text-ink", meta?.align === "right" && "flex-row-reverse")}
                      >
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {sorted === "asc" ? <ArrowUp className="size-3" /> : sorted === "desc" ? <ArrowDown className="size-3" /> : <ArrowUpDown className="size-3 opacity-30" />}
                      </button>
                    ) : (
                      flexRender(h.column.columnDef.header, h.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {loading && !data
            ? Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}>
                  {allColumns.map((_c, j) => (
                    <td key={j} className="border-b border-line px-3 py-3">
                      <Skeleton className="h-4 w-full" />
                    </td>
                  ))}
                </tr>
              ))
            : table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  className={cn("group", row.getIsSelected() ? "bg-brand-50/60" : "hover:bg-gray-50/70", onRowClick && "cursor-pointer", rowClassName?.(row.original))}
                >
                  {row.getVisibleCells().map((cell, i) => {
                    const meta = cell.column.columnDef.meta;
                    return (
                      <td
                        key={cell.id}
                        onClick={cell.column.id === "_select" ? (e) => e.stopPropagation() : undefined}
                        className={cn(
                          "border-b border-line px-3 py-2.5 align-middle",
                          alignCls(meta?.align),
                          meta?.align === "right" && "tabular whitespace-nowrap",
                          (meta?.sticky || (selectable && i === 0)) && cn("sticky z-[1] group-hover:bg-gray-50", row.getIsSelected() ? "bg-brand-50" : "bg-surface"),
                          meta?.className,
                        )}
                        style={stickyStyle(meta?.sticky, i)}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              ))}
        </tbody>
        {footer && data && data.length > 0 && (
          <tfoot className="sticky bottom-0 z-10">
            <tr>
              {table.getAllLeafColumns().map((c, i) => (
                <td
                  key={c.id}
                  className={cn(
                    "tabular whitespace-nowrap border-t border-line bg-gray-50/95 px-3 py-2.5 text-sm font-semibold text-ink backdrop-blur",
                    alignCls(c.columnDef.meta?.align),
                    (c.columnDef.meta?.sticky || (selectable && i === 0)) && "sticky z-20",
                  )}
                  style={stickyStyle(c.columnDef.meta?.sticky, i)}
                >
                  {c.columnDef.meta?.footer ?? null}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
      {!loading && data && data.length === 0 && <div className="p-2">{empty}</div>}
    </div>
  );
}
