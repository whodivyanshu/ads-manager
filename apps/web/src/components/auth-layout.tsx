import type { ReactNode } from "react";

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2">
            <img src="/icon.svg" alt="" className="size-8" />
            <span className="text-lg font-semibold tracking-tight">AdControl</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-sm text-muted">{subtitle}</p>
          <div className="mt-8">{children}</div>
        </div>
      </div>
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-700 via-brand-600 to-indigo-400 lg:block">
        <div className="absolute inset-0 opacity-20 [background-image:radial-gradient(circle_at_1px_1px,white_1px,transparent_0)] [background-size:22px_22px]" />
        <div className="relative flex h-full flex-col justify-end p-12 text-white">
          <p className="text-3xl leading-tight font-semibold tracking-tight">Meta and Google Ads,<br />one honest view.</p>
          <ul className="mt-6 space-y-2 text-sm text-indigo-100">
            <li>• Currency-correct reporting across every account and brand</li>
            <li>• Verified changes with safety limits and a full audit trail</li>
            <li>• Automations and an AI analyst that ask before they act</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
