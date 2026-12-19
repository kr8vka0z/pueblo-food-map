'use client';

/** First-visit welcome overlay with EN/ES "Find food near me" CTAs and optional guided tour button. */

import { useCallback, useEffect, useState } from 'react';
import Wordmark from './Wordmark';
import { useGeolocation, type LocationFailure } from '@/lib/useGeolocation';
import { useLocale, writeLocaleCookie } from '@/lib/LocaleContext';
import { markSplashSeen, type SplashViewport } from '@/lib/splashGate';
import { track, EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';

interface SplashScreenProps {
  /** Called on geolocation resolve (`located`) or denial/failure (`pueblo-center` + `failure`). */
  onPrimary: (mode: SplashViewport, failure?: LocationFailure) => void;
  /** Marks root with `data-splash-pending` while HomePageClient resolves localStorage gate. */
  pending?: boolean;
  onTour?: () => void;
}

export default function SplashScreen({ onPrimary, pending, onTour }: SplashScreenProps) {
  const geo = useGeolocation();
  const { locale, setLocale, tree } = useLocale();

  const [geoRequested, setGeoRequested] = useState(false);

  useEffect(() => {
    if (!geoRequested) return;
    if (geo.state.permission === 'prompt') return;
    // Wait for coordinates when permission was already granted on a prior visit.
    if (geo.state.permission === 'granted' && geo.state.position === null) return;

    const mode: SplashViewport =
      geo.state.permission === 'granted' && geo.state.position !== null
        ? 'located'
        : 'pueblo-center';

    onPrimary(
      mode,
      geo.state.permission === 'denied' || geo.state.permission === 'failed'
        ? geo.state
        : undefined,
    );
  }, [geoRequested, geo.state, onPrimary]);

  const handlePrimaryClick = useCallback(() => {
    if (geo.state.permission === 'granted' && geo.state.position !== null) {
      onPrimary('located');
      return;
    }
    // Only `denied` short-circuits; `failed` (timeout/unavailable) retries on tap.
    if (geo.state.permission === 'denied') {
      onPrimary('pueblo-center', geo.state);
      return;
    }
    setGeoRequested(true);
    geo.request();
  }, [geo, onPrimary]);

  // Picking English on `/es` must full-navigate to `/?near=1` to switch root layouts (and persist
  // splash-seen first so later visits don't re-show the EN splash). Picking Spanish on `/` stays
  // in-place via `setLocale` (no auto-navigation off `/`).
  const handleCtaClick = useCallback(
    (lang: 'en' | 'es') => {
      void track(EVENTS.NEAR_ME_CLICKED, { source: 'splash' });
      if (tree === 'es' && lang === 'en') {
        markSplashSeen();
        writeLocaleCookie('en');
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- crosses root layouts (/es -> (site)); router.push cannot switch root layouts.
        window.location.assign('/?near=1');
        return;
      }
      setLocale(lang);
      handlePrimaryClick();
    },
    [tree, setLocale, handlePrimaryClick],
  );

  return (
    <div
      className="fixed inset-0 z-[9000] overflow-y-auto"
      style={{
        backgroundColor: 'rgba(182, 172, 139, var(--splash-scrim-opacity, 0.25))',
        backdropFilter: 'blur(var(--splash-scrim-blur, 4px))',
        WebkitBackdropFilter: 'blur(var(--splash-scrim-blur, 4px))',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t("splash.dialogLabel", locale)}
      aria-describedby="splash-purpose"
      data-splash-pending={pending ? '' : undefined}
    >
      <div className="flex min-h-full items-center justify-center">
        <div
          className={[
            'relative z-10 flex flex-col w-full max-w-[820px] text-center',
            // px-4 (16px) on phones keeps "Pueblo Food Map" single-line at 360-390px.
            'px-4 py-10 pt-16',
            'gap-7 md:gap-8',
            'md:px-12 md:py-16 md:pt-16',
          ].join(' ')}
        >
          <div>
            <Wordmark
              className="text-[var(--color-brand-navy)] block splash-text-outline"
            />
          </div>

          <div className="flex flex-col gap-3">
            <p
              id="splash-purpose"
              className="text-2xl md:text-3xl font-semibold leading-normal text-balance text-[var(--color-brand-navy)] max-w-md mx-auto splash-text-outline"
              data-testid="splash-purpose"
            >
              {t('splash.purpose', locale)}
            </p>
          </div>

          <div className="flex flex-col gap-3 mt-1">
            <button
              type="button"
              lang="en"
              data-attr="splash-near-me-en"
              onClick={() => handleCtaClick('en')}
              className={[
                'w-full rounded-[var(--radius-md)] px-6 py-4 md:py-5',
                'text-lg md:text-xl font-semibold leading-none',
                'bg-[var(--color-brand-orange)] text-[var(--color-brand-navy)]',
                'active:brightness-95',
                'transition-[filter] duration-150',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
                'focus-visible:outline-[var(--color-brand-navy)]',
              ].join(' ')}
            >
              {t('splash.cta.primary', 'en')}
            </button>

            {/* text-balance + px-4 below sm prevents orphan trailing "mí" wrap at 360-375px. */}
            <button
              type="button"
              lang="es"
              data-attr="splash-near-me-es"
              onClick={() => handleCtaClick('es')}
              className={[
                'w-full rounded-[var(--radius-md)] px-4 sm:px-6 py-4 md:py-5',
                'text-lg md:text-xl font-semibold leading-none text-balance',
                'bg-[var(--color-brand-orange)] text-[var(--color-brand-navy)]',
                'active:brightness-95',
                'transition-[filter] duration-150',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
                'focus-visible:outline-[var(--color-brand-navy)]',
              ].join(' ')}
            >
              {t('splash.cta.primary', 'es')}
            </button>

            {onTour && (
              <button
                type="button"
                data-attr="splash-tour"
                onClick={onTour}
                className={[
                  'w-full min-h-12 rounded-[var(--radius-md)] px-4 py-3',
                  'text-lg font-semibold leading-tight',
                  'bg-[var(--color-bone-50)] text-[var(--color-sage-700)]',
                  'border-2 border-[var(--color-sage-600)]',
                  'hover:bg-[var(--color-sage-100)] active:brightness-95',
                  'transition-colors duration-150',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
                  'focus-visible:outline-[var(--color-sage-500)]',
                ].join(' ')}
              >
                {t('splash.tour', locale)}
              </button>
            )}
          </div>

          <p className="text-base md:text-lg leading-relaxed text-[var(--color-ink-500)] splash-text-outline-sm">
            {t('splash.microcopy', locale)}
          </p>
        </div>
      </div>
    </div>
  );
}
