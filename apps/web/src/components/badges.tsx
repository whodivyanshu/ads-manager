import { deliveryStatusTone, type Platform } from "@adcontrol/shared";
import { Badge, type Tone } from "@/components/ui/core";
import { titleCase } from "@/lib/format";

export function PlatformIcon({ platform, className = "size-4" }: { platform: Platform | string; className?: string }) {
  if (platform === "meta")
    return (
      <svg viewBox="0 0 24 24" className={className} aria-label="Meta">
        <path fill="#0866ff" d="M6.9 5C4.2 5 2 8.6 2 12.6 2 15.6 3.5 18 5.8 18c1.7 0 3-1 5.1-4.6l1.2-2.1.3.5 1.5 2.4c2 3.2 3.2 3.8 4.6 3.8 2.4 0 3.6-2.6 3.6-5.5C22 8.4 19.9 5 17.2 5c-1.6 0-2.9 1.1-4.4 3.3l-.7 1.1-.5-.8C10 6.3 8.6 5 6.9 5zm-.1 2.6c1 0 1.8.8 3.3 3l-1.5 2.4c-1.3 2-2 2.6-2.8 2.6-.9 0-1.4-1-1.4-2.7 0-2.8 1.1-5.3 2.4-5.3zm10.3 0c1.4 0 2.4 2.3 2.4 5 0 1.6-.4 2.7-1.3 2.7-.8 0-1.4-.6-2.9-3l-1.4-2.3c1.2-1.7 2.1-2.4 3.2-2.4z" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" className={className} aria-label="Google Ads">
      <path fill="#fbbc04" d="M3.3 16.6 9.6 5.7a3.3 3.3 0 0 1 5.7 3.3L9 19.9a3.3 3.3 0 0 1-5.7-3.3z" />
      <path fill="#4285f4" d="M20.7 16.6 14.4 5.7a3.3 3.3 0 1 0-5.7 3.3L15 19.9a3.3 3.3 0 0 0 5.7-3.3z" />
      <circle cx="6.1" cy="18.2" r="3.3" fill="#34a853" />
    </svg>
  );
}

export function PlatformBadge({ platform }: { platform: Platform | string }) {
  return (
    <Badge tone={platform === "meta" ? "meta" : "google"} className="gap-1">
      <PlatformIcon platform={platform} className="size-3" />
      {platform === "meta" ? "Meta" : "Google"}
    </Badge>
  );
}

const CONFIGURED: Record<string, Tone> = { active: "success", paused: "neutral", archived: "neutral", removed: "danger", unknown: "neutral" };

/** Configured status = what we set. Shown separately from delivery status everywhere. */
export function ConfiguredStatus({ status }: { status: string | null | undefined }) {
  const s = (status ?? "unknown").toLowerCase();
  return (
    <Badge tone={CONFIGURED[s] ?? "neutral"} dot>
      {titleCase(s)}
    </Badge>
  );
}

/** Delivery status = what the platform reports it is actually doing. */
export function DeliveryStatus({ platform, status, title }: { platform: Platform; status: string | null | undefined; title?: string }) {
  if (!status) return <span className="text-xs text-faint">—</span>;
  const tone = deliveryStatusTone(platform, status);
  return (
    <Badge tone={tone} title={title}>
      {titleCase(status)}
    </Badge>
  );
}

export function SeverityBadge({ severity }: { severity: string }) {
  const tone: Tone = severity === "critical" || severity === "high" ? "danger" : severity === "warning" || severity === "medium" ? "warning" : "info";
  return <Badge tone={tone}>{titleCase(severity)}</Badge>;
}
