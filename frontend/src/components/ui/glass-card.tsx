/**
 * GlassCard Component
 *
 * A glassmorphism-styled card component with backdrop blur effect.
 * Perfect for creating modern, translucent UI elements.
 *
 * Features:
 * - Backdrop blur effect
 * - Multiple variants (default, hover, glow)
 * - Customizable padding and border radius
 * - Optional header and footer sections
 *
 * Usage:
 * <GlassCard variant="hover">
 *   <GlassCardHeader>Title</GlassCardHeader>
 *   <GlassCardContent>Content here</GlassCardContent>
 * </GlassCard>
 */

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Outer shell: shadow and border must not sit on the same layer as overflow-hidden
// (that clips box-shadow). Inner layer keeps blur + rounded clip.
const glassCardShellVariants = cva("relative border border-[#2b3240] bg-[#181c25]", {
  variants: {
    variant: {
      default: "shadow-sm",
      hover:
        "shadow-sm transition-colors duration-200 hover:border-[#3d4759]",
      glow: "border-[#3b82f6]/50",
      outline: "bg-transparent border",
    },
    radius: {
      default: "rounded-xl",
      sm: "rounded-lg",
      lg: "rounded-2xl",
      full: "rounded-full",
    },
  },
  defaultVariants: {
    variant: "default",
    radius: "default",
  },
});

const glassCardInnerVariants = cva(
  "h-full min-h-0 w-full bg-transparent overflow-hidden",
  {
    variants: {
      radius: {
        default: "rounded-xl",
        sm: "rounded-lg",
        lg: "rounded-2xl",
        full: "rounded-full",
      },
      padding: {
        none: "p-0",
        sm: "p-4",
        default: "p-4 sm:p-5",
        lg: "p-6",
      },
    },
    defaultVariants: {
      radius: "default",
      padding: "default",
    },
  },
);

export interface GlassCardProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof glassCardShellVariants>,
    VariantProps<typeof glassCardInnerVariants> {}

const GlassCard = React.forwardRef<HTMLDivElement, GlassCardProps>(
  ({ className, variant, radius, padding, children, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(glassCardShellVariants({ variant, radius }), className)}
      {...props}
    >
      <div className={glassCardInnerVariants({ radius, padding })}>
        {children}
      </div>
    </div>
  ),
);
GlassCard.displayName = "GlassCard";

/**
 * GlassCardHeader Component
 */
const GlassCardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col space-y-1.5 pb-4", className)}
    {...props}
  />
));
GlassCardHeader.displayName = "GlassCardHeader";

/**
 * GlassCardTitle Component
 */
const GlassCardTitle = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn(
      "text-xl font-semibold leading-none tracking-tight text-white",
      className,
    )}
    {...props}
  />
));
GlassCardTitle.displayName = "GlassCardTitle";

/**
 * GlassCardDescription Component
 */
const GlassCardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p ref={ref} className={cn("text-sm text-white/90", className)} {...props} />
));
GlassCardDescription.displayName = "GlassCardDescription";

/**
 * GlassCardContent Component
 */
const GlassCardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("text-white", className)} {...props} />
));
GlassCardContent.displayName = "GlassCardContent";

/**
 * GlassCardFooter Component
 */
const GlassCardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex items-center pt-4 border-t border-white/10", className)}
    {...props}
  />
));
GlassCardFooter.displayName = "GlassCardFooter";

export {
  GlassCard,
  GlassCardHeader,
  GlassCardTitle,
  GlassCardDescription,
  GlassCardContent,
  GlassCardFooter,
  glassCardShellVariants,
  glassCardInnerVariants,
};
