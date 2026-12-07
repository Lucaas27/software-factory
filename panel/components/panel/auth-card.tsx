import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";

/** The centred card for pages shown before sign-in: sign-in, not allowed, setup. */
export function AuthCard({ eyebrow, title, children, wide = false }: { eyebrow?: ReactNode; title: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex flex-1 items-center justify-center p-4 md:p-8">
      <Card className={wide ? "w-full max-w-3xl" : "w-full max-w-md"}>
        <div className="flex flex-col gap-4 p-6">
          <div className="flex items-center gap-2">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-primary text-[11px] font-semibold text-primary-foreground">S</span>
            <span className="font-medium">Software Factory</span>
          </div>
          {eyebrow && <p className="font-mono text-xs text-faint">{eyebrow}</p>}
          <h1 className="text-lg font-semibold">{title}</h1>
          {children}
        </div>
      </Card>
    </div>
  );
}
