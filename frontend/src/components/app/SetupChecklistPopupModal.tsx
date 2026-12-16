import React, { useState, useEffect, useRef } from 'react';
import {
  Clock,
  CheckCircle2,
  Copy,
  Image as ImageIcon,
  Paperclip,
  Trash2,
  Download,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import {
  SimpleChecklistResponse,
  SimpleChecklistStep,
  SetupChecklistFileAttachment,
} from '../../types/setupRestaurant';
import { setupRestaurantService } from '../../services/setupRestaurantService';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Alert } from '../ui/Alert';
import { copyToClipboard, copyImageToClipboard } from '../../utils/clipboard';
import { formatDateDDMMYYYY } from '../../utils/dateFormat';

interface SetupChecklistPopupModalProps {
  isOpen: boolean;
  restaurantId: number | null;
  restaurantName?: string;
  onClose: () => void;
  onSaved: (updated: SimpleChecklistResponse) => void;
}

const formatDisplayDateTime = (dtStr?: string | null): string => {
  if (!dtStr) return '';
  try {
    const d = new Date(dtStr);
    if (isNaN(d.getTime())) return dtStr;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const mins = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${mins}`;
  } catch {
    return dtStr;
  }
};

const isImageAttachmentUrl = (url: string, name?: string): boolean => {
  const target = `${name || ''} ${url || ''}`.toLowerCase();
  return /\.(png|jpe?g|gif|webp|bmp|svg)(\?|#|$)/i.test(target);
};

/**
 * Popup Checklist Setup NH Mới theo phong cách gọn nhẹ giống PIM:
 * - Gồm đúng 8 hạng mục cố định.
 * - Mỗi hạng mục chỉ có 2 trạng thái: Chưa Hoàn Thành / Hoàn Thành.
 * - Mỗi ô có thêm vùng nhập ghi chú + đính kèm ảnh (Ctrl+V / tải lên) + file đính kèm và nút copy bằng chứng.
 */
export const SetupChecklistPopupModal: React.FC<SetupChecklistPopupModalProps> = ({
  isOpen,
  restaurantId,
  restaurantName,
  onClose,
  onSaved,
}) => {
  const [data, setData] = useState<SimpleChecklistResponse | null>(null);
  const [steps, setSteps] = useState<SimpleChecklistStep[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [uploadingStepOrder, setUploadingStepOrder] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copiedHint, setCopiedHint] = useState<string>('');

  // Image preview modal state (đóng LIFO theo Modal Stack)
  const [previewImages, setPreviewImages] = useState<string[]>([]);
  const [previewIndex, setPreviewIndex] = useState<number>(0);
  const [previewTitle, setPreviewTitle] = useState<string>('');

  // Shared hidden file inputs theo bước đang chọn upload
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeUploadStepRef = useRef<number | null>(null);

  useEffect(() => {
    if (!copiedHint) return;
    const t = setTimeout(() => setCopiedHint(''), 2800);
    return () => clearTimeout(t);
  }, [copiedHint]);

  useEffect(() => {
    if (!isOpen || !restaurantId) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErrorMsg('');
    setCopiedHint('');
    setupRestaurantService
      .getSimpleChecklist(restaurantId)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setSteps(
          (res.steps || []).map((st) => ({
            ...st,
            note: st.note || '',
            images: Array.isArray(st.images) ? [...st.images] : [],
            files: Array.isArray(st.files) ? [...st.files] : [],
          }))
        );
      })
      .catch((err: any) => {
        if (cancelled) return;
        setErrorMsg(err?.response?.data?.detail || err?.message || 'Không thể tải danh sách checklist.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, restaurantId]);

  const completedCount = steps.filter((s) => s.is_completed).length;
  const totalCount = steps.length || 8;
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  const handleToggleStep = (stepOrder: number, value: boolean) => {
    setSteps((prev) =>
      prev.map((s) => (s.step_order === stepOrder ? { ...s, is_completed: value } : s))
    );
  };

  const handleCompleteAll8 = () => {
    setSteps((prev) => prev.map((s) => ({ ...s, is_completed: true })));
  };

  const handleNoteChange = (stepOrder: number, note: string) => {
    setSteps((prev) => prev.map((s) => (s.step_order === stepOrder ? { ...s, note } : s)));
  };

  const handleUploadForStep = async (
    stepOrder: number,
    fileList: FileList | File[],
    treatAllAsImages: boolean
  ) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;

    setUploadingStepOrder(stepOrder);
    setErrorMsg('');
    try {
      const res = await setupRestaurantService.uploadChecklistFiles(arr);
      const uploaded = res.files || [];
      setSteps((prev) =>
        prev.map((st) => {
          if (st.step_order !== stepOrder) return st;
          const nextImages = [...st.images];
          const nextFiles = [...st.files];
          uploaded.forEach((f) => {
            if (treatAllAsImages || isImageAttachmentUrl(f.url, f.name)) {
              if (!nextImages.includes(f.url)) nextImages.push(f.url);
            } else {
              nextFiles.push(f);
            }
          });
          return { ...st, images: nextImages, files: nextFiles };
        })
      );
      setCopiedHint(`Đã tải lên ${uploaded.length} tệp cho bước #${stepOrder}`);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.detail || err?.message || 'Lỗi tải lên tệp đính kèm.');
    } finally {
      setUploadingStepOrder(null);
    }
  };

  const handlePasteInStep = async (stepOrder: number, e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          const ext = (item.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
          imageFiles.push(new File([blob], `clipboard_${Date.now()}.${ext}`, { type: item.type }));
        }
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      await handleUploadForStep(stepOrder, imageFiles, true);
    }
  };

  const handleRemoveImage = (stepOrder: number, idx: number) => {
    setSteps((prev) =>
      prev.map((st) =>
        st.step_order === stepOrder
          ? { ...st, images: st.images.filter((_, i) => i !== idx) }
          : st
      )
    );
  };

  const handleRemoveFile = (stepOrder: number, idx: number) => {
    setSteps((prev) =>
      prev.map((st) =>
        st.step_order === stepOrder
          ? { ...st, files: st.files.filter((_, i) => i !== idx) }
          : st
      )
    );
  };

  const handleCopyStepNote = async (text: string) => {
    const ok = await copyToClipboard(text);
    setCopiedHint(ok ? 'Đã copy ghi chú!' : 'Không thể copy ghi chú.');
  };

  const handleCopyStepEvidence = async (st: SimpleChecklistStep) => {
    const lines: string[] = [`${st.step_order}. ${st.title}`];
    if (st.note.trim()) {
      lines.push(`Ghi chú: ${st.note.trim()}`);
    }
    if (st.images.length > 0) {
      lines.push(`Ảnh đính kèm (${st.images.length}):`);
      st.images.forEach((u) => lines.push(`${window.location.origin}${u}`));
    }
    if (st.files.length > 0) {
      lines.push(`File đính kèm (${st.files.length}):`);
      st.files.forEach((f: SetupChecklistFileAttachment) =>
        lines.push(`${f.name}: ${window.location.origin}${f.url}`)
      );
    }
    const ok = await copyToClipboard(lines.join('\n'));
    setCopiedHint(ok ? 'Đã copy toàn bộ bằng chứng!' : 'Không thể copy bằng chứng.');
  };

  const handleCopyImage = async (imgUrl: string) => {
    const fullUrl = imgUrl.startsWith('http') ? imgUrl : `${window.location.origin}${imgUrl}`;
    const result = await copyImageToClipboard(fullUrl);
    if (result === 'image') {
      setCopiedHint('Đã copy hình ảnh vào Clipboard! (Có thể Ctrl+V thẳng)');
    } else if (result === 'url') {
      setCopiedHint('Trình duyệt chỉ hỗ trợ copy link ảnh!');
    } else {
      setCopiedHint('Không thể copy hình ảnh.');
    }
  };

  const handleCopyFileLink = async (fileUrl: string) => {
    const fullUrl = fileUrl.startsWith('http') ? fileUrl : `${window.location.origin}${fileUrl}`;
    const ok = await copyToClipboard(fullUrl);
    setCopiedHint(ok ? 'Đã copy đường dẫn file!' : 'Không thể copy đường dẫn.');
  };

  const handleSave = async () => {
    if (!restaurantId) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const updated = await setupRestaurantService.saveSimpleChecklist(
        restaurantId,
        steps.map((s) => ({
          id: s.id,
          step_order: s.step_order,
          is_completed: s.is_completed,
          note: s.note,
          images: s.images,
          files: s.files,
        }))
      );
      onSaved(updated);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.detail || err?.message || 'Không thể lưu cập nhật checklist.');
    } finally {
      setSaving(false);
    }
  };

  const displayResName = data?.restaurant_name || restaurantName || '';
  const allCompletedNow = completedCount === totalCount && totalCount > 0;

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={() => !saving && onClose()}
        title={`Cập Nhật Checklist Setup: ${displayResName}`}
        maxWidth="760px"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ fontSize: '12px', fontWeight: 600, color: allCompletedNow ? '#15803d' : 'var(--text-secondary)' }}>
              Tiến độ: {completedCount}/{totalCount} mục ({progressPct}%)
              {allCompletedNow ? ' — Đủ điều kiện Đã Hoàn Thành' : ''}
            </div>
            <div style={{ display: 'flex', gap: '10px' }}>
              <Button variant="outline" onClick={onClose} disabled={saving}>
                Hủy
              </Button>
              <Button
                variant="primary"
                onClick={handleSave}
                disabled={saving || loading || uploadingStepOrder !== null}
              >
                {saving ? 'Đang lưu...' : '✓ Lưu Cập Nhật'}
              </Button>
            </div>
          </div>
        }
      >
        {/* Hidden shared file inputs */}
        <input
          ref={imageInputRef}
          type="file"
          multiple
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const targetStep = activeUploadStepRef.current;
            if (targetStep !== null && e.target.files && e.target.files.length > 0) {
              handleUploadForStep(targetStep, e.target.files, true);
            }
            e.target.value = '';
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            const targetStep = activeUploadStepRef.current;
            if (targetStep !== null && e.target.files && e.target.files.length > 0) {
              handleUploadForStep(targetStep, e.target.files, false);
            }
            e.target.value = '';
          }}
        />

        {loading ? (
          <div style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
            <RefreshCw size={28} className="animate-spin" style={{ color: 'var(--color-primary)' }} />
            <span>Đang tải 8 hạng mục checklist setup...</span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {errorMsg && <Alert type="error" message={errorMsg} />}

            {copiedHint && (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: '6px',
                  backgroundColor: '#ECFDF5',
                  border: '1px solid #A7F3D0',
                  color: '#065F46',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                ✓ {copiedHint}
              </div>
            )}

            {/* Thẻ thông tin tóm tắt NH kiểu PIM */}
            {data && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-secondary)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '12px',
                  flexWrap: 'wrap',
                  fontSize: '12.5px',
                  lineHeight: 1.55,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <div>
                    <strong>Nhà hàng:</strong> {data.restaurant_name} ({data.brand || 'GGG'})
                  </div>
                  <div>
                    <strong>IT phụ trách:</strong> {data.it_phutrach || 'Chưa phân công'} &nbsp;|&nbsp;{' '}
                    <strong>AM:</strong> {data.am_phutrach || '—'}
                  </div>
                  <div>
                    <strong>Dự kiến khai trương:</strong>{' '}
                    {data.ngay_dukien_khaitruong ? formatDateDDMMYYYY(data.ngay_dukien_khaitruong) : '—'}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
                  <span
                    style={{
                      padding: '3px 10px',
                      borderRadius: '999px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      backgroundColor: allCompletedNow ? '#DCFCE7' : '#FEF3C7',
                      color: allCompletedNow ? '#15803D' : '#92400E',
                      border: `1px solid ${allCompletedNow ? '#86EFAC' : '#FDE68A'}`,
                    }}
                  >
                    {allCompletedNow ? '✓ Đã Hoàn Thành (8/8)' : `⏳ Mới - Đang Setup (${completedCount}/${totalCount})`}
                  </span>
                </div>
              </div>
            )}

            {/* Ghi chú quy tắc & Nút hoàn thành nhanh kiểu PIM */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div
                style={{
                  flex: 1,
                  minWidth: '240px',
                  padding: '8px 12px',
                  borderRadius: '6px',
                  backgroundColor: '#FFFBEB',
                  border: '1px solid #FDE68A',
                  color: '#92400E',
                  fontSize: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <AlertCircle size={14} style={{ flexShrink: 0, color: '#D97706' }} />
                <span>
                  Chỉ chuyển qua tab <strong>Đã Hoàn Thành</strong> khi cả <strong>8/8 mục</strong> đều Hoàn Thành.
                </span>
              </div>

              <button
                type="button"
                onClick={handleCompleteAll8}
                style={{
                  border: '1px dashed var(--color-success-border)',
                  color: 'var(--color-success)',
                  backgroundColor: 'var(--color-success-bg)',
                  cursor: 'pointer',
                  padding: '7px 12px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  whiteSpace: 'nowrap',
                }}
              >
                <CheckCircle2 size={14} />
                <span>Hoàn thành cả 8 mục</span>
              </button>
            </div>

            {/* Danh sách 8 hạng mục checklist kiểu PIM */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {steps.map((step) => {
                const isUploadingThis = uploadingStepOrder === step.step_order;
                const hasEvidence =
                  step.note.trim().length > 0 || step.images.length > 0 || step.files.length > 0;

                return (
                  <div
                    key={step.step_order}
                    onPaste={(e) => handlePasteInStep(step.step_order, e)}
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      border: `1px solid ${step.is_completed ? '#86EFAC' : 'var(--border-color)'}`,
                      backgroundColor: 'var(--bg-primary)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    {/* Tiêu đề mục + thông tin người hoàn thành */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--text-primary)' }}>
                        {step.step_order}. {step.title}
                      </span>
                      {step.is_completed && step.completed_by && (
                        <span style={{ fontSize: '11px', color: '#15803d', fontWeight: 600 }}>
                          ✓ {step.completed_by}
                          {step.completed_at ? ` • ${formatDisplayDateTime(step.completed_at)}` : ''}
                        </span>
                      )}
                    </div>

                    {/* 2 nút chọn trạng thái: Chưa Hoàn Thành / Hoàn Thành (y hệt PIM) */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <button
                        type="button"
                        onClick={() => handleToggleStep(step.step_order, false)}
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          border: `2px solid ${!step.is_completed ? 'var(--color-primary)' : 'var(--border-color)'}`,
                          backgroundColor: !step.is_completed ? 'var(--color-primary-subtle)' : 'var(--bg-primary)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          fontWeight: !step.is_completed ? 700 : 500,
                          fontSize: '12.5px',
                          color: 'var(--text-primary)',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <Clock
                          size={16}
                          style={{ color: !step.is_completed ? 'var(--color-primary-hover)' : 'var(--text-muted)' }}
                        />
                        <span>Chưa Hoàn Thành</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleToggleStep(step.step_order, true)}
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          border: `2px solid ${step.is_completed ? 'var(--color-success)' : 'var(--border-color)'}`,
                          backgroundColor: step.is_completed ? 'var(--color-success-bg)' : 'var(--bg-primary)',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          fontWeight: step.is_completed ? 700 : 500,
                          fontSize: '12.5px',
                          color: step.is_completed ? 'var(--color-success-text)' : 'var(--text-primary)',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <CheckCircle2
                          size={16}
                          style={{ color: step.is_completed ? 'var(--color-success)' : 'var(--text-muted)' }}
                        />
                        <span>Hoàn Thành</span>
                      </button>
                    </div>

                    {/* Ô ghi chú + đính kèm ảnh / file cho bước này */}
                    <div
                      style={{
                        padding: '10px',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-secondary)',
                        border: '1px solid var(--border-color)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-secondary)' }}>
                          Ghi chú &amp; Đính kèm (Ảnh / File)
                        </span>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          {step.note.trim() && (
                            <button
                              type="button"
                              onClick={() => handleCopyStepNote(step.note)}
                              style={{
                                fontSize: '11px',
                                fontWeight: 600,
                                color: 'var(--text-primary)',
                                backgroundColor: 'var(--bg-primary)',
                                border: '1px solid var(--border-color)',
                                borderRadius: '4px',
                                padding: '2px 7px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <Copy size={11} />
                              <span>Copy note</span>
                            </button>
                          )}
                          {hasEvidence && (
                            <button
                              type="button"
                              onClick={() => handleCopyStepEvidence(step)}
                              style={{
                                fontSize: '11px',
                                fontWeight: 600,
                                color: '#1D4ED8',
                                backgroundColor: '#EFF6FF',
                                border: '1px solid #BFDBFE',
                                borderRadius: '4px',
                                padding: '2px 7px',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <Copy size={11} />
                              <span>Copy bằng chứng</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <textarea
                        rows={2}
                        value={step.note}
                        onChange={(e) => handleNoteChange(step.step_order, e.target.value)}
                        onPaste={(e) => handlePasteInStep(step.step_order, e)}
                        placeholder={`Ghi chú cho mục ${step.step_order}... (Ctrl+V để dán ảnh trực tiếp)`}
                        style={{
                          width: '100%',
                          padding: '7px 10px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-primary)',
                          color: 'var(--text-primary)',
                          fontSize: '12px',
                          lineHeight: 1.45,
                          resize: 'vertical',
                          outline: 'none',
                          fontFamily: 'inherit',
                        }}
                      />

                      {/* Nút thêm ảnh / file */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          disabled={isUploadingThis}
                          onClick={() => {
                            activeUploadStepRef.current = step.step_order;
                            imageInputRef.current?.click();
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 9px',
                            borderRadius: '5px',
                            border: '1px solid #FCA5A5',
                            backgroundColor: 'var(--bg-primary)',
                            color: '#B91C1C',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            cursor: isUploadingThis ? 'wait' : 'pointer',
                          }}
                        >
                          <ImageIcon size={13} />
                          <span>{isUploadingThis ? 'Đang tải...' : '+ Thêm Ảnh (Ctrl+V)'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isUploadingThis}
                          onClick={() => {
                            activeUploadStepRef.current = step.step_order;
                            fileInputRef.current?.click();
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 9px',
                            borderRadius: '5px',
                            border: '1px solid #93C5FD',
                            backgroundColor: 'var(--bg-primary)',
                            color: '#1D4ED8',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            cursor: isUploadingThis ? 'wait' : 'pointer',
                          }}
                        >
                          <Paperclip size={13} />
                          <span>{isUploadingThis ? 'Đang tải...' : '+ Đính Kèm File'}</span>
                        </button>
                      </div>

                      {/* Danh sách hình ảnh đã đính kèm */}
                      {step.images.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
                          {step.images.map((imgUrl, idx) => (
                            <div
                              key={`${imgUrl}-${idx}`}
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                gap: '4px',
                                width: '88px',
                              }}
                            >
                              <div
                                style={{
                                  position: 'relative',
                                  width: '88px',
                                  height: '68px',
                                  borderRadius: '6px',
                                  border: '1px solid var(--border-color)',
                                  overflow: 'hidden',
                                  backgroundColor: '#F8FAFC',
                                }}
                              >
                                <img
                                  src={imgUrl}
                                  alt={`Bước ${step.step_order} - ảnh ${idx + 1}`}
                                  onClick={() => {
                                    setPreviewImages(step.images);
                                    setPreviewIndex(idx);
                                    setPreviewTitle(`${step.step_order}. ${step.title}`);
                                  }}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover', cursor: 'zoom-in' }}
                                />
                                <button
                                  type="button"
                                  title="Xóa ảnh"
                                  onClick={() => handleRemoveImage(step.step_order, idx)}
                                  style={{
                                    position: 'absolute',
                                    top: '3px',
                                    right: '3px',
                                    width: '18px',
                                    height: '18px',
                                    borderRadius: '50%',
                                    border: 'none',
                                    backgroundColor: 'rgba(220,38,38,0.9)',
                                    color: '#fff',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <Trash2 size={10} />
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleCopyImage(imgUrl)}
                                style={{
                                  width: '100%',
                                  padding: '2px 4px',
                                  borderRadius: '4px',
                                  border: '1px solid var(--border-color)',
                                  backgroundColor: 'var(--bg-primary)',
                                  color: 'var(--text-primary)',
                                  fontSize: '10.5px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  gap: '3px',
                                }}
                              >
                                <Copy size={10} />
                                <span>Copy ảnh</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Danh sách file đính kèm */}
                      {step.files.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '4px' }}>
                          {step.files.map((f, idx) => (
                            <div
                              key={`${f.url}-${idx}`}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '8px',
                                padding: '5px 8px',
                                borderRadius: '5px',
                                border: '1px solid var(--border-color)',
                                backgroundColor: 'var(--bg-primary)',
                                fontSize: '11.5px',
                              }}
                            >
                              <a
                                href={f.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  color: '#1D4ED8',
                                  fontWeight: 600,
                                  textDecoration: 'none',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '5px',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                <Paperclip size={12} />
                                <span>{f.name}</span>
                                <ExternalLink size={11} />
                                {f.size ? (
                                  <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                                    ({(f.size / 1024).toFixed(1)} KB)
                                  </span>
                                ) : null}
                              </a>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                                <button
                                  type="button"
                                  onClick={() => handleCopyFileLink(f.url)}
                                  title="Copy đường dẫn file"
                                  style={{
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    border: '1px solid var(--border-color)',
                                    backgroundColor: 'var(--bg-secondary)',
                                    color: 'var(--text-primary)',
                                    fontSize: '10.5px',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                  }}
                                >
                                  <Copy size={10} />
                                  <span>Copy link</span>
                                </button>
                                <a
                                  href={f.url}
                                  download={f.name}
                                  title="Tải về"
                                  style={{
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    border: '1px solid var(--border-color)',
                                    backgroundColor: 'var(--bg-secondary)',
                                    color: 'var(--text-primary)',
                                    fontSize: '10.5px',
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                  }}
                                >
                                  <Download size={10} />
                                  <span>Tải</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveFile(step.step_order, idx)}
                                  title="Xóa file"
                                  style={{
                                    padding: '2px 5px',
                                    borderRadius: '4px',
                                    border: '1px solid #FECACA',
                                    backgroundColor: '#FEF2F2',
                                    color: '#DC2626',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                  }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Zoom Xem Trước Ảnh Đính Kèm (Đóng LIFO Esc) */}
      {previewImages.length > 0 && (
        <Modal
          isOpen={previewImages.length > 0}
          onClose={() => setPreviewImages([])}
          title={`Ảnh đính kèm (${previewIndex + 1}/${previewImages.length}) — ${previewTitle}`}
          maxWidth="820px"
          footer={
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={previewImages.length <= 1}
                  onClick={() =>
                    setPreviewIndex((prev) => (prev - 1 + previewImages.length) % previewImages.length)
                  }
                >
                  <ChevronLeft size={14} /> Trước
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={previewImages.length <= 1}
                  onClick={() => setPreviewIndex((prev) => (prev + 1) % previewImages.length)}
                >
                  Sau <ChevronRight size={14} />
                </Button>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopyImage(previewImages[previewIndex])}
                >
                  <Copy size={13} /> Copy ảnh
                </Button>
                <a
                  href={previewImages[previewIndex]}
                  download
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-secondary)',
                    color: 'var(--text-primary)',
                    fontSize: '12px',
                    fontWeight: 600,
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <Download size={13} /> Tải về
                </a>
                <Button variant="primary" size="sm" onClick={() => setPreviewImages([])}>
                  Đóng (Esc)
                </Button>
              </div>
            </div>
          }
        >
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', maxHeight: '68vh', overflow: 'auto' }}>
            <img
              src={previewImages[previewIndex]}
              alt={`Xem trước ${previewIndex + 1}`}
              style={{ maxWidth: '100%', maxHeight: '65vh', objectFit: 'contain', borderRadius: '6px' }}
            />
          </div>
        </Modal>
      )}
    </>
  );
};
