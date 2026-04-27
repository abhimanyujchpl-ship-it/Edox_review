import { type ReactNode, useEffect, useMemo, useState } from "react";
import { alpha, Box, IconButton, LinearProgress, Paper, Stack, Tooltip, Typography } from "@mui/material";
import RadioButtonUncheckedRoundedIcon from "@mui/icons-material/RadioButtonUncheckedRounded";
import RadioButtonCheckedRoundedIcon from "@mui/icons-material/RadioButtonCheckedRounded";
import MenuOpenRoundedIcon from "@mui/icons-material/MenuOpenRounded";

export type FloatingNavSection = {
  id: string;
  label: string;
  icon?: ReactNode;
};

export function FloatingSectionNav({
  sections,
  containerId = "app-main-scroll",
  onSectionSelect
}: {
  sections: FloatingNavSection[];
  containerId?: string;
  onSectionSelect?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string>(sections[0]?.id ?? "");
  const [progress, setProgress] = useState(0);

  const sectionMap = useMemo(
    () =>
      sections.map((section) => ({
        ...section,
        el: typeof document !== "undefined" ? document.getElementById(section.id) : null
      })),
    [sections]
  );

  useEffect(() => {
    const container = document.getElementById(containerId);
    if (!container) return;

    const handle = () => {
      const top = container.scrollTop;
      const total = Math.max(1, container.scrollHeight - container.clientHeight);
      setProgress(Math.min(100, Math.max(0, (top / total) * 100)));

      let current = sectionMap[0]?.id ?? "";
      for (const section of sectionMap) {
        if (!section.el) continue;
        const offsetTop = section.el.offsetTop;
        if (top + 120 >= offsetTop) current = section.id;
      }
      setActiveId(current);
    };

    handle();
    container.addEventListener("scroll", handle, { passive: true });
    return () => container.removeEventListener("scroll", handle);
  }, [containerId, sectionMap]);

  const goTo = (id: string) => {
    onSectionSelect?.(id);
    const container = document.getElementById(containerId);
    const target = document.getElementById(id);
    if (container && target) {
      container.scrollTo({ top: Math.max(0, target.offsetTop - 88), behavior: "smooth" });
      setActiveId(id);
      return;
    }
    if (container) {
      window.setTimeout(() => {
        const next = document.getElementById(id);
        if (!next) return;
        container.scrollTo({ top: Math.max(0, next.offsetTop - 88), behavior: "smooth" });
        setActiveId(id);
      }, 40);
    }
  };

  return (
    <Box
      sx={{
        position: "fixed",
        right: { xs: 10, md: 18 },
        top: "54%",
        transform: "translateY(-50%)",
        zIndex: 28
      }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <Paper
        elevation={0}
        sx={{
          p: 0.8,
          borderRadius: 3,
          border: "1px solid",
          borderColor: alpha("#1D4ED8", 0.16),
          bgcolor: "rgba(255,255,255,0.84)",
          backdropFilter: "blur(14px)",
          boxShadow: "0 16px 38px rgba(15, 23, 42, 0.14)"
        }}
      >
        <Stack spacing={0.7} sx={{ minWidth: open ? 188 : 50 }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 0.5 }}>
            <Tooltip title={open ? "Collapse navigation" : "Expand navigation"} placement="left">
              <IconButton size="small" onClick={() => setOpen((prev) => !prev)}>
                <MenuOpenRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            {open ? (
              <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 800 }}>
                Quick Nav
              </Typography>
            ) : null}
          </Stack>

          <LinearProgress variant="determinate" value={progress} sx={{ height: 4, borderRadius: 99, mx: 0.7 }} />

          <Stack spacing={0.35}>
            {sections.map((section) => {
              const active = activeId === section.id;
              return (
                <Tooltip key={section.id} title={!open ? section.label : ""} placement="left">
                  <Box
                    role="button"
                    tabIndex={0}
                    onClick={() => goTo(section.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        goTo(section.id);
                      }
                    }}
                    sx={{
                      px: open ? 1.05 : 0.7,
                      py: 0.7,
                      borderRadius: 1.6,
                      display: "flex",
                      alignItems: "center",
                      gap: 0.8,
                      cursor: "pointer",
                      transition: "all 140ms ease",
                      bgcolor: active ? alpha("#1D4ED8", 0.12) : "transparent",
                      color: active ? "primary.main" : "text.secondary",
                      "&:hover": {
                        bgcolor: active ? alpha("#1D4ED8", 0.16) : alpha("#1D4ED8", 0.08),
                        transform: "translateX(-2px)"
                      }
                    }}
                  >
                    {section.icon ? (
                      <Box sx={{ display: "grid", placeItems: "center", width: 18, height: 18 }}>{section.icon}</Box>
                    ) : active ? (
                      <RadioButtonCheckedRoundedIcon fontSize="small" />
                    ) : (
                      <RadioButtonUncheckedRoundedIcon fontSize="small" />
                    )}
                    {open ? (
                      <Typography variant="caption" sx={{ fontWeight: active ? 900 : 700, color: "inherit" }}>
                        {section.label}
                      </Typography>
                    ) : null}
                  </Box>
                </Tooltip>
              );
            })}
          </Stack>
        </Stack>
      </Paper>
    </Box>
  );
}
