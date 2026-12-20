import { ArrowLeft } from 'lucide-react';
import { CloudEmblem } from './CloudEmblem.js';

export interface NotFoundPageProps {
  onBack?: () => void;
}

const FOCUS_RING =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--oc-brand)]';

export function NotFoundPage({ onBack }: NotFoundPageProps) {
  const handleBack = () => {
    if (onBack) {
      onBack();
    } else {
      window.location.href = '/';
    }
  };

  return (
    <main
      data-testid="not-found-page"
      className="min-h-screen w-full flex flex-col items-center justify-center p-6"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <div
        className="max-w-[420px] w-full rounded-2xl border p-8 text-center space-y-5"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border-strong)',
          boxShadow: 'var(--oc-shadow-lg)',
        }}
      >
        <div className="flex justify-center">
          <CloudEmblem variant="tile" size={40} />
        </div>

        <div className="space-y-2">
          <div
            className="oc-font-mono text-[12px] font-semibold uppercase tracking-[0.08em] tabular-nums"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            404
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Page not found</h1>
          <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
            The page you are looking for does not exist or has been moved.
          </p>
        </div>

        <div className="pt-1">
          <button
            type="button"
            data-testid="not-found-home-btn"
            onClick={handleBack}
            className={`h-9 px-4 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90 ${FOCUS_RING}`}
            style={{
              background: 'var(--oc-brand)',
              color: '#ffffff',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to AnyCanvas</span>
          </button>
        </div>
      </div>
    </main>
  );
}
