import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarRange,
  CheckCircle2,
  CircleDot,
  Download,
  Eraser,
  Eye,
  FileSearch,
  Files,
  Filter,
  FolderOpen,
  Import,
  Info,
  Loader,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  SquareDashedBottomCode,
  Trash2,
  Upload,
  WandSparkles,
} from "lucide-react";

export type AppButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "outline"
  | "danger"
  | "warning"
  | "success"
  | "info"
  | "disabled";

export type AppButtonSize = "sm" | "md" | "lg" | "icon";

export type AppButtonStylePreset = "default" | "soft" | "glass" | "mint" | "ocean" | "sunset" | "minimal";

export type AppButtonShape = "default" | "soft" | "pill" | "square" | "bevel" | "asymmetric";
export type AppButtonIconType = "line" | "bold" | "duotone" | "filled" | "minimal" | "badge";

export type AppButtonAnimation =
  | "glowPulse"
  | "gradientSlide"
  | "iconLift"
  | "borderDraw"
  | "scalePop"
  | "neonRing"
  | "redGlow"
  | "scalePress"
  | "frostDisabled"
  | "rotateSync"
  | "iconSpin"
  | "shadowLift"
  | "waveFill"
  | "iconDrop"
  | "glassHover"
  | "underlineSweep"
  | "bounceTap"
  | "blueGlow"
  | "mutedFade"
  | "noHover"
  | "lockState"
  | "greyGlass"
  | "popAnimation"
  | "bounceAnimation"
  | "pulseAnimation"
  | "wiggleAnimation"
  | "shakeAnimation"
  | "ripplePress"
  | "shimmerSweep"
  | "rotateRefresh"
  | "dangerShake"
  | "warningPulse"
  | "disabledFrost"
  | "minimalGhostHover"
  | "softSlideLeft"
  | "softSlideRight"
  | "softBlueGlow"
  | "amberGlow"
  | "glowPulseRed";

export type ButtonActionKey =
  | "submit"
  | "datarange"
  | "loading"
  | "delete"
  | "refresh"
  | "import"
  | "download"
  | "view"
  | "back"
  | "preview"
  | "select"
  | "info"
  | "warning"
  | "add"
  | "syncData"
  | "report"
  | "export"
  | "create"
  | "deploy"
  | "next"
  | "edit"
  | "generate"
  | "outline"
  | "search"
  | "clear"
  | "filter"
  | "runSync"
  | "files"
  | "disabled";

export type ButtonActionSpec = {
  key: ButtonActionKey;
  slug: string;
  label: string;
  icon: LucideIcon;
  variant: AppButtonVariant;
  animations: AppButtonAnimation[];
};

export const BUTTON_ANIMATION_LABELS: Record<AppButtonAnimation, string> = {
  glowPulse: "Glow Pulse",
  gradientSlide: "Gradient Slide",
  iconLift: "Icon Lift",
  borderDraw: "Border Draw",
  scalePop: "Scale Pop",
  neonRing: "Neon Ring",
  redGlow: "Red Glow",
  scalePress: "Scale Press",
  frostDisabled: "Frost Disabled",
  rotateSync: "Rotate Sync",
  iconSpin: "Icon Spin",
  shadowLift: "Shadow Lift",
  waveFill: "Wave Fill",
  iconDrop: "Icon Drop",
  glassHover: "Glass Hover",
  underlineSweep: "Underline Sweep",
  bounceTap: "Bounce Tap",
  blueGlow: "Blue Glow",
  mutedFade: "Muted Fade",
  noHover: "No Hover",
  lockState: "Lock State",
  greyGlass: "Grey Glass",
  popAnimation: "Pop Animation",
  bounceAnimation: "Bounce Animation",
  pulseAnimation: "Pulse Animation",
  wiggleAnimation: "Wiggle Animation",
  shakeAnimation: "Shake Animation",
  ripplePress: "Ripple Press",
  shimmerSweep: "Shimmer Sweep",
  rotateRefresh: "Rotate Refresh",
  dangerShake: "Danger Shake",
  warningPulse: "Warning Pulse",
  disabledFrost: "Disabled Frost",
  minimalGhostHover: "Minimal Ghost Hover",
  softSlideLeft: "Soft Slide Left",
  softSlideRight: "Soft Slide Right",
  softBlueGlow: "Soft Blue Glow",
  amberGlow: "Amber Glow",
  glowPulseRed: "Glow Pulse Red",
};

export const BUTTON_ICON_TYPE_LABELS: Record<AppButtonIconType, string> = {
  line: "Line Icon",
  bold: "Bold Icon",
  duotone: "Duotone Icon",
  filled: "Filled Icon",
  minimal: "Minimal Icon",
  badge: "Badge Icon",
};

export const BUTTON_ANIMATION_SHAPES: Record<AppButtonAnimation, AppButtonShape> = {
  glowPulse: "pill",
  gradientSlide: "soft",
  iconLift: "asymmetric",
  borderDraw: "square",
  scalePop: "bevel",
  neonRing: "square",
  redGlow: "square",
  scalePress: "bevel",
  frostDisabled: "soft",
  rotateSync: "pill",
  iconSpin: "asymmetric",
  shadowLift: "soft",
  waveFill: "bevel",
  iconDrop: "square",
  glassHover: "soft",
  underlineSweep: "square",
  bounceTap: "pill",
  blueGlow: "soft",
  mutedFade: "square",
  noHover: "square",
  lockState: "bevel",
  greyGlass: "soft",
  popAnimation: "pill",
  bounceAnimation: "pill",
  pulseAnimation: "soft",
  wiggleAnimation: "bevel",
  shakeAnimation: "square",
  ripplePress: "asymmetric",
  shimmerSweep: "bevel",
  rotateRefresh: "pill",
  dangerShake: "square",
  warningPulse: "soft",
  disabledFrost: "soft",
  minimalGhostHover: "square",
  softSlideLeft: "asymmetric",
  softSlideRight: "asymmetric",
  softBlueGlow: "soft",
  amberGlow: "soft",
  glowPulseRed: "square",
};

export const BUTTON_ANIMATION_ICON_TYPES: Record<AppButtonAnimation, AppButtonIconType> = {
  glowPulse: "line",
  gradientSlide: "bold",
  iconLift: "duotone",
  borderDraw: "minimal",
  scalePop: "badge",
  neonRing: "filled",
  redGlow: "filled",
  scalePress: "badge",
  frostDisabled: "minimal",
  rotateSync: "bold",
  iconSpin: "duotone",
  shadowLift: "line",
  waveFill: "filled",
  iconDrop: "minimal",
  glassHover: "duotone",
  underlineSweep: "minimal",
  bounceTap: "badge",
  blueGlow: "line",
  mutedFade: "minimal",
  noHover: "minimal",
  lockState: "badge",
  greyGlass: "duotone",
  popAnimation: "bold",
  bounceAnimation: "badge",
  pulseAnimation: "line",
  wiggleAnimation: "duotone",
  shakeAnimation: "bold",
  ripplePress: "duotone",
  shimmerSweep: "filled",
  rotateRefresh: "bold",
  dangerShake: "minimal",
  warningPulse: "filled",
  disabledFrost: "minimal",
  minimalGhostHover: "minimal",
  softSlideLeft: "line",
  softSlideRight: "line",
  softBlueGlow: "line",
  amberGlow: "filled",
  glowPulseRed: "filled",
};

export const BUTTON_ACTIONS: ButtonActionSpec[] = [
  {
    key: "submit",
    slug: "submit",
    label: "Submit",
    icon: Send,
    variant: "success",
    animations: ["glowPulse", "gradientSlide", "ripplePress", "scalePop", "neonRing"],
  },
  {
    key: "datarange",
    slug: "datarange",
    label: "DataRange",
    icon: CalendarRange,
    variant: "info",
    animations: ["shakeAnimation", "borderDraw", "glassHover", "ripplePress", "softBlueGlow"],
  },
  {
    key: "loading",
    slug: "loading",
    label: "Loading",
    icon: Loader,
    variant: "secondary",
    animations: ["shakeAnimation", "pulseAnimation", "iconSpin", "ripplePress", "shimmerSweep"],
  },
  {
    key: "delete",
    slug: "delete",
    label: "Delete",
    icon: Trash2,
    variant: "danger",
    animations: ["dangerShake", "redGlow", "ripplePress", "scalePress", "frostDisabled"],
  },
  {
    key: "refresh",
    slug: "refresh",
    label: "Refresh",
    icon: RefreshCw,
    variant: "info",
    animations: ["rotateSync", "glowPulse", "ripplePress", "iconSpin", "shadowLift"],
  },
  {
    key: "import",
    slug: "import",
    label: "Import",
    icon: Import,
    variant: "secondary",
    animations: ["gradientSlide", "waveFill", "iconLift", "ripplePress", "shimmerSweep"],
  },
  {
    key: "download",
    slug: "download",
    label: "Download",
    icon: Download,
    variant: "primary",
    animations: ["gradientSlide", "shimmerSweep", "iconDrop", "ripplePress", "shadowLift"],
  },
  {
    key: "view",
    slug: "view",
    label: "View",
    icon: Eye,
    variant: "info",
    animations: ["iconLift", "glassHover", "shadowLift", "ripplePress", "borderDraw"],
  },
  {
    key: "back",
    slug: "back",
    label: "Back",
    icon: ArrowLeft,
    variant: "outline",
    animations: ["softSlideLeft", "borderDraw", "glassHover", "ripplePress", "underlineSweep"],
  },
  {
    key: "preview",
    slug: "preview",
    label: "Preview",
    icon: FileSearch,
    variant: "secondary",
    animations: ["iconLift", "glowPulse", "shadowLift", "ripplePress", "shimmerSweep"],
  },
  {
    key: "select",
    slug: "select",
    label: "Select",
    icon: CircleDot,
    variant: "outline",
    animations: ["bounceTap", "borderDraw", "glowPulse", "ripplePress", "scalePop"],
  },
  {
    key: "info",
    slug: "info",
    label: "Info",
    icon: Info,
    variant: "info",
    animations: ["glassHover", "blueGlow", "iconLift", "ripplePress", "borderDraw"],
  },
  {
    key: "warning",
    slug: "warning",
    label: "Warning",
    icon: AlertTriangle,
    variant: "warning",
    animations: ["warningPulse", "amberGlow", "ripplePress", "scalePop", "borderDraw"],
  },
  {
    key: "add",
    slug: "add",
    label: "Add",
    icon: Plus,
    variant: "success",
    animations: ["bounceTap", "glowPulse", "gradientSlide", "ripplePress", "scalePop"],
  },
  {
    key: "syncData",
    slug: "sync-data",
    label: "Sync Data",
    icon: RefreshCw,
    variant: "primary",
    animations: ["rotateSync", "glowPulse", "ripplePress", "shimmerSweep", "iconSpin"],
  },
  {
    key: "report",
    slug: "report",
    label: "Report",
    icon: FolderOpen,
    variant: "secondary",
    animations: ["gradientSlide", "shimmerSweep", "iconLift", "ripplePress", "borderDraw"],
  },
  {
    key: "export",
    slug: "export",
    label: "Export",
    icon: Upload,
    variant: "primary",
    animations: ["gradientSlide", "waveFill", "shimmerSweep", "ripplePress", "iconLift"],
  },
  {
    key: "create",
    slug: "create",
    label: "Create",
    icon: Plus,
    variant: "primary",
    animations: ["glowPulse", "gradientSlide", "bounceTap", "ripplePress", "scalePop"],
  },
  {
    key: "deploy",
    slug: "deploy",
    label: "Deploy",
    icon: PlayCircle,
    variant: "success",
    animations: ["neonRing", "gradientSlide", "shimmerSweep", "ripplePress", "glowPulse"],
  },
  {
    key: "next",
    slug: "next",
    label: "Next",
    icon: ArrowRight,
    variant: "primary",
    animations: ["softSlideRight", "scalePop", "gradientSlide", "ripplePress", "iconLift"],
  },
  {
    key: "edit",
    slug: "edit",
    label: "Edit",
    icon: Pencil,
    variant: "outline",
    animations: ["borderDraw", "iconLift", "blueGlow", "ripplePress", "shadowLift"],
  },
  {
    key: "generate",
    slug: "generate",
    label: "Generate",
    icon: WandSparkles,
    variant: "success",
    animations: ["glowPulse", "neonRing", "shimmerSweep", "ripplePress", "gradientSlide"],
  },
  {
    key: "outline",
    slug: "outline",
    label: "Outline",
    icon: SquareDashedBottomCode,
    variant: "outline",
    animations: ["borderDraw", "underlineSweep", "glassHover", "ripplePress", "iconLift"],
  },
  {
    key: "search",
    slug: "search",
    label: "Search",
    icon: Search,
    variant: "secondary",
    animations: ["iconLift", "borderDraw", "glassHover", "ripplePress", "blueGlow"],
  },
  {
    key: "clear",
    slug: "clear",
    label: "Clear",
    icon: Eraser,
    variant: "danger",
    animations: ["dangerShake", "redGlow", "ripplePress", "borderDraw", "frostDisabled"],
  },
  {
    key: "filter",
    slug: "filter",
    label: "Filter",
    icon: Filter,
    variant: "outline",
    animations: ["borderDraw", "glassHover", "iconLift", "ripplePress", "underlineSweep"],
  },
  {
    key: "runSync",
    slug: "run-sync",
    label: "Run Sync",
    icon: Loader,
    variant: "primary",
    animations: ["rotateSync", "glowPulse", "ripplePress", "iconSpin", "shimmerSweep"],
  },
  {
    key: "files",
    slug: "files",
    label: "Files",
    icon: Files,
    variant: "secondary",
    animations: ["iconLift", "glassHover", "shadowLift", "ripplePress", "borderDraw"],
  },
  {
    key: "disabled",
    slug: "disabled",
    label: "Disabled",
    icon: AlertCircle,
    variant: "disabled",
    animations: ["frostDisabled", "mutedFade", "noHover", "lockState", "greyGlass"],
  },
];

export const BUTTON_ACTION_ANIMATION_ICONS: Record<ButtonActionKey, LucideIcon[]> = {
  submit: [Send, CheckCircle2, Sparkles, ArrowRight, Plus],
  datarange: [CalendarRange, Search, CircleDot, FileSearch, Sparkles],
  loading: [Loader, RefreshCw, Sparkles, CircleDot, Search],
  delete: [Trash2, AlertTriangle, Eraser, AlertCircle, AlertCircle],
  refresh: [RefreshCw, Sparkles, CircleDot, Loader, Eye],
  import: [Import, FolderOpen, ArrowRight, CircleDot, Sparkles],
  download: [Download, Sparkles, FolderOpen, CircleDot, Eye],
  view: [Eye, FileSearch, Sparkles, CircleDot, SquareDashedBottomCode],
  back: [ArrowLeft, SquareDashedBottomCode, Eye, CircleDot, Search],
  preview: [FileSearch, Eye, Sparkles, CircleDot, Download],
  select: [CircleDot, SquareDashedBottomCode, CheckCircle2, CircleDot, Plus],
  info: [Info, Info, Sparkles, CircleDot, SquareDashedBottomCode],
  warning: [AlertTriangle, AlertTriangle, CircleDot, AlertCircle, SquareDashedBottomCode],
  add: [Plus, Sparkles, Plus, CircleDot, ArrowRight],
  syncData: [RefreshCw, Sparkles, CircleDot, Loader, RefreshCw],
  report: [FolderOpen, Sparkles, FileSearch, CircleDot, SquareDashedBottomCode],
  export: [Upload, FolderOpen, Sparkles, CircleDot, Upload],
  create: [Plus, Sparkles, Plus, CircleDot, ArrowRight],
  deploy: [PlayCircle, Sparkles, Upload, CircleDot, CheckCircle2],
  next: [ArrowRight, ArrowRight, Sparkles, CircleDot, PlayCircle],
  edit: [Pencil, Pencil, Info, CircleDot, Eye],
  generate: [WandSparkles, Sparkles, WandSparkles, CircleDot, PlayCircle],
  outline: [SquareDashedBottomCode, SquareDashedBottomCode, Eye, CircleDot, Pencil],
  search: [Search, Search, Eye, CircleDot, Info],
  clear: [Eraser, AlertTriangle, CircleDot, SquareDashedBottomCode, AlertCircle],
  filter: [Filter, Eye, Filter, CircleDot, SquareDashedBottomCode],
  runSync: [RefreshCw, Sparkles, CircleDot, Loader, RefreshCw],
  files: [Files, FolderOpen, Eye, CircleDot, SquareDashedBottomCode],
  disabled: [AlertCircle, AlertCircle, Loader, AlertCircle, Eye],
};

export type ButtonActionGroup = {
  title: string;
  keys: ButtonActionKey[];
};

export const BUTTON_ACTION_GROUPS: ButtonActionGroup[] = [
  { title: "Primary Actions", keys: ["submit", "create", "generate", "deploy", "next"] },
  { title: "Data Actions", keys: ["datarange", "import", "download", "syncData", "runSync", "report", "export", "files", "refresh"] },
  { title: "Navigation Actions", keys: ["back", "view", "preview", "select", "outline"] },
  { title: "Utility Actions", keys: ["search", "filter", "edit", "add"] },
  { title: "Status Actions", keys: ["info", "warning", "loading"] },
  { title: "Destructive Actions", keys: ["delete", "clear"] },
  { title: "Disabled States", keys: ["disabled"] },
];

export const BUTTON_ACTION_MAP: Record<ButtonActionKey, ButtonActionSpec> = BUTTON_ACTIONS.reduce((acc, action) => {
  acc[action.key] = action;
  return acc;
}, {} as Record<ButtonActionKey, ButtonActionSpec>);

export const BUTTON_ACTION_MAP_BY_SLUG: Record<string, ButtonActionSpec> = BUTTON_ACTIONS.reduce((acc, action) => {
  acc[action.slug] = action;
  return acc;
}, {} as Record<string, ButtonActionSpec>);

export function isRotatingAction(key: ButtonActionKey) {
  return key === "refresh" || key === "syncData" || key === "runSync" || key === "loading";
}

export function isPulseLoadingAction(key: ButtonActionKey) {
  return key === "submit" || key === "generate" || key === "deploy";
}

export const BRAND_BUTTON_COLORS = {
  navy: "#0f1c3f",
  blue: "#2d4cb8",
  cyan: "#2ec7d3",
  soft: "#eaf2ff",
};

export const DEFAULT_SHOWCASE_ANIMATION: AppButtonAnimation = "glowPulse";
export const DEFAULT_SHOWCASE_ACTION: ButtonActionKey = "submit";
export const DEFAULT_SHOWCASE_ACTION_SLUG = "submit";
export const SHOWCASE_HINT_ICON = Sparkles;
export const SHOWCASE_STATE_ICON = CheckCircle2;
