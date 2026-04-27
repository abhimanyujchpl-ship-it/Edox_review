import { Box, CardContent, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";

export function PlaceholderModulePage({ title, description }: { title: string; description: string }) {
  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="h5" sx={{ fontWeight: 950, letterSpacing: -0.4 }}>
            {title}
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.6, color: "text.secondary" }}>
            {description}
          </Typography>
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography sx={{ fontWeight: 900 }}>Coming next</Typography>
          <Typography variant="body2" sx={{ mt: 0.6, color: "text.secondary" }}>
            UI and APIs for this module can be added without affecting other modules.
          </Typography>
        </CardContent>
      </GlassCard>
    </Box>
  );
}

