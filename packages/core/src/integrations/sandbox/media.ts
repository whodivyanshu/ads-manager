import { hash32 } from "./random";

const PALETTES = [
  ["#6366f1", "#a855f7"],
  ["#0ea5e9", "#22d3ee"],
  ["#f97316", "#facc15"],
  ["#10b981", "#84cc16"],
  ["#ef4444", "#f472b6"],
  ["#334155", "#64748b"],
  ["#8b5cf6", "#ec4899"],
];

/** Deterministic placeholder artwork for sandbox creatives/assets (clearly labelled "SANDBOX"). */
export function renderSandboxMediaSvg(key: string): string {
  const safe = key.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 60);
  const h = hash32(safe);
  const [a, b] = PALETTES[h % PALETTES.length]!;
  const shapes = Array.from({ length: 5 }, (_, i) => {
    const x = (h >> (i * 3)) % 600;
    const y = (h >> (i * 2 + 1)) % 600;
    const r = 40 + ((h >> i) % 120);
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="white" fill-opacity="${0.06 + (i % 3) * 0.04}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
<rect width="600" height="600" fill="url(#g)"/>${shapes}
<text x="300" y="300" font-family="system-ui,Segoe UI,Arial" font-size="34" font-weight="700" fill="white" text-anchor="middle">${safe.replace(/-/g, " ").slice(0, 26)}</text>
<text x="300" y="560" font-family="system-ui,Segoe UI,Arial" font-size="18" fill="white" fill-opacity="0.8" text-anchor="middle">SANDBOX CREATIVE</text>
</svg>`;
}
