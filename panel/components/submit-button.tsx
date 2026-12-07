"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "@/components/ui/button";

/**
 * A form's submit button that shows the action is under way: every submit button in the form is
 * disabled while it runs, and the one that was pressed shows a spinner.
 */
export function SubmitButton({ onClick, ...props }: Omit<ButtonProps, "type" | "loading">) {
  const { pending } = useFormStatus();
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (!pending) setPressed(false);
  }, [pending]);
  return (
    <Button
      {...props}
      type="submit"
      loading={pending && pressed}
      disabled={pending || props.disabled}
      onClick={(e) => {
        setPressed(true);
        onClick?.(e);
      }}
    />
  );
}
