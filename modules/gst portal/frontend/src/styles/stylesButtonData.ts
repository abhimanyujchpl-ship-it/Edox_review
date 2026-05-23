import { type AppButtonShape } from "../../../../../platform/frontend/src/components/ui/buttonSystem";

export type SmallIconPreset = {
  label: string;
  shape: AppButtonShape;
};

export const SMALL_ICON_PRESETS: SmallIconPreset[] = [
  { label: "Pill", shape: "pill" },
  { label: "Soft", shape: "soft" },
  { label: "Square", shape: "square" },
  { label: "Bevel", shape: "bevel" },
  { label: "Asymmetric", shape: "asymmetric" },
];
