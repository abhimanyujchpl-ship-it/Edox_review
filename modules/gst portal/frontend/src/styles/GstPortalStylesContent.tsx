import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  Filter,
  Link2,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import AppButton from "../../../../../platform/frontend/src/components/ui/AppButton";
import {
  BUTTON_ACTIONS,
  BUTTON_ACTION_ANIMATION_ICONS,
  BUTTON_ACTION_GROUPS,
  BUTTON_ACTION_MAP,
  BUTTON_ACTION_MAP_BY_SLUG,
  BUTTON_ANIMATION_LABELS,
  BUTTON_ANIMATION_ICON_TYPES,
  BUTTON_ANIMATION_SHAPES,
  BUTTON_ICON_TYPE_LABELS,
  type ButtonActionSpec,
  type ButtonActionKey,
  isPulseLoadingAction,
  isRotatingAction,
} from "../../../../../platform/frontend/src/components/ui/buttonSystem";
import { SMALL_ICON_PRESETS } from "./stylesButtonData";

type ActionRowProps = {
  action: ButtonActionSpec;
  loadingPreview?: boolean;
  forceAlwaysLoading?: boolean;
};

function ActionShowcaseRow({ action, loadingPreview = false, forceAlwaysLoading = false }: ActionRowProps) {
  const actionIcons = BUTTON_ACTION_ANIMATION_ICONS[action.key] || [];
  const shouldForceLoading = forceAlwaysLoading && action.key === "loading";
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <action.icon className="h-4 w-4 text-slate-500" />
          <h4 className="text-sm font-semibold text-slate-900">{action.label}</h4>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-500">
            {action.animations.length} animations
          </span>
          <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-500">
            {action.variant}
          </span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        {action.animations.map((animation, index) => (
          <div key={`${action.key}-${animation}-${index}`} className="space-y-2">
            {(() => {
              const isLoadingAction = action.key === "loading";
              const actionIcon = actionIcons[index] || action.icon;
              return (
            <AppButton
              label={isLoadingAction ? undefined : action.label}
              icon={actionIcon}
              loadingIcon={isLoadingAction ? actionIcon : undefined}
              variant={action.variant}
              actionKey={action.key}
              animation={animation}
              shape={BUTTON_ANIMATION_SHAPES[animation]}
              iconType={BUTTON_ANIMATION_ICON_TYPES[animation]}
              size={isLoadingAction ? "icon" : "md"}
              loading={shouldForceLoading || (loadingPreview && (isRotatingAction(action.key) || isPulseLoadingAction(action.key)) && index === 0)}
              allowLoadingInteraction={shouldForceLoading}
              disabled={action.key === "disabled"}
              aria-label={`${action.label} ${BUTTON_ANIMATION_LABELS[animation]}`}
            />
              );
            })()}
            <p className="text-[11px] font-medium text-slate-500">{BUTTON_ANIMATION_LABELS[animation]}</p>
            <p className="text-[10px] text-slate-400">{BUTTON_ICON_TYPE_LABELS[BUTTON_ANIMATION_ICON_TYPES[animation]]}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function GstPortalStylesContent() {
  const navigate = useNavigate();
  const params = useParams();
  const [loadingPreview, setLoadingPreview] = useState(false);
  const routeSlug = String(params["*"] || "")
    .split("/")
    .filter(Boolean)[0] || "";

  const activeTab = useMemo(() => {
    if (!routeSlug) return null;
    return BUTTON_ACTION_MAP_BY_SLUG[routeSlug] || null;
  }, [routeSlug]);

  const groupedActions = useMemo(
    () =>
      BUTTON_ACTION_GROUPS.map((group) => ({
        title: group.title,
        actions: group.keys.map((key) => BUTTON_ACTION_MAP[key as ButtonActionKey]),
      })),
    []
  );

  return (
    <div className="mx-auto max-w-[1200px] space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-base font-semibold text-slate-900">Button Library</h1>
            <p className="mt-1 text-xs text-slate-500">
              Premium reusable action buttons with mapped animation variants, loading states, and accessibility support.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <AppButton
              label={loadingPreview ? "Stop Loading Preview" : "Run Loading Preview"}
              icon={loadingPreview ? CheckCircle2 : Sparkles}
              variant={loadingPreview ? "success" : "info"}
              animation="gradientSlide"
              size="sm"
              onClick={() => setLoadingPreview((prev) => !prev)}
            />
            <AppButton
              label="Reset View"
              icon={Sparkles}
              variant="outline"
              animation="borderDraw"
              size="sm"
              onClick={() => navigate("/module/gst-portal/styles")}
            />
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-4 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">Click Animation Styles</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          <AppButton
            label="Pop Animation"
            icon={RefreshCw}
            variant="primary"
            animation="popAnimation"
            size="md"
            stylePreset="ocean"
          />
          <AppButton
            label="Bounce Animation"
            icon={Link2}
            variant="success"
            animation="bounceAnimation"
            size="md"
            stylePreset="mint"
          />
          <AppButton
            label="Pulse Animation"
            icon={Search}
            variant="secondary"
            animation="pulseAnimation"
            size="md"
            stylePreset="glass"
          />
          <AppButton
            label="Wiggle Animation"
            icon={RefreshCw}
            variant="warning"
            animation="wiggleAnimation"
            size="md"
            stylePreset="sunset"
          />
          <AppButton
            label="Shake Animation"
            icon={Trash2}
            variant="danger"
            animation="shakeAnimation"
            size="md"
          />
        </div>
      </section>

      <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-4 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">Soft / Outline / Glass</h3>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <AppButton label="Outline" icon={Sparkles} variant="outline" animation="borderDraw" size="md" />
          <AppButton label="Ghost" icon={ArrowLeft} variant="ghost" animation="minimalGhostHover" size="md" />
          <AppButton label="Glass" icon={Search} variant="secondary" animation="pulseAnimation" size="md" stylePreset="glass" />
          <AppButton icon={RefreshCw} variant="secondary" animation="rotateRefresh" size="icon" aria-label="Refresh style preview" />
          <AppButton icon={Filter} variant="outline" animation="borderDraw" size="icon" aria-label="Filter style preview" />
          <AppButton label="Disabled" icon={X} variant="disabled" animation="disabledFrost" size="md" disabled />
        </div>

        <h3 className="mt-5 text-sm font-semibold text-slate-800">New Premium Styles</h3>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <AppButton label="Mint" icon={Sparkles} variant="success" animation="bounceAnimation" size="md" stylePreset="mint" />
          <AppButton label="Ocean" icon={RefreshCw} variant="info" animation="popAnimation" size="md" stylePreset="ocean" />
          <AppButton label="Sunset" icon={Send} variant="warning" animation="wiggleAnimation" size="md" stylePreset="sunset" />
          <AppButton label="Minimal" icon={Eye} variant="outline" animation="minimalGhostHover" size="md" stylePreset="minimal" />
          <AppButton icon={CheckCircle2} variant="success" animation="glowPulse" size="icon" stylePreset="mint" aria-label="Approve style preview" />
          <AppButton icon={Send} variant="warning" animation="popAnimation" size="icon" stylePreset="sunset" aria-label="Send style preview" />
        </div>

        <h3 className="mt-5 text-sm font-semibold text-slate-800">Small Icon Tabs (All Actions)</h3>
        <p className="mt-1 text-xs text-slate-500">All tabs as small icon buttons, shown in 5 different shape types. Click any icon to open that tab.</p>
        <div className="mt-3 space-y-3">
          {SMALL_ICON_PRESETS.map((preset, presetIndex) => (
            <div key={preset.label} className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-slate-700">{preset.label}</p>
                <p className="text-[10px] text-slate-500">Animation Set {presetIndex + 1}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {BUTTON_ACTIONS.map((action) => {
                  const isDisabled = action.key === "disabled";
                  const isActive = activeTab?.slug === action.slug;
                  const mappedAnimation = action.animations[presetIndex] || action.animations[0] || "glowPulse";
                  const mappedVariant = isDisabled ? "disabled" : isActive ? "primary" : "secondary";
                  const shouldShowContinuousLoading =
                    (activeTab?.key === "loading" && action.key === "loading") ||
                    (loadingPreview && (isRotatingAction(action.key) || isPulseLoadingAction(action.key)));
                  return (
                    <AppButton
                      key={`${preset.label}-${action.key}`}
                      icon={action.icon}
                      size="icon"
                      variant={mappedVariant}
                      animation={mappedAnimation}
                      shape={preset.shape}
                      iconType={BUTTON_ANIMATION_ICON_TYPES[mappedAnimation]}
                      title={`${action.label}: ${BUTTON_ANIMATION_LABELS[mappedAnimation]}`}
                      disabled={isDisabled}
                      aria-label={`${action.label} ${preset.label} icon tab`}
                      loading={shouldShowContinuousLoading}
                      allowLoadingInteraction={activeTab?.key === "loading" && action.key === "loading"}
                      onClick={() => {
                        if (isDisabled) return;
                        navigate(`/module/gst-portal/styles/${action.slug}`);
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Style reference tabs">
        {BUTTON_ACTIONS.map((action) => {
          const isDisabled = action.key === "disabled";
          const isActive = activeTab?.slug === action.slug;
          const activeAnimation = action.animations[0] || "glowPulse";
          const idleAnimation = action.animations[1] || "minimalGhostHover";
          const tabAnimation = isActive ? activeAnimation : idleAnimation;
          return (
            <AppButton
              key={action.key}
              label={action.label}
              icon={action.icon}
              size="sm"
              variant={isActive ? "primary" : "secondary"}
              animation={tabAnimation}
              shape={BUTTON_ANIMATION_SHAPES[tabAnimation]}
              iconType={BUTTON_ANIMATION_ICON_TYPES[tabAnimation]}
              disabled={isDisabled}
              onClick={() => {
                if (isDisabled) return;
                navigate(`/module/gst-portal/styles/${action.slug}`);
              }}
            />
          );
        })}
      </div>

      {activeTab ? (
        <section className="overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              <p className="text-xs font-semibold text-slate-700">{activeTab.label} window</p>
            </div>
            <AppButton
              label="Close"
              variant="outline"
              animation="borderDraw"
              size="sm"
              onClick={() => navigate("/module/gst-portal/styles")}
            />
          </div>
          <div className="p-5 space-y-4">
            <p className="text-sm text-slate-500">
              Action: <span className="font-semibold text-slate-900">{activeTab.label}</span>
            </p>
            <ActionShowcaseRow action={activeTab} loadingPreview={loadingPreview} forceAlwaysLoading={activeTab.key === "loading"} />
          </div>
        </section>
      ) : (
        <div className="space-y-5">
          {groupedActions.map((group) => (
            <section key={group.title} className="space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary-600" />
                <h2 className="text-sm font-semibold text-slate-900">{group.title}</h2>
              </div>
              <div className="space-y-3">
                {group.actions.map((action) => (
                  <ActionShowcaseRow key={action.key} action={action} loadingPreview={loadingPreview} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
