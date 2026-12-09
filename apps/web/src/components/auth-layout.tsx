import { Check, ShieldCheck, Sparkles } from "lucide-react";
import type { ReactNode } from "react";

/* A static product preview built from the app's own tile styles. Values are illustrative and labelled as such. */
function PreviewSpark() {
  const pts = [38, 42, 40, 47, 44, 52, 49, 58, 55, 63, 60, 70, 66, 74];
  const w = 260;
  const h = 70;
  const max = Math.max(...pts);
  const min = Math.min(...pts);
  const d = pts.map((p, i) => `${(i / (pts.length - 1)) * w},${h - ((p - min) / (max - min)) * (h - 8) - 4}`).join(" L");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-[70px] w-full" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="pv" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#161615" stopOpacity="0.12" />
          <stop offset="1" stopColor="#161615" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`M${d} L${w},${h} L0,${h}Z`} fill="url(#pv)" />
      <path d={`M${d}`} fill="none" stroke="#161615" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Preview() {
  return (
    <div className="relative grid w-full max-w-[520px] grid-cols-6 gap-3" aria-hidden>
      <div className="animate-rise col-span-4 rounded-[20px] bg-white p-5 shadow-pop">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted">Ad spend · last 30 days</span>
          <span className="rounded-full bg-good-soft px-1.5 py-0.5 text-[11px] font-medium text-good">+12.4% ROAS</span>
        </div>
        <p className="tabular mt-2 text-[34px] leading-none font-semibold tracking-[-0.045em] text-ink">₹37.9L</p>
        <div className="mt-4">
          <PreviewSpark />
        </div>
      </div>
      <div className="animate-rise col-span-2 flex flex-col justify-between rounded-[20px] bg-ink p-4 text-white shadow-pop [animation-delay:80ms]">
        <span className="text-[11px] text-white/50">Platform mix</span>
        <div>
          <div className="flex h-2 gap-0.5">
            <span className="w-[56%] rounded-l-full bg-[#338ced]" />
            <span className="flex-1 rounded-r-full bg-[#e76624]" />
          </div>
          <div className="mt-3 space-y-1.5 text-[12px]">
            <p className="flex justify-between">
              <span className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-[#338ced]" />
                Meta
              </span>
              <span className="tabular text-white/70">56%</span>
            </p>
            <p className="flex justify-between">
              <span className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-[#e76624]" />
                Google
              </span>
              <span className="tabular text-white/70">44%</span>
            </p>
          </div>
        </div>
      </div>
      <div className="animate-rise col-span-3 rounded-[20px] bg-white p-4 shadow-pop [animation-delay:160ms]">
        <div className="flex items-center gap-2">
          <span className="flex size-6 items-center justify-center rounded-lg bg-good-soft text-good">
            <ShieldCheck className="size-3.5" />
          </span>
          <span className="text-[12px] font-medium text-ink">Budget change verified</span>
        </div>
        <p className="mt-2 text-[11.5px] leading-snug text-muted">Daily budget ₹8,000 → ₹9,500. Read back from the platform and logged.</p>
      </div>
      <div className="animate-rise col-span-3 flex flex-col justify-between rounded-[20px] bg-[linear-gradient(135deg,#efeefe,#fdf1e8)] p-4 shadow-pop [animation-delay:240ms]">
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
          <Sparkles className="size-3.5 text-brand-600" /> Analyst
        </span>
        <p className="mt-2 rounded-xl rounded-tl-sm bg-white/80 px-2.5 py-2 text-[11.5px] leading-snug text-ink-2 shadow-sm">CPA fell 3% as Google Search took a bigger share. Shift ₹1.5k/day from Reels Reach?</p>
      </div>
    </div>
  );
}

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid min-h-screen bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="" className="size-7 rounded-[9px]" />
          <span className="text-[15px] font-semibold tracking-[-0.02em]">AdControl</span>
        </div>
        <div className="mx-auto flex w-full max-w-[360px] flex-1 flex-col justify-center py-12">
          <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.035em]">{title}</h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-muted">{subtitle}</p>
          <div className="mt-8">{children}</div>
        </div>
        <p className="text-[11px] text-faint">Private workspace · access is limited to your team</p>
      </div>
      <div className="relative hidden overflow-hidden p-3 lg:block">
        <div className="relative flex h-full flex-col overflow-hidden rounded-[28px] bg-canvas">
          <div className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,#000_35%,transparent_80%)]" />
          <div className="absolute -top-32 -right-24 size-[420px] rounded-full bg-[radial-gradient(circle,rgb(109_106_240/0.22),transparent_65%)]" />
          <div className="absolute -bottom-40 -left-24 size-[460px] rounded-full bg-[radial-gradient(circle,rgb(244_114_48/0.16),transparent_65%)]" />
          <div className="relative flex flex-1 items-center justify-center px-10 pt-12">
            <div className="animate-float">
              <Preview />
            </div>
          </div>
          <div className="relative px-12 pt-6 pb-12">
            <p className="max-w-md text-[26px] leading-[1.15] font-semibold tracking-[-0.035em] text-ink">Meta and Google Ads, one honest view.</p>
            <ul className="mt-5 grid max-w-lg gap-2 text-[13px] text-ink-2">
              {["Currency-correct reporting across every account and brand", "Verified changes with safety limits and a full audit trail", "Automations and an AI analyst that ask before they act"].map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <span className="flex size-4 items-center justify-center rounded-full bg-ink text-white">
                    <Check className="size-2.5" strokeWidth={3} />
                  </span>
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
