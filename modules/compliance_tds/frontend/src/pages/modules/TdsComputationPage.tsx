import CalculateOutlinedIcon from "@mui/icons-material/CalculateOutlined";
import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import { Box, Button, CardContent, Chip, Grid, List, ListItem, ListItemText, Stack, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";

const summaryCards = [
  { title: "Rule Engine", value: "Section, rate, thresholds", icon: AccountTreeOutlinedIcon, tone: "rgba(29,78,216,0.08)" },
  { title: "Applicable TDS", value: "Calculated from masters", icon: CalculateOutlinedIcon, tone: "rgba(16,185,129,0.10)" },
  { title: "Exceptions", value: "Missing PAN and lower deduction", icon: WarningAmberOutlinedIcon, tone: "rgba(245,158,11,0.12)" },
  { title: "Review Status", value: "Approve before posting", icon: FactCheckOutlinedIcon, tone: "rgba(168,85,247,0.10)" }
];

const steps = [
  "Load Books and TDS payable inputs",
  "Apply applicability master and lower deduction rates",
  "Evaluate missing PAN, threshold, and round-off adjustments",
  "Publish transaction and PAN level computation output"
];

export function TdsComputationPage() {
  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction="row" spacing={1.6} alignItems="center" sx={{ mb: 1.2, flexWrap: "wrap" }}>
            <Chip label="Core Module" color="primary" variant="outlined" />
            <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 900, letterSpacing: 1.1 }}>
              TDS COMPUTATION
            </Typography>
          </Stack>
          <Typography variant="h4" sx={{ fontWeight: 950, letterSpacing: -0.7 }}>
            TDS Computation
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.8, color: "text.secondary", maxWidth: 780 }}>
            Compute expected TDS at transaction and PAN level using rules, masters, deductions, and exception handling.
          </Typography>
          <Stack direction="row" spacing={1.2} sx={{ mt: 2, flexWrap: "wrap" }}>
            <Button variant="contained">Run Computation</Button>
            <Button variant="outlined">Review Exceptions</Button>
          </Stack>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <Grid item xs={12} sm={6} lg={3} key={card.title}>
              <GlassCard sx={{ height: "100%" }}>
                <CardContent sx={{ p: 2.5 }}>
                  <Box
                    sx={{
                      width: 42,
                      height: 42,
                      borderRadius: 2,
                      display: "grid",
                      placeItems: "center",
                      bgcolor: card.tone,
                      color: "primary.main",
                      mb: 1.2
                    }}
                  >
                    <Icon fontSize="small" />
                  </Box>
                  <Typography sx={{ fontWeight: 900 }}>{card.title}</Typography>
                  <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
                    {card.value}
                  </Typography>
                </CardContent>
              </GlassCard>
            </Grid>
          );
        })}
      </Grid>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography sx={{ fontWeight: 900, mb: 1.2 }}>Computation flow</Typography>
          <List disablePadding>
            {steps.map((item) => (
              <ListItem key={item} disableGutters sx={{ py: 0.6 }}>
                <ListItemText primary={item} primaryTypographyProps={{ fontWeight: 700 }} />
              </ListItem>
            ))}
          </List>
        </CardContent>
      </GlassCard>
    </Box>
  );
}
