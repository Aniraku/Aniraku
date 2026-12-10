// Login / signup / forgot-password screen, selected by `mode`. Every
// user-visible brand string says "Aniraku". UI availability honours
// isSupabaseConfigured (username check and recovery request gate);
// login/signup attempts surface the transport error from the placeholder
// client when env vars are missing.
//
// Presentation: split layout — brand aside (logo, one-line promise, the
// three sync features an account actually buys) beside the form card on
// ≥960px; a compact brand row above the card below that. All motion is a
// self-running CSS entrance gated on prefers-reduced-motion (no JS
// dependency, content never hidden if scripts fail).
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { EmailVerificationRequiredError } from '../providers/AuthProvider';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import {
  emailProblemOrTypo,
  friendlyAuthError,
  passwordProblem,
  passwordStrength,
  validateEmail,
} from '../lib/authValidation';
import { useSeo } from '../utils/seo';
import { BRAND_LOGO } from '../lib/brand';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faClockRotateLeft,
  faBookmark,
  faStar,
  faEye,
  faEyeSlash,
  faCircleExclamation,
  faCircleCheck,
  faEnvelopeOpenText,
} from '@fortawesome/free-solid-svg-icons';
import styled from 'styled-components';

type UsernameState =
  | 'idle'
  | 'short'
  | 'checking'
  | 'available'
  | 'taken'
  | 'unavailable';

const Wrapper = styled.main`
  box-sizing: border-box;
  min-height: 100dvh;
  background: var(--global-primary-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(4.5rem + 24px) 1.5rem max(24px, env(safe-area-inset-bottom));

  @media (max-width: 768px) {
    align-items: flex-start;
    padding: calc(4.5rem + 18px) 1rem max(20px, env(safe-area-inset-bottom));
  }
`;

const Panel = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) 400px;
  gap: clamp(2.5rem, 5vw, 4.5rem);
  align-items: start;

  @media (max-width: 959px) {
    display: flex;
    flex-direction: column;
    gap: 0;
    width: min(100%, 420px);
    margin: 0 auto;
  }
`;

const Inner = styled.div`
  width: min(100%, 980px);
  display: flex;
  flex-direction: column;

  @media (max-width: 959px) {
    width: min(100%, 420px);
  }
`;

/* ---- Brand aside (vertical panel on desktop, brand row on mobile) ---- */

const Aside = styled.aside`
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  min-width: 0;
  background: var(--global-secondary-bg);
  border: 1px solid var(--global-border-color);
  border-radius: calc(var(--global-border-radius) + 6px);
  padding: 2.25rem;

  @media (max-width: 959px) {
    flex-direction: row;
    align-items: center;
    gap: 0.875rem;
    background: none;
    border: none;
    border-radius: 0;
    padding: 0.25rem 0 1rem;
  }
`;

const BrandRow = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.9rem;

  @media (max-width: 959px) {
    flex-direction: row;
    align-items: center;
    gap: 0.75rem;
  }
`;

const BrandLogo = styled.img`
  width: 52px;
  height: 52px;
  border-radius: 14px;
  object-fit: cover;
  align-self: flex-start;

  @media (max-width: 959px) {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    align-self: center;
  }
`;

const BrandName = styled.span`
  font-size: 1.375rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--global-text);

  @media (max-width: 959px) {
    font-size: 1.15rem;
  }
`;

const BrandNameRow = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.15rem;

  @media (max-width: 959px) {
    gap: 0;
  }
`;

const BrandTagline = styled.p`
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.55;
  color: var(--global-text-muted-strong);
  max-width: 34ch;

  @media (max-width: 959px) {
    display: none;
  }
`;

const BenefitList = styled.ul`
  list-style: none;
  margin: 0.25rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.875rem;

  @media (max-width: 959px) {
    display: none;
  }
`;

const Benefit = styled.li`
  display: flex;
  align-items: center;
  gap: 0.875rem;
  font-size: 0.925rem;
  line-height: 1.4;
  color: var(--global-text);
`;

const BenefitIcon = styled.span`
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: var(--primary-accent-tr);
  color: var(--primary-accent);
  font-size: 0.95rem;
`;

const AsideFootnote = styled.p`
  margin: 0.5rem 0 0;
  font-size: 0.8rem;
  line-height: 1.5;
  color: var(--global-text-muted);

  @media (max-width: 959px) {
    display: none;
  }
`;

/* ---- Form card ---- */

const Box = styled.div`
  width: 100%;
  min-width: 0;
`;

const Card = styled.section`
  background: var(--global-div);
  border-radius: calc(var(--global-border-radius) + 6px);
  padding: clamp(1.625rem, 4vw, 2.5rem);
  border: 1px solid var(--global-border-color);
  box-shadow: 0 8px 16px 0 rgb(0 0 0 / 30%);
`;

const Title = styled.h1`
  font-size: clamp(1.625rem, 6.5vw, 1.875rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  margin: 0 0 6px;
  color: var(--global-text);
  line-height: 1.12;
`;

const Subtitle = styled.p`
  color: var(--global-text-muted-strong);
  font-size: 0.925rem;
  line-height: 1.55;
  margin: 0 0 1.75rem;
`;

const Message = styled.div<{ $tone: 'error' | 'success' }>`
  display: flex;
  gap: 0.625rem;
  align-items: flex-start;
  background: ${p => p.$tone === 'error' ? 'rgba(229,9,20,0.1)' : 'rgba(34,197,94,0.1)'};
  border: 1px solid ${p => p.$tone === 'error' ? 'rgba(229,9,20,0.35)' : 'rgba(34,197,94,0.35)'};
  border-radius: 10px;
  padding: 12px 14px;
  margin-bottom: 16px;
  color: ${p => p.$tone === 'error' ? '#f87171' : '#4ade80'};
  font-size: 13px;
  line-height: 1.55;

  svg {
    flex-shrink: 0;
    margin-top: 2px;
    font-size: 14px;
  }
`;

const Notice = styled.div`
  display: flex;
  gap: 0.75rem;
  align-items: flex-start;
  background: rgba(34,197,94,0.1);
  border: 1px solid rgba(34,197,94,0.3);
  border-radius: 12px;
  padding: 20px 18px;
  margin-bottom: 16px;
  text-align: left;
  color: var(--global-text-muted-strong);
  font-size: 14px;
  line-height: 1.6;
  strong { color: #4ade80; overflow-wrap: anywhere; }

  svg {
    flex-shrink: 0;
    margin-top: 3px;
    color: #4ade80;
    font-size: 18px;
  }
`;

const Field = styled.div`
  margin-bottom: 16px;
`;

const LabelRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
`;

const Label = styled.label`
  display: block;
  color: var(--global-text);
  font-size: 13px;
  font-weight: 500;
`;

const ForgotLink = styled(Link)`
  color: var(--primary-accent);
  text-decoration: none;
  font-size: 13px;
  display: inline-flex;
  min-height: 38px;
  align-items: center;
  &:hover { text-decoration: underline; }
`;

const InputWrap = styled.div`
  position: relative;
`;

const Input = styled.input<{ $state?: UsernameState }>`
  width: 100%;
  min-height: 50px;
  padding: 12px 46px 12px 14px;
  background: var(--global-secondary-bg);
  border: 1px solid ${p => p.$state === 'available' ? 'rgba(34,197,94,0.8)' : p.$state === 'taken' ? 'rgba(229,9,20,0.8)' : 'var(--global-border-color)'};
  border-radius: 10px;
  color: var(--global-text);
  font-size: 16px;
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.15s ease;
  &:focus { border-color: var(--primary-accent); }
`;

const PasswordInput = styled(Input)`
  padding-right: 52px;
`;

const PasswordToggle = styled.button`
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  width: 40px;
  height: 38px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--global-text-muted);
  font-size: 15px;
  cursor: pointer;
  &:hover { color: var(--global-text); }
`;

const InputStatus = styled.span<{ $state: UsernameState }>`
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: ${p => p.$state === 'available' ? '#4ade80' : p.$state === 'taken' ? '#f87171' : 'var(--global-text-muted)'};
  font-size: ${p => p.$state === 'checking' ? '12px' : '17px'};
  line-height: 1;
  pointer-events: none;
`;

const FieldHint = styled.p<{ $state: UsernameState }>`
  min-height: 17px;
  margin: 6px 0 0;
  color: ${p => p.$state === 'available' ? '#4ade80' : p.$state === 'taken' ? '#f87171' : 'var(--global-text-muted)'};
  font-size: 12px;
  line-height: 1.4;
`;

const Submit = styled.button<{ $loading: boolean }>`
  width: 100%;
  min-height: 50px;
  padding: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.625rem;
  background: var(--primary-accent);
  color: var(--global-primary-bg);
  border: none;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 700;
  cursor: ${p => p.$loading ? 'wait' : 'pointer'};
  opacity: ${p => p.$loading ? 0.7 : 1};
`;

const Spinner = styled.span`
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: auth-spin 0.7s linear infinite;

  @keyframes auth-spin {
    to { transform: rotate(360deg); }
  }
`;

const AuthFooter = styled.p`
  text-align: center;
  margin: 20px 0 0;
  color: var(--global-text-muted-strong);
  font-size: 13px;
  line-height: 1.5;
  a {
    color: var(--primary-accent);
    text-decoration: none;
    font-weight: 600;
    &:hover { text-decoration: underline; }
  }
`;

const Back = styled(Link)`
  color: var(--global-text-muted-strong);
  text-decoration: none;
  font-size: 14px;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 44px;
  margin-bottom: 10px;
  align-self: flex-start;

  @media (min-width: 960px) {
    align-self: flex-end;
  }

  &:hover { color: var(--global-text); }
`;

/* Self-running entrance (rare surface — the one delight spend). CSS-only:
   no JS dependency, and reduced-motion keeps the resting state. */
const Entrance = styled.div<{ $delay?: string }>`
  min-width: 0;

  @media (prefers-reduced-motion: no-preference) {
    animation: auth-rise 0.26s cubic-bezier(0.23, 1, 0.32, 1) both;
    animation-delay: ${p => p.$delay || '0s'};
  }

  @keyframes auth-rise {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
`;

/* ---- Password strength meter (app parity) ---- */

const StrengthBars = styled.div`
  display: flex;
  gap: 4px;
  margin-top: 8px;
`;

const StrengthBar = styled.span<{ $tone: 'off' | 'weak' | 'good' | 'strong' }>`
  flex: 1;
  height: 3px;
  border-radius: 2px;
  background: ${p =>
    p.$tone === 'weak'
      ? '#f87171'
      : p.$tone === 'good'
        ? 'rgba(74, 222, 128, 0.6)'
        : p.$tone === 'strong'
          ? '#4ade80'
          : 'var(--global-border-color)'};
  transition: background-color 0.2s ease;
`;

const StrengthLabel = styled.p<{ $tone: 'idle' | 'weak' | 'good' | 'strong' }>`
  margin: 6px 0 0;
  color: ${p =>
    p.$tone === 'weak'
      ? '#f87171'
      : p.$tone === 'good' || p.$tone === 'strong'
        ? '#4ade80'
        : 'var(--global-text-muted)'};
  font-size: 12px;
  line-height: 1.4;
`;

/* ---- Live form hints (email check + confirm-password match) ---- */

const LiveHint = styled.p<{ $tone: 'error' | 'ok' | 'muted' }>`
  margin: 6px 0 0;
  color: ${p =>
    p.$tone === 'error'
      ? '#f87171'
      : p.$tone === 'ok'
        ? '#4ade80'
        : 'var(--global-text-muted)'};
  font-size: 12px;
  line-height: 1.4;
`;

const HintActionRow = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  flex-wrap: wrap;
`;

const HintAction = styled.button`
  padding: 0;
  background: none;
  border: none;
  color: var(--primary-accent);
  font-size: 12px;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
  &:hover {
    color: var(--global-text);
  }
`;

const SuggestionButton = styled(HintAction)`
  font-weight: 700;
`;

/* ---- Terms acceptance (app parity: required checkbox, timestamped) ---- */

const TermsRow = styled.label`
  display: flex;
  gap: 10px;
  align-items: flex-start;
  margin: 4px 0 0;
  cursor: pointer;
  user-select: none;
`;

const TermsBox = styled.span<{ $checked: boolean }>`
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  color: var(--global-primary-bg);
  background: ${p => (p.$checked ? 'var(--primary-accent)' : 'transparent')};
  border: 1.5px solid ${p =>
    p.$checked ? 'var(--primary-accent)' : 'var(--global-border-color)'};
  border-radius: 5px;
  font-size: 12px;
  line-height: 1;
  transition: background-color 0.15s ease, border-color 0.15s ease;
`;

const TermsText = styled.span`
  color: var(--global-text-muted-strong);
  font-size: 12.5px;
  line-height: 1.5;
  a {
    color: var(--global-text-muted-strong);
    text-decoration: underline;
    text-underline-offset: 2px;
    &:hover {
      color: var(--global-text);
    }
  }
`;

/* ---- Verification checklist (unconfirmed-email recovery, app parity) ---- */

const VerificationCard = styled.div`
  margin-bottom: 16px;
  padding: 20px 18px;
  background: rgba(34, 197, 94, 0.08);
  border: 1px solid rgba(34, 197, 94, 0.3);
  border-radius: 12px;
`;

const VerificationHeading = styled.p`
  margin: 0 0 10px;
  color: var(--global-text);
  font-size: 14px;
  font-weight: 700;
`;

const PendingAddress = styled.p`
  margin: 0 0 12px;
  padding: 10px 14px;
  color: var(--global-text);
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
  background: var(--global-secondary-bg);
  border: 1px solid var(--global-border-color);
  border-radius: 8px;
`;

const VerificationSteps = styled.ol`
  margin: 0 0 12px;
  padding: 0 0 0 18px;
  color: var(--global-text-muted-strong);
  font-size: 13px;
  line-height: 1.6;
`;

const VerificationActions = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
`;

const VerificationSecondary = styled.button`
  padding: 10px;
  background: none;
  border: none;
  color: var(--primary-accent);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  &:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
`;

const cleanUsername = (raw: string): string => raw
  .toLowerCase()
  .replace(/[^a-z0-9_]/g, '_')
  .replace(/_+/g, '_')
  .replace(/^_|_$/g, '')
  .slice(0, 20);

/** Survives reloads so the resend button cannot spam Supabase's email quota. */
const RESEND_COOLDOWN_KEY = 'aniraku.verification-resend.v1';
const RESEND_COOLDOWN_SECONDS = 60;

type EmailCheckState =
  | 'checking'
  | 'ok'
  | 'invalid'
  | 'no-mx'
  | 'no-mailbox'
  | 'exists';

interface EmailCheck {
  state: EmailCheckState;
  hint: string;
  suggestion?: string;
}

const BENEFITS = [
  { icon: faClockRotateLeft, text: 'Watch history that follows you to every device' },
  { icon: faBookmark, text: 'Bookmarks kept in sync, everywhere you sign in' },
  { icon: faStar, text: 'Rate and track everything you have seen' },
];

const Auth = ({ mode }: { mode: 'login' | 'signup' | 'forgot' }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [username, setUsername] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sentKind, setSentKind] = useState('');
  const [usernameState, setUsernameState] = useState<UsernameState>('idle');
  const [emailCheck, setEmailCheck] = useState<EmailCheck | null>(null);
  // Unconfirmed-email recovery: the checklist replaces the form while set.
  // The password stays in memory so "I've confirmed — sign in" can retry
  // the sign-in without retyping it (same behavior as the app).
  const [verificationPending, setVerificationPending] = useState<{
    email: string;
  } | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const requestId = useRef(0);
  const { signIn, signUp, resendVerification } = useAuth() ?? {};
  const navigate = useNavigate();
  const location = useLocation();
  const isLogin = mode === 'login';
  const isForgot = mode === 'forgot';
  const isSignup = !isLogin && !isForgot;

  // SEO metas/canonical for the public auth routes. Title strings are kept
  // byte-identical to the route-title effect below (which still owns the
  // previousTitle restore on unmount), so the two writes never disagree.
  useSeo({
    title: isForgot
      ? 'Reset Password · Aniraku'
      : isLogin
        ? 'Sign In · Aniraku'
        : 'Create Account · Aniraku',
    description: isForgot
      ? 'Reset your Aniraku account password. A secure reset link is sent to your email so you can choose a new one.'
      : isLogin
        ? 'Sign in to Aniraku to sync bookmarks, watch history, ratings, and community activity across devices.'
        : 'Create a free Aniraku account to sync bookmarks, watch history, ratings, and community activity across devices.',
    canonicalPath: isForgot
      ? '/auth/forgot-password'
      : isLogin
        ? '/login'
        : '/signup',
    noindex: true,
  });

  // Aniraku route titles.
  useEffect(() => {
    const previousTitle = document.title;
    document.title = isForgot
      ? 'Reset Password · Aniraku'
      : isLogin
        ? 'Sign In · Aniraku'
        : 'Create Account · Aniraku';
    return () => {
      document.title = previousTitle;
    };
  }, [isForgot, isLogin]);

  useEffect(() => {
    if (!isSignup || !username) {
      setUsernameState('idle');
      return undefined;
    }

    const clean = cleanUsername(username);
    if (clean.length < 3) {
      setUsernameState('short');
      return undefined;
    }
    if (!isSupabaseConfigured) {
      setUsernameState('unavailable');
      return undefined;
    }

    const current = ++requestId.current;
    setUsernameState('checking');
    const timer = window.setTimeout(async () => {
      try {
        const { data, error: rpcError } = await supabase.rpc('check_username_available', { username: clean });
        if (requestId.current !== current) return;
        if (rpcError || typeof data !== 'boolean') {
          console.warn('Username availability check failed:', rpcError);
          setUsernameState('unavailable');
          return;
        }
        setUsernameState(data ? 'available' : 'taken');
      } catch (checkError) {
        if (requestId.current === current) {
          console.warn('Username availability check failed:', checkError);
          setUsernameState('unavailable');
        }
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      requestId.current += 1;
    };
  }, [isSignup, username]);

  useEffect(() => {
    if (isLogin && new URLSearchParams(location.search).get('password') === 'updated') {
      setSentKind('passwordUpdated');
    }
  }, [isLogin, location.search]);

  // Live email check (app parity): the verify-email edge function answers
  // format / MX / mailbox / already-registered / typo BEFORE the account is
  // created, so a mistyped address can never burn a confirmation email.
  // Debounced; silently disabled when Supabase is unconfigured.
  useEffect(() => {
    if (!isSignup || !isSupabaseConfigured || email.length < 6 || !email.includes('@') || emailProblemOrTypo(email)) {
      setEmailCheck(null);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setEmailCheck({ state: 'checking', hint: '' });
      void (async () => {
        try {
          const base = String(import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
          const res = await fetch(`${base}/functions/v1/verify-email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: email.trim() }),
          });
          if (!res.ok) {
            setEmailCheck(null);
            return;
          }
          const data = await res.json();
          if (data.exists) {
            setEmailCheck({ state: 'exists', hint: 'This email is already registered.' });
          } else if (data.valid === false && data.reason === 'format') {
            setEmailCheck({ state: 'invalid', hint: "That email address doesn't look right." });
          } else if (data.valid === false) {
            setEmailCheck({ state: 'no-mx', hint: "This email domain can't receive mail — check for typos." });
          } else if (data.deliverable === false) {
            setEmailCheck({ state: 'no-mailbox', hint: "This mailbox doesn't exist — the address can't receive mail. Check for typos." });
          } else if (data.suggestion) {
            setEmailCheck({ state: 'invalid', hint: 'Did you mean', suggestion: String(data.suggestion) });
          } else {
            setEmailCheck({ state: 'ok', hint: '' });
          }
        } catch {
          setEmailCheck(null);
        }
      })();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [isSignup, email]);

  // Resend cooldown tick + persistence across reloads (same contract as the
  // app's AsyncStorage key): requesting another email invalidates older
  // links, so the newest one must stay findable for 60s.
  useEffect(() => {
    if (!verificationPending) return;
    try {
      const raw = localStorage.getItem(RESEND_COOLDOWN_KEY);
      if (raw) {
        const stored = JSON.parse(raw) as { email?: unknown; until?: unknown };
        if (String(stored.email ?? '') === verificationPending.email) {
          const remaining = Math.ceil((Number(stored.until) - Date.now()) / 1000);
          setResendCooldown(Number.isFinite(remaining) && remaining > 0 ? remaining : 0);
        }
      }
    } catch {
      // unreadable cooldown — treat as elapsed
    }
    if (resendCooldown > 0) {
      const timer = window.setInterval(
        () => setResendCooldown(current => Math.max(0, current - 1)),
        1000,
      );
      return () => window.clearInterval(timer);
    }
    return undefined;
  }, [verificationPending, resendCooldown]);

  const startResendCooldown = (emailAddress: string) => {
    setResendCooldown(RESEND_COOLDOWN_SECONDS);
    try {
      localStorage.setItem(
        RESEND_COOLDOWN_KEY,
        JSON.stringify({ email: emailAddress, until: Date.now() + RESEND_COOLDOWN_SECONDS * 1000 }),
      );
    } catch {
      // storage unavailable — the in-memory cooldown still applies
    }
  };

  const handleResendVerification = async () => {
    if (!verificationPending?.email || resendCooldown > 0 || resendingVerification) return;
    setResendingVerification(true);
    setError('');
    try {
      await resendVerification?.(verificationPending.email);
      startResendCooldown(verificationPending.email);
      setError('');
    } catch (resendError) {
      setError(friendlyAuthError(resendError));
    } finally {
      setResendingVerification(false);
    }
  };

  const handleCheckVerification = async () => {
    if (!verificationPending?.email || checkingVerification) return;
    if (!password) {
      setVerificationPending(null);
      setSentKind('');
      setError('Enter your password to finish signing in.');
      return;
    }
    setCheckingVerification(true);
    setError('');
    try {
      await signIn?.(verificationPending.email, password);
      setVerificationPending(null);
      navigate('/');
    } catch (checkError) {
      if (checkError instanceof EmailVerificationRequiredError) {
        setError('Still not confirmed. Open the newest email and select “Confirm email address”, then try again.');
      } else {
        setError(friendlyAuthError(checkError));
      }
    } finally {
      setCheckingVerification(false);
    }
  };

  const exitVerification = (target: 'login' | 'signup') => {
    setVerificationPending(null);
    setError('');
    navigate(target === 'signup' ? '/signup' : '/login', { replace: true });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (isSignup) {
      const emailIssue = emailProblemOrTypo(email);
      if (emailIssue) { setError(emailIssue); return; }
      if (emailCheck?.state === 'exists') { setError('This email is already registered. Switch to sign in instead.'); return; }
      if (emailCheck?.state === 'no-mx') { setError("This email domain can't receive mail — double-check the address."); return; }
      // Mailbox-level verdict (verify-email edge function): a confirmed
      // missing mailbox would burn a Supabase confirmation email for nothing
      // — block before submit, exactly like the app.
      if (emailCheck?.state === 'no-mailbox') { setError("This mailbox doesn't exist — the address can't receive the verification email. Double-check it."); return; }
      const passwordIssue = passwordProblem(password);
      if (passwordIssue) { setError(passwordIssue); return; }
      if (password !== confirmPassword) { setError('The two passwords don’t match. Re-enter them.'); return; }
      if (usernameState === 'taken') { setError('That username is already taken. Choose another one.'); return; }
      if (usernameState === 'checking') { setError('Please wait while we check your username.'); return; }
      if (!acceptedTerms) { setError('Accept the Terms and Privacy policy to continue.'); return; }
    }

    setLoading(true);
    try {
      if (isLogin) {
        await signIn?.(email, password);
        navigate('/');
      } else {
        const result = await signUp?.(
          email,
          password,
          cleanUsername(username),
          new Date().toISOString(),
        );
        if (result?.requiresEmailConfirmation) {
          // The account exists but needs the confirmation link — hand over
          // to the verification checklist (resend + guided sign-in retry).
          setVerificationPending({ email: email.trim() });
          setPassword('');
          setConfirmPassword('');
        } else {
          // Confirmations disabled or session returned directly — signed in.
          navigate('/');
        }
      }
    } catch (authError) {
      if (authError instanceof EmailVerificationRequiredError) {
        setVerificationPending({
          email: authError.email || email.trim(),
        });
      } else {
        setError(friendlyAuthError(authError));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRecoveryRequest = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    const emailIssue = validateEmail(email);
    if (emailIssue) {
      setError(emailIssue);
      return;
    }
    if (!isSupabaseConfigured) {
      setError('Password recovery is not configured yet. Please try again later.');
      return;
    }

    setLoading(true);
    try {
      const { error: recoveryError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/new-password`,
      });
      if (recoveryError) throw recoveryError;
      setSentKind('recovery');
    } catch (recoveryError) {
      setError(friendlyAuthError(recoveryError) || 'We could not send the recovery email. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const pending = Boolean(verificationPending) && !isForgot;
  const strength = passwordStrength(password);
  const title = pending
    ? 'Check your inbox'
    : isForgot
      ? 'Reset your password'
      : isLogin
        ? 'Welcome back'
        : 'Create account';
  const subtitle = pending
    ? 'One click on the confirmation link finishes setting up your account.'
    : isForgot
      ? 'Enter your email and we’ll send you a secure recovery link.'
      : isLogin
        ? 'Sign in to continue watching on Aniraku.'
        : 'Join Aniraku to keep your watch history, ratings, and bookmarks in sync.';

  return (
    <Wrapper id='main'>
      <Inner>
        <Back to={isForgot ? '/login' : '/'}>
          &larr; {isForgot ? 'Back to sign in' : 'Back to Home'}
        </Back>
        <Panel>
          <Entrance>
            <Aside aria-label='About Aniraku accounts'>
              <BrandRow>
                <BrandLogo src={BRAND_LOGO} alt='Aniraku logo' width='52' height='52' />
                <BrandNameRow>
                  <BrandName>Aniraku</BrandName>
                  <BrandTagline>
                    One account keeps your anime life in sync — history, bookmarks, and ratings travel with you.
                  </BrandTagline>
                </BrandNameRow>
              </BrandRow>
              <BenefitList>
                {BENEFITS.map((b) => (
                  <Benefit key={b.text}>
                    <BenefitIcon>
                      <FontAwesomeIcon icon={b.icon} aria-hidden='true' />
                    </BenefitIcon>
                    {b.text}
                  </Benefit>
                ))}
              </BenefitList>
              <AsideFootnote>
                Free and open source. An account is optional — you can browse and watch without one.
              </AsideFootnote>
            </Aside>
          </Entrance>

          <Entrance $delay='0.06s'>
            <Box>
              <Card>
              <Title>{title}</Title>
              <Subtitle>{subtitle}</Subtitle>

              {error && (
                <Message $tone='error' role='alert'>
                  <FontAwesomeIcon icon={faCircleExclamation} aria-hidden='true' />
                  <span>{error}</span>
                </Message>
              )}
              {sentKind === 'passwordUpdated' && (
                <Message $tone='success'>
                  <FontAwesomeIcon icon={faCircleCheck} aria-hidden='true' />
                  <span>Your password was updated. Sign in with your new password.</span>
                </Message>
              )}

              {pending && verificationPending ? (
                <VerificationCard>
                  <VerificationHeading>
                    <FontAwesomeIcon icon={faEnvelopeOpenText} aria-hidden='true' />{' '}
                    Email not confirmed yet
                  </VerificationHeading>
                  <PendingAddress>{verificationPending.email}</PendingAddress>
                  <VerificationSteps>
                    <li>Open that inbox — the Aniraku mail usually arrives within a minute.</li>
                    <li>Select “Confirm email address” inside the email.</li>
                    <li>Nothing there? Check Spam/Junk and the Promotions or Updates tabs.</li>
                    <li>Come back here and sign in below. Newer links replace older ones; links expire after 24 hours.</li>
                  </VerificationSteps>
                  {error && (
                    <Message $tone='error' role='alert'>
                      <FontAwesomeIcon icon={faCircleExclamation} aria-hidden='true' />
                      <span>{error}</span>
                    </Message>
                  )}
                  <VerificationActions>
                    <Submit type='button' $loading={checkingVerification} disabled={checkingVerification} onClick={handleCheckVerification}>
                      {checkingVerification && <Spinner aria-hidden='true' />}
                      {checkingVerification ? 'Checking…' : password ? 'I’ve confirmed — sign in' : 'I’ve confirmed — continue'}
                    </Submit>
                    <Submit
                      type='button'
                      $loading={resendingVerification}
                      disabled={resendingVerification || checkingVerification || resendCooldown > 0}
                      onClick={handleResendVerification}
                    >
                      {resendingVerification && <Spinner aria-hidden='true' />}
                      {resendingVerification
                        ? 'Sending…'
                        : resendCooldown > 0
                          ? `Resend available in ${resendCooldown}s`
                          : 'Send another email'}
                    </Submit>
                    <VerificationSecondary type='button' onClick={() => exitVerification(isLogin ? 'login' : 'signup')}>
                      {isLogin ? 'Back to sign in' : 'Use a different email'}
                    </VerificationSecondary>
                  </VerificationActions>
                </VerificationCard>
              ) : sentKind === 'recovery' ? (
                <Notice>
                  <FontAwesomeIcon icon={faEnvelopeOpenText} aria-hidden='true' />
                  <span>
                    <strong>Recovery link sent</strong><br />
                    If an Aniraku account exists for <strong>{email}</strong>, a secure password-reset link is on its way.<br />
                    The link opens the dedicated new-password screen and can be used once.
                  </span>
                </Notice>
              ) : isForgot ? (
                <form onSubmit={handleRecoveryRequest} noValidate>
                  <Field>
                    <Label htmlFor='recovery-email'>Email address</Label>
                    <InputWrap>
                      <Input id='recovery-email' type='email' autoComplete='email' value={email} onChange={event => setEmail(event.target.value)} placeholder='you@example.com' required />
                    </InputWrap>
                  </Field>
                  <Submit type='submit' $loading={loading} disabled={loading}>
                    {loading && <Spinner aria-hidden='true' />}
                    {loading ? 'Sending recovery link…' : 'Send recovery link'}
                  </Submit>
                </form>
              ) : (
                <form onSubmit={handleSubmit} noValidate>
                  {isSignup && (
                    <Field>
                      <LabelRow>
                        <Label htmlFor='signup-username'>Username</Label>
                      </LabelRow>
                      <InputWrap>
                        <Input id='signup-username' type='text' value={username} onChange={event => setUsername(event.target.value)} required placeholder='Choose a username' autoComplete='username' autoCapitalize='none' autoCorrect='off' spellCheck={false} $state={usernameState} aria-describedby='username-status' />
                        {usernameState === 'checking' && <InputStatus $state='checking'>checking…</InputStatus>}
                        {usernameState === 'available' && <InputStatus $state='available'>✓</InputStatus>}
                        {usernameState === 'taken' && <InputStatus $state='taken'>×</InputStatus>}
                      </InputWrap>
                      <FieldHint id='username-status' $state={usernameState} aria-live='polite'>
                        {usernameState === 'short' ? 'Use 3–20 letters, numbers, or underscores.' : ''}
                        {usernameState === 'available' ? `@${cleanUsername(username)} is available.` : ''}
                        {usernameState === 'taken' ? `@${cleanUsername(username)} is already taken.` : ''}
                        {usernameState === 'unavailable' ? 'Availability check is unavailable. You can still continue; we will verify on signup.' : ''}
                      </FieldHint>
                    </Field>
                  )}

                  <Field>
                    <Label htmlFor='auth-email'>Email address</Label>
                    <InputWrap>
                      <Input id='auth-email' type='email' autoComplete='email' value={email} onChange={event => setEmail(event.target.value)} required placeholder='you@example.com' />
                    </InputWrap>
                    {isSignup && emailCheck && emailCheck.state !== 'ok' && emailCheck.state !== 'checking' ? (
                      emailCheck.state === 'exists' ? (
                        <HintActionRow>
                          <LiveHint $tone='error' role='alert'>
                            This email is already registered.
                          </LiveHint>
                          <HintAction type='button' onClick={() => navigate('/login', { replace: true })}>
                            Sign in instead
                          </HintAction>
                        </HintActionRow>
                      ) : emailCheck.suggestion ? (
                        <HintActionRow>
                          <LiveHint $tone='muted'>Did you mean</LiveHint>
                          <SuggestionButton
                            type='button'
                            onClick={() => {
                              if (emailCheck.suggestion) setEmail(emailCheck.suggestion);
                            }}
                          >
                            {emailCheck.suggestion}
                          </SuggestionButton>
                          <LiveHint $tone='muted'>?</LiveHint>
                        </HintActionRow>
                      ) : (
                        <LiveHint $tone='error' role='alert'>{emailCheck.hint}</LiveHint>
                      )
                    ) : null}
                  </Field>

                  <Field>
                    <LabelRow>
                      <Label htmlFor='auth-password'>Password</Label>
                      {isLogin && <ForgotLink to='/auth/forgot-password'>Forgot password?</ForgotLink>}
                    </LabelRow>
                    <InputWrap>
                      <PasswordInput id='auth-password' type={showPassword ? 'text' : 'password'} autoComplete={isLogin ? 'current-password' : 'new-password'} value={password} onChange={event => setPassword(event.target.value)} required placeholder={isSignup ? 'Create a password' : 'Your password'} />
                      <PasswordToggle
                        type='button'
                        onClick={() => setShowPassword(v => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                      >
                        <FontAwesomeIcon icon={showPassword ? faEyeSlash : faEye} aria-hidden='true' />
                      </PasswordToggle>
                    </InputWrap>
                    {isSignup && (
                      <>
                        <StrengthBars aria-hidden='true'>
                          {[0, 1, 2].map(step => (
                            <StrengthBar
                              key={step}
                              $tone={
                                strength.score > step
                                  ? strength.score === 1
                                    ? 'weak'
                                    : strength.score === 2
                                      ? 'good'
                                      : 'strong'
                                  : 'off'
                              }
                            />
                          ))}
                        </StrengthBars>
                        <StrengthLabel
                          $tone={
                            strength.score === 0
                              ? 'idle'
                              : strength.score === 1
                                ? 'weak'
                                : strength.score === 2
                                  ? 'good'
                                  : 'strong'
                          }
                          aria-live='polite'
                        >
                          {password ? `Password strength: ${strength.label}` : 'Use 8+ characters — mix letters, numbers, and a symbol for a stronger password.'}
                        </StrengthLabel>
                      </>
                    )}
                  </Field>

                  {isSignup && (
                    <Field>
                      <LabelRow>
                        <Label htmlFor='auth-confirm-password'>Confirm password</Label>
                      </LabelRow>
                      <InputWrap>
                        <PasswordInput
                          id='auth-confirm-password'
                          type={showPassword ? 'text' : 'password'}
                          autoComplete='new-password'
                          value={confirmPassword}
                          onChange={event => setConfirmPassword(event.target.value)}
                          required
                          placeholder='Repeat the password'
                        />
                      </InputWrap>
                      {confirmPassword ? (
                        confirmPassword === password ? (
                          <LiveHint $tone='ok'>Passwords match.</LiveHint>
                        ) : (
                          <LiveHint $tone='error' role='alert'>Passwords don’t match yet.</LiveHint>
                        )
                      ) : null}
                    </Field>
                  )}

                  {isSignup && (
                    <TermsRow>
                      <input
                        type='checkbox'
                        checked={acceptedTerms}
                        onChange={event => setAcceptedTerms(event.target.checked)}
                        style={{
                          position: 'absolute',
                          width: 1,
                          height: 1,
                          margin: -1,
                          overflow: 'hidden',
                          clip: 'rect(0 0 0 0)',
                          whiteSpace: 'nowrap',
                        }}
                      />
                      <TermsBox
                        $checked={acceptedTerms}
                        aria-hidden='true'
                      >
                        {acceptedTerms ? '✓' : ''}
                      </TermsBox>
                      <TermsText>
                        I agree to the{' '}
                        <Link to='/terms' target='_blank' rel='noopener noreferrer'>Terms</Link>
                        {' '}and the{' '}
                        <Link to='/privacy' target='_blank' rel='noopener noreferrer'>Privacy Policy</Link>.
                      </TermsText>
                    </TermsRow>
                  )}

                  <Submit type='submit' $loading={loading} disabled={loading}>
                    {loading && <Spinner aria-hidden='true' />}
                    {loading ? 'Please wait…' : isLogin ? 'Sign in' : 'Create account'}
                  </Submit>
                </form>
              )}

              <AuthFooter>
                {isForgot ? 'Remember your password? ' : isLogin ? 'Don’t have an account? ' : 'Already have an account? '}
                <Link to={isForgot ? '/login' : isLogin ? '/signup' : '/login'}>
                  {isForgot ? 'Sign in' : isLogin ? 'Sign up' : 'Sign in'}
                </Link>
              </AuthFooter>
              </Card>
            </Box>
          </Entrance>
        </Panel>
      </Inner>
    </Wrapper>
  );
};

export default Auth;
