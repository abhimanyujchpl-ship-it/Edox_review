import { Box, Button, CardActionArea, CardContent, Collapse, Grid, Stack, Typography } from "@mui/material";
import { useMemo, useState } from "react";
import { MODULES } from "../app/modules";
import { GlassCard } from "../components/GlassCard";
import { useModuleTabs } from "../app/tabs/ModuleTabsContext";

export function ModulesHomePage() {
  const { openModule } = useModuleTabs();
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const groups: Record<string, typeof MODULES> = {};
    for (const m of MODULES) {
      groups[m.group] = [...(groups[m.group] ?? []), m];
    }
    return groups;
  }, []);

  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      <Box>
        <Typography variant="h4" sx={{ fontWeight: 950, letterSpacing: -0.7 }}>
          Modules
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.6, color: "text.secondary" }}>
          Open a module in the main view. Use Ctrl+K for quick navigation.
        </Typography>
      </Box>

      {(["Core", "Data", "Controls"] as const).map((g) => (
        <Box key={g} sx={{ display: "grid", gap: 1.4 }}>
          <Typography variant="caption" sx={{ fontWeight: 900, letterSpacing: 0.5, color: "text.secondary" }}>
            {g.toUpperCase()}
          </Typography>
          <Grid container spacing={2}>
            {(grouped[g] ?? []).map((m) => {
              const Icon = m.icon;
              const expanded = expandedId === m.id;
              return (
                <Grid item xs={12} sm={6} md={4} lg={3} key={m.id}>
                  <GlassCard
                    sx={{
                      height: "100%",
                      transition: "transform 160ms ease, box-shadow 160ms ease, border-color 160ms ease",
                      "&:hover": { transform: "translateY(-2px)" }
                    }}
                  >
                    <CardActionArea
                      onClick={() => openModule(m.id)}
                      sx={{ height: "100%", alignItems: "stretch", display: "flex", flexDirection: "column" }}
                    >
                      <CardContent sx={{ p: 2.6, display: "grid", gap: 0.9, flex: 1 }}>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1.2 }}>
                          <Box
                            sx={{
                              width: 42,
                              height: 42,
                              borderRadius: 2,
                              display: "grid",
                              placeItems: "center",
                              bgcolor: "rgba(29,78,216,0.08)",
                              color: "primary.main"
                            }}
                          >
                            <Icon fontSize="small" />
                          </Box>
                          <Box sx={{ minWidth: 0 }}>
                            <Typography sx={{ fontWeight: 950 }} noWrap>
                              {m.title}
                            </Typography>
                            <Typography variant="caption" sx={{ color: "text.secondary" }}>
                              {m.group}
                            </Typography>
                          </Box>
                        </Box>

                        <Typography variant="body2" sx={{ color: "text.secondary" }}>
                          {m.description}
                        </Typography>

                        <Collapse in={expanded} timeout={180} unmountOnExit>
                          <Box sx={{ mt: 0.6 }}>
                            <Typography variant="caption" sx={{ fontWeight: 900, color: "text.secondary" }}>
                              Quick actions
                            </Typography>
                            <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: "wrap" }}>
                              <Button
                                size="small"
                                variant="outlined"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  openModule(m.id);
                                }}
                              >
                                Open
                              </Button>
                              <Button
                                size="small"
                                variant="text"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setExpandedId(null);
                                }}
                              >
                                Hide
                              </Button>
                            </Stack>
                          </Box>
                        </Collapse>
                      </CardContent>
                    </CardActionArea>

                    <Box sx={{ px: 2.2, pb: 1.8, pt: 0, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <Button
                        size="small"
                        variant="text"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setExpandedId((prev) => (prev === m.id ? null : m.id));
                        }}
                      >
                        {expanded ? "Less" : "More"}
                      </Button>
                      <Typography variant="caption" sx={{ color: "text.secondary" }}>
                        Ctrl+K
                      </Typography>
                    </Box>
                  </GlassCard>
                </Grid>
              );
            })}
          </Grid>
        </Box>
      ))}
    </Box>
  );
}
