import { Card, CardProps } from "@mui/material";

export function GlassCard(props: CardProps) {
  return (
    <Card
      {...props}
      className={[props.className, "vfx-card"].filter(Boolean).join(" ")}
      sx={{
        background: "var(--vfx-glass)",
        border: "1px solid var(--vfx-border)",
        ...props.sx
      }}
    />
  );
}
