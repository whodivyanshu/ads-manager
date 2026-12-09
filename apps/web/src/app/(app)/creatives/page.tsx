"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileVideo, ImageIcon, Search, Send, Trash2, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { useAccounts, useBrands } from "@/components/filter-bar";
import { mediaUrl } from "@/components/media-picker";
import { Alert, Badge, Button, Card, Drawer, EmptyState, Field, Input, KeyValue, PageHeader, Segmented, Select, Skeleton, Textarea } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cn, dateTime, num, relative } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { MediaAsset, MediaDetail, MediaList } from "@/lib/types";

const fileSize = (b: number | null | undefined) => (b == null ? "—" : b > 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export default function CreativesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const canUpload = useCan("analyst");
  const brands = useBrands();
  const [kind, setKind] = useState<"all" | "image" | "video">("all");
  const [search, setSearch] = useState("");
  const [brandId, setBrandId] = useState("");
  const [tag, setTag] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [uploadBrand, setUploadBrand] = useState("");
  const [uploading, setUploading] = useState<{ name: string; status: "uploading" | "done" | "failed"; error?: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const q = useQuery({
    queryKey: ["media", kind, search, brandId, tag],
    queryFn: () => api.get<MediaList>("/creatives/media", { kind: kind === "all" ? undefined : kind, search: search || undefined, brandId: brandId || undefined, tag: tag || undefined, limit: 200 }),
    placeholderData: (p) => p,
  });
  const tags = useQuery({ queryKey: ["media-tags"], queryFn: () => api.get<{ tag: string; count: number }[]>("/creatives/tags") });

  async function upload(files: FileList | File[]) {
    const list = Array.from(files);
    setUploading(list.map((f) => ({ name: f.name, status: "uploading" })));
    let ok = 0;
    for (const [i, f] of list.entries()) {
      const form = new FormData();
      // Fields first: the server reads them alongside the file stream.
      form.append("name", f.name.replace(/\.[^.]+$/, "").slice(0, 200));
      if (uploadBrand) form.append("brandId", uploadBrand);
      form.append("file", f);
      try {
        await api.upload("/creatives/media", form);
        ok++;
        setUploading((u) => u.map((x, j) => (j === i ? { ...x, status: "done" } : x)));
      } catch (e) {
        setUploading((u) => u.map((x, j) => (j === i ? { ...x, status: "failed", error: errorMessage(e) } : x)));
      }
    }
    if (ok) toast.success(`${ok} file(s) uploaded`);
    qc.invalidateQueries({ queryKey: ["media"] });
    qc.invalidateQueries({ queryKey: ["media-tags"] });
  }

  const items = q.data?.items ?? [];
  return (
    <div className="space-y-4">
      <PageHeader
        title="Creatives"
        description="One library for images and videos. Files are checked by content, stored privately and uploaded to Meta or Google only when used or pushed."
        actions={
          canUpload ? (
            <>
              <Select value={uploadBrand} onChange={(e) => setUploadBrand(e.target.value)} className="h-9 w-44" aria-label="Brand for new uploads">
                <option value="">No brand</option>
                {brands.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
              <Button variant="primary" icon={<Upload className="size-4" />} onClick={() => fileRef.current?.click()}>
                Upload
              </Button>
              <input
                ref={fileRef}
                type="file"
                hidden
                multiple
                accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime"
                onChange={(e) => {
                  if (e.target.files?.length) upload(e.target.files);
                  e.target.value = "";
                }}
              />
            </>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or file" className="h-8 w-64 pl-8" />
        </div>
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { id: "all", label: "All" },
            { id: "image", label: "Images" },
            { id: "video", label: "Videos" },
          ]}
        />
        <Select value={brandId} onChange={(e) => setBrandId(e.target.value)} className="h-8 w-44 py-0 text-sm" aria-label="Brand">
          <option value="">All brands</option>
          {brands.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        {tags.data && tags.data.length > 0 && (
          <Select value={tag} onChange={(e) => setTag(e.target.value)} className="h-8 w-40 py-0 text-sm" aria-label="Tag">
            <option value="">All tags</option>
            {tags.data.map((t) => (
              <option key={t.tag} value={t.tag}>
                {t.tag} ({t.count})
              </option>
            ))}
          </Select>
        )}
        <span className="ml-auto text-sm text-muted">{q.data ? `${num(q.data.total)} files` : ""}</span>
      </div>

      {uploading.length > 0 && (
        <Card className="space-y-1.5 p-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">Uploads</p>
            <Button size="xs" variant="ghost" aria-label="Dismiss" onClick={() => setUploading([])}>
              <X className="size-3.5" />
            </Button>
          </div>
          {uploading.map((u, i) => (
            <p key={i} className="flex items-center gap-2 text-sm">
              <span className={cn("size-2 rounded-full", u.status === "done" ? "bg-good" : u.status === "failed" ? "bg-bad" : "animate-pulse bg-brand-500")} />
              <span className="truncate">{u.name}</span>
              {u.error && <span className="text-xs text-bad">{u.error}</span>}
            </p>
          ))}
        </Card>
      )}

      <div
        onDragOver={(e) => {
          if (!canUpload) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (canUpload && e.dataTransfer.files.length) upload(e.dataTransfer.files);
        }}
        className={cn("rounded-card transition-colors", dragging && "bg-brand-50 ring-2 ring-dashed ring-brand-400")}
      >
        {q.isLoading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {Array.from({ length: 12 }).map((_, i) => (
              <Skeleton key={i} className="aspect-square w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <Card>
            <EmptyState
              icon={<ImageIcon className="size-5" />}
              title={search || tag || brandId || kind !== "all" ? "No files match" : "Your library is empty"}
              description={canUpload ? "Drop images or videos here, or use Upload. JPEG, PNG, GIF, WebP, MP4 and MOV are supported." : "Analysts and admins can upload files."}
            />
          </Card>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {items.map((m) => (
              <MediaTile key={m.id} m={m} onOpen={() => setOpenId(m.id)} />
            ))}
          </div>
        )}
      </div>
      <MediaDrawer id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function MediaTile({ m, onOpen }: { m: MediaAsset; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="group overflow-hidden rounded-card border border-line bg-surface text-left shadow-card transition hover:border-gray-300 hover:shadow-pop">
      <div className="relative aspect-square bg-gray-50">
        {m.kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={mediaUrl(m.id)} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-1 text-muted">
            <FileVideo className="size-8" />
            <span className="text-xs">{m.durationSeconds ? `${Math.round(m.durationSeconds)}s` : "Video"}</span>
          </div>
        )}
        <div className="absolute bottom-2 left-2 flex gap-1">
          {[...new Set(m.platformUploads.map((u) => u.platform))].map((p) => (
            <span key={p} className="rounded-full bg-white/90 p-1 shadow">
              <PlatformIcon platform={p} className="size-3" />
            </span>
          ))}
        </div>
      </div>
      <div className="space-y-0.5 p-2.5">
        <p className="truncate text-sm font-medium">{m.name}</p>
        <p className="text-xs text-faint">
          {m.width && m.height ? `${m.width}×${m.height} · ` : ""}
          {fileSize(m.sizeBytes)}
          {m.usedInCreatives ? ` · used ${m.usedInCreatives}×` : ""}
        </p>
      </div>
    </button>
  );
}

function MediaDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const canEdit = useCan("analyst");
  const canPush = useCan("admin");
  const brands = useBrands();
  const accounts = useAccounts(true);
  const d = useQuery({ queryKey: ["media-detail", id], queryFn: () => api.get<MediaDetail>(`/creatives/media/${id}`), enabled: !!id });
  const [draft, setDraft] = useState<{ name: string; brandId: string; notes: string; tags: string } | null>(null);
  const [target, setTarget] = useState("");
  const m = d.data;
  const form = draft ?? (m ? { name: m.name, brandId: m.brandId ?? "", notes: m.notes ?? "", tags: m.tags.join(", ") } : null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["media"] });
    qc.invalidateQueries({ queryKey: ["media-detail", id] });
    qc.invalidateQueries({ queryKey: ["media-tags"] });
  };
  const save = useMutation({
    mutationFn: () => api.patch(`/creatives/media/${id}`, { name: form!.name, brandId: form!.brandId || null, notes: form!.notes || null, tags: form!.tags.split(",").map((t) => t.trim()).filter(Boolean) }),
    onSuccess: () => {
      toast.success("Saved");
      setDraft(null);
      refresh();
    },
    onError: (e) => toast.error("Could not save", errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/creatives/media/${id}`),
    onSuccess: () => {
      toast.success("Removed from the library");
      refresh();
      onClose();
    },
    onError: (e) => toast.error("Could not delete", errorMessage(e)),
  });
  const push = useMutation({
    mutationFn: () => {
      const acc = accounts.data?.find((a) => a.id === target);
      return api.post(`/creatives/media/${id}/push`, { adAccountId: target, platform: acc?.platform });
    },
    onSuccess: () => {
      toast.success("Uploaded to the ad account");
      refresh();
    },
    onError: (e) => toast.error("Upload to the platform failed", errorMessage(e)),
  });
  const close = () => {
    setDraft(null);
    setTarget("");
    onClose();
  };
  return (
    <Drawer
      open={!!id}
      onClose={close}
      title={m?.name ?? "Loading…"}
      subtitle={m ? `${m.mimeType} · ${fileSize(m.sizeBytes)} · uploaded ${relative(m.createdAt)}` : undefined}
      footer={
        canEdit && m ? (
          <>
            <Button variant="danger" icon={<Trash2 className="size-4" />} loading={remove.isPending} onClick={() => confirm("Remove this file from the library? Ads that already use it are not affected.") && remove.mutate()}>
              Delete
            </Button>
            <div className="flex-1" />
            <Button onClick={close}>Close</Button>
            <Button variant="primary" loading={save.isPending} disabled={!draft} onClick={() => save.mutate()}>
              Save changes
            </Button>
          </>
        ) : undefined
      }
    >
      {!m || !form ? (
        <Skeleton className="aspect-video w-full" />
      ) : (
        <div className="space-y-5">
          <div className="overflow-hidden rounded-lg border border-line bg-gray-50">
            {m.kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={mediaUrl(m.id)} alt="" className="mx-auto max-h-80 object-contain" />
            ) : (
              <video src={mediaUrl(m.id)} controls className="mx-auto max-h-80" />
            )}
          </div>
          <KeyValue
            items={[
              { label: "Dimensions", value: m.width && m.height ? `${m.width} × ${m.height}` : "—" },
              { label: "Original file", value: m.originalFilename ?? "—" },
              { label: "Uploaded", value: dateTime(m.createdAt) },
            ]}
          />
          <div className="space-y-3">
            <Field label="Name">
              <Input value={form.name} disabled={!canEdit} onChange={(e) => setDraft({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Brand">
              <Select value={form.brandId} disabled={!canEdit} onChange={(e) => setDraft({ ...form, brandId: e.target.value })}>
                <option value="">No brand</option>
                {brands.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Tags" hint="Comma-separated, e.g. winter, ugc, 1x1">
              <Input value={form.tags} disabled={!canEdit} onChange={(e) => setDraft({ ...form, tags: e.target.value })} />
            </Field>
            <Field label="Notes">
              <Textarea rows={3} value={form.notes} disabled={!canEdit} onChange={(e) => setDraft({ ...form, notes: e.target.value })} />
            </Field>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-semibold">On ad platforms</p>
            {m.platformUploads.length === 0 ? (
              <p className="text-sm text-muted">Not uploaded to any ad account yet. It is uploaded automatically when used in an ad.</p>
            ) : (
              <ul className="space-y-1.5">
                {m.platformUploads.map((u) => (
                  <li key={`${u.platform}-${u.adAccountId}`} className="flex items-center gap-2 text-sm">
                    <PlatformIcon platform={u.platform} className="size-3.5" />
                    <span>{u.accountName ?? u.adAccountId}</span>
                    <Badge tone={u.status === "ready" ? "success" : u.status === "failed" ? "danger" : "neutral"}>{u.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
            {canPush && m.kind === "image" && (
              <div className="flex gap-2 pt-1">
                <Select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Ad account">
                  <option value="">Upload to an ad account…</option>
                  {accounts.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.platform === "meta" ? "Meta" : "Google"} · {a.name}
                    </option>
                  ))}
                </Select>
                <Button icon={<Send className="size-4" />} disabled={!target} loading={push.isPending} onClick={() => push.mutate()}>
                  Upload
                </Button>
              </div>
            )}
          </div>

          {m.creatives.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold">Used in Meta creatives</p>
              <ul className="space-y-1 text-sm">
                {m.creatives.map((c) => (
                  <li key={c.id} className="truncate">
                    {c.name ?? c.externalId}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {m.kind === "video" && <Alert tone="info">Videos are uploaded to Meta when used in a video ad. Google Ads uses YouTube video IDs instead of uploaded files.</Alert>}
        </div>
      )}
    </Drawer>
  );
}
