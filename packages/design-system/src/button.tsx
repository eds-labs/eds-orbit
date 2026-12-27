"use client";

import type {
  ComponentProps,
  KeyboardEvent,
  ReactElement,
  SyntheticEvent,
} from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

const cn = (...classes: Array<string | null | undefined>) =>
  twMerge(clsx(classes));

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
type ButtonVariants = VariantProps<typeof buttonVariants>;
type NativeButtonProps = ComponentProps<"button"> &
  ButtonVariants & { asChild?: false; loading?: boolean };
type AnchorProps = ComponentProps<"a">;
type LinkButtonProps = Omit<AnchorProps, "children" | "href" | "type"> &
  ButtonVariants & {
    asChild: true;
    children: ReactElement<AnchorProps>;
    disabled?: boolean;
    href?: never;
    loading?: never;
    type?: never;
  };

export type ButtonProps = NativeButtonProps | LinkButtonProps;

function isAriaDisabled(value: AnchorProps["aria-disabled"]) {
  return value === true || value === "true";
}

function stopActivation(event: SyntheticEvent) {
  event.preventDefault();
  event.stopPropagation();
}

function isActivationKey(event: KeyboardEvent<HTMLButtonElement>) {
  return event.key === "Enter" || event.key === " ";
}

export function Button(button: ButtonProps) {
  const buttonClass = cn(
    buttonVariants({ variant: button.variant, size: button.size }),
    button.className,
  );
  if (button.asChild) {
    const {
      className,
      variant,
      size,
      asChild,
      disabled,
      children,
      "aria-disabled": ariaDisabled,
      ...props
    } = button;
    const link = children.props;
    if (
      disabled ||
      isAriaDisabled(ariaDisabled) ||
      isAriaDisabled(link["aria-disabled"])
    ) {
      return (
        <span
          role="link"
          aria-disabled="true"
          aria-label={props["aria-label"] ?? link["aria-label"]}
          aria-labelledby={props["aria-labelledby"] ?? link["aria-labelledby"]}
          aria-describedby={
            props["aria-describedby"] ?? link["aria-describedby"]
          }
          aria-description={
            props["aria-description"] ?? link["aria-description"]
          }
          aria-details={props["aria-details"] ?? link["aria-details"]}
          aria-current={props["aria-current"] ?? link["aria-current"]}
          id={props.id ?? link.id}
          title={props.title ?? link.title}
          data-slot="button"
          className={cn(buttonClass, link.className)}
          onClickCapture={stopActivation}
          onAuxClickCapture={stopActivation}
        >
          {link.children}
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

  const {
    className,
    variant,
    size,
    asChild,
    loading = false,
    disabled,
    children,
    "aria-disabled": ariaDisabled,
    onClickCapture,
    onAuxClickCapture,
    onKeyDownCapture,
    onKeyUpCapture,
    ...props
  } = button;
  const nativeDisabled = disabled || loading;
  const inactive = nativeDisabled || isAriaDisabled(ariaDisabled);

  return (
    <button
      {...props}
      data-slot="button"
      className={buttonClass}
      disabled={nativeDisabled}
      aria-disabled={nativeDisabled ? undefined : ariaDisabled}
      aria-busy={loading || props["aria-busy"]}
      data-loading={loading || undefined}
      onClickCapture={inactive ? stopActivation : onClickCapture}
      onAuxClickCapture={inactive ? stopActivation : onAuxClickCapture}
      onKeyDownCapture={(event) => {
        if (inactive && isActivationKey(event)) stopActivation(event);
        else onKeyDownCapture?.(event);
      }}
      onKeyUpCapture={(event) => {
        if (inactive && isActivationKey(event)) stopActivation(event);
        else onKeyUpCapture?.(event);
      }}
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
