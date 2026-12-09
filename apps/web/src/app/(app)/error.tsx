"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect } from "react";

/** Route-level error boundary: keeps the shell usable when one page fails to render. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-surface p-6 text-center">
      <span className="mx-auto grid size-10 place-items-center rounded-full bg-bad-soft text-bad">
        <TriangleAlert className="size-5" />
      </span>
      <h1 className="mt-3 text-base font-semibold text-ink">This page hit an error</h1>
      <p className="mt-1 text-sm text-muted">Nothing was changed in your ad accounts. Try again, or open another page from the menu.</p>
      {error.digest && <p className="mt-2 font-mono text-xs text-faint">Reference: {error.digest}</p>}
      <button onClick={reset} className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-gray-50">
        <RotateCcw className="size-4" /> Try again
      </button>
    </div>
  );
}
