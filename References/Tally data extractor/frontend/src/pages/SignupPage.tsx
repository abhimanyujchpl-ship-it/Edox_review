import { useState, type FormEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Database, Eye, EyeOff, Mail, ArrowLeft, CheckCircle } from 'lucide-react';
import api from '../lib/api';

type Step = 'email' | 'otp' | 'credentials';

const BG_STYLE = {
  background:
    'radial-gradient(circle at 15% 20%, rgba(13,148,136,0.16), transparent 55%), ' +
    'radial-gradient(circle at 85% 10%, rgba(14,116,144,0.12), transparent 45%), ' +
    'linear-gradient(135deg, #f8fafc, #eef2f7)',
};

const CARD_STYLE = {
  background: 'rgba(255,255,255,0.9)',
  backdropFilter: 'blur(10px)',
  WebkitBackdropFilter: 'blur(10px)',
  boxShadow: '0 28px 70px rgba(15,23,42,0.14)',
  animation: 'fadeUp 0.45s ease both',
};

const INPUT_CLS =
  'w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 ' +
  'placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500 transition';

const BTN_CLS =
  'w-full h-10 bg-gradient-to-r from-teal-600 to-teal-700 hover:from-teal-700 hover:to-teal-800 ' +
  'text-white text-sm font-semibold rounded-xl transition-all disabled:opacity-60 shadow-lg shadow-teal-600/25';

export default function SignupPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resendTimer, setResendTimer] = useState(0);

  const startResendTimer = () => {
    setResendTimer(60);
    const id = setInterval(() => {
      setResendTimer((t) => {
        if (t <= 1) { clearInterval(id); return 0; }
        return t - 1;
      });
    }, 1000);
  };

  const handleSendOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.post('/auth/send-signup-otp', { email: email.trim() });
      setStep('otp');
      startResendTimer();
    } catch (err: any) {
      setError(err.response?.data?.detail ?? 'Failed to send OTP. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendTimer > 0) return;
    setError('');
    try {
      await api.post('/auth/send-signup-otp', { email: email.trim() });
      startResendTimer();
    } catch (err: any) {
      setError(err.response?.data?.detail ?? 'Failed to resend OTP.');
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (otp.length !== 6) { setError('Enter the 6-digit OTP.'); return; }
    setStep('credentials');
    setError('');
  };

  const handleSignup = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirmPw) { setError('Passwords do not match.'); return; }
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    setError('');
    setLoading(true);
    try {
      const r = await api.post('/auth/signup', {
        email: email.trim(),
        otp,
        username: username.trim(),
        full_name: fullName.trim(),
        password,
      });
      localStorage.setItem('token', r.data.access_token);
      navigate('/');
    } catch (err: any) {
      setError(err.response?.data?.detail ?? 'Sign-up failed. Please try again.');
      // If OTP error, go back to OTP step
      if (err.response?.data?.detail?.toLowerCase().includes('otp')) {
        setStep('otp');
        setOtp('');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={BG_STYLE}>
      <div className="w-full max-w-sm rounded-3xl p-8 border border-slate-200/40" style={CARD_STYLE}>
        {/* Header */}
        <div className="flex flex-col items-center mb-7">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-teal-500 to-teal-700 flex items-center justify-center mb-4 shadow-lg shadow-teal-500/25">
            <Database className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-xl font-bold text-slate-800">Create Account</h1>
          <p className="text-sm text-slate-500 mt-1">
            {step === 'email' && 'Enter your email to get started'}
            {step === 'otp' && 'Enter the OTP sent to your email'}
            {step === 'credentials' && 'Set up your login credentials'}
          </p>
        </div>

        {/* Step indicators */}
        <div className="flex items-center justify-center gap-2 mb-6">
          {(['email', 'otp', 'credentials'] as Step[]).map((s, i) => (
            <div key={s} className="flex items-center gap-2">
              <div
                className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold transition-colors ${
                  step === s
                    ? 'bg-teal-600 text-white'
                    : i < ['email', 'otp', 'credentials'].indexOf(step)
                    ? 'bg-teal-100 text-teal-700'
                    : 'bg-slate-100 text-slate-400'
                }`}
              >
                {i < ['email', 'otp', 'credentials'].indexOf(step) ? <CheckCircle className="w-3.5 h-3.5" /> : i + 1}
              </div>
              {i < 2 && <div className="w-6 h-px bg-slate-200" />}
            </div>
          ))}
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl px-3 py-2.5 mb-4">
            {error}
          </div>
        )}

        {/* Step 1: Email */}
        {step === 'email' && (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Email Address</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={`${INPUT_CLS} pl-9`}
                  placeholder="you@example.com"
                  required
                  autoFocus
                />
              </div>
            </div>
            <button type="submit" disabled={loading} className={BTN_CLS}>
              {loading ? 'Sending OTP…' : 'Send OTP'}
            </button>
          </form>
        )}

        {/* Step 2: OTP */}
        {step === 'otp' && (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                6-Digit OTP
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className={`${INPUT_CLS} tracking-widest text-center text-lg font-mono`}
                placeholder="000000"
                required
                autoFocus
              />
              <p className="text-xs text-slate-400 mt-1.5">
                Check the server terminal for the OTP (dev mode).
              </p>
            </div>
            <button type="submit" disabled={otp.length !== 6} className={BTN_CLS}>
              Verify OTP
            </button>
            <button
              type="button"
              onClick={handleResendOtp}
              disabled={resendTimer > 0}
              className="w-full text-xs text-teal-600 hover:text-teal-700 disabled:text-slate-400 text-center"
            >
              {resendTimer > 0 ? `Resend OTP in ${resendTimer}s` : 'Resend OTP'}
            </button>
            <button
              type="button"
              onClick={() => { setStep('email'); setError(''); setOtp(''); }}
              className="w-full flex items-center justify-center gap-1.5 text-xs text-slate-500 hover:text-slate-700"
            >
              <ArrowLeft className="w-3 h-3" /> Change email
            </button>
          </form>
        )}

        {/* Step 3: Credentials */}
        {step === 'credentials' && (
          <form onSubmit={handleSignup} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={INPUT_CLS}
                placeholder="john_doe"
                required
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className={INPUT_CLS}
                placeholder="John Doe"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Password</label>
              <div className="relative">
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`${INPUT_CLS} pr-10`}
                  placeholder="Min 8 characters"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Confirm Password</label>
              <input
                type={showPw ? 'text' : 'password'}
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
                className={INPUT_CLS}
                placeholder="Repeat password"
                required
              />
            </div>
            <button type="submit" disabled={loading} className={BTN_CLS}>
              {loading ? 'Creating account…' : 'Create Account'}
            </button>
          </form>
        )}

        <p className="text-center text-xs text-slate-500 mt-6">
          Already have an account?{' '}
          <Link to="/login" className="text-teal-600 hover:text-teal-700 font-semibold">
            Sign in
          </Link>
        </p>
      </div>

      <style>{`
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(20px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
  );
}
