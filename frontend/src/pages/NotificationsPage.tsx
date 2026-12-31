import { useEffect, useMemo, useState } from 'react';
import client from '../api/client';
import type { NotificationRow, Member } from '../types';
import { useAuth } from '../context/AuthContext';
import { isWebPushSupported, subscribeBrowserToPush } from '../utils/webPush';

type PushMemberStatus = {
  id: string;
  name: string;
  mobileNumber: string | null;
  whatsappNumber: string | null;
  status: string;
  deviceCount: number;
  acceptedAt: string | null;
  pushEnabled: boolean;
};

type PushOptInStats = {
  totalMembers: number;
  acceptedCount: number;
  pendingCount: number;
  adminWhatsappNumber: string;
  members: PushMemberStatus[];
};

const CHANNEL_LABEL: Record<string, string> = { SMS: 'Portal + Push', WHATSAPP: 'Portal + Push', EMAIL: 'Portal + Push', PUSH: 'Portal + Push' };
const STATUS_STYLES: Record<string, string> = {
  LOGGED: 'bg-line text-ink-muted',
  PENDING: 'bg-gold/15 text-gold-dim',
  FAILED: 'bg-danger/10 text-danger',
};

// Keep the legacy API channel value internally for backward compatibility while also dispatching Web Push.
const EMPTY_FORM = { memberIds: [] as string[], allMembers: false, channel: 'WHATSAPP', subject: '', body: '' };

export default function NotificationsPage() {
  const { user } = useAuth();
  const canCreate = user?.role === 'ADMIN';
  const canViewStats = user?.role === 'ADMIN' || user?.role === 'MANAGER';

  const [notifications, setNotifications] = useState<NotificationRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pushStats, setPushStats] = useState<PushOptInStats | null>(null);
  const [showPushMembers, setShowPushMembers] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [enablingDevice, setEnablingDevice] = useState(false);
  const [devicePushNotice, setDevicePushNotice] = useState<string | null>(null);
  const [devicePushError, setDevicePushError] = useState<string | null>(null);

  const optInUrl = typeof window !== 'undefined' ? `${window.location.origin}/enable-notifications` : '/enable-notifications';

  function load() {
    client
      .get('/notifications')
      .then((res) => setNotifications(res.data.data))
      .catch((err) => setError(err?.response?.status === 403 ? "You don't have access to view notifications." : 'Could not load notifications.'));
  }

  function loadPushStats() {
    if (!canViewStats) return;
    client
      .get('/push/stats')
      .then((res) => setPushStats(res.data.data))
      .catch(() => {});
  }

  useEffect(() => {
    load();
    loadPushStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewStats]);

  useEffect(() => {
    if (canCreate && showForm && members.length === 0) {
      (async () => {
        try {
          const first = await client.get('/members', { params: { page: 1, pageSize: 100 } });
          const firstPage = first.data;
          const totalPages = firstPage.pagination?.totalPages || 1;
          const remaining = await Promise.all(
            Array.from({ length: Math.max(0, totalPages - 1) }, (_, index) =>
              client.get('/members', { params: { page: index + 2, pageSize: 100 } })
            )
          );
          const all: Member[] = [
            ...firstPage.data,
            ...remaining.flatMap((res) => res.data.data),
          ];
          setMembers(all.filter((m) => m.status !== 'INACTIVE'));
        } catch {
          setFormError('Could not load members. Please try again.');
        }
      })();
    }
  }, [canCreate, showForm, members.length]);

  async function handleCopyOptInLink() {
    try {
      await navigator.clipboard.writeText(optInUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      window.prompt('Copy this link and share it with members:', optInUrl);
    }
  }

  async function handleEnableThisDevice() {
    setDevicePushNotice(null);
    setDevicePushError(null);
    if (!isWebPushSupported()) {
      setDevicePushError('Push notifications are not supported in this browser.');
      return;
    }
    setEnablingDevice(true);
    try {
      const cfg = await client.get('/push/config');
      const vapidPublicKey = cfg.data?.data?.vapidPublicKey;
      if (!vapidPublicKey) throw new Error('Push configuration is not available.');
      const subscription = await subscribeBrowserToPush(vapidPublicKey);
      await client.post('/push/subscribe', { subscription });
      setDevicePushNotice('Push notifications enabled on this device! Tapping a notification will open WhatsApp.');
      loadPushStats();
    } catch (err: any) {
      setDevicePushError(err?.response?.data?.message || err?.message || 'Could not enable push notifications.');
    } finally {
      setEnablingDevice(false);
    }
  }

  const selectedCount = form.allMembers ? members.length : form.memberIds.length;
  const selectedLabel = useMemo(() => {
    if (form.allMembers) return `All members (${members.length})`;
    if (!form.memberIds.length) return 'Select recipient(s)…';
    return `${form.memberIds.length} member${form.memberIds.length === 1 ? '' : 's'} selected`;
  }, [form.allMembers, form.memberIds.length, members.length]);

  function toggleMember(id: string) {
    setForm((current) => ({
      ...current,
      memberIds: current.memberIds.includes(id)
        ? current.memberIds.filter((memberId) => memberId !== id)
        : [...current.memberIds, id],
      allMembers: false,
    }));
  }

  function toggleAll() {
    setForm((current) => ({ ...current, allMembers: !current.allMembers, memberIds: [] }));
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!form.allMembers && form.memberIds.length === 0) {
      setFormError('Select at least one member or choose All members.');
      return;
    }
    setSending(true);
    try {
      await client.post('/notifications', {
        memberIds: form.allMembers ? undefined : form.memberIds,
        allMembers: form.allMembers,
        channel: form.channel,
        subject: form.subject || undefined,
        body: form.body,
      });
      setForm(EMPTY_FORM);
      setShowForm(false);
      load();
    } catch (err: any) {
      setFormError(err?.response?.data?.message || 'Could not create this notification.');
    } finally {
      setSending(false);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this notification? This cannot be undone.')) return;
    setDeletingId(id);
    try {
      await client.delete(`/notifications/${id}`);
      setNotifications((current) => current?.filter((n) => n.id !== id) ?? current);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not delete this notification.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <p className="text-ink-muted text-sm">
          Chit payment reminders (1st–15th) go only to contributing members. General announcements go to all members (or selected recipients). Tapping any push notification opens WhatsApp directly.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {user?.memberId && (
            <button
              type="button"
              onClick={handleEnableThisDevice}
              disabled={enablingDevice}
              className="rounded-lg border border-navy/30 bg-white text-navy px-3 py-2 text-xs font-medium hover:bg-navy/5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {enablingDevice ? 'Enabling…' : 'Enable Push on This Device'}
            </button>
          )}
          {canCreate && (
            <button
              onClick={() => setShowForm((s) => !s)}
              className="rounded-lg bg-navy text-white px-4 py-2 text-sm font-medium hover:bg-navy-light transition-colors cursor-pointer whitespace-nowrap"
            >
              {showForm ? 'Cancel' : '+ New notification'}
            </button>
          )}
        </div>
      </div>

      {devicePushNotice && (
        <div className="rounded-lg border border-success/30 bg-success/10 px-4 py-2.5 text-sm text-success">
          {devicePushNotice}
        </div>
      )}
      {devicePushError && (
        <div className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-2.5 text-sm text-danger">
          {devicePushError}
        </div>
      )}

      {canViewStats && (
        <div className="ledger-card p-4 sm:p-5 space-y-4 bg-white">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-navy">Shareable Notification Opt-In Link (For WhatsApp Group)</h2>
              <p className="text-xs text-ink-muted">
                Share this link in your member WhatsApp group. Members can tap it and allow notifications without logging in.
              </p>
              <p className="text-xs font-mono text-navy bg-paper px-2.5 py-1.5 rounded border border-line break-all">
                {optInUrl}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyOptInLink}
                className="rounded-lg border border-line bg-paper px-3 py-2 text-xs font-medium text-navy hover:bg-navy/5 cursor-pointer"
              >
                {copiedLink ? 'Copied!' : 'Copy Link'}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`JFC Chit Fund: Please click this link and tap "Enable Notifications" using your registered mobile number to receive monthly chit reminders and announcements:\n${optInUrl}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg bg-success text-white px-3 py-2 text-xs font-medium hover:opacity-90 transition-opacity"
              >
                Share on WhatsApp
              </a>
            </div>
          </div>

          {pushStats && (
            <div className="border-t border-line pt-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-success/10 text-success px-3 py-1 font-medium">
                    Accepted: {pushStats.acceptedCount} / {pushStats.totalMembers} members
                  </span>
                  <span className="rounded-full bg-gold/15 text-gold-dim px-3 py-1 font-medium">
                    Pending: {pushStats.pendingCount}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={loadPushStats}
                    className="text-xs text-ink-muted hover:text-navy cursor-pointer"
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPushMembers((v) => !v)}
                    className="text-xs font-medium text-navy hover:underline cursor-pointer"
                  >
                    {showPushMembers ? 'Hide member status' : 'View member status'}
                  </button>
                </div>
              </div>

              {showPushMembers && (
                <div className="max-h-72 overflow-y-auto rounded-lg border border-line divide-y divide-line text-xs">
                  {pushStats.members.map((m) => {
                    const rawDigits = (m.whatsappNumber || m.mobileNumber || '').replace(/\D/g, '').replace(/^0+/, '');
                    const waDigits = rawDigits.length === 10 ? `91${rawDigits}` : rawDigits;
                    const personalLink = `${optInUrl}?m=${m.id}`;
                    const waMemberUrl = waDigits
                      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(`Hi ${m.name}, please click your personal link and tap "Enable Notifications" for JFC Chit Fund:\n${personalLink}`)}`
                      : null;
                    return (
                      <div key={m.id} className="flex items-center justify-between gap-3 px-3 py-2 bg-white">
                        <div>
                          <span className="font-medium text-ink">{m.name}</span>
                          <span className="ml-2 text-ink-muted font-tabular">{m.whatsappNumber || m.mobileNumber || '—'}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {m.pushEnabled ? (
                            <span className="rounded-full bg-success/10 text-success px-2.5 py-0.5 font-medium">
                              Accepted {m.acceptedAt ? `(${new Date(m.acceptedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })})` : ''}
                            </span>
                          ) : (
                            <>
                              <span className="rounded-full bg-line text-ink-muted px-2.5 py-0.5 font-medium">
                                Not yet
                              </span>
                              {waMemberUrl && (
                                <a
                                  href={waMemberUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded bg-success/10 text-success px-2.5 py-1 font-medium hover:bg-success/20 transition-colors"
                                >
                                  Send link
                                </a>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {showForm && canCreate && (
        <form onSubmit={handleSend} className="ledger-card p-5 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-medium text-ink">Recipients</label>
              <span className="text-xs text-ink-muted">{selectedCount} selected</span>
            </div>
            <div className="rounded-lg border border-line overflow-hidden">
              <label className="flex items-center gap-3 px-3 py-3 bg-paper/60 border-b border-line cursor-pointer">
                <input type="checkbox" checked={form.allMembers} onChange={toggleAll} />
                <span className="font-medium text-sm">All members</span>
                <span className="text-xs text-ink-muted">({members.length})</span>
              </label>
              <div className="max-h-56 overflow-y-auto divide-y divide-line">
                {members.map((m) => (
                  <label key={m.id} className={`flex items-center gap-3 px-3 py-2 cursor-pointer ${form.allMembers ? 'opacity-50' : ''}`}>
                    <input
                      type="checkbox"
                      checked={form.allMembers || form.memberIds.includes(m.id)}
                      disabled={form.allMembers}
                      onChange={() => toggleMember(m.id)}
                    />
                    <span className="text-sm">{m.name}</span>
                    <span className="text-xs text-ink-muted">{m.mobileNumber}</span>
                  </label>
                ))}
                {members.length === 0 && <p className="px-3 py-4 text-sm text-ink-muted">Loading members…</p>}
              </div>
            </div>
            <p className="mt-1 text-xs text-ink-muted">{selectedLabel}</p>
          </div>

          <div className="rounded-lg border border-line bg-paper/60 px-3 py-2 text-sm text-ink-muted">
            <span className="font-medium text-ink">Channel:</span> Portal + Push Notification
          </div>
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-ink-muted">Quick professional templates (optional):</span>
            <div className="flex flex-wrap gap-2">
              {[
                {
                  label: '🎂 Birthday Wish',
                  subject: 'Warm Birthday Wishes from JFC!',
                  body: 'Wishing you a very Happy Birthday filled with good health, happiness, and success! — Jolly Friends Club',
                },
                {
                  label: '🎉 Special / Festival Wish',
                  subject: 'Warm Wishes from Jolly Friends Club',
                  body: 'Wishing you and your family joy, peace, and prosperity on this special occasion! — Jolly Friends Club',
                },
                {
                  label: '📢 Club Update',
                  subject: 'JFC Club Announcement',
                  body: 'Dear Member, we have an important update from Jolly Friends Club. Please tap to view or message Admin on WhatsApp.',
                },
              ].map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, subject: tpl.subject, body: tpl.body }))}
                  className="rounded-full border border-line bg-paper px-3 py-1 text-xs font-medium text-navy hover:bg-navy/5 cursor-pointer"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>
          <input
            placeholder="Subject (optional)"
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
            className="w-full rounded-lg border border-line px-3 py-2 text-sm"
          />
          <textarea
            required
            placeholder="Message"
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            rows={3}
            className="w-full rounded-lg border border-line px-3 py-2 text-sm"
          />
          <p className="text-xs text-ink-muted">
            Sends to the JFC Portal and as a Web Push Notification to opted-in members (tapping opens WhatsApp).
          </p>
          {formError && <p className="text-sm text-danger">{formError}</p>}
          <button
            type="submit"
            disabled={sending || selectedCount === 0}
            className="rounded-lg bg-gold text-navy px-4 py-2 text-sm font-medium disabled:opacity-50"
          >
            {sending ? 'Creating…' : 'Create notification'}
          </button>
        </form>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}

      {!error && !notifications && <p className="text-ink-muted">Loading…</p>}

      {!error && notifications && notifications.length === 0 && (
        <div className="ledger-card p-8 text-center">
          <p className="text-ink-muted">No notifications have been logged yet.</p>
        </div>
      )}

      {!error && notifications && notifications.length > 0 && (
        <div className="ledger-card overflow-hidden">
          <div className="table-scroll">
          <table className="min-w-[960px] w-full table-fixed text-sm">
            <colgroup>
              <col className="w-[120px]" />
              <col className="w-[190px]" />
              <col className="w-[110px]" />
              <col className="w-[380px]" />
              <col className="w-[100px]" />
              {canCreate && <col className="w-[100px]" />}
            </colgroup>
            <thead className="bg-navy text-white text-xs uppercase tracking-wide">
                <tr>
                  <th className="text-left px-4 py-3 whitespace-nowrap">Date</th>
                  <th className="text-left px-4 py-3 whitespace-nowrap">Recipient</th>
                  <th className="text-left px-4 py-3 whitespace-nowrap">Channel</th>
                  <th className="text-left px-4 py-3 whitespace-nowrap">Message</th>
                  <th className="text-left px-4 py-3 whitespace-nowrap">Status</th>
                  {canCreate && <th className="text-right px-4 py-3 whitespace-nowrap">Action</th>}
                </tr>
              </thead>
              <tbody>
                {notifications.map((n, idx) => (
                  <tr key={n.id} className={`border-t border-line ${idx % 2 === 0 ? 'bg-white' : 'bg-paper/50'}`}>
                    <td className="px-4 py-3 text-ink-muted align-top whitespace-nowrap">
                      {new Date(n.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </td>
                    <td className="px-4 py-3 font-medium align-top whitespace-normal break-words">{n.member_name || '—'}</td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">{CHANNEL_LABEL[n.channel] || 'Portal'}</td>
                    <td className="px-4 py-3 align-top min-w-0 whitespace-normal break-words">
                      {n.subject && <div className="font-medium whitespace-normal break-words">{n.subject}</div>}
                      <div className="text-ink-muted whitespace-normal break-words">{n.body}</div>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[n.status] || 'bg-line text-ink-muted'}`}>
                        {n.status}
                      </span>
                    </td>
                    {canCreate && (
                      <td className="px-2 py-3 text-right align-top">
                        <button
                          type="button"
                          onClick={() => handleDelete(n.id)}
                          disabled={deletingId === n.id}
                          className="rounded-md px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
                        >
                          {deletingId === n.id ? 'Deleting…' : 'Delete'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
          </table>
          </div>
        </div>
      )}
    </div>
  );
}
