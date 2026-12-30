import { useEffect, useState } from 'react';
import client from '../api/client';
import type { Member } from '../types';
import { useAuth } from '../context/AuthContext';

type EditFormState = {
  name: string;
  mobileNumber: string;
  whatsappNumber: string;
  email: string;
  aadhaarNumber: string;
  status: Member['status'];
  permanentAddress: string;
  currentAddress: string;
  notes: string;
};

function getApiErrorMessage(err: any, fallback: string): string {
  const details = err?.response?.data?.details;
  if (Array.isArray(details) && details.length > 0 && details[0]?.message) {
    return `${err?.response?.data?.message || fallback}: ${details[0].message}`;
  }
  return err?.response?.data?.message || fallback;
}

export default function MembersPage() {
  const { user } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', mobileNumber: '', email: '', aadhaarNumber: '' });
  const [error, setError] = useState<string | null>(null);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [editForm, setEditForm] = useState<EditFormState | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const canManage = user?.role === 'ADMIN' || user?.role === 'MANAGER';
  const isAdmin = user?.role === 'ADMIN';

  async function load() {
    setLoading(true);
    setListError(null);
    try {
      const pageSize = 100;
      const first = await client.get('/members', { params: { page: 1, pageSize, search: search || undefined } });
      const firstPage = first.data;
      const totalPages = firstPage.pagination?.totalPages || 1;
      const remaining = await Promise.all(
        Array.from({ length: Math.max(0, totalPages - 1) }, (_, index) =>
          client.get('/members', { params: { page: index + 2, pageSize, search: search || undefined } })
        )
      );
      const allMembers: Member[] = [...firstPage.data, ...remaining.flatMap((res) => res.data.data)];
      setMembers(allMembers.filter((m) => m.status !== 'INACTIVE'));
    } catch (err: any) {
      setListError(getApiErrorMessage(err, 'Could not load members.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  useEffect(() => {
    if (!editingMember) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !savingEdit) closeEdit();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingMember, savingEdit]);

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await client.post('/members', form);
      setForm({ name: '', mobileNumber: '', email: '', aadhaarNumber: '' });
      setShowForm(false);
      setNotice('Member added successfully.');
      load();
    } catch (err: any) {
      setError(getApiErrorMessage(err, 'Could not add member.'));
    }
  }

  function openEdit(member: Member) {
    setEditError(null);
    setNotice(null);
    setEditingMember(member);
    setEditForm({
      name: member.name || '',
      mobileNumber: member.mobileNumber || '',
      whatsappNumber: member.whatsappNumber || '',
      email: member.email || '',
      aadhaarNumber: '',
      status: member.status,
      permanentAddress: member.permanentAddress || '',
      currentAddress: member.currentAddress || '',
      notes: member.notes || '',
    });
  }

  function closeEdit() {
    setEditingMember(null);
    setEditForm(null);
    setEditError(null);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingMember || !editForm) return;
    setEditError(null);

    const name = editForm.name.trim();
    const mobileNumber = editForm.mobileNumber.trim();
    const aadhaarNumber = editForm.aadhaarNumber.trim();

    if (name.length < 2) {
      setEditError('Name must be at least 2 characters.');
      return;
    }
    if (!/^[0-9]{10}$/.test(mobileNumber)) {
      setEditError('Mobile number must be a 10-digit number.');
      return;
    }
    if (aadhaarNumber && !/^[0-9]{12}$/.test(aadhaarNumber)) {
      setEditError('Aadhaar number must be exactly 12 digits (or leave blank to keep existing).');
      return;
    }

    const payload: Record<string, string | null> = {
      name,
      mobileNumber,
      whatsappNumber: editForm.whatsappNumber.trim() || null,
      email: editForm.email.trim() || null,
      status: editForm.status,
      permanentAddress: editForm.permanentAddress.trim() || null,
      currentAddress: editForm.currentAddress.trim() || null,
      notes: editForm.notes.trim() || null,
    };
    if (aadhaarNumber) {
      payload.aadhaarNumber = aadhaarNumber;
    }

    setSavingEdit(true);
    try {
      await client.patch(`/members/${editingMember.id}`, payload);
      const updatedName = name;
      closeEdit();
      setNotice(`${updatedName}'s details updated.`);
      await load();
    } catch (err: any) {
      setEditError(getApiErrorMessage(err, 'Could not update member.'));
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDeleteMember(member: Member) {
    const confirmed = window.confirm(
      `Delete (deactivate) ${member.name}?\n\nThey will be marked INACTIVE while keeping all chit, payment, and audit history intact. You can reactivate them anytime using Edit.`
    );
    if (!confirmed) return;

    setListError(null);
    setNotice(null);
    setDeletingId(member.id);
    try {
      await client.delete(`/members/${member.id}`);
      setNotice(`${member.name} has been deactivated.`);
      await load();
    } catch (err: any) {
      setListError(getApiErrorMessage(err, 'Could not delete member.'));
    } finally {
      setDeletingId(null);
    }
  }

  async function handleResetPassword(id: string, name: string) {
    if (!window.confirm(`Reset ${name}'s password? They'll need to set a new one next time they log in with their Aadhaar.`)) return;
    try {
      const res = await client.post(`/members/${id}/reset-password`);
      window.alert(res.data.message);
    } catch (err: any) {
      window.alert(err?.response?.data?.message || 'Could not reset password.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end">
        {canManage && (
          <button
            onClick={() => setShowForm((s) => !s)}
            className="rounded-lg bg-navy text-white px-4 py-2 text-sm font-medium hover:bg-navy-light transition-colors cursor-pointer"
          >
            {showForm ? 'Cancel' : '+ Add member'}
          </button>
        )}
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-success/30 bg-success/10 px-4 py-2.5 text-sm text-success">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs font-medium hover:underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {listError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-danger/30 bg-danger/10 px-4 py-2.5 text-sm text-danger">
          <span>{listError}</span>
          <button type="button" onClick={() => setListError(null)} className="text-xs font-medium hover:underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleAddMember} className="ledger-card p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <input
            required
            placeholder="Full name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="rounded-lg border border-line px-3 py-2 text-sm"
          />
          <input
            required
            placeholder="Mobile number (10 digits)"
            value={form.mobileNumber}
            onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
            className="rounded-lg border border-line px-3 py-2 text-sm"
          />
          <input
            placeholder="Email (optional)"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="rounded-lg border border-line px-3 py-2 text-sm"
          />
          <input
            placeholder="Aadhaar number (optional, 12 digits)"
            value={form.aadhaarNumber}
            onChange={(e) => setForm({ ...form, aadhaarNumber: e.target.value })}
            className="rounded-lg border border-line px-3 py-2 text-sm"
          />
          {error && <p className="sm:col-span-2 text-sm text-danger">{error}</p>}
          <button type="submit" className="sm:col-span-2 rounded-lg bg-gold text-navy py-2 text-sm font-medium cursor-pointer">
            Save member
          </button>
        </form>
      )}

      <input
        placeholder="Search by name or mobile number…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="w-full max-w-sm rounded-lg border border-line px-3 py-2 text-sm"
      />

      <div className="ledger-card overflow-hidden">
        <div className="table-scroll">
        <table className="w-full min-w-[780px] text-sm">
          <thead className="bg-navy-light text-white text-xs uppercase tracking-wide">
            <tr>
              <th className="text-left px-4 py-3">Name</th>
              {canManage && <th className="text-left px-4 py-3">Mobile</th>}
              <th className="text-left px-4 py-3">Aadhaar</th>
              <th className="text-left px-4 py-3">Status</th>
              {canManage && <th className="text-left px-4 py-3">Action</th>}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={canManage ? 5 : 3} className="px-4 py-6 text-center text-ink-muted">
                  Loading…
                </td>
              </tr>
            ) : members.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 5 : 3} className="px-4 py-6 text-center text-ink-muted">
                  No members found.
                </td>
              </tr>
            ) : (
              members.map((m, idx) => (
                <tr key={m.id} className={`transition-colors hover:bg-[#dbe6f5] ${idx % 2 === 0 ? 'bg-[#eef2f9]' : 'bg-[#f8fafc]'}`}>
                  <td className="px-4 py-3 font-medium">{m.name}</td>
                  {canManage && <td className="px-4 py-3 font-tabular">{m.mobileNumber || '—'}</td>}
                  <td className="px-4 py-3 font-tabular text-ink-muted">{m.aadhaarMasked}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        m.status === 'ACTIVE'
                          ? 'bg-success/10 text-success'
                          : m.status === 'SUSPENDED'
                            ? 'bg-danger/10 text-danger'
                            : 'bg-line text-ink-muted'
                      }`}
                    >
                      {m.status}
                    </span>
                  </td>
                  {canManage && (
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(m)}
                          className="text-xs text-navy bg-gold/25 px-2.5 py-1 rounded-md cursor-pointer hover:bg-gold/40 transition-colors"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetPassword(m.id, m.name)}
                          className="text-xs text-navy bg-navy/10 px-2.5 py-1 rounded-md cursor-pointer hover:bg-navy/20 transition-colors"
                        >
                          Reset Password
                        </button>
                        {isAdmin && m.status !== 'INACTIVE' && (
                          <button
                            type="button"
                            onClick={() => handleDeleteMember(m)}
                            disabled={deletingId === m.id}
                            className="text-xs text-danger bg-danger/10 px-2.5 py-1 rounded-md cursor-pointer hover:bg-danger/20 transition-colors disabled:opacity-50"
                          >
                            {deletingId === m.id ? 'Deleting…' : 'Delete'}
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>

      {editingMember && editForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => { if (!savingEdit) closeEdit(); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-member-title"
            className="ledger-card w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4 bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-line pb-3">
              <div>
                <h2 id="edit-member-title" className="text-lg font-semibold text-navy">Edit member</h2>
                <p className="text-xs text-ink-muted">Update details for {editingMember.name}.</p>
              </div>
              <button
                type="button"
                onClick={closeEdit}
                disabled={savingEdit}
                className="text-sm text-ink-muted hover:text-navy cursor-pointer px-2 py-1"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="space-y-1 text-sm">
                <span className="text-xs font-medium text-ink-muted">Full name</span>
                <input
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                />
              </label>

              <label className="space-y-1 text-sm">
                <span className="text-xs font-medium text-ink-muted">Mobile number (10 digits)</span>
                <input
                  required
                  inputMode="numeric"
                  maxLength={10}
                  value={editForm.mobileNumber}
                  onChange={(e) => setEditForm({ ...editForm, mobileNumber: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm font-tabular"
                />
              </label>

              <label className="space-y-1 text-sm">
                <span className="text-xs font-medium text-ink-muted">WhatsApp number (optional)</span>
                <input
                  value={editForm.whatsappNumber}
                  onChange={(e) => setEditForm({ ...editForm, whatsappNumber: e.target.value })}
                  placeholder="Same as mobile if blank"
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm font-tabular"
                />
              </label>

              <label className="space-y-1 text-sm">
                <span className="text-xs font-medium text-ink-muted">Email (optional)</span>
                <input
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                />
              </label>

              <label className="space-y-1 text-sm">
                <span className="text-xs font-medium text-ink-muted">Status</span>
                <select
                  value={editForm.status}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value as Member['status'] })}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm bg-white"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                  <option value="SUSPENDED">SUSPENDED</option>
                </select>
              </label>

              <label className="space-y-1 text-sm">
                <span className="text-xs font-medium text-ink-muted">New Aadhaar (optional, 12 digits)</span>
                <input
                  inputMode="numeric"
                  maxLength={12}
                  value={editForm.aadhaarNumber}
                  onChange={(e) => setEditForm({ ...editForm, aadhaarNumber: e.target.value.replace(/\D/g, '').slice(0, 12) })}
                  placeholder={`Keep ${editingMember.aadhaarMasked}`}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm font-tabular"
                />
              </label>

              <label className="space-y-1 text-sm sm:col-span-2">
                <span className="text-xs font-medium text-ink-muted">Permanent address (optional)</span>
                <input
                  value={editForm.permanentAddress}
                  onChange={(e) => setEditForm({ ...editForm, permanentAddress: e.target.value })}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                />
              </label>

              <label className="space-y-1 text-sm sm:col-span-2">
                <span className="text-xs font-medium text-ink-muted">Current address (optional)</span>
                <input
                  value={editForm.currentAddress}
                  onChange={(e) => setEditForm({ ...editForm, currentAddress: e.target.value })}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                />
              </label>

              <label className="space-y-1 text-sm sm:col-span-2">
                <span className="text-xs font-medium text-ink-muted">Notes (optional)</span>
                <textarea
                  rows={2}
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  className="w-full rounded-lg border border-line px-3 py-2 text-sm"
                />
              </label>

              {editError && <p className="sm:col-span-2 text-sm text-danger">{editError}</p>}

              <div className="sm:col-span-2 flex items-center justify-end gap-3 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={closeEdit}
                  disabled={savingEdit}
                  className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink-muted hover:bg-paper cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="rounded-lg bg-gold text-navy px-4 py-2 text-sm font-medium cursor-pointer disabled:opacity-50"
                >
                  {savingEdit ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
