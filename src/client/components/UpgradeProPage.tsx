import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Receipt,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { BillingStatusResponse, PaymentChannel } from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
import { ApiError, getBillingStatus, submitBillingSubmission } from '../lib/api.js';
import { CloudEmblem } from './CloudEmblem.js';
import { formatProExpiryDate } from './WorkspacePlanUsageSection.js';

export interface UpgradeProPageProps {
  auth: AuthState;
  onBackToStudio?: () => void;
}

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const ALLOWED_RECEIPT_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const CHANNEL_OPTIONS: { value: PaymentChannel; label: string }[] = [
  { value: 'maya', label: 'Maya' },
  { value: 'gcash', label: 'GCash via QR Ph' },
  { value: 'bank_qrph', label: 'PH Bank via QR Ph (BPI, UnionBank, Metrobank, etc.)' },
];

function getFreeFeatures(isOpenGuestMode: boolean) {
  return [
    { strong: isOpenGuestMode ? '20 boards' : '5 boards', rest: 'per workspace' },
    { strong: isOpenGuestMode ? '40 artboards' : '30 artboards', rest: 'per board' },
    { strong: '150 MiB', rest: 'asset storage' },
    {
      strong: null,
      rest: `3 MCP access tokens (${isOpenGuestMode ? '240' : '120'} writes/min)`,
    },
    { strong: null, rest: 'Shareable /s/:token review links' },
    { strong: null, rest: 'Static HTML & CSS audits' },
  ];
}

const PRO_FEATURES = [
  { strong: '100 boards', rest: 'per workspace' },
  { strong: '100 artboards', rest: 'per board' },
  { strong: '5 GiB', rest: 'asset storage' },
  { strong: null, rest: '20 MCP access tokens (240 writes/min)' },
  { strong: 'Cloud AI Vision', rest: '(Chromium QA & PDFs)' },
  { strong: 'Up to 5 Team workspaces', rest: '(25 members each)' },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
}

function initialStepFromUrl(): 'plans' | 'pay' {
  if (typeof window === 'undefined') {
    return 'plans';
  }
  const step = new URLSearchParams(window.location.search).get('step');
  return step === 'pay' ? 'pay' : 'plans';
}

function describeSubmissionError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'PENDING_SUBMISSION_EXISTS') {
      return 'You already have a payment under review. Please wait for verification before submitting another proof.';
    }
    if (err.code === 'DUPLICATE_REFERENCE') {
      return 'That reference number has already been submitted. Check your receipt and try again.';
    }
    if (err.status === 413) {
      return 'Receipt image is too large. Upload a PNG, JPEG, or WebP file under 5 MiB.';
    }
    if (err.status === 429) {
      const retryAfter = err.details?.retryAfterSec;
      if (typeof retryAfter === 'number' && retryAfter > 0) {
        return `Too many submissions. Please wait ${retryAfter} seconds before trying again.`;
      }
      return 'Too many submissions in the past hour. Please wait and try again later.';
    }
    return err.message;
  }
  return err instanceof Error ? err.message : 'Could not submit payment proof. Please try again.';
}

const FOCUS_RING =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]';

export function UpgradeProPage({ auth, onBackToStudio }: UpgradeProPageProps) {
  const [step, setStep] = useState<'plans' | 'pay'>(initialStepFromUrl);
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [senderName, setSenderName] = useState(auth.user?.name ?? '');
  const [paymentChannel, setPaymentChannel] = useState<PaymentChannel>('maya');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [note, setNote] = useState('');
  const [receiptFile, setReceiptFile] = useState<{
    name: string;
    size: number;
    dataUrl: string;
  } | null>(null);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const status = await getBillingStatus();
      setBilling(status);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load billing status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const setStepWithUrl = (next: 'plans' | 'pay') => {
    setStep(next);
    setSubmitError(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'pay') {
        url.searchParams.set('step', 'pay');
      } else {
        url.searchParams.delete('step');
      }
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  };

  const handleBackToStudio = () => {
    if (onBackToStudio) {
      onBackToStudio();
    } else {
      window.location.href = '/';
    }
  };

  const handleReceiptChange = async (event: ChangeEvent<HTMLInputElement>) => {
    setSubmitError(null);
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    if (!ALLOWED_RECEIPT_TYPES.has(file.type)) {
      setSubmitError('Receipt must be a PNG, JPEG, or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      setSubmitError('Receipt image must be 5 MiB or smaller.');
      event.target.value = '';
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setReceiptFile({ name: file.name, size: file.size, dataUrl });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not read receipt image.');
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitError(null);

    const trimmedSender = senderName.trim();
    const trimmedRef = referenceNumber.trim();
    const trimmedNote = note.trim();

    if (!trimmedSender) {
      setSubmitError('Please enter the sender name shown on your receipt.');
      return;
    }
    if (!trimmedRef) {
      setSubmitError('Please enter the payment reference number.');
      return;
    }
    if (!receiptFile) {
      setSubmitError('Please upload a PNG, JPEG, or WebP screenshot of your receipt.');
      return;
    }

    setSubmitting(true);
    try {
      await submitBillingSubmission({
        senderName: trimmedSender,
        paymentChannel,
        referenceNumber: trimmedRef,
        receiptDataUrl: receiptFile.dataUrl,
        note: trimmedNote.length > 0 ? trimmedNote : null,
      });
      setReferenceNumber('');
      setNote('');
      setReceiptFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      await Promise.all([loadBilling(), auth.refresh()]);
    } catch (err) {
      setSubmitError(describeSubmissionError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const latestSubmission = billing?.submissions?.[0] ?? null;
  const isPending = latestSubmission?.status === 'pending';
  const isRejected = latestSubmission?.status === 'rejected';
  const isActiveTimedPro = billing?.plan === 'pro' && billing.proExpiresAt !== null;
  const isIndefinitePro = billing?.plan === 'pro' && billing.proExpiresAt === null;
  const mayaQrUrl = billing?.mayaQrUrl || '/brand/maya-qr.png';
  const pricePhp = billing?.pricePhp ?? 499;
  const formattedTotal = `₱${pricePhp.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  return (
    <div
      data-testid="upgrade-pro-page"
      className="min-h-screen w-full flex flex-col"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <header
        className="h-14 px-6 sm:px-8 border-b flex items-center justify-between gap-4 shrink-0"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          {step === 'pay' ? (
            <button
              type="button"
              data-testid="upgrade-back-to-plans-btn"
              onClick={() => setStepWithUrl('plans')}
              className={`inline-flex items-center gap-1.5 text-[12.5px] font-medium px-2.5 py-1 rounded-lg border cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)] shrink-0 ${FOCUS_RING}`}
              style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to plans</span>
            </button>
          ) : (
            <a
              href="/"
              data-testid="upgrade-back-to-studio-btn"
              onClick={(e) => {
                e.preventDefault();
                handleBackToStudio();
              }}
              className={`inline-flex items-center gap-1.5 text-[12.5px] font-medium px-2.5 py-1 rounded-lg border transition-colors hover:bg-[var(--oc-surface-2)] shrink-0 ${FOCUS_RING}`}
              style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Back to Studio</span>
            </a>
          )}

          <div className="flex items-center gap-2 min-w-0">
            <CloudEmblem variant="tile" size={24} />
            <span className="text-[13.5px] font-semibold tracking-[-0.02em] truncate">
              {step === 'pay' ? 'AnyCanvas Pro Checkout' : 'AnyCanvas'}
            </span>
          </div>
        </div>

        {step === 'pay' ? (
          <div
            className="oc-font-mono text-[12px] tabular-nums shrink-0"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Total due: <strong style={{ color: 'var(--oc-text)' }}>{formattedTotal}</strong> (30
            days)
          </div>
        ) : (
          <div className="text-[12px] truncate" style={{ color: 'var(--oc-text-muted)' }}>
            Signed in as{' '}
            <span className="font-medium" style={{ color: 'var(--oc-text)' }}>
              {auth.user?.name ?? 'Account'}
            </span>
          </div>
        )}
      </header>

      <main className="max-w-[860px] w-full mx-auto px-5 sm:px-6 py-8 sm:py-10 flex-1 flex flex-col justify-center gap-6">
        {loadError && (
          <div
            role="alert"
            data-testid="upgrade-load-error"
            className="rounded-xl border px-4 py-3 flex items-start gap-2.5 text-[12.5px]"
            style={{
              background: 'var(--oc-danger-bg)',
              color: 'var(--oc-danger)',
              borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
            }}
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="flex-1">{loadError}</div>
            <button
              type="button"
              onClick={() => void loadBilling()}
              className={`text-[12px] font-semibold underline cursor-pointer ${FOCUS_RING}`}
            >
              Retry
            </button>
          </div>
        )}

        {isPending && latestSubmission && (
          <div
            data-testid="upgrade-pending-banner"
            className="rounded-xl border px-4 py-3 flex items-start gap-3 text-[12.5px]"
            style={{
              background: 'var(--oc-warning-bg)',
              borderColor: 'color-mix(in srgb, var(--oc-warning) 32%, transparent)',
            }}
          >
            <Clock
              className="w-4 h-4 mt-0.5 shrink-0"
              style={{ color: 'var(--oc-warning)' }}
              aria-hidden="true"
            />
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold" style={{ color: 'var(--oc-warning)' }}>
                Payment under review
              </div>
              <div style={{ color: 'var(--oc-text-muted)' }}>
                Reference{' '}
                <span
                  className="oc-font-mono font-medium tabular-nums"
                  style={{ color: 'var(--oc-text)' }}
                >
                  {latestSubmission.referenceNumber}
                </span>{' '}
                received on {formatProExpiryDate(latestSubmission.createdAt)}. We will unlock 30
                days of Pro once verified.
              </div>
            </div>
          </div>
        )}

        {isRejected && latestSubmission && (
          <div
            data-testid="upgrade-rejected-banner"
            className="rounded-xl border px-4 py-3 flex items-start gap-3 text-[12.5px]"
            style={{
              background: 'var(--oc-danger-bg)',
              borderColor: 'color-mix(in srgb, var(--oc-danger) 32%, transparent)',
            }}
          >
            <AlertTriangle
              className="w-4 h-4 mt-0.5 shrink-0"
              style={{ color: 'var(--oc-danger)' }}
              aria-hidden="true"
            />
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold" style={{ color: 'var(--oc-danger)' }}>
                Previous submission rejected — please resubmit
              </div>
              <div style={{ color: 'var(--oc-text-muted)' }}>
                {latestSubmission.rejectionReason ||
                  'Your previous receipt could not be verified. Please upload a clearer proof of payment.'}
              </div>
            </div>
          </div>
        )}

        {isActiveTimedPro && billing.proExpiresAt && (
          <div
            data-testid="upgrade-pro-active-banner"
            className="rounded-xl border px-4 py-3 flex items-start justify-between gap-3 text-[12.5px]"
            style={{
              background: 'var(--oc-success-bg)',
              borderColor: 'color-mix(in srgb, var(--oc-success) 32%, transparent)',
            }}
          >
            <div className="flex items-start gap-3 min-w-0">
              <CheckCircle2
                className="w-4 h-4 mt-0.5 shrink-0"
                style={{ color: 'var(--oc-success)' }}
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                <div className="font-semibold" style={{ color: 'var(--oc-success)' }}>
                  Pro active until {formatProExpiryDate(billing.proExpiresAt)}
                </div>
                <div style={{ color: 'var(--oc-text-muted)' }}>
                  Early renewal stacks +30 days onto your current Pro period.
                </div>
              </div>
            </div>
            {step === 'plans' && !isPending && (
              <button
                type="button"
                data-testid="upgrade-banner-renew-btn"
                onClick={() => setStepWithUrl('pay')}
                className={`h-8 px-3 rounded-lg text-[12px] font-semibold shrink-0 cursor-pointer transition-opacity hover:opacity-90 ${FOCUS_RING}`}
                style={{
                  background: 'var(--oc-surface)',
                  color: 'var(--oc-text)',
                  border: '1px solid var(--oc-border-strong)',
                }}
              >
                Renew Pro
              </button>
            )}
          </div>
        )}

        {isIndefinitePro && (
          <div
            data-testid="upgrade-pro-indefinite-banner"
            className="rounded-xl border px-4 py-3 flex items-start gap-3 text-[12.5px]"
            style={{
              background: 'var(--oc-success-bg)',
              borderColor: 'color-mix(in srgb, var(--oc-success) 32%, transparent)',
            }}
          >
            <CheckCircle2
              className="w-4 h-4 mt-0.5 shrink-0"
              style={{ color: 'var(--oc-success)' }}
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <div className="font-semibold" style={{ color: 'var(--oc-success)' }}>
                Pro plan active
              </div>
              <div style={{ color: 'var(--oc-text-muted)' }}>
                Your account already has active Pro access with no renewal needed.
              </div>
            </div>
          </div>
        )}

        {loading && !billing ? (
          <div
            data-testid="upgrade-loading"
            className="py-20 text-center text-[13px]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Loading plan details...
          </div>
        ) : step === 'plans' ? (
          <>
            <div className="text-center max-w-[540px] mx-auto space-y-2">
              <h1 className="text-[28px] sm:text-[32px] font-semibold tracking-[-0.03em] leading-tight">
                Upgrade your workspace
              </h1>
              <p className="text-[14px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
                Start free with{' '}
                {auth.guestMode === 'open'
                  ? '20 boards and 40 artboards'
                  : '5 boards and 30 artboards'}{' '}
                per board. Move to Pro when you need Cloud AI Vision, larger storage, and Team
                workspaces.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 w-full items-stretch">
              <section
                data-testid="pricing-card-free"
                className="rounded-2xl border p-7 flex flex-col justify-between gap-6"
                style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
              >
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[18px] font-semibold">Free</h2>
                    {billing?.plan !== 'pro' && (
                      <span
                        className="text-[11.5px] font-medium px-2.5 py-0.5 rounded-full border"
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text-muted)',
                        }}
                      >
                        Current plan
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline gap-1.5">
                    <span className="oc-font-mono text-[34px] font-bold tracking-tight tabular-nums">
                      ₱0
                    </span>
                    <span className="text-[13px]" style={{ color: 'var(--oc-text-subtle)' }}>
                      / forever
                    </span>
                  </div>

                  <p
                    className="text-[13px] leading-relaxed"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Everything you need for solo UI exploration with any MCP coding agent.
                  </p>

                  <ul
                    className="space-y-2.5 pt-4 border-t text-[13px]"
                    style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                  >
                    {getFreeFeatures(auth.guestMode === 'open').map((item) => (
                      <li key={item.rest} className="flex items-center gap-2.5">
                        <Check
                          className="w-4 h-4 shrink-0"
                          style={{ color: 'var(--oc-text-subtle)' }}
                          aria-hidden="true"
                        />
                        <span>
                          {item.strong ? (
                            <>
                              <strong style={{ color: 'var(--oc-text)' }}>{item.strong}</strong>{' '}
                              {item.rest}
                            </>
                          ) : (
                            item.rest
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div
                  className="w-full h-10 rounded-xl border text-[13px] font-medium flex items-center justify-center"
                  style={{
                    background: 'var(--oc-bg)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text-subtle)',
                  }}
                >
                  {billing?.plan === 'pro' ? 'Included' : 'Your current plan'}
                </div>
              </section>

              <section
                data-testid="pricing-card-pro"
                className="rounded-2xl border p-7 flex flex-col justify-between gap-6"
                style={{
                  background: 'var(--oc-surface)',
                  borderColor: 'color-mix(in srgb, var(--oc-sky-bright) 48%, transparent)',
                  boxShadow: 'var(--oc-shadow-lg)',
                }}
              >
                <div className="space-y-5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[18px] font-semibold">Pro</h2>
                    <span
                      className="text-[11.5px] font-medium px-2.5 py-0.5 rounded-full border"
                      style={{
                        background: 'var(--oc-soft)',
                        borderColor: 'color-mix(in srgb, var(--oc-sky-bright) 34%, transparent)',
                        color: 'var(--oc-accent)',
                      }}
                    >
                      {billing?.plan === 'pro' ? 'Current plan' : 'Recommended'}
                    </span>
                  </div>

                  <div className="flex items-baseline gap-1.5">
                    <span className="oc-font-mono text-[34px] font-bold tracking-tight tabular-nums">
                      ₱{pricePhp}
                    </span>
                    <span className="text-[13px]" style={{ color: 'var(--oc-text-subtle)' }}>
                      / 30 days
                    </span>
                  </div>

                  <p
                    className="text-[13px] leading-relaxed"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    For builders and teams shipping multi-screen products with visual QA.
                  </p>

                  <ul
                    className="space-y-2.5 pt-4 border-t text-[13px]"
                    style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                  >
                    {PRO_FEATURES.map((item) => (
                      <li key={item.rest} className="flex items-center gap-2.5">
                        <Check
                          className="w-4 h-4 shrink-0"
                          style={{ color: 'var(--oc-accent)' }}
                          aria-hidden="true"
                        />
                        <span>
                          {item.strong ? (
                            <>
                              <strong style={{ color: 'var(--oc-text)' }}>{item.strong}</strong>{' '}
                              {item.rest}
                            </>
                          ) : (
                            item.rest
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {isPending ? (
                  <button
                    type="button"
                    disabled
                    data-testid="continue-to-pay-btn"
                    className="w-full h-10 rounded-xl border text-[13px] font-semibold inline-flex items-center justify-center gap-2 opacity-70 cursor-not-allowed"
                    style={{
                      background: 'var(--oc-surface-2)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text-muted)',
                    }}
                  >
                    <Clock className="w-4 h-4" aria-hidden="true" />
                    <span>Payment under review</span>
                  </button>
                ) : isIndefinitePro ? (
                  <div
                    className="w-full h-10 rounded-xl border text-[13px] font-semibold flex items-center justify-center"
                    style={{
                      background: 'var(--oc-surface-2)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text-muted)',
                    }}
                  >
                    Active Pro
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="continue-to-pay-btn"
                    onClick={() => setStepWithUrl('pay')}
                    className={`oc-sky-cta w-full h-10 rounded-xl text-[13px] font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer ${FOCUS_RING}`}
                  >
                    <span>{isActiveTimedPro ? 'Renew Pro' : 'Continue to payment'}</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </section>
            </div>

            <p className="text-[12px] text-center" style={{ color: 'var(--oc-text-subtle)' }}>
              Pay via Maya QR Ph (works with Maya, GCash, BPI, UnionBank, Metrobank &amp; all
              Philippine QR Ph banks and e-wallets). No auto-renewal — existing boards stay safe if
              Pro expires.
            </p>
          </>
        ) : (
          <div className="max-w-[740px] w-full mx-auto space-y-5">
            <div>
              <h1 className="text-[24px] font-semibold tracking-[-0.02em]">
                {isActiveTimedPro ? 'Renew your Pro plan' : 'Complete your Pro upgrade'}
              </h1>
              <p className="text-[13px] mt-1" style={{ color: 'var(--oc-text-muted)' }}>
                Scan the Maya QR Ph code below, then upload your receipt screenshot for manual
                verification.
              </p>
            </div>

            <section
              className="rounded-2xl border overflow-hidden"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border-strong)',
                boxShadow: 'var(--oc-shadow-lg)',
              }}
            >
              <div
                className="p-6 flex flex-col sm:flex-row items-center sm:items-start gap-6 border-b"
                style={{ borderColor: 'var(--oc-border)' }}
              >
                <div
                  className="w-[164px] shrink-0 rounded-xl p-2.5 flex flex-col items-center justify-center border"
                  style={{ background: '#ffffff', borderColor: 'var(--oc-border)' }}
                >
                  <img
                    src={mayaQrUrl}
                    alt="Maya QR Ph payment code"
                    data-testid="maya-qr-image"
                    className="w-[136px] h-[136px] object-contain"
                  />
                  <span
                    className="text-[10.5px] font-semibold mt-1"
                    style={{ color: 'var(--oc-brand)' }}
                  >
                    Maya QR Ph
                  </span>
                </div>

                <div className="space-y-2.5 flex-1 text-center sm:text-left">
                  <div className="flex flex-wrap items-center justify-center sm:justify-between gap-2">
                    <h2 className="text-[15px] font-semibold">1. Scan and send {formattedTotal}</h2>
                    <span
                      className="text-[11px] font-medium px-2.5 py-0.5 rounded-full border"
                      style={{
                        background: 'var(--oc-bg)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text-muted)',
                      }}
                    >
                      PH Banks &amp; E-Wallets
                    </span>
                  </div>
                  <p
                    className="text-[12.5px] leading-relaxed"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Scan with{' '}
                    <strong style={{ color: 'var(--oc-text)' }}>
                      Maya, GCash, BPI, UnionBank, Metrobank
                    </strong>
                    , or any Philippine QR Ph app and send exactly{' '}
                    <strong
                      className="oc-font-mono tabular-nums"
                      style={{ color: 'var(--oc-text)' }}
                    >
                      {formattedTotal}
                    </strong>
                    .
                  </p>
                  <p className="text-[12px]" style={{ color: 'var(--oc-text-subtle)' }}>
                    QR Ph supports local Philippine banks and e-wallets via InstaPay. Direct
                    international card scans are not supported. Save a screenshot showing your
                    reference number, then upload it below.
                  </p>
                </div>
              </div>

              {isPending ? (
                <div
                  data-testid="upgrade-form-pending-lock"
                  className="p-6 flex flex-col items-center text-center gap-2"
                >
                  <Clock
                    className="w-6 h-6"
                    style={{ color: 'var(--oc-warning)' }}
                    aria-hidden="true"
                  />
                  <div className="text-[14px] font-semibold">Submission pending review</div>
                  <p
                    className="text-[12.5px] max-w-[440px]"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    You already have a payment proof waiting for review. Once approved or rejected,
                    you can submit another renewal here.
                  </p>
                </div>
              ) : isIndefinitePro ? (
                <div
                  className="p-6 text-center text-[13px]"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  Your account already has active Pro access. No payment proof is required.
                </div>
              ) : (
                <form
                  onSubmit={(e) => void handleSubmit(e)}
                  data-testid="payment-proof-form"
                  className="p-6 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[15px] font-semibold">2. Upload payment proof</h2>
                    <span className="text-[11.5px]" style={{ color: 'var(--oc-text-subtle)' }}>
                      Stored privately (never public)
                    </span>
                  </div>

                  {submitError && (
                    <div
                      role="alert"
                      data-testid="payment-submit-error"
                      className="rounded-xl border px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
                      style={{
                        background: 'var(--oc-danger-bg)',
                        color: 'var(--oc-danger)',
                        borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
                      }}
                    >
                      <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label
                        htmlFor="upgrade-sender-name"
                        className="block text-[11.5px] font-medium mb-1.5"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Sender name *
                      </label>
                      <input
                        id="upgrade-sender-name"
                        data-testid="payment-sender-name-input"
                        type="text"
                        required
                        maxLength={120}
                        value={senderName}
                        onChange={(e) => setSenderName(e.target.value)}
                        placeholder="Juan Dela Cruz"
                        className={`w-full h-9 px-3 rounded-xl border text-[12.5px] ${FOCUS_RING}`}
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border-strong)',
                          color: 'var(--oc-text)',
                        }}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="upgrade-payment-channel"
                        className="block text-[11.5px] font-medium mb-1.5"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Payment channel *
                      </label>
                      <select
                        id="upgrade-payment-channel"
                        data-testid="payment-channel-select"
                        value={paymentChannel}
                        onChange={(e) => setPaymentChannel(e.target.value as PaymentChannel)}
                        className={`w-full h-9 px-2.5 rounded-xl border text-[12.5px] cursor-pointer ${FOCUS_RING}`}
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border-strong)',
                          color: 'var(--oc-text)',
                        }}
                      >
                        {CHANNEL_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="upgrade-reference-number"
                        className="block text-[11.5px] font-medium mb-1.5"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Reference number *
                      </label>
                      <input
                        id="upgrade-reference-number"
                        data-testid="payment-reference-input"
                        type="text"
                        required
                        maxLength={80}
                        value={referenceNumber}
                        onChange={(e) => setReferenceNumber(e.target.value)}
                        placeholder="INSTAPAY-884129"
                        className={`w-full h-9 px-3 rounded-xl border oc-font-mono text-[12px] tabular-nums ${FOCUS_RING}`}
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border-strong)',
                          color: 'var(--oc-text)',
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-start">
                    <div className="sm:col-span-7">
                      <label
                        htmlFor="upgrade-receipt-file"
                        className="block text-[11.5px] font-medium mb-1.5"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Receipt screenshot * (PNG, JPG, WebP up to 5 MiB)
                      </label>
                      <input
                        ref={fileInputRef}
                        id="upgrade-receipt-file"
                        data-testid="payment-receipt-input"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleReceiptChange(e)}
                        className="sr-only"
                      />

                      {receiptFile ? (
                        <div
                          className="rounded-xl border p-2.5 flex items-center justify-between gap-2.5"
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor:
                              'color-mix(in srgb, var(--oc-sky-bright) 38%, transparent)',
                          }}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <img
                              src={receiptFile.dataUrl}
                              alt="Uploaded receipt preview"
                              data-testid="payment-receipt-preview"
                              className="w-10 h-10 rounded-lg object-cover border shrink-0"
                              style={{ borderColor: 'var(--oc-border)' }}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <Receipt
                                  className="w-3.5 h-3.5 shrink-0"
                                  style={{ color: 'var(--oc-accent)' }}
                                  aria-hidden="true"
                                />
                                <span className="text-[12px] font-medium truncate">
                                  {receiptFile.name}
                                </span>
                              </div>
                              <div
                                className="oc-font-mono text-[10.5px] tabular-nums"
                                style={{ color: 'var(--oc-text-subtle)' }}
                              >
                                {formatFileSize(receiptFile.size)}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className={`h-7 px-2.5 rounded-lg border text-[11px] font-medium shrink-0 cursor-pointer hover:bg-[var(--oc-surface-2)] ${FOCUS_RING}`}
                            style={{
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text-muted)',
                            }}
                          >
                            Replace
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid="payment-receipt-pick-btn"
                          onClick={() => fileInputRef.current?.click()}
                          className={`w-full h-14 px-3 rounded-xl border border-dashed flex items-center justify-center gap-2 text-[12.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)] ${FOCUS_RING}`}
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor: 'var(--oc-border-strong)',
                            color: 'var(--oc-text-muted)',
                          }}
                        >
                          <Upload className="w-4 h-4" aria-hidden="true" />
                          <span>Choose receipt screenshot</span>
                        </button>
                      )}
                    </div>

                    <div className="sm:col-span-5">
                      <label
                        htmlFor="upgrade-note"
                        className="block text-[11.5px] font-medium mb-1.5"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Note (optional)
                      </label>
                      <input
                        id="upgrade-note"
                        data-testid="payment-note-input"
                        type="text"
                        maxLength={500}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Paid from BPI via QR Ph"
                        className={`w-full h-14 px-3 rounded-xl border text-[12.5px] ${FOCUS_RING}`}
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      />
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <span className="text-[11.5px]" style={{ color: 'var(--oc-text-subtle)' }}>
                      Pro unlocks for 30 days once verified.
                    </span>
                    <button
                      type="submit"
                      disabled={submitting}
                      data-testid="payment-submit-btn"
                      className={`oc-sky-cta h-10 px-5 rounded-xl text-[13px] font-semibold text-white inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS_RING}`}
                    >
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>{submitting ? 'Submitting...' : 'Submit for verification'}</span>
                    </button>
                  </div>
                </form>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
