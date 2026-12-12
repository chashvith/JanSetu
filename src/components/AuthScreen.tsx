import React, { useState } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { BRAND } from '../brand';
import {
  AuthUser,
  loginUser,
  registerUser,
  resendVerificationEmail,
} from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [canResendVerification, setCanResendVerification] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);

    try {
      if (mode === 'register') {
        const registration = await registerUser({ displayName, email, password });
        if (registration.kind === 'authenticated') {
          onAuthenticated(registration.user);
        } else {
          setEmail(registration.notice.email);
          setPassword('');
          setMode('login');
          setCanResendVerification(true);
          setNotice(registration.notice.message);
        }
      } else {
        onAuthenticated(await loginUser({ email, password }));
      }
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'Please try again.';
      setError(message);
      const lowerMessage = message.toLowerCase();
      setCanResendVerification(
        mode === 'login' &&
          (lowerMessage.includes('verify') || lowerMessage.includes('confirm')),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setError('');
    setNotice('');
    setIsSubmitting(true);
    try {
      const result = await resendVerificationEmail(email);
      setNotice(result.message);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isRegistering = mode === 'register';

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <section className="w-full max-w-md rounded-3xl border bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-7 flex items-center gap-3">
          <img src={BRAND.logo} alt="" className="h-12 w-12 rounded-2xl" />
          <div>
            <h1 className="text-xl font-extrabold text-primary">{BRAND.name}</h1>
            <p className="text-sm text-muted-foreground">Your city. Your voice.</p>
          </div>
        </div>

        <div className="mb-6">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h2 className="text-2xl font-bold text-foreground">
            {isRegistering ? 'Create your account' : 'Welcome back'}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Sign in to attach your votes and comments to your account.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {isRegistering && (
            <label className="block space-y-1.5 text-sm font-medium">
              Name
              <Input
                autoComplete="name"
                maxLength={80}
                required
                value={displayName}
                onChange={event => setDisplayName(event.target.value)}
              />
            </label>
          )}
          <label className="block space-y-1.5 text-sm font-medium">
            Email
            <Input
              type="email"
              autoComplete="email"
              maxLength={254}
              required
              value={email}
              onChange={event => setEmail(event.target.value)}
            />
          </label>
          <label className="block space-y-1.5 text-sm font-medium">
            Password
            <Input
              type="password"
              autoComplete={isRegistering ? 'new-password' : 'current-password'}
              minLength={8}
              maxLength={128}
              required
              value={password}
              onChange={event => setPassword(event.target.value)}
            />
            {isRegistering && (
              <span className="block text-xs font-normal text-muted-foreground">
                Use at least 8 characters.
              </span>
            )}
          </label>

          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          {notice && <p className="text-sm text-emerald-700" role="status">{notice}</p>}

          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Please wait...' : isRegistering ? 'Create account' : 'Sign in'}
            {!isSubmitting && <ArrowRight className="h-4 w-4" />}
          </Button>
          {canResendVerification && (
            <Button
              type="button"
              variant="link"
              className="w-full"
              disabled={isSubmitting || !email.trim()}
              onClick={handleResendVerification}
            >
              Resend verification email
            </Button>
          )}
        </form>

        <p className="mt-5 text-center text-sm text-muted-foreground">
          {isRegistering ? 'Already have an account?' : 'New to JanSetu?'}{' '}
          <button
            type="button"
            className="font-semibold text-primary underline-offset-4 hover:underline"
            onClick={() => {
              setError('');
              setNotice('');
              setMode(isRegistering ? 'login' : 'register');
            }}
          >
            {isRegistering ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      </section>
    </main>
  );
}
