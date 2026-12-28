/**
 * Badge Component
 *
 * A small label component for displaying status, tags, or categories.
 *
 * Features:
 * - Multiple color variants
 * - Optional icon support
 * - Animated entrance option
 *
 * Usage:
 * <Badge variant="success">Active</Badge>
 * <Badge variant="warning" icon={<AlertIcon />}>Warning</Badge>
 */

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Badge variant styles
const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-0.5 text-xs font-medium transition-colors",
  {
    variants: {
      variant: {
        default: "bg-blue-500/15 text-blue-300 border border-blue-500/25",
        secondary: "bg-[#222836] text-slate-300 border border-[#323a4b]",
        success:
          "bg-emerald-500/15 text-emerald-300 border border-emerald-500/25",
        warning: "bg-amber-500/15 text-amber-300 border border-amber-500/25",
        destructive: "bg-rose-500/15 text-rose-300 border border-rose-500/25",
        outline: "bg-transparent text-slate-200 border border-[#333c4d]",
        info: "bg-sky-500/15 text-sky-300 border border-sky-500/25",
      },
      size: {
        default: "px-2.5 py-0.5 text-xs",
        sm: "px-2 py-0.5 text-[10px]",
        lg: "px-3 py-1 text-sm",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {
  /** Optional icon to display before text */
  icon?: React.ReactNode;
  /** Whether to show with pulse animation */
  pulse?: boolean;
}

const Badge = React.forwardRef<HTMLDivElement, BadgeProps>(
  ({ className, variant, size, icon, pulse, children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          badgeVariants({ variant, size }),
          pulse && "animate-pulse",
          className,
        )}
        {...props}
      >
        {icon && <span className="shrink-0">{icon}</span>}
        {children}
      </div>
    );
  },
);

Badge.displayName = "Badge";

export { Badge, badgeVariants };
