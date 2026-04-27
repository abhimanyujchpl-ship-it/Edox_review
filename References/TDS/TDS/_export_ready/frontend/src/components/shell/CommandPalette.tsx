import { useEffect, useMemo, useState } from "react";
import {
  Box,
  Dialog,
  DialogContent,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  TextField,
  Typography
} from "@mui/material";
import SearchOutlinedIcon from "@mui/icons-material/SearchOutlined";
import CloseOutlinedIcon from "@mui/icons-material/CloseOutlined";
import KeyboardReturnOutlinedIcon from "@mui/icons-material/KeyboardReturnOutlined";
import { MODULES } from "../../app/modules";
import { useModuleTabs } from "../../app/tabs/ModuleTabsContext";

type Command = {
  id: string;
  title: string;
  subtitle?: string;
  icon: React.ElementType;
  run: () => void;
  keywords: string[];
};

function norm(s: string) {
  return s.trim().toLowerCase();
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { openModule } = useModuleTabs();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!open) return;
    setQ("");
    setActive(0);
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    return MODULES.map((m) => ({
      id: `module:${m.id}`,
      title: `Go to ${m.title}`,
      subtitle: m.description,
      icon: m.icon,
      run: () => openModule(m.id),
      keywords: [m.title, m.id, m.group, ...m.keywords]
    }));
  }, [openModule]);

  const filtered = useMemo(() => {
    const nq = norm(q);
    if (!nq) return commands;
    return commands.filter((c) => c.keywords.some((k) => norm(String(k)).includes(nq)) || norm(c.title).includes(nq));
  }, [commands, q]);

  const onEnter = () => {
    const cmd = filtered[active];
    if (!cmd) return;
    cmd.run();
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 4, overflow: "hidden" } }}>
      <DialogContent sx={{ p: 0 }}>
        <Box sx={{ p: 2, borderBottom: "1px solid #E6EBF2", display: "flex", alignItems: "center", gap: 1.2 }}>
          <TextField
            autoFocus
            fullWidth
            placeholder='Type a command... (example: "Go to Reports")'
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((v) => Math.min(v + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((v) => Math.max(v - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                onEnter();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchOutlinedIcon fontSize="small" />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position="end">
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                    <Box sx={{ display: { xs: "none", sm: "flex" }, alignItems: "center", gap: 0.6, color: "text.secondary" }}>
                      <KeyboardReturnOutlinedIcon fontSize="small" />
                      <Typography variant="caption">Enter</Typography>
                    </Box>
                    <IconButton size="small" onClick={onClose} aria-label="Close">
                      <CloseOutlinedIcon fontSize="small" />
                    </IconButton>
                  </Box>
                </InputAdornment>
              )
            }}
            sx={{
              "& .MuiOutlinedInput-root": {
                borderRadius: 3,
                bgcolor: "#FFFFFF"
              }
            }}
          />
        </Box>

        <List disablePadding sx={{ maxHeight: 420, overflow: "auto" }}>
          {filtered.length ? (
            filtered.map((c, idx) => {
              const Icon = c.icon;
              const selected = idx === active;
              return (
                <ListItemButton
                  key={c.id}
                  selected={selected}
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => {
                    c.run();
                    onClose();
                  }}
                  sx={{
                    py: 1.2,
                    transition: "background-color 140ms ease",
                    "&.Mui-selected": { bgcolor: "rgba(29,78,216,0.08)" },
                    "&.Mui-selected:hover": { bgcolor: "rgba(29,78,216,0.10)" }
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 40 }}>
                    <Box
                      sx={{
                        width: 32,
                        height: 32,
                        borderRadius: 2,
                        display: "grid",
                        placeItems: "center",
                        bgcolor: "rgba(29,78,216,0.08)",
                        color: "primary.main"
                      }}
                    >
                      <Icon fontSize="small" />
                    </Box>
                  </ListItemIcon>
                  <ListItemText primary={c.title} secondary={c.subtitle} primaryTypographyProps={{ fontWeight: 900 }} />
                </ListItemButton>
              );
            })
          ) : (
            <Box sx={{ p: 2.4 }}>
              <Typography sx={{ fontWeight: 900 }}>No results</Typography>
              <Typography variant="body2" sx={{ mt: 0.4, color: "text.secondary" }}>
                Try searching by module name, like Master Data, Challan, or Reports.
              </Typography>
            </Box>
          )}
        </List>
      </DialogContent>
    </Dialog>
  );
}

