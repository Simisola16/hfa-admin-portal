import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import { RECAPTCHA_ENABLED, RECAPTCHA_SITE_KEY } from '../lib/recaptcha';

let scriptLoadPromise = null;

function loadTurnstileScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Window unavailable'));
  if (window.turnstile && typeof window.turnstile.render === 'function') {
    return Promise.resolve(window.turnstile);
  }
  if (scriptLoadPromise) return scriptLoadPromise;

  scriptLoadPromise = new Promise((resolve, reject) => {
    const callbackName = '__hfaTurnstileOnLoad';
    window[callbackName] = () => {
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        resolve(window.turnstile);
      } else {
        reject(new Error('Turnstile failed to initialize'));
      }
    };

    const existing = document.querySelector('script[data-hfa-turnstile="true"]');
    if (existing) {
      existing.addEventListener('error', () => {
        scriptLoadPromise = null;
        reject(new Error('Failed to load Cloudflare Turnstile script'));
      });
      return;
    }

    const script = document.createElement('script');
    script.src = `https://challenges.cloudflare.com/turnstile/v0/api.js?onload=${callbackName}&render=explicit`;
    script.async = true;
    script.defer = true;
    script.setAttribute('data-hfa-turnstile', 'true');
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(new Error('Failed to load Cloudflare Turnstile script'));
    };
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

const ReCaptcha = forwardRef(function ReCaptcha({ onChange }, ref) {
  const containerRef = useRef(null);
  const widgetIdRef = useRef(null);
  const onChangeRef = useRef(onChange);
  const [loadError, setLoadError] = useState(false);

  onChangeRef.current = onChange;

  useImperativeHandle(ref, () => ({
    reset: () => {
      onChangeRef.current?.('');
      if (widgetIdRef.current !== null && window.turnstile?.reset) {
        try {
          window.turnstile.reset(widgetIdRef.current);
        } catch {
          // Ignore reset errors if widget was unmounted
        }
      }
    },
  }));

  useEffect(() => {
    if (!RECAPTCHA_ENABLED) return;
    let cancelled = false;

    loadTurnstileScript()
      .then((turnstile) => {
        if (cancelled || !containerRef.current) return;
        containerRef.current.innerHTML = '';
        widgetIdRef.current = turnstile.render(containerRef.current, {
          sitekey: RECAPTCHA_SITE_KEY,
          theme: 'light',
          callback: (token) => onChangeRef.current?.(token || ''),
          'expired-callback': () => onChangeRef.current?.(''),
          'error-callback': () => onChangeRef.current?.(''),
        });
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current !== null && window.turnstile?.remove) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
      }
      widgetIdRef.current = null;
    };
  }, []);

  if (!RECAPTCHA_ENABLED) return null;

  return (
    <div style={{ margin: '16px 0 20px' }}>
      <div ref={containerRef} />
      {loadError && (
        <p style={{ fontSize: 12, color: '#dc2626', marginTop: 6 }}>
          Unable to load Cloudflare verification. Please disable ad blockers or refresh the page.
        </p>
      )}
    </div>
  );
});

export default ReCaptcha;
