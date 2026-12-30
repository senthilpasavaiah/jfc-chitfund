import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import client from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  isIosSafariWithoutStandalone,
  isWebPushSupported,
  subscribeBrowserToPush,
} from '../utils/webPush';

export default function EnableNotificationsPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const inviteMemberId = searchParams.get('m') || '';

  const [invitedMember, setInvitedMember] = useState<{ id: string; name: string } | null>(null);
  const [mobileNumber, setMobileNumber] = useState('');
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [adminWhatsapp, setAdminWhatsapp] = useState('919886913229');
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMember, setSuccessMember] = useState<string | null>(null);

  const iosNeedsInstall = isIosSafariWithoutStandalone();
  const supported = isWebPushSupported();

  useEffect(() => {
    const configReq = client.get('/push/config').then((res) => {
      setVapidPublicKey(res.data?.data?.vapidPublicKey || '');
      if (res.data?.data?.adminWhatsappNumber) {
        setAdminWhatsapp(res.data.data.adminWhatsappNumber);
      }
    });

    const memberReq = inviteMemberId
      ? client
          .get('/push/member-preview', { params: { m: inviteMemberId } })
          .then((res) => setInvitedMember(res.data?.data || null))
          .catch(() => {
            setInvitedMember(null);
          })
      : Promise.resolve();

    Promise.all([configReq, memberReq])
      .catch(() => {
        setError('Could not load notification configuration. Please try again later.');
      })
      .finally(() => setLoadingConfig(false));
  }, [inviteMemberId]);

  async function handleEnable(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!supported) {
      setError('Push notifications are not supported in this browser. Please open this link in Chrome or Edge.');
      return;
    }
    if (!vapidPublicKey) {
      setError('Notification service is not ready yet. Please refresh and try again.');
      return;
    }

    const useInvitedMember = Boolean(invitedMember?.id);
    const useLoggedInMember = Boolean(!useInvitedMember && user?.memberId && !mobileNumber.trim());
    const cleanDigits = mobileNumber.replace(/\D/g, '').replace(/^0+/, '');

    if (!useInvitedMember && !useLoggedInMember && !/^[0-9]{7,15}$/.test(cleanDigits)) {
      setError('Please enter your registered mobile or WhatsApp number (7–15 digits, with country code if outside India).');
      return;
    }

    setSubmitting(true);
    try {
      const subscription = await subscribeBrowserToPush(vapidPublicKey);
      if (useInvitedMember && invitedMember) {
        const res = await client.post('/push/subscribe-public', {
          memberId: invitedMember.id,
          subscription,
        });
        setSuccessMember(res.data?.data?.memberName || invitedMember.name);
      } else if (useLoggedInMember) {
        const res = await client.post('/push/subscribe', { subscription });
        setSuccessMember(res.data?.data?.memberName || user?.name || 'Member');
      } else {
        const res = await client.post('/push/subscribe-public', {
          mobileNumber: cleanDigits,
          subscription,
        });
        setSuccessMember(res.data?.data?.memberName || 'Member');
      }
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Could not enable notifications. Please allow notifications when prompted.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-paper flex items-center justify-center p-4">
      <div className="ledger-card w-full max-w-md p-6 sm:p-8 space-y-5 bg-white">
        <div className="flex items-center gap-3 border-b border-line pb-4">
          <img src="/jfc-logo.png" alt="JFC" className="h-11 w-11 rounded-lg object-contain bg-navy/5 p-1" />
          <div>
            <h1 className="text-lg font-semibold text-navy">JFC Chit Fund Notifications</h1>
            <p className="text-xs text-ink-muted">Get monthly chit reminders &amp; announcements on your phone</p>
          </div>
        </div>

        {iosNeedsInstall && (
          <div className="rounded-lg border border-gold/40 bg-gold/10 px-4 py-3 text-xs text-navy space-y-1">
            <p className="font-semibold">Using iPhone / iPad?</p>
            <p>
              Tap the <strong>Share</strong> button in Safari and select <strong>&ldquo;Add to Home Screen&rdquo;</strong>, then open JFC Chit Fund from your Home Screen to enable notifications.
            </p>
          </div>
        )}

        {successMember ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-success/30 bg-success/10 p-4 text-sm text-success space-y-1">
              <p className="font-semibold">Notifications Enabled!</p>
              <p>
                Thank you, <strong>{successMember}</strong>. You will now receive chit payment reminders and club announcements on this device. Tapping any notification will open WhatsApp directly.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <a
                href={`https://wa.me/${adminWhatsapp}?text=${encodeURIComponent(`Hi Admin, I (${successMember}) have enabled JFC Chit Fund notifications.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg bg-success text-white px-4 py-2 text-xs font-medium hover:opacity-90 transition-opacity"
              >
                Open WhatsApp
              </a>
              <Link to="/login" className="text-xs font-medium text-navy hover:underline">
                Go to Member Portal →
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleEnable} className="space-y-4">
            {invitedMember ? (
              <div className="rounded-lg bg-navy/5 border border-navy/15 px-4 py-3 text-sm text-navy space-y-1">
                <p>
                  Welcome, <strong>{invitedMember.name}</strong>!
                </p>
                <p className="text-xs text-ink-muted">
                  Tap <strong>Enable Notifications</strong> below and tap <strong>Allow</strong> when your browser asks.
                </p>
              </div>
            ) : (
              <>
                <p className="text-sm text-ink-muted">
                  Enter your registered mobile / WhatsApp number (with country code if outside India) and tap <strong>Enable Notifications</strong>, then tap <strong>Allow</strong> when your browser asks.
                </p>

                {user?.memberId && (
                  <div className="rounded-lg bg-navy/5 px-3 py-2 text-xs text-navy">
                    Logged in as <strong>{user.name || user.phone}</strong>. Leave mobile blank to use your account, or enter your number below.
                  </div>
                )}

                <label className="block space-y-1 text-sm">
                  <span className="text-xs font-medium text-ink-muted">Registered Mobile / WhatsApp Number</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    maxLength={20}
                    placeholder="e.g. 9886913229 or +971501234567"
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value.replace(/[^0-9+\s-]/g, '').slice(0, 20))}
                    required={!user?.memberId}
                    className="w-full rounded-lg border border-line px-3 py-2.5 text-sm font-tabular"
                  />
                </label>
              </>
            )}

            {error && (
              <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loadingConfig || submitting || !supported}
              className="w-full rounded-lg bg-navy text-white py-2.5 text-sm font-medium hover:bg-navy-light transition-colors cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Enabling…' : loadingConfig ? 'Loading…' : 'Enable Notifications'}
            </button>

            <div className="text-center pt-1">
              <Link to="/login" className="text-xs text-ink-muted hover:text-navy hover:underline">
                Already a member? Login to Portal
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
