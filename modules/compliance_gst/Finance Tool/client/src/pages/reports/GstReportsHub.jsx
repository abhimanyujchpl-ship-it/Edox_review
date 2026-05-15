import { Box, Paper, Typography, Grid, Card, CardContent, CardActionArea, Chip } from '@mui/material';
import {
  CompareArrows as CompareIcon,
  Receipt as Gstr1Icon,
  ReceiptLong as Gstr2bIcon,
  Description as Gstr3bIcon,
  Book as BooksIcon,
  PlaylistAddCheck as ActionIcon,
  Dashboard as DashboardIcon,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';

const reportCategories = [
  {
    title: 'Management Dashboard',
    desc: 'GST Reconciliation Health Score, month-wise trends, top vendors/customers causing gaps, and exposure summary.',
    icon: DashboardIcon,
    path: '/reports/gst/management-dashboard',
    color: '#1565c0',
    reports: 4,
  },
  {
    title: 'GSTR-1 vs Books',
    desc: 'Outward supply reconciliation: period-wise, customer-wise, invoice gap analysis, amount variance, tax rate, HSN & section-wise breakdowns.',
    icon: Gstr1Icon,
    path: '/reports/gst/gstr1-vs-books',
    color: '#6a1b9a',
    reports: 10,
  },
  {
    title: 'GSTR-3B vs GSTR-1',
    desc: 'Filed return comparison: period-wise liability variance, tax component analysis, section-wise breakup, and B2B vs B2C split.',
    icon: Gstr3bIcon,
    path: '/reports/gst/gstr3b-vs-gstr1',
    color: '#00695c',
    reports: 4,
  },
  {
    title: 'GSTR-2B vs Books',
    desc: 'Inward ITC reconciliation: missing in 2B, missing in books, amount differences, supplier-wise analysis, and ITC ageing.',
    icon: Gstr2bIcon,
    path: '/reports/gst/gstr2b-vs-books',
    color: '#e65100',
    reports: 5,
  },
  {
    title: 'GSTR-3B vs 2B',
    desc: 'ITC claim control: available vs claimed comparison, vendor-wise variance analysis.',
    icon: CompareIcon,
    path: '/reports/gst/gstr3b-vs-2b',
    color: '#c62828',
    reports: 2,
  },
  {
    title: 'Books vs 3B',
    desc: 'Books to filed return comparison: output tax verification and ITC claim verification.',
    icon: BooksIcon,
    path: '/reports/gst/books-vs-3b',
    color: '#2e7d32',
    reports: 2,
  },
  {
    title: 'Action Lists',
    desc: 'Operational follow-up lists: vendor follow-up for missing ITC, customer follow-up, invoice data errors, and upload audit trail.',
    icon: ActionIcon,
    path: '/reports/gst/action-lists',
    color: '#f57c00',
    reports: 4,
  },
];

const GstReportsHub = () => {
  const navigate = useNavigate();

  return (
    <Box>
      <Paper sx={{ p: 3, mb: 3, background: 'linear-gradient(135deg, #0d47a1 0%, #1976d2 100%)', color: 'white' }}>
        <Typography variant="h5" fontWeight={700}>GST Reports</Typography>
        <Typography variant="body2" sx={{ opacity: 0.85, mt: 0.5 }}>
          Comprehensive reconciliation reports across GSTR-1, 2B, 3B and books data for GST compliance.
        </Typography>
      </Paper>

      <Grid container spacing={3}>
        {reportCategories.map((cat) => {
          const Icon = cat.icon;
          return (
            <Grid item xs={12} sm={6} md={4} key={cat.path}>
              <Card
                className="card-hover"
                sx={{ 
                  height: '100%', 
                  borderTop: `4px solid ${cat.color}`, 
                  transition: 'transform .15s, box-shadow .15s', 
                  '&:hover': { 
                    transform: 'translateY(-4px)',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.12)'
                  } 
                }}
              >
                <CardActionArea 
                  onClick={() => navigate(cat.path)} 
                  sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', p: 0 }}
                >
                  <CardContent sx={{ width: '100%' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5 }}>
                      <Box sx={{ bgcolor: `${cat.color}15`, borderRadius: 2, p: 1, display: 'flex' }}>
                        <Icon sx={{ color: cat.color, fontSize: 28 }} />
                      </Box>
                      <Box sx={{ flex: 1 }}>
                        <Typography variant="subtitle1" fontWeight={700}>{cat.title}</Typography>
                      </Box>
                      <Chip 
                        label={`${cat.reports} ${cat.reports === 1 ? 'report' : 'reports'}`} 
                        size="small" 
                        sx={{ bgcolor: `${cat.color}15`, color: cat.color, fontWeight: 600 }} 
                      />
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

export default GstReportsHub;
