"use client";

import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/format";

export function Popover({ trigger, children, align = "left", className }: { trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right"; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <div onClick={() => setOpen((o) => !o)}>{trigger(open)}</div>
      {open && (
        <div className={cn("animate-fade-in absolute top-full z-40 mt-1.5 min-w-56 rounded-xl bg-surface p-1 shadow-pop", align === "right" ? "right-0" : "left-0", className)}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MultiSelect({ label, options, value, onChange, emptyLabel = "All", icon }: { label: string; options: { id: string; label: ReactNode; hint?: ReactNode; color?: string }[]; value: string[]; onChange: (v: string[]) => void; emptyLabel?: string; icon?: ReactNode }) {
  const selected = options.filter((o) => value.includes(o.id));
  const summary = selected.length === 0 ? emptyLabel : selected.length === 1 ? selected[0]!.label : `${selected.length} selected`;
  return (
    <Popover
      trigger={(open) => (
        <button className={cn("inline-flex h-8 items-center gap-1.5 rounded-[10px] bg-surface px-2.5 text-[13px] shadow-button ring-1 transition-shadow hover:ring-gray-400/60", value.length ? "text-ink ring-ink/40" : "text-ink-2 ring-line-strong", open && "ring-2 ring-brand-500/70")}>
          {icon}
          <span className="text-muted">{label}:</span>
          <span className="max-w-40 truncate font-medium">{summary}</span>
          <ChevronDown className="size-3.5 text-faint" />
        </button>
      )}
    >
      {() => (
        <div className="max-h-80 w-64 overflow-y-auto">
          <button className="w-full rounded-md px-2 py-1.5 text-left text-xs text-muted hover:bg-gray-50" onClick={() => onChange([])}>
            Clear selection
          </button>
          {options.length === 0 && <p className="px-2 py-2 text-xs text-muted">Nothing to choose yet.</p>}
          {options.map((o) => {
            const on = value.includes(o.id);
            return (
              <button
                key={o.id}
                onClick={() => onChange(on ? value.filter((v) => v !== o.id) : [...value, o.id])}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-50"
              >
                <span className={cn("flex size-4 items-center justify-center rounded border", on ? "border-brand-600 bg-brand-600 text-white" : "border-line-strong")}>{on && <Check className="size-3" />}</span>
                {o.color && <span className="size-2.5 rounded-full" style={{ background: o.color }} />}
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.hint && <span className="text-xs text-faint">{o.hint}</span>}
              </button>
            );
          })}
        </div>
      )}
    </Popover>
  );
}
