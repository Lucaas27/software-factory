import { ChevronsUpDownIcon } from "lucide-react";
import type * as React from "react";
import { selectTriggerIconClassName, selectTriggerVariants } from "@/components/ui/select-variants";
import { cn } from "@/lib/utils";

/** A plain <select> in the panel's select style, so it posts with server-action forms. */
export function NativeSelect({ className, size, ...props }: Omit<React.ComponentProps<"select">, "size"> & { size?: "sm" | "default" | "lg" }) {
  return (
    <span className={cn("relative inline-flex w-full", className)}>
      <select {...props} className={cn(selectTriggerVariants({ size }), "appearance-none pe-8")} />
      <ChevronsUpDownIcon className={cn(selectTriggerIconClassName, "pointer-events-none absolute end-3 top-1/2 -translate-y-1/2")} />
    </span>
  );
}
