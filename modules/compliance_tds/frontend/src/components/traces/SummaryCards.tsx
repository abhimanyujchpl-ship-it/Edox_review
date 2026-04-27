import { Box, Card, CardContent, Grid, Typography } from "@mui/material";

export type SummaryCardItem = {
  label: string;
  value: string | number;
};

export function SummaryCards({ items }: { items: SummaryCardItem[] }) {
  return (
    <Grid container spacing={1.6}>
      {items.map((item) => (
        <Grid item xs={12} sm={6} lg={4} xl={3} key={item.label}>
          <Card
            sx={{
              height: "100%",
              border: "1px solid",
              borderColor: "rgba(29, 78, 216, 0.14)",
              background:
                "linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(248,251,255,0.96) 100%)",
              boxShadow: "0 14px 34px rgba(15, 23, 42, 0.07)",
              position: "relative",
              overflow: "hidden"
            }}
          >
            <Box
              sx={{
                position: "absolute",
                inset: "0 auto auto 0",
                width: 92,
                height: 6,
                borderRadius: "0 0 999px 0",
                background: "linear-gradient(90deg, #1D4ED8 0%, #0F766E 100%)"
              }}
            />
            <CardContent sx={{ p: 1.8 }}>
              <Box
                sx={{
                  width: 44,
                  height: 4,
                  borderRadius: 99,
                  background: "linear-gradient(90deg, #1D4ED8, #0F766E)",
                  mb: 1.3,
                  mt: 0.4
                }}
              />
              <Typography
                variant="caption"
                sx={{
                  color: "text.secondary",
                  fontWeight: 900,
                  letterSpacing: 1.1,
                  textTransform: "uppercase"
                }}
              >
                {item.label}
              </Typography>
              <Typography
                sx={{
                  mt: 0.7,
                  fontWeight: 950,
                  fontSize: item.label === "Total TDS Paid" ? "1.35rem" : "1.08rem",
                  lineHeight: 1.25,
                  color: item.label === "Total TDS Paid" ? "primary.main" : "text.primary"
                }}
              >
                {item.value}
              </Typography>
            </CardContent>
          </Card>
        </Grid>
      ))}
    </Grid>
  );
}
