import type { Stage } from "@factory/shared";

export const money = (usd: number) => `$${usd.toFixed(2)}`;

export function ago(iso: string, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export const StageBadge = ({ stage }: { stage: Stage }) => <span className={`stage stage-${stage}`}>{stage}</span>;
