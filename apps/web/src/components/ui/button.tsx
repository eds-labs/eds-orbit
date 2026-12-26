"use client";

import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

const buttonVariants = cva("button", {
  variants: {
    variant: {
      primary: "button-primary",
      secondary: "button-outline",
      default: "button-primary",
      outline: "button-outline",
      ghost: "button-ghost",
      destructive: "button-danger",
    },
    size: { default: "", sm: "button-sm", icon: "button-icon" },
  },
  defaultVariants: { variant: "default", size: "default" },
});
type NativeButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { loading?: boolean };

export function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: NativeButtonProps &
  ({ asChild?: false } | { asChild: true; loading?: never })) {
  const buttonClass = cn(buttonVariants({ variant, size }), className);

  if (asChild) {
    return (
      <Slot
        data-slot="button"
        className={buttonClass}
        {...{ ...props, disabled }}
      >
        {children}
      </Slot>
    );
  }

  return (
    <button
      {...props}
      data-slot="button"
      className={buttonClass}
      disabled={disabled || loading}
      aria-busy={loading || props["aria-busy"]}
      data-loading={loading || undefined}
    >
      {loading && <LoaderCircle aria-hidden="true" className="spin" />}
      {(!loading || size !== "icon") && children}
    </button>
  );
}

type AccessibleName = { "aria-label": string } | { "aria-labelledby": string };

export function IconButton({
  type = "button",
  ...props
}: Omit<NativeButtonProps, "size"> & AccessibleName) {
  return <Button {...props} type={type} size="icon" />;
}
