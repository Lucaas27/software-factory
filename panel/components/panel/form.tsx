import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A labelled field with an optional note under it. */
export function FormField({ label, htmlFor, description, children, className }: { label: string; htmlFor?: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {description && <p className="text-xs text-pretty text-muted-foreground">{description}</p>}
    </div>
  );
}

/** A native checkbox, so it posts with server-action forms. */
export function CheckboxField({ name, label, defaultChecked, description }: { name: string; label: string; defaultChecked?: boolean; description?: ReactNode }) {
  return (
    <label className="flex items-start gap-2.5">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-0.5 size-4 shrink-0 rounded accent-primary" />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm">{label}</span>
        {description && <span className="text-xs text-muted-foreground">{description}</span>}
      </span>
    </label>
  );
}

export function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{children}</code>;
}

/** The scrolling body of a form page. */
export function FormPage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn("mx-auto flex w-full max-w-5xl flex-col divide-y p-4 md:p-6", className)}>{children}</div>
    </div>
  );
}
