import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { MapPin, Loader2, Navigation, ChevronRight, Check } from 'lucide-react';
import { translations, languageOptions, Language } from './translations';
import { BENGALURU_AREAS, Area, isInBengaluru, nearestArea } from '../utils/geo';
import { BRAND } from '../brand';

interface OnboardingScreenProps {
  onComplete: (area: string, coordinates: { lat: number; lng: number }, language: Language) => void;
  currentLanguage: Language;
  onLanguageChange: (language: Language) => void;
}

type Phase = 'request' | 'detecting' | 'detected' | 'manual';

export function OnboardingScreen({ onComplete, currentLanguage, onLanguageChange }: OnboardingScreenProps) {
  const [step, setStep] = useState<'language' | 'location'>('language');
  const [phase, setPhase] = useState<Phase>('request');
  const [detected, setDetected] = useState<{ area: Area; coords: { lat: number; lng: number } } | null>(null);
  const [notice, setNotice] = useState<string>('');
  const t = translations[currentLanguage];

  const detect = () => {
    if (!('geolocation' in navigator)) {
      setNotice("Your browser can't share location — pick your area below.");
      setPhase('manual');
      return;
    }
    setPhase('detecting');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (isInBengaluru(coords)) {
          setDetected({ area: nearestArea(coords), coords });
          setPhase('detected');
        } else {
          setNotice(`You seem to be outside ${BRAND.city}. Pick an area to explore the app.`);
          setPhase('manual');
        }
      },
      () => {
        setNotice("Couldn't get your location. Pick your area instead.");
        setPhase('manual');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const Header = ({ sub }: { sub: string }) => (
    <div className="text-center">
      <img src={BRAND.logo} alt={BRAND.name} className="mx-auto h-20 w-20 rounded-[22px] shadow-xl shadow-primary/30" />
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-foreground">{BRAND.name}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{sub}</p>
    </div>
  );

  const shell = 'min-h-screen bg-gradient-to-b from-[#f0ecff] via-background to-background flex flex-col px-6 pt-16 pb-8';

  if (step === 'language') {
    return (
      <div className={shell}>
        <Header sub={BRAND.subtitle} />
        <p className="mt-10 mb-3 text-sm font-semibold text-foreground">{translations.english.selectLanguage}</p>
        <div className="space-y-2.5">
          {languageOptions.map((o) => {
            const on = currentLanguage === o.value;
            return (
              <button
                key={o.value}
                onClick={() => onLanguageChange(o.value)}
                className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3.5 text-left font-semibold transition-all ${
                  on ? 'border-primary bg-primary/5 text-primary shadow-sm' : 'border-border bg-white text-foreground hover:border-primary/40'
                }`}
              >
                {o.label}
                {on && <Check className="h-5 w-5" />}
              </button>
            );
          })}
        </div>
        <button
          onClick={() => setStep('location')}
          className="mt-auto flex w-full items-center justify-center gap-2 rounded-2xl brand-gradient py-4 font-bold text-white shadow-lg shadow-primary/30 active:scale-[0.98] transition-transform"
        >
          {t.continue} <ChevronRight className="h-5 w-5" />
        </button>
      </div>
    );
  }

  return (
    <div className={shell}>
      <Header sub={`${BRAND.city} · ${BRAND.tagline}`} />

      <AnimatePresence mode="wait">
        <motion.div key={phase} className="mt-10 flex-1" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
          {phase === 'request' && (
            <div className="space-y-5 text-center">
              <div className="mx-auto grid h-24 w-24 place-items-center rounded-full bg-primary/10">
                <MapPin className="h-11 w-11 text-primary" />
              </div>
              <div>
                <h2 className="text-xl font-bold">{t.requestLocation}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{t.allowLocation}</p>
              </div>
              <button onClick={detect} className="flex w-full items-center justify-center gap-2 rounded-2xl brand-gradient py-4 font-bold text-white shadow-lg shadow-primary/30 active:scale-[0.98] transition-transform">
                <Navigation className="h-5 w-5" /> {t.requestLocation}
              </button>
              <button onClick={() => setPhase('manual')} className="text-sm font-semibold text-primary">
                {t.manualSelection}
              </button>
            </div>
          )}

          {phase === 'detecting' && (
            <div className="pt-10 text-center">
              <Loader2 className="mx-auto h-10 w-10 animate-spin text-primary" />
              <p className="mt-4 text-muted-foreground">{t.detectingLocation}</p>
            </div>
          )}

          {phase === 'detected' && detected && (
            <div className="space-y-5 text-center">
              <div className="rounded-3xl border border-primary/20 bg-white p-6 shadow-sm">
                <p className="text-sm text-muted-foreground">{t.locationDetected}</p>
                <p className="mt-1 text-2xl font-extrabold text-primary">{detected.area.name}</p>
                <p className="text-xs text-muted-foreground">{detected.area.zone} {BRAND.city}</p>
              </div>
              <button onClick={() => onComplete(detected.area.name, detected.coords, currentLanguage)} className="flex w-full items-center justify-center gap-2 rounded-2xl brand-gradient py-4 font-bold text-white shadow-lg shadow-primary/30">
                <MapPin className="h-5 w-5" /> {t.useThisLocation}
              </button>
              <button onClick={() => setPhase('manual')} className="text-sm font-semibold text-primary">{t.manualSelection}</button>
            </div>
          )}

          {phase === 'manual' && (
            <div>
              {notice && <p className="mb-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{notice}</p>}
              <h2 className="mb-3 text-lg font-bold">{t.selectDistrict}</h2>
              <div className="grid grid-cols-2 gap-2.5">
                {BENGALURU_AREAS.map((a) => (
                  <button
                    key={a.name}
                    onClick={() => onComplete(a.name, a.coordinates, currentLanguage)}
                    className="rounded-2xl border border-border bg-white px-3 py-3 text-left transition-all hover:border-primary hover:shadow-sm active:scale-[0.97]"
                  >
                    <span className="block text-sm font-bold text-foreground">{a.name}</span>
                    <span className="text-[11px] text-muted-foreground">{a.zone}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
