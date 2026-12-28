/**
 * Button Component with Ripple Effect
 *
 * A versatile button component featuring:
 * - Multiple variants (default, destructive, outline, secondary, ghost, link)
 * - Size options (default, sm, lg, icon)
 * - Ripple click effect animation
 * - Optional CTA shine wrapper for primary actions
 *
 * Usage:
 * <Button variant="default" size="lg" withRipple>Click Me</Button>
 * <Button variant="outline" withShine>CTA Button</Button>
 */

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Button variant styles using class-variance-authority
const buttonVariants = cva(
  // 简洁朴素按钮基础样式（无夸张发光与缩放）
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "bg-[#2563eb] text-white hover:bg-[#1d4ed8] border border-[#3b82f6]/40",
        destructive:
          "bg-rose-600 text-white hover:bg-rose-700",
        outline:
          "border border-[#333c4d] bg-transparent text-slate-200 hover:bg-[#222836] hover:text-white",
        secondary:
          "bg-[#222836] text-slate-100 border border-[#323a4b] hover:bg-[#2a3142]",
        ghost: "text-slate-300 hover:bg-white/5 hover:text-white",
        link: "text-blue-400 underline-offset-4 hover:underline hover:text-blue-300",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-8 px-3 text-xs",
        lg: "h-11 px-6 text-sm",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

// Button props interface extending HTML button attributes
export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Enable ripple click effect */
  withRipple?: boolean;
  /** Enable CTA shine animation wrapper */
  withShine?: boolean;
  /** Custom icon to display before text */
  icon?: React.ReactNode;
  /** Render as child component (for Link wrapping) */
  asChild?: boolean;
}

/**
 * Creates a ripple effect at click position
 *
 * @param event - Mouse event from button click
 * @param button - Button element reference
 */
function createRipple(
  event: React.MouseEvent<HTMLButtonElement>,
  button: HTMLButtonElement,
): void {
  // Calculate ripple position relative to button
  const rect = button.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  const x = event.clientX - rect.left - size / 2;
  const y = event.clientY - rect.top - size / 2;

  // Create ripple element
  const ripple = document.createElement("span");
  ripple.style.width = ripple.style.height = `${size}px`;
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  ripple.className = "ripple";

  // Add to button and remove after animation
  button.appendChild(ripple);
  ripple.addEventListener("animationend", () => {
    ripple.remove();
  });
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      withRipple = true,
      withShine = false,
      icon,
      children,
      onClick,
      asChild = false,
      ...props
    },
    ref,
  ) => {
    // Handle click with optional ripple effect
    const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
      if (withRipple && !asChild) {
        createRipple(event, event.currentTarget);
      }
      onClick?.(event);
    };

    const buttonClasses = cn(
      buttonVariants({ variant, size }),
      withRipple && !asChild && "ripple-container",
      withShine && variant === "default" && "cta-shine-button",
      className,
    );

    // If asChild, render children with button styles
    if (asChild && React.isValidElement(children)) {
      return React.cloneElement(
        children as React.ReactElement<{ className?: string }>,
        {
          className: cn(
            buttonClasses,
            (children as React.ReactElement<{ className?: string }>).props
              .className,
          ),
        },
      );
    }

    // Base button element
    const buttonElement = (
      <button
        className={buttonClasses}
        ref={ref}
        onClick={handleClick}
        {...props}
      >
        {icon && <span className="shrink-0">{icon}</span>}
        {children}
      </button>
    );

    // Wrap with shine effect if enabled
    if (withShine && variant === "default") {
      return <div className="cta-shine-wrap">{buttonElement}</div>;
    }

    return buttonElement;
  },
);

Button.displayName = "Button";

export { Button, buttonVariants };
