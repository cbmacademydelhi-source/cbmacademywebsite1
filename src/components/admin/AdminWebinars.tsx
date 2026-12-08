import React, { useState, useEffect, useRef } from 'react';
import {
  Video,
  Plus,
  Calendar,
  Clock,
  Eye,
  Edit2,
  Trash2,
  CheckCircle2,
  XCircle,
  X,
  ShieldCheck,
  Upload,
  Image as ImageIcon,
  RefreshCw,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import { Webinar } from '../../types';
import {
  getWebinars,
  fetchWebinarsFromDb,
  saveWebinar,
  deleteWebinar,
  toggleWebinarStatus,
  subscribeToWebinarChanges,
  WEBINAR_UPDATE_EVENT,
} from '../../services/webinarStorage';
import { AdminWebinarRegistrations } from './AdminWebinarRegistrations';
import { getAdminToken, uploadWebinarImageFile } from '../../services/adminService';
import { useScrollLock } from '../../utils/useScrollLock';
import {
  parseWebinarContent,
  composeStructuredDescription,
  splitExploreTopic,
} from '../../utils/webinarContent';
import { parseWebinarPrice } from '../../utils/webinarPricing';

const DEFAULT_WEBINAR_POSTER =
  'https://images.unsplash.com/photo-1551836022-d5d88e9218df?auto=format&fit=crop&q=80&w=1200';
const ACCEPTED_IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif';

const TIME_SLOT_OPTIONS: string[] = Array.from({ length: 24 * 4 }, (_, index) => {
  const totalMinutes = index * 15;
  const hour24 = Math.floor(totalMinutes / 60);
  const minute = totalMinutes % 60;
  const period = hour24 < 12 ? 'AM' : 'PM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const minuteStr = String(minute).padStart(2, '0');
  return `${hour12}:${minuteStr} ${period} IST`;
});

export const AdminWebinars: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'sessions' | 'registrations'>('sessions');
  const [webinars, setWebinars] = useState<Webinar[]>([]);
  const [selectedWebinar, setSelectedWebinar] = useState<Webinar | null>(null);
  const [editWebinar, setEditWebinar] = useState<Partial<Webinar> | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);
  const [newExploreTopic, setNewExploreTopic] = useState('');
  const [newTakeaway, setNewTakeaway] = useState('');
  const imageInputRef = useRef<HTMLInputElement>(null);

  useScrollLock(Boolean(selectedWebinar || editWebinar));
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4500);
  };

  const loadWebinars = () => {
    setWebinars(getWebinars());
  };

  useEffect(() => {
    loadWebinars();
    fetchWebinarsFromDb().then((fresh) => {
      setWebinars(fresh);
    });

    const unsubscribeRealtime = subscribeToWebinarChanges(() => {
      fetchWebinarsFromDb().then((fresh) => setWebinars(fresh));
    });

    window.addEventListener(WEBINAR_UPDATE_EVENT, loadWebinars);
    return () => {
      window.removeEventListener(WEBINAR_UPDATE_EVENT, loadWebinars);
      unsubscribeRealtime();
    };
  }, []);

  const openEditModal = (webinarDraft: Partial<Webinar>) => {
    const parsed = parseWebinarContent(
      webinarDraft.description,
      webinarDraft.whatYouWillExplore,
      webinarDraft.whatYouWillLearn
    );
    setImageUploadError(null);
    setUploadingImage(false);
    setNewExploreTopic('');
    setNewTakeaway('');
    setEditWebinar({
      ...webinarDraft,
      introduction:
        typeof webinarDraft.introduction === 'string'
          ? webinarDraft.introduction
          : parsed.introduction,
      whatYouWillExplore: Array.isArray(webinarDraft.whatYouWillExplore)
        ? webinarDraft.whatYouWillExplore
        : parsed.whatYouWillExplore,
      whatYouWillLearn: Array.isArray(webinarDraft.whatYouWillLearn)
        ? webinarDraft.whatYouWillLearn
        : parsed.keyTakeaways,
    });
  };

  const closeEditModal = () => {
    setEditWebinar(null);
    setImageUploadError(null);
    setUploadingImage(false);
    setNewExploreTopic('');
    setNewTakeaway('');
  };

  const handleAddExploreTopic = () => {
    const trimmed = newExploreTopic.trim();
    if (!trimmed) return;
    setEditWebinar((curr) =>
      curr
        ? { ...curr, whatYouWillExplore: [...(curr.whatYouWillExplore || []), trimmed] }
        : curr
    );
    setNewExploreTopic('');
  };

  const handleUpdateExploreTopic = (index: number, value: string) => {
    setEditWebinar((curr) => {
      if (!curr) return curr;
      const next = [...(curr.whatYouWillExplore || [])];
      next[index] = value;
      return { ...curr, whatYouWillExplore: next };
    });
  };

  const handleMoveExploreTopic = (index: number, direction: -1 | 1) => {
    setEditWebinar((curr) => {
      if (!curr) return curr;
      const list = [...(curr.whatYouWillExplore || [])];
      const target = index + direction;
      if (target < 0 || target >= list.length) return curr;
      [list[index], list[target]] = [list[target], list[index]];
      return { ...curr, whatYouWillExplore: list };
    });
  };

  const handleRemoveExploreTopic = (index: number) => {
    setEditWebinar((curr) => {
      if (!curr) return curr;
      const next = (curr.whatYouWillExplore || []).filter((_, i) => i !== index);
      return { ...curr, whatYouWillExplore: next };
    });
  };

  const handleAddTakeaway = () => {
    const trimmed = newTakeaway.trim();
    if (!trimmed) return;
    setEditWebinar((curr) =>
      curr
        ? { ...curr, whatYouWillLearn: [...(curr.whatYouWillLearn || []), trimmed] }
        : curr
    );
    setNewTakeaway('');
  };

  const handleUpdateTakeaway = (index: number, value: string) => {
    setEditWebinar((curr) => {
      if (!curr) return curr;
      const next = [...(curr.whatYouWillLearn || [])];
      next[index] = value;
      return { ...curr, whatYouWillLearn: next };
    });
  };

  const handleRemoveTakeaway = (index: number) => {
    setEditWebinar((curr) => {
      if (!curr) return curr;
      const next = (curr.whatYouWillLearn || []).filter((_, i) => i !== index);
      return { ...curr, whatYouWillLearn: next };
    });
  };

  const handleTriggerImagePicker = () => {
    if (uploadingImage) return;
    if (imageInputRef.current) {
      imageInputRef.current.value = '';
      imageInputRef.current.click();
    }
  };

  const handleImageFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingImage(true);
    setImageUploadError(null);

    try {
      const result = await uploadWebinarImageFile(file);
      if (result.success && result.url) {
        setEditWebinar((curr) => (curr ? { ...curr, posterUrl: result.url } : curr));
        showToast('success', 'Webinar image uploaded successfully.');
      } else {
        setImageUploadError(result.message || 'Failed to upload webinar image.');
      }
    } finally {
      setUploadingImage(false);
    }
  };

  const handleToggle = async (id: string) => {
    const res = await toggleWebinarStatus(id);
    if (res.success && res.webinar) {
      showToast('success', `Status updated to ${res.webinar.status}.`);
      loadWebinars();
    } else {
      showToast('error', res.message || 'Failed to update webinar status in Supabase.');
    }
  };

  const handleDelete = async (id: string, title: string) => {
    if (!confirm(`Are you sure you want to delete webinar "${title}"?`)) return;
    const res = await deleteWebinar(id);
    if (res.success) {
      showToast('success', 'Webinar deleted.');
      loadWebinars();
    } else {
      showToast('error', res.message || 'Failed to delete webinar from Supabase.');
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadingImage || saving) return;

    if (!editWebinar || !editWebinar.title || !editWebinar.time) {
      showToast('error', 'Title and time are required.');
      return;
    }

    const normalizedDate = typeof editWebinar.date === 'string' ? editWebinar.date.trim() : '';
    const cleanIntro = (editWebinar.introduction || '').trim();
    const pendingExplore = newExploreTopic.trim();
    const cleanExplore = [
      ...(Array.isArray(editWebinar.whatYouWillExplore) ? editWebinar.whatYouWillExplore : []),
      ...(pendingExplore ? [pendingExplore] : []),
    ]
      .map((item) => item.trim())
      .filter(Boolean);

    const pendingTakeaway = newTakeaway.trim();
    const cleanTakeaways = [
      ...(Array.isArray(editWebinar.whatYouWillLearn)
        ? editWebinar.whatYouWillLearn
        : typeof editWebinar.whatYouWillLearn === 'string'
        ? (editWebinar.whatYouWillLearn as string).split('\n')
        : []),
      ...(pendingTakeaway ? [pendingTakeaway] : []),
    ]
      .map((item) => item.trim())
      .filter(Boolean);

    const composedDescription = composeStructuredDescription(
      cleanIntro,
      cleanExplore,
      cleanTakeaways,
      true
    );

    const selectedType = editWebinar.type || 'free';
    const parsedPrice = selectedType === 'free' ? 0 : parseWebinarPrice(editWebinar.price);

    if (selectedType === 'paid' && parsedPrice <= 0) {
      showToast('error', 'Please enter a valid price greater than ₹0 for a paid masterclass.');
      return;
    }

    const payload: Omit<Webinar, 'id' | 'createdAt'> & { id?: string } = {
      ...(editWebinar.id ? { id: editWebinar.id } : {}),
      title: editWebinar.title.trim(),
      description: composedDescription,
      introduction: cleanIntro,
      whatYouWillExplore: cleanExplore,
      posterUrl: editWebinar.posterUrl?.trim() || DEFAULT_WEBINAR_POSTER,
      type: selectedType,
      price: selectedType === 'paid' ? parsedPrice : 'FREE',
      date: normalizedDate,
      time: editWebinar.time,
      duration: editWebinar.duration || '60 Minutes',
      host: editWebinar.host || 'CBM Academy Expert Mentor',
      whatYouWillLearn: cleanTakeaways,
      registrationLink: editWebinar.registrationLink || '',
      meeting_url: editWebinar.meeting_url?.trim() || '',
      whatsapp_group_url: editWebinar.whatsapp_group_url?.trim() || '',
      capacity: editWebinar.capacity || 100,
      current_registrations: editWebinar.current_registrations || 0,
      status: editWebinar.status || 'published',
      publishedAt: editWebinar.publishedAt,
      start_datetime: normalizedDate ? undefined : null,
    };

    setSaving(true);
    try {
      const result = await saveWebinar(payload);
      if (result.success) {
        showToast('success', 'Webinar saved and synced across all devices.');
        closeEditModal();
        loadWebinars();
      } else {
        showToast('error', result.message || 'Failed to save webinar to Supabase.');
      }
    } finally {
      setSaving(false);
    }
  };

  const adminToken = getAdminToken() || '';

  return (
    <div className="space-y-6">
      {/* Hidden File Input for Webinar Poster Image */}
      <input
        ref={imageInputRef}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES}
        onChange={handleImageFileSelected}
        className="hidden"
        aria-label="Upload webinar image"
      />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-lg shadow-lg text-sm font-medium flex items-center space-x-2 border transition-all ${
            toast.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          ) : (
            <XCircle className="w-5 h-5 text-rose-600 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header & Sub-Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Video className="w-6 h-6 text-[#072B57]" />
            Live Masterclasses & Webinar Hub
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Publish interactive masterclasses and monitor attendee registrations from Supabase.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="bg-slate-100 p-1 rounded-lg flex gap-1">
            <button
              onClick={() => setActiveTab('sessions')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition ${
                activeTab === 'sessions'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Masterclass Sessions ({webinars.length})
            </button>
            <button
              onClick={() => setActiveTab('registrations')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition ${
                activeTab === 'registrations'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Registered Attendees
            </button>
          </div>
          {activeTab === 'sessions' && (
            <button
              onClick={() =>
                openEditModal({
                  title: '',
                  description: '',
                  introduction: '',
                  whatYouWillExplore: [],
                  posterUrl: '',
                  type: 'free',
                  date: '',
                  time: '11:00 AM IST',
                  duration: '60 Minutes',
                  host: 'Lead Growth Marketer, CBM Academy',
                  status: 'published',
                  capacity: 250,
                  whatYouWillLearn: [
                    'How to build AI-driven organic funnels',
                    'High-conversion Meta & Google Ad frameworks',
                    'Live Q&A and hands-on case studies',
                  ],
                })
              }
              className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#FF6B00] hover:bg-[#E05E00] text-white text-sm font-semibold rounded-lg shadow-sm transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Schedule Masterclass
            </button>
          )}
        </div>
      </div>

      {activeTab === 'registrations' ? (
        <AdminWebinarRegistrations token={adminToken} />
      ) : (
        /* Sessions Table */
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="bg-slate-50 text-xs uppercase font-semibold text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-6 py-3.5">Webinar Session</th>
                  <th className="px-6 py-3.5">Date & Time</th>
                  <th className="px-6 py-3.5">Host / Speaker</th>
                  <th className="px-6 py-3.5">Type & Price</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {webinars.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                      No webinars scheduled yet.
                    </td>
                  </tr>
                ) : (
                  webinars.map((w) => (
                    <tr key={w.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-9 rounded-md overflow-hidden bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center">
                            {w.posterUrl ? (
                              <img
                                src={w.posterUrl}
                                alt={w.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <ImageIcon className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 line-clamp-1">{w.title}</div>
                            <div className="text-xs text-slate-400 line-clamp-1 mt-0.5">
                              {w.introduction || w.description || 'Interactive live masterclass'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-xs whitespace-nowrap">
                        <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                          <Calendar className="w-3.5 h-3.5 text-[#072B57]" />
                          {w.date || 'Date TBA'}
                        </div>
                        <div className="flex items-center gap-1.5 text-slate-500 mt-0.5">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          {w.time} ({w.duration})
                        </div>
                      </td>
                      <td className="px-6 py-4 text-xs font-medium text-slate-800">
                        {w.host}
                      </td>
                      <td className="px-6 py-4 text-xs">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${
                            w.type === 'free'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-indigo-50 text-indigo-700'
                          }`}
                        >
                          {w.type === 'free' ? 'Free Access' : `Paid (₹${w.price})`}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold capitalize ${
                            w.status === 'published' || w.status === 'upcoming'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}
                        >
                          {w.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setSelectedWebinar(w)}
                            className="p-1.5 text-slate-500 hover:text-[#072B57] hover:bg-slate-100 rounded-lg transition cursor-pointer"
                            title="Preview Details"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => openEditModal(w)}
                            className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                            title="Edit Webinar"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleToggle(w.id)}
                            className="p-1.5 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition cursor-pointer"
                            title="Toggle Published / Draft"
                          >
                            <ShieldCheck className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDelete(w.id, w.title)}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                            title="Delete Webinar"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Preview Modal */}
      {selectedWebinar && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <span className="text-xs font-bold px-2 py-0.5 rounded bg-[#072B57] text-white">
                {selectedWebinar.type.toUpperCase()} MASTERCLASS
              </span>
              <button
                onClick={() => setSelectedWebinar(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="py-4 space-y-3 text-xs text-slate-600">
              {selectedWebinar.posterUrl && (
                <div className="rounded-xl overflow-hidden border border-slate-200 aspect-[16/9] bg-slate-100">
                  <img
                    src={selectedWebinar.posterUrl}
                    alt={selectedWebinar.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              {(() => {
                const parsedPreview = parseWebinarContent(
                  selectedWebinar.description,
                  selectedWebinar.whatYouWillExplore,
                  selectedWebinar.whatYouWillLearn
                );
                const previewIntro = selectedWebinar.introduction ?? parsedPreview.introduction;
                const previewExplore =
                  selectedWebinar.whatYouWillExplore && selectedWebinar.whatYouWillExplore.length > 0
                    ? selectedWebinar.whatYouWillExplore
                    : parsedPreview.whatYouWillExplore;
                const previewTakeaways =
                  selectedWebinar.whatYouWillLearn && selectedWebinar.whatYouWillLearn.length > 0
                    ? selectedWebinar.whatYouWillLearn
                    : parsedPreview.keyTakeaways;

                return (
                  <>
                    <h3 className="text-base font-bold text-slate-900">{selectedWebinar.title}</h3>
                    {previewIntro && (
                      <div>
                        <span className="font-semibold text-slate-700 block mb-1">Introduction</span>
                        <p className="text-slate-600 leading-relaxed whitespace-pre-line">{previewIntro}</p>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Date</span>
                        <span className="font-semibold text-slate-800">{selectedWebinar.date || 'Date TBA'}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Time & Duration</span>
                        <span className="font-semibold text-slate-800">{selectedWebinar.time} ({selectedWebinar.duration})</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Host</span>
                        <span className="font-semibold text-slate-800">{selectedWebinar.host}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Seats / Capacity</span>
                        <span className="font-semibold text-slate-800">{selectedWebinar.capacity || 'Unlimited'}</span>
                      </div>
                    </div>
                    {previewExplore.length > 0 && (
                      <div>
                        <span className="font-semibold text-slate-700 block mb-1.5">What You&apos;ll Explore</span>
                        <ol className="space-y-1.5 text-slate-600">
                          {previewExplore.map((topic, i) => {
                            const { label, detail } = splitExploreTopic(topic);
                            return (
                              <li key={i} className="flex items-start gap-2">
                                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-orange-50 text-[#FF6B00] font-bold text-[10px] shrink-0 mt-0.5">
                                  {i + 1}
                                </span>
                                <span className="leading-relaxed">
                                  <span className="font-semibold text-slate-800">{label}</span>
                                  {detail ? ` — ${detail}` : ''}
                                </span>
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                    )}
                    {previewTakeaways.length > 0 && (
                      <div>
                        <span className="font-semibold text-slate-700 block mb-1.5">Key Takeaways</span>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600">
                          {previewTakeaways.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {editWebinar && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveModal}
            className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-slate-200"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-lg font-bold text-slate-900">
                {editWebinar.id ? 'Edit Masterclass' : 'Schedule New Masterclass'}
              </h3>
              <button
                type="button"
                onClick={closeEditModal}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-4 space-y-3.5 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Masterclass Title *</label>
                <input
                  type="text"
                  required
                  value={editWebinar.title || ''}
                  onChange={(e) => setEditWebinar({ ...editWebinar, title: e.target.value })}
                  placeholder="e.g. Generative AI Marketing Frameworks for 2026"
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                />
              </div>

              {/* Description: 1) Short Masterclass Introduction + 2) What You'll Explore */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Masterclass Introduction
                  </label>
                  <textarea
                    rows={3}
                    value={editWebinar.introduction || ''}
                    onChange={(e) =>
                      setEditWebinar({ ...editWebinar, introduction: e.target.value })
                    }
                    placeholder="Write a short introduction to this masterclass and who it is for..."
                    className="w-full p-2.5 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                  />
                </div>

                <div className="pt-2 border-t border-slate-200/80">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="font-semibold text-slate-700">
                      What You&apos;ll Explore
                    </label>
                    <span className="text-[11px] text-slate-400">
                      Arrange topics in a clear learning sequence
                    </span>
                  </div>

                  {(editWebinar.whatYouWillExplore || []).length > 0 && (
                    <div className="space-y-1.5 mb-2">
                      {(editWebinar.whatYouWillExplore || []).map((topic, index) => (
                        <div key={index} className="flex items-center gap-1.5">
                          <span className="w-5 h-5 rounded-md bg-orange-50 border border-orange-200 text-[#FF6B00] font-bold text-[10px] flex items-center justify-center shrink-0">
                            {index + 1}
                          </span>
                          <input
                            type="text"
                            value={topic}
                            onChange={(e) => handleUpdateExploreTopic(index, e.target.value)}
                            placeholder="e.g. ChatGPT – AI prompting, content creation and brainstorming"
                            className="flex-1 p-2 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                          />
                          <button
                            type="button"
                            onClick={() => handleMoveExploreTopic(index, -1)}
                            disabled={index === 0}
                            title="Move up"
                            className="p-1.5 text-slate-400 hover:text-[#072B57] hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-30"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveExploreTopic(index, 1)}
                            disabled={index === (editWebinar.whatYouWillExplore || []).length - 1}
                            title="Move down"
                            className="p-1.5 text-slate-400 hover:text-[#072B57] hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-30"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveExploreTopic(index)}
                            title="Remove topic"
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newExploreTopic}
                      onChange={(e) => setNewExploreTopic(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddExploreTopic();
                        }
                      }}
                      placeholder="Add topic (e.g. ChatGPT – AI prompting and content creation)"
                      className="flex-1 p-2 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                    />
                    <button
                      type="button"
                      onClick={handleAddExploreTopic}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#072B57] hover:bg-[#0A3D78] text-white text-[11px] font-semibold transition cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Topic</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Key Takeaways: Editable Multiple Bullet Points */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-700">
                    Key Takeaways
                  </label>
                  <span className="text-[11px] text-slate-400">
                    Add, edit or remove bullet points
                  </span>
                </div>

                {(editWebinar.whatYouWillLearn || []).length > 0 && (
                  <div className="space-y-1.5">
                    {(editWebinar.whatYouWillLearn || []).map((point, index) => (
                      <div key={index} className="flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 ml-1" />
                        <input
                          type="text"
                          value={point}
                          onChange={(e) => handleUpdateTakeaway(index, e.target.value)}
                          placeholder="Enter key takeaway..."
                          className="flex-1 p-2 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveTakeaway(index)}
                          title="Remove takeaway"
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newTakeaway}
                    onChange={(e) => setNewTakeaway(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTakeaway();
                      }
                    }}
                    placeholder="Add a key takeaway bullet point..."
                    className="flex-1 p-2 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                  />
                  <button
                    type="button"
                    onClick={handleAddTakeaway}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#FF6B00] hover:bg-[#E05E00] text-white text-[11px] font-semibold transition cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Bullet</span>
                  </button>
                </div>
              </div>

              {/* Webinar Cover / Poster Image Upload */}
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Webinar Image / Poster
                </label>
                {editWebinar.posterUrl ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2.5">
                    <div className="relative aspect-[16/9] w-full rounded-lg overflow-hidden bg-slate-200 border border-slate-200">
                      <img
                        src={editWebinar.posterUrl}
                        alt="Webinar cover preview"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500">
                        Displayed on webinar cards, details view, and the homepage popup.
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={uploadingImage}
                          onClick={handleTriggerImagePicker}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#072B57] hover:bg-[#0A3D78] text-white text-[11px] font-semibold transition cursor-pointer disabled:opacity-60"
                        >
                          {uploadingImage ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <>
                              <Upload className="w-3.5 h-3.5" />
                              <span>Replace Image</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={uploadingImage}
                          onClick={() => {
                            setImageUploadError(null);
                            setEditWebinar({ ...editWebinar, posterUrl: '' });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-rose-300 text-slate-600 hover:text-rose-700 text-[11px] font-semibold transition cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={uploadingImage}
                    onClick={handleTriggerImagePicker}
                    className="w-full rounded-xl border-2 border-dashed border-slate-200 hover:border-[#FF6B00] bg-slate-50/70 hover:bg-orange-50/30 p-4 flex flex-col items-center justify-center gap-1.5 text-center transition cursor-pointer disabled:opacity-60"
                  >
                    {uploadingImage ? (
                      <>
                        <RefreshCw className="w-5 h-5 text-[#FF6B00] animate-spin" />
                        <span className="font-semibold text-slate-700">Uploading webinar image...</span>
                      </>
                    ) : (
                      <>
                        <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#072B57]">
                          <Upload className="w-4 h-4 text-[#FF6B00]" />
                        </div>
                        <span className="font-semibold text-slate-700">
                          Click to upload webinar image
                        </span>
                        <span className="text-[11px] text-slate-400">
                          PNG, JPG, WebP, or GIF • Max 10 MB (16:9 recommended)
                        </span>
                      </>
                    )}
                  </button>
                )}
                {imageUploadError && (
                  <p className="mt-1.5 text-[11px] font-medium text-rose-600">
                    {imageUploadError}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Date (Optional)</label>
                  <input
                    type="date"
                    value={
                      editWebinar.date && /^\d{4}-\d{2}-\d{2}$/.test(editWebinar.date)
                        ? editWebinar.date
                        : ''
                    }
                    onChange={(e) => setEditWebinar({ ...editWebinar, date: e.target.value })}
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Time *</label>
                  <select
                    required
                    value={editWebinar.time || ''}
                    onChange={(e) => setEditWebinar({ ...editWebinar, time: e.target.value })}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="" disabled>
                      Select time slot
                    </option>
                    {editWebinar.time && !TIME_SLOT_OPTIONS.includes(editWebinar.time) && (
                      <option value={editWebinar.time}>{editWebinar.time}</option>
                    )}
                    {TIME_SLOT_OPTIONS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Duration</label>
                  <input
                    type="text"
                    value={editWebinar.duration || '60 Minutes'}
                    onChange={(e) => setEditWebinar({ ...editWebinar, duration: e.target.value })}
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Host / Speaker</label>
                  <input
                    type="text"
                    value={editWebinar.host || ''}
                    onChange={(e) => setEditWebinar({ ...editWebinar, host: e.target.value })}
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Type</label>
                  <select
                    value={editWebinar.type || 'free'}
                    onChange={(e) => {
                      const nextType = e.target.value as 'free' | 'paid';
                      setEditWebinar({
                        ...editWebinar,
                        type: nextType,
                        price: nextType === 'free' ? '' : editWebinar.price,
                      });
                    }}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="free">Free Access</option>
                    <option value="paid">Paid Admission</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Price (₹, if paid)</label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    disabled={(editWebinar.type || 'free') === 'free'}
                    value={
                      (editWebinar.type || 'free') === 'free'
                        ? ''
                        : typeof editWebinar.price === 'number'
                        ? String(editWebinar.price)
                        : String(editWebinar.price || '').replace(/[^0-9.]/g, '')
                    }
                    onChange={(e) => setEditWebinar({ ...editWebinar, price: e.target.value })}
                    placeholder="Enter amount in ₹"
                    className="w-full p-2 border border-slate-200 rounded-lg disabled:bg-slate-50 disabled:text-slate-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Live Meeting Link (Optional)
                  </label>
                  <input
                    type="url"
                    value={editWebinar.meeting_url || ''}
                    onChange={(e) => setEditWebinar({ ...editWebinar, meeting_url: e.target.value })}
                    placeholder="https://meet.google.com/..."
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    WhatsApp Group Link (Optional)
                  </label>
                  <input
                    type="url"
                    value={editWebinar.whatsapp_group_url || ''}
                    onChange={(e) =>
                      setEditWebinar({ ...editWebinar, whatsapp_group_url: e.target.value })
                    }
                    placeholder="https://chat.whatsapp.com/..."
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Status</label>
                <select
                  value={editWebinar.status || 'published'}
                  onChange={(e) => setEditWebinar({ ...editWebinar, status: e.target.value as any })}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="published">Published (Visible on /webinars)</option>
                  <option value="draft">Draft (Hidden)</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeEditModal}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploadingImage || saving}
                className="px-4 py-1.5 text-xs font-semibold bg-[#072B57] text-white rounded-lg hover:bg-[#0A3D78] transition cursor-pointer disabled:opacity-60"
              >
                {uploadingImage
                  ? 'Uploading Image...'
                  : saving
                  ? 'Saving...'
                  : 'Save Masterclass'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

