import {
  cloneElement,
  forwardRef,
  isValidElement,
  type ButtonHTMLAttributes,
  type ElementType,
  type MouseEvent,
  type ReactNode,
  useMemo,
  useState,
} from "react";
import { Loader2, type LucideIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import {
  type AppButtonAnimation,
  type AppButtonIconType,
  type AppButtonShape,
  type AppButtonSize,
  type AppButtonStylePreset,
  type AppButtonVariant,
  isPulseLoadingAction,
  isRotatingAction,
  type ButtonActionKey,
} from "./buttonSystem";
import "./app-button.css";

type Ripple = {
  id: number;
  x: number;
  y: number;
  size: number;
};

type AppButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "disabled" | "onClick"> & {
  label?: string;
  icon?: LucideIcon | ReactNode;
  loadingIcon?: LucideIcon | ReactNode;
  variant?: AppButtonVariant;
  animation?: AppButtonAnimation;
  stylePreset?: AppButtonStylePreset;
  size?: AppButtonSize;
  shape?: AppButtonShape;
  iconType?: AppButtonIconType;
  loading?: boolean;
  allowLoadingInteraction?: boolean;
  disabled?: boolean;
  actionKey?: ButtonActionKey;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  type?: "button" | "submit" | "reset";
  className?: string;
};

const variantClasses: Record<AppButtonVariant, string> = {
  primary:
    "border border-transparent bg-gradient-to-r from-[#0f1c3f] via-[#1e3a8a] to-[#2ec7d3] text-white shadow-[0_10px_24px_rgba(30,58,138,0.24)]",
  secondary: "border border-slate-200 bg-white text-slate-700 shadow-[0_8px_18px_rgba(15,23,42,0.08)]",
  ghost: "border border-transparent bg-slate-100/70 text-slate-700 shadow-none",
  outline: "border border-slate-300 bg-white/90 text-slate-700 shadow-[0_6px_16px_rgba(15,23,42,0.08)]",
  danger: "border border-rose-700 bg-gradient-to-r from-rose-600 to-red-600 text-white shadow-[0_10px_20px_rgba(220,38,38,0.28)]",
  warning: "border border-amber-500 bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-900 shadow-[0_10px_20px_rgba(245,158,11,0.24)]",
  success: "border border-emerald-600 bg-gradient-to-r from-emerald-600 to-teal-500 text-white shadow-[0_10px_24px_rgba(5,150,105,0.25)]",
  info: "border border-sky-600 bg-gradient-to-r from-sky-600 to-cyan-500 text-white shadow-[0_10px_24px_rgba(14,165,233,0.22)]",
  disabled: "border border-slate-200 bg-slate-100 text-slate-400 shadow-none",
};

const sizeClasses: Record<AppButtonSize, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-10 px-4 text-sm",
  lg: "h-11 px-5 text-sm",
  icon: "h-10 w-10 p-0",
};

const shapeClasses: Record<AppButtonShape, string> = {
  default: "rounded-xl",
  soft: "rounded-2xl",
  pill: "rounded-full",
  square: "rounded-md",
  bevel: "app-btn-shape-bevel",
  asymmetric: "app-btn-shape-asymmetric",
};

const iconTypeClasses: Record<
  AppButtonIconType,
  {
    wrap: string;
    icon: string;
    strokeWidth: number;
  }
> = {
  line: {
    wrap: "",
    icon: "h-4 w-4",
    strokeWidth: 1.95,
  },
  bold: {
    wrap: "",
    icon: "h-4 w-4",
    strokeWidth: 2.35,
  },
  duotone: {
    wrap: "app-btn-icon-wrap-duotone",
    icon: "h-4 w-4 app-btn-icon-duotone",
    strokeWidth: 1.95,
  },
  filled: {
    wrap: "app-btn-icon-wrap-filled",
    icon: "h-3.5 w-3.5",
    strokeWidth: 2.15,
  },
  minimal: {
    wrap: "app-btn-icon-wrap-minimal",
    icon: "h-[15px] w-[15px] opacity-90",
    strokeWidth: 1.65,
  },
  badge: {
    wrap: "app-btn-icon-wrap-badge",
    icon: "h-3.5 w-3.5",
    strokeWidth: 2.05,
  },
};

const animationClassMap: Record<AppButtonAnimation, string> = {
  glowPulse: "app-btn-anim-glow-pulse",
  gradientSlide: "app-btn-anim-gradient-slide",
  iconLift: "app-btn-anim-icon-lift",
  borderDraw: "app-btn-anim-border-draw",
  scalePop: "app-btn-anim-scale-pop",
  neonRing: "app-btn-anim-neon-ring",
  redGlow: "app-btn-anim-red-glow",
  scalePress: "app-btn-anim-scale-press",
  frostDisabled: "app-btn-anim-frost-disabled",
  rotateSync: "app-btn-anim-rotate-sync",
  iconSpin: "app-btn-anim-icon-spin",
  shadowLift: "app-btn-anim-shadow-lift",
  waveFill: "app-btn-anim-wave-fill",
  iconDrop: "app-btn-anim-icon-drop",
  glassHover: "app-btn-anim-glass-hover",
  underlineSweep: "app-btn-anim-underline-sweep",
  bounceTap: "app-btn-anim-bounce-tap",
  blueGlow: "app-btn-anim-blue-glow",
  mutedFade: "app-btn-anim-muted-fade",
  noHover: "app-btn-anim-no-hover",
  lockState: "app-btn-anim-lock-state",
  greyGlass: "app-btn-anim-grey-glass",
  popAnimation: "app-btn-anim-pop-animation",
  bounceAnimation: "app-btn-anim-bounce-animation",
  pulseAnimation: "app-btn-anim-pulse-animation",
  wiggleAnimation: "app-btn-anim-wiggle-animation",
  shakeAnimation: "app-btn-anim-shake-animation",
  ripplePress: "",
  shimmerSweep: "app-btn-anim-shimmer-sweep",
  rotateRefresh: "app-btn-anim-rotate-refresh",
  dangerShake: "app-btn-anim-danger-shake",
  warningPulse: "app-btn-anim-warning-pulse",
  disabledFrost: "app-btn-anim-disabled-frost",
  minimalGhostHover: "app-btn-anim-minimal-ghost-hover",
  softSlideLeft: "app-btn-anim-soft-slide-left",
  softSlideRight: "app-btn-anim-soft-slide-right",
  softBlueGlow: "app-btn-anim-soft-blue-glow",
  amberGlow: "app-btn-anim-amber-glow",
  glowPulseRed: "app-btn-anim-glow-pulse-red",
};

const gradientSlideVariantClasses: Partial<Record<AppButtonVariant, string>> = {
  primary: "bg-gradient-to-r from-[#0f1c3f] via-[#1e3a8a] to-[#2ec7d3] text-white border-transparent",
  secondary: "bg-gradient-to-r from-white via-[#eef3ff] to-[#dff6ff] text-slate-800 border-slate-200",
  ghost: "bg-gradient-to-r from-slate-100 via-slate-50 to-slate-100 text-slate-700 border-transparent",
  outline: "bg-gradient-to-r from-white via-[#f1f6ff] to-white text-slate-800 border-slate-300",
  danger: "bg-gradient-to-r from-rose-600 via-red-600 to-rose-500 text-white border-rose-700",
  warning: "bg-gradient-to-r from-amber-300 via-amber-200 to-yellow-200 text-slate-900 border-amber-500",
  success: "bg-gradient-to-r from-emerald-600 via-teal-500 to-cyan-500 text-white border-emerald-600",
  info: "bg-gradient-to-r from-sky-600 via-blue-600 to-cyan-500 text-white border-sky-600",
};

const stylePresetClasses: Record<AppButtonStylePreset, string> = {
  default: "",
  soft: "border-slate-300 bg-slate-50 text-slate-700 shadow-[0_8px_18px_rgba(15,23,42,0.07)] hover:bg-slate-100",
  glass:
    "border border-slate-200/80 bg-white/55 text-slate-700 shadow-[0_10px_20px_rgba(15,23,42,0.07)] backdrop-blur-md hover:bg-white/70",
  mint:
    "border border-emerald-500 bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-[0_10px_24px_rgba(16,185,129,0.24)]",
  ocean:
    "border border-blue-600 bg-gradient-to-r from-blue-600 to-cyan-500 text-white shadow-[0_10px_24px_rgba(37,99,235,0.24)]",
  sunset:
    "border border-orange-500 bg-gradient-to-r from-orange-500 to-rose-500 text-white shadow-[0_10px_24px_rgba(249,115,22,0.24)]",
  minimal: "border border-slate-300 bg-white text-slate-600 shadow-none hover:bg-slate-50",
};

function renderIcon(
  icon: LucideIcon | ReactNode | undefined,
  options: {
    className: string;
    strokeWidth?: number;
  }
) {
  const { className, strokeWidth } = options;
  if (!icon) return null;

  if (isValidElement(icon)) {
    const canAcceptStrokeWidth = typeof icon.type !== "string";
    return cloneElement(icon, {
      className: cn(className, (icon.props as { className?: string } | null)?.className),
      ...(canAcceptStrokeWidth
        ? { strokeWidth: strokeWidth ?? (icon.props as { strokeWidth?: number } | null)?.strokeWidth }
        : {}),
      "aria-hidden": true,
    });
  }

  if (typeof icon === "function" || (typeof icon === "object" && icon !== null && ("$$typeof" in icon || "render" in icon))) {
    const IconComponent = icon as ElementType;
    return <IconComponent className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
  }

  return <span className={className}>{icon}</span>;
}

export const AppButton = forwardRef<HTMLButtonElement, AppButtonProps>(function AppButton(
  {
    label,
    icon,
    loadingIcon,
    variant = "primary",
    animation = "glowPulse",
    stylePreset = "default",
    size = "md",
    shape = "default",
    iconType = "line",
    loading = false,
    allowLoadingInteraction = false,
    disabled = false,
    actionKey,
    onClick,
    type = "button",
    className,
    children,
    "aria-label": ariaLabel,
    ...rest
  },
  ref
) {
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const isDisabled = disabled || (loading && !allowLoadingInteraction) || variant === "disabled";
  const shouldShowRipple = animation === "ripplePress";
  const shouldSpinOnLoad = actionKey ? isRotatingAction(actionKey) : animation === "rotateRefresh" || animation === "rotateSync" || animation === "iconSpin";
  const shouldPulseOnLoad = actionKey ? isPulseLoadingAction(actionKey) : false;
  const gradientSlideTone = animation === "gradientSlide" ? gradientSlideVariantClasses[variant] : "";
  const iconTypeStyle = iconTypeClasses[iconType];
  const buttonType = type as "button" | "submit" | "reset";

  const buttonAriaLabel = ariaLabel || label;

  const iconNode = useMemo(() => {
    if (loading) {
      if (loadingIcon) {
        return renderIcon(loadingIcon, {
          className: cn("app-btn-icon", iconTypeStyle.icon, shouldSpinOnLoad ? "animate-spin" : ""),
          strokeWidth: iconTypeStyle.strokeWidth,
        });
      }
      return <Loader2 className={cn("app-btn-icon", iconTypeStyle.icon, shouldSpinOnLoad ? "animate-spin" : "")} aria-hidden="true" />;
    }
    return renderIcon(icon, {
      className: cn("app-btn-icon", iconTypeStyle.icon),
      strokeWidth: iconTypeStyle.strokeWidth,
    });
  }, [icon, iconTypeStyle.icon, iconTypeStyle.strokeWidth, loading, loadingIcon, shouldSpinOnLoad]);

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (isDisabled) {
      event.preventDefault();
      return;
    }

    if (shouldShowRipple) {
      const rect = event.currentTarget.getBoundingClientRect();
      const sizePx = Math.max(rect.width, rect.height) * 1.4;
      const ripple: Ripple = {
        id: Date.now() + Math.random(),
        x: event.clientX - rect.left - sizePx / 2,
        y: event.clientY - rect.top - sizePx / 2,
        size: sizePx,
      };
      setRipples((prev) => [...prev, ripple]);
      window.setTimeout(() => {
        setRipples((prev) => prev.filter((item) => item.id !== ripple.id));
      }, 560);
    }

    onClick?.(event);
  };

  return (
    <button
      {...rest}
      ref={ref}
      type={buttonType}
      disabled={isDisabled}
      aria-label={buttonAriaLabel}
      data-loading={loading ? "true" : "false"}
      data-icon-type={iconType}
      className={cn(
        "app-btn inline-flex items-center justify-center gap-2 whitespace-nowrap align-middle font-semibold tracking-[0.01em] transition-all duration-200 ease-out",
        "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary-300/45 focus-visible:ring-offset-1 focus-visible:ring-offset-white",
        "disabled:pointer-events-none disabled:opacity-70",
        variantClasses[variant],
        gradientSlideTone,
        stylePresetClasses[stylePreset],
        sizeClasses[size],
        shapeClasses[shape],
        animationClassMap[animation],
        isDisabled && "app-btn-anim-disabled-frost",
        shouldPulseOnLoad && loading && "app-btn-loading-pulse",
        className
      )}
      onClick={handleClick}
    >
      {ripples.map((ripple) => (
        <span
          key={ripple.id}
          className="app-btn-ripple"
          style={{
            width: ripple.size,
            height: ripple.size,
            left: ripple.x,
            top: ripple.y,
          }}
        />
      ))}

      <span className="app-btn-content">
        {iconNode ? <span className={cn("app-btn-icon-wrap", iconTypeStyle.wrap)}>{iconNode}</span> : null}
        {children ?? label}
      </span>
    </button>
  );
});

export default AppButton;
