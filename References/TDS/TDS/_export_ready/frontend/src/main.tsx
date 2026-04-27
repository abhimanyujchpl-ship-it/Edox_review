import React, { useMemo, useState } from "react";
import ReactDOM from "react-dom/client";
import { CssBaseline, GlobalStyles, ThemeProvider, createTheme } from "@mui/material";
import type { PaletteMode } from "@mui/material";
import { App } from "./app/App";
import { ThemeModeContext } from "./app/theme/ThemeModeContext";
import "./styles/vfx.css";

function resolveInitialMode(): PaletteMode {
  const saved = localStorage.getItem("tds-theme-mode");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function AppThemeRoot() {
  const [mode, setMode] = useState<PaletteMode>(resolveInitialMode);
  const isDark = mode === "dark";

  const theme = useMemo(
    () =>
      createTheme({
        palette: {
          mode,
          primary: { main: isDark ? "#60A5FA" : "#1D4ED8" },
          secondary: { main: isDark ? "#2DD4BF" : "#0F766E" },
          success: { main: "#16A34A" },
          warning: { main: "#F97316" },
          error: { main: "#DC2626" },
          background: { default: isDark ? "#000000" : "#F5F7FB", paper: isDark ? "#000000" : "#FFFFFF" },
          text: { primary: isDark ? "#E5E7EB" : "#000000", secondary: isDark ? "#94A3B8" : "#334155" },
          divider: isDark ? "#263244" : "#E6EBF2"
        },
        shape: { borderRadius: 14 },
        typography: {
          fontFamily: 'Manrope, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"',
          h1: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
          h2: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
          h3: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
          h4: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
          h5: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
          h6: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"', fontWeight: 800, letterSpacing: -0.2 },
          overline: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
          subtitle1: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
          subtitle2: { fontFamily: 'Space Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
          body1: { fontSize: "0.97rem" },
          body2: { fontSize: "0.92rem" },
          button: { fontWeight: 700 }
        },
        components: {
          MuiCssBaseline: {
            styleOverrides: {
              body: {
                background: isDark ? "#000000" : "#F5F7FB",
                color: isDark ? "#E5E7EB" : "#000000",
                transition: "background-color 180ms ease"
              }
            }
          },
          MuiPaper: {
            styleOverrides: {
              root: {
                border: `1px solid ${isDark ? "#263244" : "#E6EBF2"}`
              }
            }
          },
          MuiCard: {
            styleOverrides: {
              root: {
                transition: "transform 220ms ease, box-shadow 220ms ease, border-color 220ms ease",
                boxShadow: isDark ? "0 1px 2px rgba(0, 0, 0, 0.35)" : "0 1px 2px rgba(16, 24, 40, 0.06)"
              }
            }
          },
          MuiButton: {
            styleOverrides: {
              root: {
                borderRadius: 999,
                textTransform: "none",
                fontWeight: 700
              }
            }
          },
          MuiAppBar: {
            styleOverrides: {
              root: {
                background: isDark ? "#000000" : "#FFFFFF",
                color: isDark ? "#E5E7EB" : "#111827",
                boxShadow: "none",
                borderBottom: `1px solid ${isDark ? "#263244" : "#E6EBF2"}`
              }
            }
          }
        }
      }),
    [isDark, mode]
  );

  const toggleMode = () => {
    setMode((prev) => {
      const next = prev === "light" ? "dark" : "light";
      localStorage.setItem("tds-theme-mode", next);
      return next;
    });
  };

  return (
    <ThemeModeContext.Provider value={{ mode, toggleMode }}>
      <ThemeProvider theme={theme}>
        <GlobalStyles
          styles={{
            "*": { boxSizing: "border-box" },
            "html, body, #root": { height: "100%" },
            body: { fontFamily: 'Manrope, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji"' },
            "::selection": { background: isDark ? "rgba(96, 165, 250, 0.25)" : "rgba(29, 78, 216, 0.18)" }
          }}
        />
        <CssBaseline />
        <App />
      </ThemeProvider>
    </ThemeModeContext.Provider>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppThemeRoot />
  </React.StrictMode>
);
