import React from "react";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";

export class ModuleErrorBoundary extends React.Component<
  { title: string; onReset: () => void; children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    // eslint-disable-next-line no-console
    console.error(`[module-error] ${this.props.title}`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <Box sx={{ py: 2 }}>
        <Alert severity="error" sx={{ borderRadius: 3 }}>
          <Stack spacing={1.2}>
            <Typography sx={{ fontWeight: 900 }}>This module crashed: {this.props.title}</Typography>
            <Typography variant="body2" sx={{ opacity: 0.85 }}>
              {this.state.error.message || "Unknown error"}
            </Typography>
            <Stack direction="row" spacing={1.2}>
              <Button
                variant="contained"
                onClick={() => {
                  this.setState({ error: null });
                  this.props.onReset();
                }}
              >
                Reload module
              </Button>
              <Button
                variant="outlined"
                onClick={() => {
                  this.setState({ error: null });
                  window.location.assign("/modules");
                }}
              >
                Go to Modules
              </Button>
            </Stack>
          </Stack>
        </Alert>
      </Box>
    );
  }
}

