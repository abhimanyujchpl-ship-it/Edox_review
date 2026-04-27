import AccountBalanceOutlinedIcon from "@mui/icons-material/AccountBalanceOutlined";
import AssignmentTurnedInOutlinedIcon from "@mui/icons-material/AssignmentTurnedInOutlined";
import ArticleOutlinedIcon from "@mui/icons-material/ArticleOutlined";
import BalanceOutlinedIcon from "@mui/icons-material/BalanceOutlined";
import { Box, Button, CardContent, Chip, Grid, List, ListItem, ListItemText, Stack, Typography } from "@mui/material";
import { GlassCard } from "../../components/GlassCard";

const cards = [
  { title: "General Ledger", value: "Chart + posting review", icon: AccountBalanceOutlinedIcon, tone: "rgba(29,78,216,0.08)" },
  { title: "Trial Balance", value: "Debit / credit balance", icon: BalanceOutlinedIcon, tone: "rgba(16,185,129,0.10)" },
  { title: "Journal Queue", value: "Pending and approved entries", icon: ArticleOutlinedIcon, tone: "rgba(245,158,11,0.12)" },
  { title: "Period Close", value: "Month-end checkpoints", icon: AssignmentTurnedInOutlinedIcon, tone: "rgba(168,85,247,0.10)" }
];

const checks = ["Import opening balances", "Map ledgers to groups", "Review unmatched journals", "Lock period after approval"];

export function StandardAccountingPage() {
  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction="row" spacing={1.6} alignItems="center" sx={{ mb: 1.2, flexWrap: "wrap" }}>
            <Chip label="Core Module" color="primary" variant="outlined" />
            <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 900, letterSpacing: 1.1 }}>
              STANDARD ACCOUNTING
            </Typography>
          </Stack>
          <Typography variant="h4" sx={{ fontWeight: 950, letterSpacing: -0.7 }}>
            Standard Accounting
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.8, color: "text.secondary", maxWidth: 780 }}>
            Manage chart of accounts, journals, balances, and period close controls from the same modular shell as TDS.
          </Typography>
          <Stack direction="row" spacing={1.2} sx={{ mt: 2, flexWrap: "wrap" }}>
            <Button variant="contained">Open Ledger</Button>
            <Button variant="outlined">Import Trial Balance</Button>
          </Stack>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        {cards.map((card) => {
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
          <Typography sx={{ fontWeight: 900, mb: 1.2 }}>Accounting readiness</Typography>
          <List disablePadding>
            {checks.map((item) => (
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
