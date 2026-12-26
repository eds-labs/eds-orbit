"use client";

import { isValidElement, type ComponentProps } from "react";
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
  "aria-disabled": ariaDisabled,
  children,
  ...props
}: NativeButtonProps &
  ({ asChild?: false } | { asChild: true; loading?: never })) {
  const buttonClass = cn(buttonVariants({ variant, size }), className);

  if (asChild) {
    if (disabled || ariaDisabled === true || ariaDisabled === "true") {
      const link = isValidElement<ComponentProps<"a">>(children)
        ? children.props
        : undefined;
      return (
        <span
          role="link"
          aria-disabled="true"
          aria-label={props["aria-label"] ?? link?.["aria-label"]}
          aria-labelledby={
            props["aria-labelledby"] ?? link?.["aria-labelledby"]
          }
          aria-describedby={
            props["aria-describedby"] ?? link?.["aria-describedby"]
          }
          aria-current={props["aria-current"] ?? link?.["aria-current"]}
          id={props.id ?? link?.id}
          title={props.title ?? link?.title}
          data-slot="button"
          className={cn(buttonClass, link?.className)}
        >
          {link ? link.children : children}
        </span>
      );
    }

    return (
      <Slot
        data-slot="button"
        className={buttonClass}
        aria-disabled={ariaDisabled}
        {...props}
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
      aria-disabled={ariaDisabled}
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
