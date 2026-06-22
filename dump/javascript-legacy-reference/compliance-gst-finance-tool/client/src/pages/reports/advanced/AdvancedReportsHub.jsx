import { Box, Paper, Typography, Grid, Card, CardContent, CardActionArea, Chip } from '@mui/material';
import {
  CompareArrows as OutwardIcon,
  AccountBalance as Gstr3bIcon,
  ShoppingCart as InwardIcon,
  VerifiedUser as ItcIcon,
  Security as AuditIcon,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';

const categories = [
  {
    title: 'GSTR-1 vs Books (Outward)',
    desc: 'Customer-wise variance, invoice gaps, rate-slab analysis, tax-head breakup, HSN mismatch, credit-note linkage, rounding diffs & POS mismatch.',
    icon: OutwardIcon,
    path: '/reports/advanced/outward',
    color: '#1565c0',
    reports: 8,
  },
  {
    title: 'GSTR-3B Control Suite',
    desc: '3B vs Books liability variance, tax-head utilisation, month-over-month trend & filing status analysis.',
    icon: Gstr3bIcon,
    path: '/reports/advanced/gstr3b',
    color: '#6a1b9a',
    reports: 3,
  },
  {
    title: '2B vs Books (Inward / ITC)',
    desc: 'Vendor compliance scorecard, ITC-at-risk list, duplicate ITC detection & vendor GSTIN master mismatch.',
    icon: InwardIcon,
    path: '/reports/advanced/inward',
    color: '#00695c',
    reports: 4,
  },
  {
    title: '2B vs 3B ITC Claim Controls',
    desc: 'ITC available vs claimed month-wise, vendor × month heatmap, excess / shortfall variance.',
    icon: ItcIcon,
    path: '/reports/advanced/itc-control',
    color: '#e65100',
    reports: 2,
  },
  {
    title: 'Cross-Source Audit Reports',
    desc: '3-way match outward & inward, duplicate detection, unusual tax patterns, GSTIN validity checks.',
    icon: AuditIcon,
    path: '/reports/advanced/audit',
    color: '#b71c1c',
    reports: 5,
  },
];

const AdvancedReportsHub = () => {
  const navigate = useNavigate();

  return (
    <Box>
      <Paper sx={{ p: 3, mb: 3, background: 'linear-gradient(135deg, #1a237e 0%, #283593 100%)', color: 'white' }}>
        <Typography variant="h5" fontWeight={700}>Advanced GST Reports</Typography>
        <Typography variant="body2" sx={{ opacity: 0.85, mt: 0.5 }}>
          CA / Audit-grade analysis reports across GSTR-1, 2B, 3B and books data.
        </Typography>
      </Paper>

      <Grid container spacing={3}>
        {categories.map((cat) => {
          const Icon = cat.icon;
          return (
            <Grid item xs={12} sm={6} md={4} key={cat.path}>
              <Card
                className="card-hover"
                sx={{ height: '100%', borderTop: `4px solid ${cat.color}`, transition: 'transform .15s', '&:hover': { transform: 'translateY(-4px)' } }}
              >
                <CardActionArea onClick={() => navigate(cat.path)} sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', p: 0 }}>
                  <CardContent sx={{ width: '100%' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
                      <Box sx={{ bgcolor: `${cat.color}15`, borderRadius: 2, p: 1, display: 'flex' }}>
                        <Icon sx={{ color: cat.color, fontSize: 28 }} />
                      </Box>
                      <Box sx={{ flex: 1 }}>
                        <Typography variant="subtitle1" fontWeight={700}>{cat.title}</Typography>
                      </Box>
                      <Chip label={`${cat.reports} reports`} size="small" sx={{ bgcolor: `${cat.color}15`, color: cat.color, fontWeight: 600 }} />
                    </Box>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.6 }}>
                      {cat.desc}
                    </Typography>
                  </CardContent>
                </CardActionArea>
              </Card>
            </Grid>
          );
        })}
      </Grid>
    </Box>
  );
};

export default AdvancedReportsHub;
