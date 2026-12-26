import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import styles from "./layout-patterns.module.css";

export function Toolbar({
  label,
  filters,
  search,
  actions,
  className,
}: {
  label?: string;
  filters?: ReactNode;
  search?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(styles.toolbar, className)}
      role={label ? "group" : undefined}
      aria-label={label}
    >
      {filters}
      {search}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}

type SurfaceProps = Omit<ComponentProps<"section">, "title"> & {
  title?: ReactNode;
  as?: "h2" | "h3" | "h4";
  headingId?: string;
  headingProps?: Omit<ComponentProps<"h2">, "children" | "id">;
  actions?: ReactNode;
};

function SurfaceHeading({
  id,
  as: Heading,
  headingProps,
  title,
  actions,
  className,
}: Pick<SurfaceProps, "title" | "actions" | "className" | "headingProps"> & {
  id: string;
  as: NonNullable<SurfaceProps["as"]>;
}) {
  return title || actions ? (
    <div className={cn(className, styles.heading)}>
      {title && <Heading {...headingProps} id={id}>{title}</Heading>}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  ) : null;
}

export function Panel({
  title,
  as = "h2",
  headingId,
  headingProps,
  actions,
  children,
  className,
  bodyClassName,
  ...props
}: SurfaceProps & { bodyClassName?: string }) {
  const generatedId = useId();
  const id = headingId ?? generatedId;
  return (
    <section
      aria-labelledby={title ? id : undefined}
      {...props}
      className={cn("panel", styles.panel, className)}
    >
      <SurfaceHeading
        id={id}
        as={as}
        headingProps={headingProps}
        title={title}
        actions={actions}
        className="panel-head"
      />
      <div className={bodyClassName ?? styles.panelBody}>{children}</div>
    </section>
  );
}

export function Section({
  title,
  as = "h2",
  headingId,
  headingProps,
  actions,
  children,
  className,
  ...props
}: SurfaceProps) {
  const generatedId = useId();
  const id = headingId ?? generatedId;
  return (
    <section
      aria-labelledby={title ? id : undefined}
      {...props}
      className={cn(styles.section, className)}
    >
      <SurfaceHeading id={id} as={as} headingProps={headingProps} title={title} actions={actions} />
      {children}
    </section>
  );
}

export function FormActions({
  children,
  className,
  ...props
}: ComponentProps<"div">) {
  return (
    <div {...props} className={cn("form-actions", className)}>
      {children}
    </div>
  );
}

export function DashboardGrid({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("home-cards", className)} />;
}
