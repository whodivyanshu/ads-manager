"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, ImageIcon, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, Dialog, EmptyState, Input, Skeleton } from "@/components/ui/core";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import type { MediaList } from "@/lib/types";

export const mediaUrl = (id: string) => `/api/creatives/media/${id}/file`;

/** Pick one or more images/videos from the creative library. */
export function MediaPicker({
  open,
  onClose,
  onPick,
  multiple = false,
  kind = "image",
  initial = [],
  title = "Choose from the creative library",
  hint,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (ids: string[]) => void;
  multiple?: boolean;
  kind?: "image" | "video";
  initial?: string[];
  title?: string;
  hint?: string;
}) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>(initial);
  const q = useQuery({ queryKey: ["media", kind, search], queryFn: () => api.get<MediaList>("/creatives/media", { kind, search: search || undefined, limit: 120 }), enabled: open });
  const toggle = (id: string) => setPicked((p) => (multiple ? (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]) : [id]));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={title}
      description={hint}
      footer={
        <>
          <span className="mr-auto text-sm text-muted">{picked.length} selected</span>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!picked.length}
            onClick={() => {
              onPick(picked);
              onClose();
            }}
          >
            Use selection
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or tag" className="pl-8" />
        </div>
        {q.isLoading ? (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="aspect-square w-full" />
            ))}
          </div>
        ) : q.data?.items.length ? (
          <div className="grid max-h-[55vh] grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-4">
            {q.data.items.map((m) => {
              const on = picked.includes(m.id);
              return (
                <button
                  type="button"
                  key={m.id}
                  onClick={() => toggle(m.id)}
                  className={cn("group relative overflow-hidden rounded-lg border text-left", on ? "border-brand-500 ring-2 ring-brand-500" : "border-line hover:border-gray-300")}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={mediaUrl(m.id)} alt="" className="aspect-square w-full bg-gray-50 object-cover" loading="lazy" />
                  <div className="p-2">
                    <p className="truncate text-xs font-medium">{m.name}</p>
                    <p className="text-[11px] text-faint">{m.width && m.height ? `${m.width}×${m.height}` : m.mimeType}</p>
                  </div>
                  {on && (
                    <span className="absolute right-2 top-2 flex size-5 items-center justify-center rounded-full bg-brand-600 text-white">
                      <Check className="size-3.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<ImageIcon className="size-5" />}
            title="No media yet"
            description={
              <>
                Upload images in the{" "}
                <Link className="text-brand-700 underline" href="/creatives">
                  creative library
                </Link>{" "}
                first.
              </>
            }
          />
        )}
      </div>
    </Dialog>
  );
}

export function MediaThumbs({ ids, onRemove }: { ids: string[]; onRemove?: (id: string) => void }) {
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((id) => (
        <div key={id} className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={mediaUrl(id)} alt="" className="size-16 rounded-md border border-line object-cover" />
          {onRemove && (
            <button type="button" aria-label="Remove" onClick={() => onRemove(id)} className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-ink text-xs text-white">
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
