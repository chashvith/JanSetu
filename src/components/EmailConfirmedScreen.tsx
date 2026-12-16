import { CheckCircle2 } from 'lucide-react';
import { BRAND } from '../brand';
import { Language, translations } from './translations';

interface EmailConfirmedScreenProps {
  language?: Language;
}

export function EmailConfirmedScreen({ language = 'english' }: EmailConfirmedScreenProps) {
  const t = translations[language];
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <section className="w-full max-w-md rounded-3xl border bg-white p-6 text-center shadow-sm sm:p-8">
        <img src={BRAND.logo} alt="" className="mx-auto mb-5 h-12 w-12 rounded-2xl" />
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <CheckCircle2 className="h-6 w-6" />
        </div>
        <h1 className="text-2xl font-bold text-foreground">{t.emailVerified}</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {t.emailVerifiedDescription}
        </p>
      </section>
    </main>
  );
}
