import { Box } from "@mui/material";

export function VfxBackground() {
  return (
    <>
      <Box className="vfx-blobs" aria-hidden>
        <div className="vfx-blob a" />
        <div className="vfx-blob b" />
        <div className="vfx-blob c" />
      </Box>
      <Box className="vfx-noise" aria-hidden />
    </>
  );
}

