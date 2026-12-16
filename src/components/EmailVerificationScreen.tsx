import React, { useState } from 'react';
import { MailCheck } from 'lucide-react';
import { BRAND } from '../brand';
import { AuthUser, verifyEmail } from '../utils/api';
import { Button } from './ui/button';
import { Language, translations } from './translations';

interface EmailVerificationScreenProps {
  token: string;
  onVerified: (user: AuthUser) => void;
  onCancel: () => void;
  language?: Language;
}

export function EmailVerificationScreen({
  token,
  onVerified,
  onCancel,
  language = 'english',
}: EmailVerificationScreenProps) {
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const t = translations[language];

  const handleVerify = async () => {
    setError('');
    setIsSubmitting(true);
    try {
      onVerified(await verifyEmail(token));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t.requestNewLink);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <section className="w-full max-w-md rounded-3xl border bg-white p-6 text-center shadow-sm sm:p-8">
        <img src={BRAND.logo} alt="" className="mx-auto mb-5 h-12 w-12 rounded-2xl" />
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MailCheck className="h-6 w-6" />
        </div>
        <h1 className="text-2xl font-bold text-foreground">{t.verifyEmail}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t.verifyEmailDescription}
        </p>

        {error && <p className="mt-4 text-sm text-destructive" role="alert">{error}</p>}

        <div className="mt-6 space-y-3">
          <Button className="w-full" disabled={isSubmitting} onClick={handleVerify}>
            {isSubmitting ? t.verifying : t.confirmEmail}
          </Button>
          <Button variant="link" className="w-full" disabled={isSubmitting} onClick={onCancel}>
            {t.returnToJanSetu}
          </Button>
        </div>
      </section>
    </main>
  );
}
