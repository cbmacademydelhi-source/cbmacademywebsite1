import React, { useMemo, useState } from 'react';
import {
  AdminTestimonial,
  saveTestimonial,
  updateTestimonial,
  toggleTestimonialStatus,
  reorderTestimonials,
  deleteTestimonial,
  isValidImageKitVideoUrl,
  isSafeTestimonialThumbnailUrl,
  buildImageKitAutoThumbnailUrl,
  lastAdminApiError,
} from '../../services/adminService';
import {
  Film,
  Search,
  Plus,
  Play,
  Edit2,
  Trash2,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  XCircle,
  Eye,
  EyeOff,
  X,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  Video,
} from 'lucide-react';
import { useScrollLock } from '../../utils/useScrollLock';

interface AdminTestimonialsProps {
  testimonials: AdminTestimonial[];
  onRefresh: () => void;
}

interface TestimonialFormState {
  id?: string;
  student_name: string;
  designation: string;
  video_url: string;
  thumbnail_url: string;
  display_order: number;
  is_active: boolean;
}

export const AdminTestimonials: React.FC<AdminTestimonialsProps> = ({
  testimonials,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [previewItem, setPreviewItem] = useState<AdminTestimonial | null>(null);
  const [previewVideoError, setPreviewVideoError] = useState(false);
  const [formState, setFormState] = useState<TestimonialFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formVideoError, setFormVideoError] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminTestimonial | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useScrollLock(Boolean(previewItem || formState || deleteTarget));

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3800);
  };

  const sortedTestimonials = useMemo(() => {
    return [...testimonials].sort((a, b) => {
      if (a.display_order !== b.display_order) {
        return a.display_order - b.display_order;
      }
      const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
      const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
      return bTime - aTime;
    });
  }, [testimonials]);

  const filteredTestimonials = useMemo(() => {
    return sortedTestimonials.filter((item) => {
      if (statusFilter === 'active' && !item.is_active) return false;
      if (statusFilter === 'inactive' && item.is_active) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          item.student_name.toLowerCase().includes(q) ||
          item.designation.toLowerCase().includes(q) ||
          item.video_url.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [sortedTestimonials, statusFilter, search]);

  const activeCount = useMemo(
    () => testimonials.filter((t) => t.is_active).length,
    [testimonials]
  );
  const inactiveCount = testimonials.length - activeCount;
  const isReorderEnabled = statusFilter === 'all' && !search.trim() && sortedTestimonials.length > 1;

  const getNextDisplayOrder = (): number => {
    if (testimonials.length === 0) return 1;
    const maxOrder = Math.max(...testimonials.map((t) => Number(t.display_order) || 0));
    return maxOrder + 1;
  };

  const openCreateModal = () => {
    setFormError(null);
    setFormVideoError(false);
    setFormState({
      student_name: '',
      designation: '',
      video_url: '',
      thumbnail_url: '',
      display_order: getNextDisplayOrder(),
      is_active: true,
    });
  };

  const openEditModal = (item: AdminTestimonial) => {
    setFormError(null);
    setFormVideoError(false);
    setFormState({
      id: item.id,
      student_name: item.student_name,
      designation: item.designation,
      video_url: item.video_url,
      thumbnail_url: item.thumbnail_url || '',
      display_order: item.display_order,
      is_active: item.is_active,
    });
  };

  const openPreviewModal = (item: AdminTestimonial) => {
    setPreviewVideoError(false);
    setPreviewItem(item);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState) return;
    setFormError(null);

    const cleanName = formState.student_name.trim();
    const cleanDesignation = formState.designation.trim();
    const cleanVideoUrl = formState.video_url.trim();
    const cleanThumbUrl = formState.thumbnail_url.trim();
    const orderNum = Number(formState.display_order);

    if (!cleanName || cleanName.length > 120) {
      setFormError('Student Name is required (up to 120 characters).');
      return;
    }
    if (!cleanDesignation || cleanDesignation.length > 120) {
      setFormError('Designation is required (up to 120 characters).');
      return;
    }
    if (!isValidImageKitVideoUrl(cleanVideoUrl)) {
      setFormError(
        'Enter a valid ImageKit HTTPS video URL ending in .mp4, .webm, .mov, .m4v, .m3u8, .ogg, or .ogv (e.g. https://ik.imagekit.io/your_id/video.mp4).'
      );
      return;
    }
    if (cleanThumbUrl && !isSafeTestimonialThumbnailUrl(cleanThumbUrl)) {
      setFormError('Thumbnail URL must be a valid public HTTPS image URL.');
      return;
    }
    if (!Number.isFinite(orderNum) || orderNum < 0) {
      setFormError('Display Order must be a non-negative integer.');
      return;
    }

    setActionLoading(true);
    try {
      const payload = {
        student_name: cleanName,
        designation: cleanDesignation,
        video_url: cleanVideoUrl,
        thumbnail_url: cleanThumbUrl || null,
        display_order: Math.floor(orderNum),
        is_active: formState.is_active,
      };

      const saved = formState.id
        ? await updateTestimonial(formState.id, payload)
        : await saveTestimonial(payload);

      if (saved) {
        showToast(
          'success',
          formState.id
            ? `Updated testimonial for ${saved.student_name}.`
            : `Added testimonial for ${saved.student_name}.`
        );
        setFormState(null);
        onRefresh();
      } else {
        setFormError(lastAdminApiError || 'Failed to save testimonial.');
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleActive = async (item: AdminTestimonial) => {
    setBusyId(item.id);
    try {
      const nextActive = !item.is_active;
      const updated = await toggleTestimonialStatus(item.id, nextActive);
      if (updated) {
        showToast(
          'success',
          `${item.student_name} is now ${nextActive ? 'Active (Visible on website)' : 'Inactive (Hidden)'}.`
        );
        if (previewItem?.id === item.id) {
          setPreviewItem(updated);
        }
        onRefresh();
      } else {
        showToast('error', lastAdminApiError || 'Failed to update testimonial status.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setActionLoading(true);
    setBusyId(target.id);
    try {
      const ok = await deleteTestimonial(target.id);
      if (ok) {
        showToast('success', `Deleted testimonial for ${target.student_name}.`);
        setDeleteTarget(null);
        if (previewItem?.id === target.id) {
          setPreviewItem(null);
        }
        onRefresh();
      } else {
        showToast('error', lastAdminApiError || 'Failed to delete testimonial.');
      }
    } finally {
      setActionLoading(false);
      setBusyId(null);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= sortedTestimonials.length) return;

    const reordered = [...sortedTestimonials];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    const orderedIds = reordered.map((t) => t.id);

    setBusyId(moved.id);
    try {
      const ok = await reorderTestimonials(orderedIds);
      if (ok) {
        showToast('success', 'Display order updated.');
        onRefresh();
      } else {
        showToast('error', lastAdminApiError || 'Failed to reorder testimonials.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const getPosterForItem = (item: Pick<AdminTestimonial, 'video_url' | 'thumbnail_url'>): string => {
    if (item.thumbnail_url && isSafeTestimonialThumbnailUrl(item.thumbnail_url)) {
      return item.thumbnail_url;
    }
    return buildImageKitAutoThumbnailUrl(item.video_url);
  };

  const formVideoValid = Boolean(formState && isValidImageKitVideoUrl(formState.video_url));
  const formPosterPreview = formState
    ? formState.thumbnail_url.trim() && isSafeTestimonialThumbnailUrl(formState.thumbnail_url)
      ? formState.thumbnail_url.trim()
      : buildImageKitAutoThumbnailUrl(formState.video_url)
    : '';

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-lg shadow-lg text-sm font-medium flex items-center gap-2 border transition-all ${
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

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Film className="w-6 h-6 text-[#072B57]" />
            Student Video Testimonials
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Manage ImageKit student testimonial videos, display order, and active visibility.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#FF6B00] hover:bg-[#E05E00] text-white text-sm font-semibold rounded-lg shadow-sm transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Testimonial
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Total Testimonials
            </p>
            <p className="text-2xl font-extrabold text-[#072B57] mt-1">{testimonials.length}</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-[#072B57] flex items-center justify-center">
            <Video className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Active (Live)
            </p>
            <p className="text-2xl font-extrabold text-emerald-600 mt-1">{activeCount}</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Eye className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Inactive (Hidden)
            </p>
            <p className="text-2xl font-extrabold text-slate-600 mt-1">{inactiveCount}</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center">
            <EyeOff className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by student name, designation, or ImageKit URL..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]"
          />
        </div>

        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg shrink-0">
          {(['all', 'active', 'inactive'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize transition cursor-pointer ${
                statusFilter === tab
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* Reorder hint when filtered */}
      {(statusFilter !== 'all' || search.trim()) && testimonials.length > 1 && (
        <div className="text-xs text-slate-500 px-1">
          Clear search and set filter to <span className="font-semibold text-slate-700">All</span> to use quick up/down reordering.
        </div>
      )}

      {/* Testimonials List (Empty State / Desktop Table / Mobile Cards) */}
      {filteredTestimonials.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-10 text-center">
          <div className="w-12 h-12 rounded-xl bg-orange-50 text-[#FF6B00] flex items-center justify-center mx-auto mb-3">
            <Film className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900">
            {testimonials.length === 0
              ? 'No Student Testimonials Yet'
              : 'No Matching Testimonials'}
          </h3>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            {testimonials.length === 0
              ? 'Add your first ImageKit student video testimonial to start managing reviews.'
              : 'Try adjusting your search query or status filter.'}
          </p>
          {testimonials.length === 0 && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-[#072B57] hover:bg-[#0A3D78] text-white text-xs font-semibold rounded-lg transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add First Testimonial
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Table View */}
          <div className="hidden md:block bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-slate-600">
                <thead className="bg-slate-50 text-xs uppercase font-semibold text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3.5 w-24">Order</th>
                    <th className="px-4 py-3.5 w-32">Preview</th>
                    <th className="px-4 py-3.5">Student &amp; Designation</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTestimonials.map((item, idx) => {
                    const poster = getPosterForItem(item);
                    const isRowBusy = busyId === item.id;
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/80 transition">
                        {/* Display Order & Reorder Controls */}
                        <td className="px-4 py-3.5 align-middle">
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center justify-center min-w-[28px] h-7 px-1.5 rounded-md bg-slate-100 text-[#072B57] font-mono font-bold text-xs">
                              #{item.display_order}
                            </span>
                            {isReorderEnabled && (
                              <div className="flex flex-col gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0 || isRowBusy}
                                  onClick={() => handleMove(idx, -1)}
                                  title="Move Up"
                                  className="p-0.5 rounded text-slate-400 hover:text-[#072B57] hover:bg-slate-200/70 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === filteredTestimonials.length - 1 || isRowBusy}
                                  onClick={() => handleMove(idx, 1)}
                                  title="Move Down"
                                  className="p-0.5 rounded text-slate-400 hover:text-[#072B57] hover:bg-slate-200/70 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Thumbnail / Video Preview Trigger */}
                        <td className="px-4 py-3.5 align-middle">
                          <button
                            type="button"
                            onClick={() => openPreviewModal(item)}
                            className="relative w-24 h-14 rounded-lg overflow-hidden bg-slate-900 border border-slate-200 group flex items-center justify-center cursor-pointer"
                            title="Preview Video"
                          >
                            {poster ? (
                              <img
                                src={poster}
                                alt={`${item.student_name} video thumbnail`}
                                className="w-full h-full object-cover opacity-85 group-hover:opacity-100 transition"
                                loading="lazy"
                              />
                            ) : (
                              <Film className="w-5 h-5 text-slate-500" />
                            )}
                            <span className="absolute inset-0 flex items-center justify-center bg-slate-900/35 group-hover:bg-slate-900/20 transition">
                              <span className="w-7 h-7 rounded-full bg-[#FF6B00] text-white flex items-center justify-center shadow-md group-hover:scale-105 transition">
                                <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                              </span>
                            </span>
                          </button>
                        </td>

                        {/* Student Name, Designation & Video URL */}
                        <td className="px-4 py-3.5 align-middle max-w-sm">
                          <div className="font-semibold text-slate-900">{item.student_name}</div>
                          <div className="text-xs text-slate-500 mt-0.5">{item.designation}</div>
                          <div
                            className="text-[11px] font-mono text-slate-400 truncate mt-1 max-w-xs"
                            title={item.video_url}
                          >
                            {item.video_url}
                          </div>
                        </td>

                        {/* Status Badge */}
                        <td className="px-4 py-3.5 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                              item.is_active
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {item.is_active ? (
                              <Eye className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                            )}
                            {item.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>

                        {/* Actions */}
                        <td className="px-5 py-3.5 align-middle text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openPreviewModal(item)}
                              className="p-1.5 text-slate-500 hover:text-[#072B57] hover:bg-slate-100 rounded-lg transition cursor-pointer"
                              title="Preview Video"
                            >
                              <Play className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                              title="Edit Testimonial"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => handleToggleActive(item)}
                              className={`p-1.5 rounded-lg transition cursor-pointer disabled:opacity-50 ${
                                item.is_active
                                  ? 'text-amber-600 hover:bg-amber-50'
                                  : 'text-emerald-600 hover:bg-emerald-50'
                              }`}
                              title={item.is_active ? 'Deactivate Testimonial' : 'Activate Testimonial'}
                            >
                              {isRowBusy ? (
                                <RefreshCw className="w-4 h-4 animate-spin" />
                              ) : item.is_active ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => setDeleteTarget(item)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer disabled:opacity-50"
                              title="Delete Testimonial"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Responsive Card View */}
          <div className="md:hidden space-y-3">
            {filteredTestimonials.map((item, idx) => {
              const poster = getPosterForItem(item);
              const isRowBusy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3"
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => openPreviewModal(item)}
                      className="relative w-24 h-16 rounded-lg overflow-hidden bg-slate-900 border border-slate-200 shrink-0 flex items-center justify-center cursor-pointer"
                      title="Preview Video"
                    >
                      {poster ? (
                        <img
                          src={poster}
                          alt={`${item.student_name} thumbnail`}
                          className="w-full h-full object-cover opacity-85"
                          loading="lazy"
                        />
                      ) : (
                        <Film className="w-5 h-5 text-slate-500" />
                      )}
                      <span className="absolute inset-0 flex items-center justify-center bg-slate-900/30">
                        <span className="w-7 h-7 rounded-full bg-[#FF6B00] text-white flex items-center justify-center shadow">
                          <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                        </span>
                      </span>
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-[#072B57] font-mono font-bold text-[11px]">
                          #{item.display_order}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            item.is_active
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {item.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <h4 className="font-bold text-sm text-slate-900 truncate mt-1">
                        {item.student_name}
                      </h4>
                      <p className="text-xs text-slate-500 truncate">{item.designation}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                    <div className="flex items-center gap-1">
                      {isReorderEnabled && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0 || isRowBusy}
                            onClick={() => handleMove(idx, -1)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
                            title="Move Up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === filteredTestimonials.length - 1 || isRowBusy}
                            onClick={() => handleMove(idx, 1)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
                            title="Move Down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => handleToggleActive(item)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50 ${
                          item.is_active
                            ? 'text-amber-700 bg-amber-50'
                            : 'text-emerald-700 bg-emerald-50'
                        }`}
                      >
                        {item.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => setDeleteTarget(item)}
                        className="p-1.5 text-rose-600 bg-rose-50 rounded-lg cursor-pointer disabled:opacity-50"
                        title="Delete Testimonial"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Video Preview Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <span className="text-[11px] font-bold text-[#FF6B00] uppercase tracking-wider">
                  Testimonial Video Preview
                </span>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">
                  {previewItem.student_name}
                </h3>
                <p className="text-xs text-slate-500">{previewItem.designation}</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="Close Preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 rounded-xl overflow-hidden bg-slate-950 border border-slate-200 aspect-video flex items-center justify-center">
              {previewVideoError ? (
                <div className="p-6 text-center text-slate-300 space-y-2">
                  <AlertTriangle className="w-7 h-7 text-amber-400 mx-auto" />
                  <p className="text-sm font-semibold">Unable to play video stream</p>
                  <p className="text-xs text-slate-400">
                    Verify that the ImageKit video URL is publicly accessible and uses a browser-supported format (MP4/WebM).
                  </p>
                </div>
              ) : (
                <video
                  key={previewItem.video_url}
                  src={previewItem.video_url}
                  poster={getPosterForItem(previewItem) || undefined}
                  controls
                  playsInline
                  preload="metadata"
                  onError={() => setPreviewVideoError(true)}
                  className="w-full h-full object-contain bg-black"
                />
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-slate-100 font-mono font-bold text-[#072B57]">
                  Order #{previewItem.display_order}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full font-semibold ${
                    previewItem.is_active
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  {previewItem.is_active ? 'Active' : 'Inactive'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const current = previewItem;
                    setPreviewItem(null);
                    openEditModal(current);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-[#072B57] bg-slate-100 hover:bg-slate-200 rounded-lg transition cursor-pointer"
                >
                  Edit Details
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="px-4 py-1.5 text-xs font-semibold bg-[#072B57] text-white rounded-lg hover:bg-[#0A3D78] transition cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Testimonial Modal */}
      {formState && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !actionLoading && setFormState(null)}
        >
          <form
            onSubmit={handleFormSubmit}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {formState.id ? 'Edit Student Testimonial' : 'Add Student Testimonial'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Provide student details and an HTTPS ImageKit video URL.
                </p>
              </div>
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setFormState(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-start gap-2">
                <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <div className="py-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Student Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={formState.student_name}
                    onChange={(e) =>
                      setFormState({ ...formState, student_name: e.target.value })
                    }
                    placeholder="e.g. Ayesha Khan"
                    className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Designation *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={formState.designation}
                    onChange={(e) =>
                      setFormState({ ...formState, designation: e.target.value })
                    }
                    placeholder="e.g. Performance Marketer / Batch 2026"
                    className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  ImageKit Video URL *
                </label>
                <input
                  type="url"
                  required
                  value={formState.video_url}
                  onChange={(e) => {
                    setFormVideoError(false);
                    setFormState({ ...formState, video_url: e.target.value });
                  }}
                  placeholder="https://ik.imagekit.io/your_account_id/student-review.mp4"
                  className="w-full p-2.5 font-mono text-[11px] border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Must be an HTTPS ImageKit URL ending in .mp4, .webm, .mov, .m4v, .m3u8, .ogg, or .ogv.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-slate-700">
                    Thumbnail URL (Optional)
                  </label>
                  {formVideoValid && (
                    <button
                      type="button"
                      onClick={() =>
                        setFormState({
                          ...formState,
                          thumbnail_url: buildImageKitAutoThumbnailUrl(formState.video_url),
                        })
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF6B00] hover:underline cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      Auto-fill ImageKit Thumbnail
                    </button>
                  )}
                </div>
                <input
                  type="url"
                  value={formState.thumbnail_url}
                  onChange={(e) =>
                    setFormState({ ...formState, thumbnail_url: e.target.value })
                  }
                  placeholder="https://ik.imagekit.io/your_account_id/video.mp4/ik-thumbnail.jpg"
                  className="w-full p-2.5 font-mono text-[11px] border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Display Order *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={formState.display_order}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        display_order: Math.max(0, parseInt(e.target.value || '0', 10) || 0),
                      })
                    }
                    className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Status</label>
                  <select
                    value={formState.is_active ? 'active' : 'inactive'}
                    onChange={(e) =>
                      setFormState({ ...formState, is_active: e.target.value === 'active' })
                    }
                    className="w-full p-2.5 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#072B57]"
                  >
                    <option value="active">Active (Visible on Website)</option>
                    <option value="inactive">Inactive (Hidden)</option>
                  </select>
                </div>
              </div>

              {/* Live Video Preview inside Form */}
              {formVideoValid && (
                <div className="pt-1">
                  <div className="text-[11px] font-semibold text-slate-600 mb-1.5 flex items-center justify-between">
                    <span>Live Video Preview</span>
                    <span className="text-emerald-600 font-semibold">Valid ImageKit URL</span>
                  </div>
                  <div className="rounded-xl overflow-hidden bg-slate-950 border border-slate-200 aspect-video flex items-center justify-center">
                    {formVideoError ? (
                      <div className="p-4 text-center text-slate-300 text-xs">
                        Video preview could not load. Double-check the ImageKit path.
                      </div>
                    ) : (
                      <video
                        key={formState.video_url}
                        src={formState.video_url.trim()}
                        poster={formPosterPreview || undefined}
                        controls
                        playsInline
                        preload="metadata"
                        onError={() => setFormVideoError(true)}
                        className="w-full h-full object-contain bg-black"
                      />
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setFormState(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#072B57] text-white rounded-lg hover:bg-[#0A3D78] transition disabled:opacity-50 cursor-pointer"
              >
                {actionLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                {formState.id ? 'Save Changes' : 'Create Testimonial'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !actionLoading && setDeleteTarget(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Delete Testimonial?</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Are you sure you want to permanently delete the testimonial for{' '}
                  <span className="font-bold text-slate-900">{deleteTarget.student_name}</span>? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition disabled:opacity-50 cursor-pointer"
              >
                {actionLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
