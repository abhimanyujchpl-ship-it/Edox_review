import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { Box, IconButton, Paper, Stack, Typography } from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import OpenInFullRoundedIcon from "@mui/icons-material/OpenInFullRounded";
import ViewSidebarRoundedIcon from "@mui/icons-material/ViewSidebarRounded";
import LayersClearRoundedIcon from "@mui/icons-material/LayersClearRounded";

type PanelRequest = {
  title: string;
  subtitle?: string;
  content: ReactNode;
  width?: number;
};

type PanelItem = PanelRequest & {
  id: string;
  width: number;
  expanded: boolean;
};

type PeekPanelCtx = {
  panels: PanelItem[];
  openPanel: (panel: PanelRequest) => void;
  closePanel: (id: string) => void;
  closeAllPanels: () => void;
  resizePanel: (id: string, width: number) => void;
  toggleExpandPanel: (id: string) => void;
};

const PeekPanelContext = createContext<PeekPanelCtx | null>(null);

const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 360;
const MAX_WIDTH = 960;

export function PeekPanelProvider({ children }: { children: ReactNode }) {
  const [panels, setPanels] = useState<PanelItem[]>([]);

  const openPanel = useCallback((panel: PanelRequest) => {
    const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `panel-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setPanels((prev) => [
      ...prev,
      {
        ...panel,
        id,
        width: Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, panel.width ?? DEFAULT_WIDTH)),
        expanded: false
      }
    ]);
  }, []);

  const closePanel = useCallback((id: string) => {
    setPanels((prev) => prev.filter((panel) => panel.id !== id));
  }, []);

  const closeAllPanels = useCallback(() => {
    setPanels([]);
  }, []);

  const resizePanel = useCallback((id: string, width: number) => {
    setPanels((prev) =>
      prev.map((panel) =>
        panel.id === id
          ? {
              ...panel,
              width: Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)))
            }
          : panel
      )
    );
  }, []);

  const toggleExpandPanel = useCallback((id: string) => {
    setPanels((prev) => prev.map((panel) => (panel.id === id ? { ...panel, expanded: !panel.expanded } : panel)));
  }, []);

  const value = useMemo<PeekPanelCtx>(
    () => ({
      panels,
      openPanel,
      closePanel,
      closeAllPanels,
      resizePanel,
      toggleExpandPanel
    }),
    [panels, openPanel, closePanel, closeAllPanels, resizePanel, toggleExpandPanel]
  );

  return <PeekPanelContext.Provider value={value}>{children}</PeekPanelContext.Provider>;
}

export function usePeekPanels() {
  const ctx = useContext(PeekPanelContext);
  if (!ctx) throw new Error("PeekPanelProvider missing");
  return ctx;
}

export function PeekPanelsHost() {
  const { panels, closePanel, closeAllPanels, resizePanel, toggleExpandPanel } = usePeekPanels();
  if (!panels.length) return null;

  return (
    <Box sx={{ position: "fixed", right: 0, top: 0, bottom: 0, zIndex: 35, pointerEvents: "none" }}>
      <Stack direction="row" spacing={0.8} sx={{ height: "100%", alignItems: "stretch", pr: 1 }}>
        {panels.map((panel, index) => {
          const depthOffset = Math.max(0, (panels.length - 1 - index) * 10);
          const width = panel.expanded ? "calc(100vw - 90px)" : `${panel.width}px`;
          const isTop = index === panels.length - 1;
          const dragStart = { x: 0, width: panel.width };

          return (
            <Paper
              key={panel.id}
              elevation={0}
              sx={{
                width,
                pointerEvents: "auto",
                my: 1,
                borderRadius: 3,
                border: "1px solid",
                borderColor: "rgba(29,78,216,0.18)",
                background: "linear-gradient(180deg, rgba(255,255,255,0.97) 0%, rgba(248,251,255,0.98) 100%)",
                boxShadow: "0 22px 60px rgba(15, 23, 42, 0.22)",
                transform: `translateX(${depthOffset}px)`,
                transition: "width 180ms ease, transform 180ms ease, opacity 220ms ease",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden"
              }}
            >
              <Box
                sx={{
                  px: 1.2,
                  py: 1,
                  borderBottom: "1px solid",
                  borderColor: "divider",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 1
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 900 }} noWrap>
                    {panel.title}
                  </Typography>
                  {panel.subtitle ? (
                    <Typography variant="caption" sx={{ color: "text.secondary" }} noWrap>
                      {panel.subtitle}
                    </Typography>
                  ) : null}
                </Box>
                <Stack direction="row" spacing={0.4}>
                  {isTop ? (
                    <IconButton size="small" onClick={closeAllPanels} title="Close all layers">
                      <LayersClearRoundedIcon fontSize="small" />
                    </IconButton>
                  ) : null}
                  <IconButton size="small" onClick={() => toggleExpandPanel(panel.id)} title={panel.expanded ? "Restore width" : "Expand panel"}>
                    {panel.expanded ? <ViewSidebarRoundedIcon fontSize="small" /> : <OpenInFullRoundedIcon fontSize="small" />}
                  </IconButton>
                  <IconButton size="small" onClick={() => closePanel(panel.id)} title="Close panel">
                    <CloseRoundedIcon fontSize="small" />
                  </IconButton>
                </Stack>
              </Box>

              {!panel.expanded ? (
                <Box
                  sx={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    bottom: 0,
                    width: 6,
                    cursor: "col-resize",
                    "&:hover": { bgcolor: "rgba(29,78,216,0.12)" }
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    dragStart.x = event.clientX;
                    dragStart.width = panel.width;
                    const onMove = (moveEvent: MouseEvent) => {
                      const delta = dragStart.x - moveEvent.clientX;
                      resizePanel(panel.id, dragStart.width + delta);
                    };
                    const onUp = () => {
                      window.removeEventListener("mousemove", onMove);
                      window.removeEventListener("mouseup", onUp);
                    };
                    window.addEventListener("mousemove", onMove);
                    window.addEventListener("mouseup", onUp);
                  }}
                />
              ) : null}

              <Box sx={{ flex: 1, minHeight: 0, overflow: "auto", p: 1.2 }}>{panel.content}</Box>
            </Paper>
          );
        })}
      </Stack>
    </Box>
  );
}
