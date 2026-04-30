import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Box,
  Card,
  CardContent,
  TextField,
  Button,
  Typography,
  CircularProgress,
  IconButton,
} from '@mui/material';
import {
  ArrowBack,
  Email as EmailIcon,
  AccountBalance as GSTIcon,
} from '@mui/icons-material';
import { useForm, Controller } from 'react-hook-form';
import { useAuth } from '../../context/AuthContext';

const ForgotPassword = () => {
  const navigate = useNavigate();
  const { forgotPassword } = useAuth();
  const [loading, setLoading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [userEmail, setUserEmail] = useState('');

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm({
    defaultValues: {
      email: '',
    },
  });

  const onSubmit = async (data) => {
    setLoading(true);
    const result = await forgotPassword(data.email);
    setLoading(false);
    
    if (result.success) {
      setUserEmail(data.email);
      setEmailSent(true);
    }
  };

  const handleContinue = () => {
    navigate('/verify-otp', { state: { email: userEmail } });
  };

  return (
    <Box className="auth-background">
      <Card sx={{ maxWidth: 450, width: '100%', mx: 2 }} className="fade-in">
        <CardContent sx={{ p: 4 }}>
          {/* Back Button */}
          <IconButton
            component={Link}
            to="/login"
            sx={{ mb: 2, ml: -1 }}
          >
            <ArrowBack />
          </IconButton>

          {/* Logo/Header */}
          <Box sx={{ textAlign: 'center', mb: 4 }}>
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 60,
                height: 60,
                borderRadius: '50%',
                bgcolor: emailSent ? 'success.main' : 'primary.main',
                mb: 2,
              }}
            >
              {emailSent ? (
                <EmailIcon sx={{ fontSize: 30, color: 'white' }} />
              ) : (
                <GSTIcon sx={{ fontSize: 30, color: 'white' }} />
              )}
            </Box>
            <Typography variant="h4" fontWeight="bold" color="primary">
              {emailSent ? 'Check Your Email' : 'Forgot Password'}
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={1}>
              {emailSent
                ? `We've sent an OTP to ${userEmail}`
                : 'Enter your email to receive a password reset OTP'}
            </Typography>
          </Box>

          {!emailSent ? (
            <form onSubmit={handleSubmit(onSubmit)}>
              <Controller
                name="email"
                control={control}
                rules={{
                  required: 'Email is required',
                  pattern: {
                    value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i,
                    message: 'Invalid email address',
                  },
                }}
                render={({ field }) => (
                  <TextField
                    {...field}
                    fullWidth
                    label="Email Address"
                    type="email"
                    autoComplete="email"
                    margin="normal"
                    error={!!errors.email}
                    helperText={errors.email?.message}
                  />
                )}
              />

              <Button
                type="submit"
                fullWidth
                variant="contained"
                size="large"
                disabled={loading}
                sx={{ py: 1.5, mt: 3, mb: 2 }}
              >
                {loading ? (
                  <CircularProgress size={24} color="inherit" />
                ) : (
                  'Send OTP'
                )}
              </Button>
            </form>
          ) : (
            <Box>
              <Button
                fullWidth
                variant="contained"
                size="large"
                onClick={handleContinue}
                sx={{ py: 1.5, mb: 2 }}
              >
                Enter OTP
              </Button>
              <Button
                fullWidth
                variant="text"
                onClick={() => setEmailSent(false)}
                sx={{ mb: 2 }}
              >
                Use different email
              </Button>
            </Box>
          )}

          <Typography variant="body2" align="center" color="text.secondary">
            Remember your password?{' '}
            <Link
              to="/login"
              style={{ color: '#1976d2', textDecoration: 'none', fontWeight: 500 }}
            >
              Sign In
            </Link>
          </Typography>
        </CardContent>
      </Card>
    </Box>
  );
};

export default ForgotPassword;
