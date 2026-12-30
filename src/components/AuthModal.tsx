import React, { useState, useEffect } from 'react';
import { X, ShieldCheck, LogIn, UserPlus, MailCheck, RefreshCw } from 'lucide-react';
import type { AuthUser, DashboardSnapshot } from '../types';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (result: { token: string; user: AuthUser; snapshot: DashboardSnapshot }) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, onClose, onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [step, setStep] = useState<'credentials' | 'verify-otp'>('credentials');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [deliveryInfo, setDeliveryInfo] = useState<{ sent: boolean; previewOtp?: string; sender?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleConfigured, setGoogleConfigured] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setStep('credentials');
    setOtp('');
    setDeliveryInfo(null);
    fetch('/api/auth/config')
      .then((r) => r.json())
      .then((cfg) => {
        setGoogleConfigured(Boolean(cfg.googleConfigured));
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const handleSubmitCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = mode === 'register' ? { name, email, password } : { email, password };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));

      if (data.requiresVerification) {
        setDeliveryInfo({ sent: Boolean(data.sent), previewOtp: data.previewOtp, sender: data.sender });
        setStep('verify-otp');
        return;
      }

      if (!res.ok) {
        setError(data.error || 'Authentication failed');
        return;
      }

      onAuthenticated({ token: data.token, user: data.user, snapshot: data.snapshot });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Verification failed');
        return;
      }
      onAuthenticated({ token: data.token, user: data.user, snapshot: data.snapshot });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    setError(null);
    const res = await fetch('/api/auth/resend-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Failed to resend code');
      return;
    }
    setDeliveryInfo({ sent: Boolean(data.sent), previewOtp: data.previewOtp, sender: data.sender });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card auth-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="card-title-row">
            <ShieldCheck size={16} />
            <h3>
              {step === 'verify-otp'
                ? 'Verify Email Ownership'
                : mode === 'register'
                  ? 'Create Your Lombard Account'
                  : 'Sign In to Lombard'}
            </h3>
          </div>
          <button type="button" className="icon-close" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {step === 'credentials' ? (
          <>
            <p className="scanner-subtitle">
              Guest mode runs temporarily (not saved on reload). Create an account with verified email ownership to save every transaction, goal, and streak permanently in MongoDB Atlas.
            </p>

            {googleConfigured && (
              <>
                <button
                  type="button"
                  className="btn-google"
                  onClick={() => {
                    window.location.href = '/api/auth/google';
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M12 5c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.09 14.97 0 12 0 7.31 0 3.26 2.69 1.27 6.61l3.66 2.84C5.8 6.86 8.65 5 12 5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.71 2.88c2.17-2 3.71-4.95 3.71-8.7z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M4.93 14.55A7.18 7.18 0 0 1 4.55 12c0-.88.15-1.74.38-2.55L1.27 6.61A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39l3.66-2.84z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.71-2.88c-1.08.72-2.45 1.16-4.22 1.16-3.35 0-6.2-1.86-7.07-4.82l-3.66 2.84C3.26 21.31 7.31 24 12 24z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </button>
                <div className="auth-divider">
                  <span>OR WITH EMAIL</span>
                </div>
              </>
            )}

            <div className="tab-bar">
              <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>
                <UserPlus size={13} />
                <span>Create Account</span>
              </button>
              <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>
                <LogIn size={13} />
                <span>Sign In</span>
              </button>
            </div>

            {error && <div className="auth-error">{error}</div>}

            <form onSubmit={handleSubmitCredentials} className="modal-form">
              {mode === 'register' && (
                <label>
                  <span>Your Name</span>
                  <input
                    type="text"
                    placeholder="e.g. Neeraj"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </label>
              )}
              <label>
                <span>Gmail / Email Address</span>
                <input
                  type="email"
                  placeholder="name@gmail.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>Password</span>
                <input
                  type="password"
                  minLength={6}
                  placeholder="At least 6 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>

              <div className="modal-actions">
                <button type="button" className="btn-ghost" onClick={onClose}>
                  Stay as Guest
                </button>
                <button type="submit" className="btn-primary" disabled={submitting}>
                  {submitting ? 'Sending Code...' : mode === 'register' ? 'Send Verification Code' : 'Sign In'}
                </button>
              </div>
            </form>
          </>
        ) : (
          <>
            <div className="analysis-box" style={{ borderLeftColor: deliveryInfo?.sent ? 'var(--income)' : 'var(--warn)' }}>
              <div className="analysis-top">
                <span className="analysis-badge" style={{ color: deliveryInfo?.sent ? 'var(--income)' : 'var(--warn)' }}>
                  <MailCheck size={13} />
                  {deliveryInfo?.sent ? '6-Digit Code Sent to Inbox' : 'SMTP Not Configured in .env Yet'}
                </span>
              </div>
              <div className="analysis-reason">
                {deliveryInfo?.sent ? (
                  <>
                    Sent from <code>{deliveryInfo.sender}</code> to <strong>{email}</strong>. Enter the 6-digit code below.
                  </>
                ) : (
                  <>
                    Add <code>GMAIL_USER</code> and <code>GMAIL_APP_PASSWORD</code> in <code>.env</code> to send real emails via Gmail.{' '}
                    {deliveryInfo?.previewOtp && (
                      <>
                        Local test code: <strong>{deliveryInfo.previewOtp}</strong>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>

            {error && <div className="auth-error">{error}</div>}

            <form onSubmit={handleVerifyOtp} className="modal-form">
              <label>
                <span>6-Digit Verification Code</span>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  placeholder="Enter 6-digit OTP"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  required
                />
              </label>

              <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
                <button type="button" className="btn-mini" onClick={handleResendOtp}>
                  <RefreshCw size={12} />
                  <span>Resend Code</span>
                </button>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn-ghost" onClick={() => setStep('credentials')}>
                    Back
                  </button>
                  <button type="submit" className="btn-primary" disabled={submitting}>
                    {submitting ? 'Verifying...' : 'Verify & Open Treasury'}
                  </button>
                </div>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
