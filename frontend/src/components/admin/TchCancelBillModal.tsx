import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Calendar,
  History,
  Users,
  ChevronLeft,
  ChevronRight,
  Save,
  Send,
  Eye,
  Download,
  Search,
  RefreshCw,
  Plus,
  Edit2,
  Trash2,
  Check,
  X,
  Mail,
  AlertCircle,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { DateInput } from '../ui/DateInput';
import { tchCancelBillService } from '../../services/tchCancelBillService';
import {
  TchEmailPreview,
  TchHistoryItem,
  TchMember,
  TchScheduleDay,
} from '../../types/tchCancelBill';
import {
  formatDateDDMMYYYY,
  formatDateTimeDDMMYYYY,
  getTodayIsoDate,
} from '../../utils/dateFormat';

export interface TchCancelBillModalProps {
  isOpen: boolean;
  onClose: () => void;
  emailRecipients?: string;
  onEmailSent?: () => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

type ActiveTab = 'schedule' | 'history' | 'members';

const EVENING_POLICY_TEXT = 'Theo lịch trực chính hotline';
const MAX_MORNING_STAFF = 2;

function getMondayOfIso(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dow = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay();
  dt.setUTCDate(dt.getUTCDate() - (dow - 1));
  return dt.toISOString().slice(0, 10);
}

function addDaysToIso(isoDate: string, days: number): string {
  const parts = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function extractApiError(err: any, fallback: string): string {
  return err?.response?.data?.detail || err?.message || fallback;
}

const HISTORY_STATUS_BADGE: Record<
  string,
  { label: string; bg: string; color: string; border: string }
> = {
  SENT: {
    label: 'Đã gửi email',
    bg: '#ecfdf5',
    color: '#047857',
    border: '#a7f3d0',
  },
  SCHEDULED: {
    label: 'Đã lên lịch (chờ 09:00)',
    bg: '#eff6ff',
    color: '#1d4ed8',
    border: '#bfdbfe',
  },
  SKIPPED: {
    label: 'Bỏ qua (Chưa điền)',
    bg: '#fffbeb',
    color: '#b45309',
    border: '#fde68a',
  },
  FAILED: {
    label: 'Gửi lỗi',
    bg: '#fef2f2',
    color: '#b91c1c',
    border: '#fecaca',
  },
};

export const TchCancelBillModal: React.FC<TchCancelBillModalProps> = ({
  isOpen,
  onClose,
  emailRecipients = 'hcm.it.appsupport@ggg.com.vn',
  onEmailSent,
  showToast,
}) => {
  const todayIso = useMemo(() => getTodayIsoDate(), []);
  const currentMondayIso = useMemo(() => getMondayOfIso(todayIso), [todayIso]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('schedule');
  const [weekStartIso, setWeekStartIso] = useState<string>(currentMondayIso);

  // Dữ liệu nhân sự & lịch phân ca T2-T6
  const [members, setMembers] = useState<TchMember[]>([]);
  const [scheduleDays, setScheduleDays] = useState<TchScheduleDay[]>([]);
  const [draftSelections, setDraftSelections] = useState<Record<string, string[]>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);

  const [loadingSchedule, setLoadingSchedule] = useState<boolean>(false);
  const [savingSchedule, setSavingSchedule] = useState<boolean>(false);
  const [sendingDateIso, setSendingDateIso] = useState<string | null>(null);

  // Xem trước Email
  const [previewData, setPreviewData] = useState<TchEmailPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(false);

  // Tab Lịch Sử & Xuất Excel
  const [historyItems, setHistoryItems] = useState<TchHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [historyFromDate, setHistoryFromDate] = useState<string>(addDaysToIso(currentMondayIso, -14));
  const [historyToDate, setHistoryToDate] = useState<string>(addDaysToIso(currentMondayIso, 14));
  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<string>('ALL');

  // Tab Danh Sách Nhân Sự
  const [editingMemberId, setEditingMemberId] = useState<number | null>(null);
  const [formEmpCode, setFormEmpCode] = useState<string>('');
  const [formFullName, setFormFullName] = useState<string>('');
  const [formSortOrder, setFormSortOrder] = useState<number>(70);
  const [formIsActive, setFormIsActive] = useState<boolean>(true);
  const [savingMember, setSavingMember] = useState<boolean>(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const notify = useCallback(
    (msg: string, type: 'success' | 'error' | 'info' = 'info') => {
      if (showToast) showToast(msg, type);
    },
    [showToast]
  );

  const loadMembersAndWeek = useCallback(
    async (targetMondayIso: string) => {
      setLoadingSchedule(true);
      try {
        const [memberList, weekData] = await Promise.all([
          tchCancelBillService.getMembers(false),
          tchCancelBillService.getWeekSchedules(targetMondayIso),
        ]);
        setMembers(memberList);
        setScheduleDays(weekData);
        const selMap: Record<string, string[]> = {};
        const noteMap: Record<string, string> = {};
        weekData.forEach((d) => {
          selMap[d.duty_date] = [...(d.morning_emp_codes || [])];
          noteMap[d.duty_date] = d.note || '';
        });
        setDraftSelections(selMap);
        setDraftNotes(noteMap);
        setHasUnsavedChanges(false);
      } catch (err: any) {
        notify(extractApiError(err, 'Không thể tải lịch phân ca & nhân sự TCH.'), 'error');
      } finally {
        setLoadingSchedule(false);
      }
    },
    [notify]
  );

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const items = await tchCancelBillService.getHistory({
        from_date: historyFromDate || undefined,
        to_date: historyToDate || undefined,
        search: historySearch.trim() || undefined,
        status_filter: historyStatusFilter,
      });
      setHistoryItems(items);
    } catch (err: any) {
      notify(extractApiError(err, 'Không thể tải lịch sử Lịch Hủy Bill TCH.'), 'error');
    } finally {
      setLoadingHistory(false);
    }
  }, [historyFromDate, historyToDate, historySearch, historyStatusFilter, notify]);

  useEffect(() => {
    if (!isOpen) return;
    loadMembersAndWeek(weekStartIso);
  }, [isOpen, weekStartIso, loadMembersAndWeek]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'history') return;
    loadHistory();
  }, [isOpen, activeTab, loadHistory]);

  const activeMembers = useMemo(
    () => members.filter((m) => m.is_active),
    [members]
  );

  const memberByCode = useMemo(() => {
    const map: Record<string, TchMember> = {};
    members.forEach((m) => {
      map[m.emp_code] = m;
    });
    return map;
  }, [members]);

  const toggleStaffForDay = (dateIso: string, empCode: string) => {
    const current = draftSelections[dateIso] || [];
    if (current.includes(empCode)) {
      const next = current.filter((c) => c !== empCode);
      setDraftSelections((prev) => ({ ...prev, [dateIso]: next }));
      setHasUnsavedChanges(true);
      return;
    }
    if (current.length >= MAX_MORNING_STAFF) {
      notify(
        `Ngày ${formatDateDDMMYYYY(dateIso)}: Ca Sáng chỉ được chọn tối đa ${MAX_MORNING_STAFF} nhân sự!`,
        'error'
      );
      return;
    }
    setDraftSelections((prev) => ({ ...prev, [dateIso]: [...current, empCode] }));
    setHasUnsavedChanges(true);
  };

  const persistCurrentWeek = async (silent = false): Promise<boolean> => {
    if (scheduleDays.length === 0) return true;
    setSavingSchedule(true);
    try {
      const payload = scheduleDays.map((d) => ({
        duty_date: d.duty_date,
        morning_emp_codes: draftSelections[d.duty_date] || [],
        note: (draftNotes[d.duty_date] || '').trim() || null,
      }));
      const updated = await tchCancelBillService.saveSchedules(payload);
      setScheduleDays(updated);
      const selMap: Record<string, string[]> = {};
      const noteMap: Record<string, string> = {};
      updated.forEach((d) => {
        selMap[d.duty_date] = [...(d.morning_emp_codes || [])];
        noteMap[d.duty_date] = d.note || '';
      });
      setDraftSelections(selMap);
      setDraftNotes(noteMap);
      setHasUnsavedChanges(false);
      if (!silent) {
        notify('Đã lưu lịch phân ca Hủy Bill TCH thành công!', 'success');
      }
      return true;
    } catch (err: any) {
      notify(extractApiError(err, 'Không thể lưu lịch phân ca.'), 'error');
      return false;
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleOpenPreview = async (targetDateIso: string) => {
    if (hasUnsavedChanges) {
      const ok = await persistCurrentWeek(true);
      if (!ok) return;
    }
    setLoadingPreview(true);
    try {
      const preview = await tchCancelBillService.previewEmail(targetDateIso);
      setPreviewData(preview);
    } catch (err: any) {
      notify(extractApiError(err, 'Không thể tải xem trước nội dung email.'), 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSendEmailNow = async (targetDateIso: string) => {
    if (hasUnsavedChanges) {
      const ok = await persistCurrentWeek(true);
      if (!ok) return;
    }
    setSendingDateIso(targetDateIso);
    try {
      const res = await tchCancelBillService.sendNow(targetDateIso, emailRecipients);
      if (res.status === 'SENT') {
        notify(res.message || 'Đã gửi email Lịch Hủy Bill TCH thành công!', 'success');
        if (onEmailSent) onEmailSent();
      } else if (res.status === 'SKIPPED') {
        notify(res.message || 'Đã bỏ qua vì ngày này chưa điền nhân sự Ca Sáng.', 'info');
      } else {
        notify(res.message || 'Gửi email thất bại.', 'error');
      }
      if (previewData && previewData.duty_date === targetDateIso) {
        setPreviewData(null);
      }
    } catch (err: any) {
      notify(extractApiError(err, 'Lỗi khi gửi email Lịch Hủy Bill TCH.'), 'error');
    } finally {
      setSendingDateIso(null);
    }
  };

  const handleExportExcel = async () => {
    setExportingExcel(true);
    try {
      await tchCancelBillService.exportHistoryExcel({
        from_date: historyFromDate || undefined,
        to_date: historyToDate || undefined,
        search: historySearch.trim() || undefined,
        status_filter: historyStatusFilter,
      });
      notify('Đã xuất file Excel Lịch Hủy Bill TCH thành công!', 'success');
    } catch (err: any) {
      notify(extractApiError(err, 'Lỗi khi xuất file Excel.'), 'error');
    } finally {
      setExportingExcel(false);
    }
  };

  const resetMemberForm = () => {
    setEditingMemberId(null);
    setFormEmpCode('');
    setFormFullName('');
    setFormSortOrder((members.length + 1) * 10);
    setFormIsActive(true);
  };

  const handleStartEditMember = (m: TchMember) => {
    setEditingMemberId(m.id);
    setFormEmpCode(m.emp_code);
    setFormFullName(m.full_name);
    setFormSortOrder(m.sort_order);
    setFormIsActive(m.is_active);
  };

  const handleSubmitMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = formEmpCode.trim();
    const name = formFullName.trim();
    if (!code || !name) {
      notify('Vui lòng nhập đầy đủ Mã nhân viên và Họ tên.', 'error');
      return;
    }
    setSavingMember(true);
    try {
      if (editingMemberId !== null) {
        await tchCancelBillService.updateMember(editingMemberId, {
          emp_code: code,
          full_name: name,
          sort_order: Number(formSortOrder) || 10,
          is_active: formIsActive,
        });
        notify(`Đã cập nhật nhân sự ${name} (${code}).`, 'success');
      } else {
        await tchCancelBillService.createMember({
          emp_code: code,
          full_name: name,
          sort_order: Number(formSortOrder) || 10,
          is_active: formIsActive,
        });
        notify(`Đã thêm nhân sự ${name} (${code}).`, 'success');
      }
      resetMemberForm();
      await loadMembersAndWeek(weekStartIso);
    } catch (err: any) {
      notify(extractApiError(err, 'Không thể lưu thông tin nhân sự.'), 'error');
    } finally {
      setSavingMember(false);
    }
  };

  const handleToggleMemberActive = async (m: TchMember) => {
    try {
      await tchCancelBillService.updateMember(m.id, { is_active: !m.is_active });
      notify(
        `${!m.is_active ? 'Đã kích hoạt' : 'Đã tạm ẩn'} nhân sự ${m.full_name}.`,
        'success'
      );
      await loadMembersAndWeek(weekStartIso);
    } catch (err: any) {
      notify(extractApiError(err, 'Không thể đổi trạng thái nhân sự.'), 'error');
    }
  };

  const handleDeleteMember = async (memberId: number) => {
    try {
      await tchCancelBillService.deleteMember(memberId);
      setConfirmDeleteId(null);
      notify('Đã xóa nhân sự khỏi danh sách.', 'success');
      await loadMembersAndWeek(weekStartIso);
    } catch (err: any) {
      notify(extractApiError(err, 'Không thể xóa nhân sự.'), 'error');
    }
  };

  const weekEndIso = useMemo(() => addDaysToIso(weekStartIso, 4), [weekStartIso]);

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        maxWidth="1140px"
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '8px',
                backgroundColor: '#fef3c7',
                border: '1px solid #fcd34d',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Calendar size={18} color="#d97706" />
            </div>
            <div>
              <div style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)' }}>
                Lịch Hủy Bill TCH &amp; Gửi Mail Tự Động (09:00 T2 - T6)
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 400 }}>
                Email nhận: <strong style={{ color: 'var(--text-primary)' }}>{emailRecipients}</strong>
              </div>
            </div>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Thanh chuyển Tab */}
          <div
            style={{
              display: 'flex',
              gap: '8px',
              borderBottom: '1px solid var(--border-color)',
              paddingBottom: '10px',
              flexWrap: 'wrap',
            }}
          >
            <button
              type="button"
              onClick={() => setActiveTab('schedule')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
                border: activeTab === 'schedule' ? '1px solid #d97706' : '1px solid var(--border-color)',
                backgroundColor: activeTab === 'schedule' ? '#fef3c7' : 'var(--bg-secondary)',
                color: activeTab === 'schedule' ? '#92400e' : 'var(--text-primary)',
              }}
            >
              <Calendar size={14} />
              <span>Lịch Phân Ca (T2 - T6)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('history')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
                border: activeTab === 'history' ? '1px solid #2563eb' : '1px solid var(--border-color)',
                backgroundColor: activeTab === 'history' ? '#eff6ff' : 'var(--bg-secondary)',
                color: activeTab === 'history' ? '#1d4ed8' : 'var(--text-primary)',
              }}
            >
              <History size={14} />
              <span>Lịch Sử &amp; Xuất Excel</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('members')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 14px',
                borderRadius: '8px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
                border: activeTab === 'members' ? '1px solid #059669' : '1px solid var(--border-color)',
                backgroundColor: activeTab === 'members' ? '#ecfdf5' : 'var(--bg-secondary)',
                color: activeTab === 'members' ? '#047857' : 'var(--text-primary)',
              }}
            >
              <Users size={14} />
              <span>Danh Sách Nhân Sự ({members.length})</span>
            </button>
          </div>

          {/* ══ TAB 1: LỊCH PHÂN CA T2 - T6 ══ */}
          {activeTab === 'schedule' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {/* Thanh điều hướng tuần */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setWeekStartIso(addDaysToIso(weekStartIso, -7))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--text-primary)',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    <ChevronLeft size={14} />
                    <span>Tuần Trước</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setWeekStartIso(currentMondayIso)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '6px',
                      border: '1px solid #d97706',
                      backgroundColor: '#fffbeb',
                      color: '#b45309',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Tuần Hiện Tại
                  </button>

                  <button
                    type="button"
                    onClick={() => setWeekStartIso(addDaysToIso(weekStartIso, 7))}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-card)',
                      color: 'var(--text-primary)',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    <span>Tuần Sau</span>
                    <ChevronRight size={14} />
                  </button>

                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 700,
                      color: 'var(--text-primary)',
                      marginLeft: '4px',
                    }}
                  >
                    {formatDateDDMMYYYY(weekStartIso)} → {formatDateDDMMYYYY(weekEndIso)}
                  </span>
                </div>

                {hasUnsavedChanges && (
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 600,
                      color: '#b45309',
                      backgroundColor: '#fef3c7',
                      border: '1px solid #fcd34d',
                      padding: '4px 10px',
                      borderRadius: '999px',
                    }}
                  >
                    Có thay đổi chưa lưu
                  </span>
                )}
              </div>

              {/* Quy tắc nghiệp vụ tóm tắt */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  backgroundColor: '#fffbeb',
                  border: '1px solid #fde68a',
                  fontSize: '12px',
                  color: '#92400e',
                }}
              >
                <AlertCircle size={15} color="#d97706" style={{ flexShrink: 0 }} />
                <span>
                  <strong>Ca Sáng:</strong> chọn tối đa <strong>2 nhân sự</strong>/ngày •{' '}
                  <strong>Ca Tối:</strong> cố định <strong>{EVENING_POLICY_TEXT}</strong> •{' '}
                  Lúc <strong>09:00 hàng ngày (T2–T6)</strong>, nếu ngày nào chưa điền Ca Sáng hệ thống sẽ tự bỏ qua không gửi email.
                </span>
              </div>

              {/* Bảng lịch T2 - T6 với sticky header */}
              <div
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  overflowY: 'auto',
                  maxHeight: '48vh',
                }}
              >
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead>
                    <tr
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 10,
                        backgroundColor: 'var(--bg-secondary)',
                        borderBottom: '1px solid var(--border-color)',
                      }}
                    >
                      <th style={{ padding: '10px 12px', textAlign: 'left', width: '140px', color: 'var(--text-primary)' }}>
                        Ngày / Thứ
                      </th>
                      <th style={{ padding: '10px 12px', textAlign: 'left', color: 'var(--text-primary)' }}>
                        Ca Sáng (Chọn tối đa 2 nhân sự)
                      </th>
                      <th style={{ padding: '10px 12px', textAlign: 'left', width: '195px', color: 'var(--text-primary)' }}>
                        Ca Tối
                      </th>
                      <th style={{ padding: '10px 12px', textAlign: 'left', width: '165px', color: 'var(--text-primary)' }}>
                        Ghi Chú
                      </th>
                      <th style={{ padding: '10px 12px', textAlign: 'center', width: '145px', color: 'var(--text-primary)' }}>
                        Thao Tác Mail
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingSchedule ? (
                      <tr>
                        <td colSpan={5} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                          Đang tải lịch tuần...
                        </td>
                      </tr>
                    ) : scheduleDays.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                          Không có dữ liệu tuần này.
                        </td>
                      </tr>
                    ) : (
                      scheduleDays.map((day) => {
                        const selectedCodes = draftSelections[day.duty_date] || [];
                        const isToday = day.duty_date === todayIso;
                        const extraInactiveCodes = selectedCodes.filter(
                          (c) => !activeMembers.some((m) => m.emp_code === c)
                        );

                        return (
                          <tr
                            key={day.duty_date}
                            style={{
                              borderBottom: '1px solid var(--border-color)',
                              backgroundColor: isToday ? 'rgba(245, 158, 11, 0.06)' : 'var(--bg-card)',
                            }}
                          >
                            {/* Ngày / Thứ */}
                            <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                              <div style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '13px' }}>
                                {day.weekday_label}
                              </div>
                              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                                {formatDateDDMMYYYY(day.duty_date)}
                              </div>
                              {isToday && (
                                <span
                                  style={{
                                    display: 'inline-block',
                                    marginTop: '4px',
                                    padding: '2px 7px',
                                    borderRadius: '999px',
                                    backgroundColor: '#fef3c7',
                                    color: '#b45309',
                                    border: '1px solid #fcd34d',
                                    fontSize: '10.5px',
                                    fontWeight: 700,
                                  }}
                                >
                                  Hôm nay
                                </span>
                              )}
                            </td>

                            {/* Ca Sáng (tối đa 2) */}
                            <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  marginBottom: '6px',
                                  fontSize: '11.5px',
                                }}
                              >
                                <span
                                  style={{
                                    fontWeight: 600,
                                    color: selectedCodes.length > 0 ? '#047857' : '#b45309',
                                  }}
                                >
                                  {selectedCodes.length > 0
                                    ? `Đã chọn ${selectedCodes.length}/${MAX_MORNING_STAFF} nhân sự`
                                    : 'Chưa chọn (09:00 sẽ bỏ qua không gửi)'}
                                </span>
                                {selectedCodes.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDraftSelections((prev) => ({ ...prev, [day.duty_date]: [] }));
                                      setHasUnsavedChanges(true);
                                    }}
                                    style={{
                                      border: 'none',
                                      background: 'transparent',
                                      color: '#dc2626',
                                      fontSize: '11px',
                                      cursor: 'pointer',
                                      fontWeight: 600,
                                    }}
                                  >
                                    Bỏ chọn hết
                                  </button>
                                )}
                              </div>

                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {activeMembers.map((mem) => {
                                  const orderIdx = selectedCodes.indexOf(mem.emp_code);
                                  const isSelected = orderIdx !== -1;
                                  const disabled = !isSelected && selectedCodes.length >= MAX_MORNING_STAFF;

                                  return (
                                    <button
                                      key={mem.emp_code}
                                      type="button"
                                      onClick={() => toggleStaffForDay(day.duty_date, mem.emp_code)}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        padding: '4px 9px',
                                        borderRadius: '6px',
                                        fontSize: '12px',
                                        fontWeight: isSelected ? 600 : 500,
                                        cursor: 'pointer',
                                        opacity: disabled ? 0.52 : 1,
                                        border: isSelected
                                          ? '1px solid #d97706'
                                          : '1px solid var(--border-color)',
                                        backgroundColor: isSelected ? '#fef3c7' : 'var(--bg-secondary)',
                                        color: isSelected ? '#92400e' : 'var(--text-primary)',
                                      }}
                                      title={
                                        disabled
                                          ? `Đã đủ tối đa ${MAX_MORNING_STAFF} nhân sự Ca Sáng`
                                          : `${mem.full_name} - ${mem.emp_code}`
                                      }
                                    >
                                      {isSelected && (
                                        <span
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            width: '16px',
                                            height: '16px',
                                            borderRadius: '999px',
                                            backgroundColor: '#d97706',
                                            color: '#ffffff',
                                            fontSize: '10px',
                                            fontWeight: 700,
                                          }}
                                        >
                                          {orderIdx + 1}
                                        </span>
                                      )}
                                      <span>
                                        {mem.full_name} ({mem.emp_code})
                                      </span>
                                    </button>
                                  );
                                })}

                                {extraInactiveCodes.map((code) => {
                                  const found = memberByCode[code];
                                  return (
                                    <button
                                      key={code}
                                      type="button"
                                      onClick={() => toggleStaffForDay(day.duty_date, code)}
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        padding: '4px 9px',
                                        borderRadius: '6px',
                                        fontSize: '12px',
                                        fontWeight: 600,
                                        border: '1px solid #dc2626',
                                        backgroundColor: '#fef2f2',
                                        color: '#b91c1c',
                                        cursor: 'pointer',
                                      }}
                                      title="Nhân sự đã tạm ẩn - nhấp để gỡ"
                                    >
                                      <X size={12} />
                                      <span>{found ? `${found.full_name} (${code})` : code}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </td>

                            {/* Ca Tối (cố định) */}
                            <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                              <span
                                style={{
                                  display: 'inline-block',
                                  padding: '5px 9px',
                                  borderRadius: '6px',
                                  backgroundColor: '#eff6ff',
                                  border: '1px solid #bfdbfe',
                                  color: '#1e40af',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                }}
                              >
                                {EVENING_POLICY_TEXT}
                              </span>
                            </td>

                            {/* Ghi Chú */}
                            <td style={{ padding: '10px 12px', verticalAlign: 'top' }}>
                              <input
                                type="text"
                                value={draftNotes[day.duty_date] || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setDraftNotes((prev) => ({ ...prev, [day.duty_date]: val }));
                                  setHasUnsavedChanges(true);
                                }}
                                placeholder="Ghi chú thêm..."
                                style={{
                                  width: '100%',
                                  padding: '6px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid var(--border-color)',
                                  backgroundColor: 'var(--bg-primary)',
                                  color: 'var(--text-primary)',
                                  fontSize: '12px',
                                  boxSizing: 'border-box',
                                }}
                              />
                            </td>

                            {/* Thao tác từng ngày */}
                            <td style={{ padding: '10px 12px', verticalAlign: 'top', textAlign: 'center' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                <button
                                  type="button"
                                  onClick={() => handleOpenPreview(day.duty_date)}
                                  disabled={loadingPreview}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '4px',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--border-color)',
                                    backgroundColor: 'var(--bg-secondary)',
                                    color: 'var(--text-primary)',
                                    fontSize: '11.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  <Eye size={12} />
                                  <span>Xem Mail</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleSendEmailNow(day.duty_date)}
                                  disabled={sendingDateIso === day.duty_date}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: '4px',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid #d97706',
                                    backgroundColor: '#fef3c7',
                                    color: '#92400e',
                                    fontSize: '11.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  <Send size={12} />
                                  <span>
                                    {sendingDateIso === day.duty_date ? 'Đang gửi...' : 'Gửi Ngay'}
                                  </span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Thanh nút hành động chính Tab 1 */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '10px',
                  paddingTop: '4px',
                }}
              >
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => handleOpenPreview(todayIso)}
                    disabled={loadingPreview}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-secondary)',
                      color: 'var(--text-primary)',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    <Eye size={14} />
                    <span>Xem Trước Mail Hôm Nay</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSendEmailNow(todayIso)}
                    disabled={sendingDateIso === todayIso}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      border: '1px solid #2563eb',
                      backgroundColor: '#eff6ff',
                      color: '#1d4ed8',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    <Send size={14} />
                    <span>
                      {sendingDateIso === todayIso ? 'Đang gửi email...' : 'Gửi Email Hôm Nay'}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => persistCurrentWeek(false)}
                  disabled={savingSchedule || loadingSchedule}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '9px 18px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#d97706',
                    color: '#ffffff',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <Save size={15} />
                  <span>{savingSchedule ? 'Đang lưu...' : 'Lưu Lịch Tuần'}</span>
                </button>
              </div>
            </div>
          )}

          {/* ══ TAB 2: LỊCH SỬ & XUẤT EXCEL ══ */}
          {activeTab === 'history' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {/* Thanh tìm kiếm & xuất Excel */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: '10px',
                  flexWrap: 'wrap',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ width: '155px' }}>
                  <DateInput
                    label="Từ ngày"
                    value={historyFromDate}
                    onChange={setHistoryFromDate}
                    placeholder="dd-mm-yyyy"
                  />
                </div>

                <div style={{ width: '155px' }}>
                  <DateInput
                    label="Đến ngày"
                    value={historyToDate}
                    onChange={setHistoryToDate}
                    placeholder="dd-mm-yyyy"
                  />
                </div>

                <div style={{ flex: '1 1 200px' }}>
                  <label
                    style={{
                      display: 'block',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--text-secondary)',
                      marginBottom: '4px',
                    }}
                  >
                    Tìm kiếm (nhân sự, mã NV, ghi chú...)
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Search
                      size={14}
                      color="var(--text-secondary)"
                      style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
                    />
                    <input
                      type="text"
                      value={historySearch}
                      onChange={(e) => setHistorySearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') loadHistory();
                      }}
                      placeholder="Nhập tên nhân viên, mã NV, ngày..."
                      style={{
                        width: '100%',
                        padding: '7px 10px 7px 30px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-primary)',
                        color: 'var(--text-primary)',
                        fontSize: '12.5px',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>
                </div>

                <div style={{ width: '175px' }}>
                  <label
                    style={{
                      display: 'block',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: 'var(--text-secondary)',
                      marginBottom: '4px',
                    }}
                  >
                    Trạng thái
                  </label>
                  <select
                    value={historyStatusFilter}
                    onChange={(e) => setHistoryStatusFilter(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      fontSize: '12.5px',
                    }}
                  >
                    <option value="ALL">Tất cả trạng thái</option>
                    <option value="SENT">Đã gửi email</option>
                    <option value="SCHEDULED">Đã lên lịch (chờ 09:00)</option>
                    <option value="SKIPPED">Bỏ qua (Chưa điền)</option>
                    <option value="FAILED">Gửi lỗi</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={loadHistory}
                  disabled={loadingHistory}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '7px 12px',
                    borderRadius: '6px',
                    border: '1px solid #2563eb',
                    backgroundColor: '#eff6ff',
                    color: '#1d4ed8',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <RefreshCw size={13} />
                  <span>Tìm / Tải lại</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportExcel}
                  disabled={exportingExcel}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '7px 14px',
                    borderRadius: '6px',
                    border: 'none',
                    backgroundColor: '#15803d',
                    color: '#ffffff',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <Download size={13} />
                  <span>{exportingExcel ? 'Đang xuất...' : 'Xuất Excel (.xlsx)'}</span>
                </button>
              </div>

              {/* Bảng lịch sử có scroll riêng + sticky header */}
              <div
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  overflowY: 'auto',
                  maxHeight: '50vh',
                }}
              >
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead>
                    <tr
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 10,
                        backgroundColor: 'var(--bg-secondary)',
                        borderBottom: '1px solid var(--border-color)',
                      }}
                    >
                      <th style={{ padding: '10px 8px', textAlign: 'center', width: '44px' }}>STT</th>
                      <th style={{ padding: '10px 10px', textAlign: 'left', width: '105px' }}>Ngày</th>
                      <th style={{ padding: '10px 10px', textAlign: 'left', width: '85px' }}>Thứ</th>
                      <th style={{ padding: '10px 10px', textAlign: 'left' }}>
                        Ca Sáng (Nhân sự Hủy Bill TCH)
                      </th>
                      <th style={{ padding: '10px 10px', textAlign: 'left', width: '190px' }}>Ca Tối</th>
                      <th style={{ padding: '10px 10px', textAlign: 'center', width: '155px' }}>Trạng Thái</th>
                      <th style={{ padding: '10px 10px', textAlign: 'center', width: '130px' }}>
                        Thời Gian Gửi
                      </th>
                      <th style={{ padding: '10px 10px', textAlign: 'left', width: '185px' }}>Email Nhận</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingHistory ? (
                      <tr>
                        <td colSpan={8} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                          Đang tải dữ liệu lịch sử...
                        </td>
                      </tr>
                    ) : historyItems.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                          Không có bản ghi lịch sử phù hợp bộ lọc.
                        </td>
                      </tr>
                    ) : (
                      historyItems.map((item, idx) => {
                        const badge = HISTORY_STATUS_BADGE[item.status] || HISTORY_STATUS_BADGE.SCHEDULED;
                        return (
                          <tr
                            key={item.row_key}
                            style={{
                              borderBottom: '1px solid var(--border-color)',
                              backgroundColor: 'var(--bg-card)',
                            }}
                          >
                            <td style={{ padding: '9px 8px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                              {idx + 1}
                            </td>
                            <td style={{ padding: '9px 10px', fontWeight: 600 }}>
                              {formatDateDDMMYYYY(item.duty_date)}
                            </td>
                            <td style={{ padding: '9px 10px' }}>{item.weekday_label}</td>
                            <td style={{ padding: '9px 10px', fontWeight: 600, color: 'var(--text-primary)' }}>
                              <div>{item.morning_staff_text}</div>
                              {(item.note || item.error_message) && (
                                <div style={{ fontSize: '11.5px', fontWeight: 400, color: 'var(--text-secondary)', marginTop: '2px' }}>
                                  {item.error_message || item.note}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '9px 10px', color: '#1e40af', fontWeight: 600 }}>
                              {item.evening_policy_text || EVENING_POLICY_TEXT}
                            </td>
                            <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                              <span
                                style={{
                                  display: 'inline-block',
                                  padding: '3px 8px',
                                  borderRadius: '999px',
                                  fontSize: '11.5px',
                                  fontWeight: 600,
                                  backgroundColor: badge.bg,
                                  color: badge.color,
                                  border: `1px solid ${badge.border}`,
                                }}
                              >
                                {badge.label}
                              </span>
                            </td>
                            <td style={{ padding: '9px 10px', textAlign: 'center', fontSize: '12px' }}>
                              {item.sent_at ? formatDateTimeDDMMYYYY(item.sent_at) : '—'}
                            </td>
                            <td style={{ padding: '9px 10px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                              {item.recipients || '—'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ══ TAB 3: DANH SÁCH NHÂN SỰ ══ */}
          {activeTab === 'members' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {/* Form Thêm / Sửa nhân sự */}
              <form
                onSubmit={handleSubmitMember}
                style={{
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: '10px',
                  flexWrap: 'wrap',
                  padding: '12px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ width: '145px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                    Mã Nhân Viên *
                  </label>
                  <input
                    type="text"
                    value={formEmpCode}
                    onChange={(e) => setFormEmpCode(e.target.value)}
                    placeholder="VD: E2332"
                    style={{
                      width: '100%',
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      fontSize: '12.5px',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div style={{ flex: '1 1 220px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                    Họ và Tên *
                  </label>
                  <input
                    type="text"
                    value={formFullName}
                    onChange={(e) => setFormFullName(e.target.value)}
                    placeholder="VD: Ngô Nhựt Duy"
                    style={{
                      width: '100%',
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      fontSize: '12.5px',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div style={{ width: '95px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                    Thứ tự
                  </label>
                  <input
                    type="number"
                    value={formSortOrder}
                    onChange={(e) => setFormSortOrder(Number(e.target.value))}
                    style={{
                      width: '100%',
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      fontSize: '12.5px',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    paddingBottom: '7px',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={formIsActive}
                    onChange={(e) => setFormIsActive(e.target.checked)}
                  />
                  <span>Đang hoạt động</span>
                </label>

                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="submit"
                    disabled={savingMember}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '8px 14px',
                      borderRadius: '6px',
                      border: 'none',
                      backgroundColor: editingMemberId !== null ? '#2563eb' : '#059669',
                      color: '#ffffff',
                      fontSize: '12.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {editingMemberId !== null ? <Check size={14} /> : <Plus size={14} />}
                    <span>{editingMemberId !== null ? 'Cập Nhật' : 'Thêm Nhân Sự'}</span>
                  </button>

                  {editingMemberId !== null && (
                    <button
                      type="button"
                      onClick={resetMemberForm}
                      style={{
                        padding: '8px 12px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)',
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-primary)',
                        fontSize: '12.5px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      Hủy Sửa
                    </button>
                  )}
                </div>
              </form>

              {/* Bảng danh sách nhân sự */}
              <div
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  overflowY: 'auto',
                  maxHeight: '48vh',
                }}
              >
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead>
                    <tr
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 10,
                        backgroundColor: 'var(--bg-secondary)',
                        borderBottom: '1px solid var(--border-color)',
                      }}
                    >
                      <th style={{ padding: '10px 10px', textAlign: 'center', width: '50px' }}>STT</th>
                      <th style={{ padding: '10px 12px', textAlign: 'left', width: '140px' }}>Mã Nhân Viên</th>
                      <th style={{ padding: '10px 12px', textAlign: 'left' }}>Họ và Tên</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center', width: '90px' }}>Thứ Tự</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center', width: '150px' }}>Trạng Thái</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center', width: '185px' }}>Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m, idx) => (
                      <tr
                        key={m.id}
                        style={{
                          borderBottom: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-card)',
                        }}
                      >
                        <td style={{ padding: '9px 10px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                          {idx + 1}
                        </td>
                        <td style={{ padding: '9px 12px', fontWeight: 700, fontFamily: 'monospace' }}>
                          {m.emp_code}
                        </td>
                        <td style={{ padding: '9px 12px', fontWeight: 600 }}>{m.full_name}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'center' }}>{m.sort_order}</td>
                        <td style={{ padding: '9px 12px', textAlign: 'center' }}>
                          <button
                            type="button"
                            onClick={() => handleToggleMemberActive(m)}
                            style={{
                              padding: '3px 10px',
                              borderRadius: '999px',
                              fontSize: '11.5px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              border: m.is_active ? '1px solid #a7f3d0' : '1px solid #d1d5db',
                              backgroundColor: m.is_active ? '#ecfdf5' : '#f3f4f6',
                              color: m.is_active ? '#047857' : '#4b5563',
                            }}
                          >
                            {m.is_active ? 'Đang hoạt động' : 'Tạm ẩn'}
                          </button>
                        </td>
                        <td style={{ padding: '9px 12px', textAlign: 'center' }}>
                          <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleStartEditMember(m)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '4px 9px',
                                borderRadius: '6px',
                                border: '1px solid #93c5fd',
                                backgroundColor: '#eff6ff',
                                color: '#1d4ed8',
                                fontSize: '12px',
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              <Edit2 size={12} />
                              <span>Sửa</span>
                            </button>

                            {confirmDeleteId === m.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMember(m.id)}
                                  style={{
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: '#dc2626',
                                    color: '#ffffff',
                                    fontSize: '11.5px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  Xóa Luôn
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  style={{
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--border-color)',
                                    backgroundColor: 'var(--bg-secondary)',
                                    color: 'var(--text-primary)',
                                    fontSize: '11.5px',
                                    cursor: 'pointer',
                                  }}
                                >
                                  Hủy
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(m.id)}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '4px 9px',
                                  borderRadius: '6px',
                                  border: '1px solid #fca5a5',
                                  backgroundColor: '#fef2f2',
                                  color: '#b91c1c',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                <Trash2 size={12} />
                                <span>Xóa</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Sub-modal Xem Trước Nội Dung Email (LIFO Esc pops popup này trước) */}
      <Modal
        isOpen={!!previewData}
        onClose={() => setPreviewData(null)}
        maxWidth="720px"
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Mail size={18} color="#d97706" />
            <span>Xem Trước Email Lịch Hủy Bill TCH</span>
          </div>
        }
      >
        {previewData && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                border: previewData.will_send ? '1px solid #a7f3d0' : '1px solid #fde68a',
                backgroundColor: previewData.will_send ? '#ecfdf5' : '#fffbeb',
                color: previewData.will_send ? '#047857' : '#92400e',
                fontSize: '12.5px',
                fontWeight: 600,
              }}
            >
              {previewData.reason}
            </div>

            <div style={{ fontSize: '13px' }}>
              <div style={{ marginBottom: '4px' }}>
                <strong>Người nhận:</strong> {emailRecipients}
              </div>
              <div>
                <strong>Tiêu đề:</strong> {previewData.subject}
              </div>
            </div>

            <div
              style={{
                border: '1px solid var(--border-color)',
                borderRadius: '8px',
                padding: '14px',
                backgroundColor: '#ffffff',
                color: '#111827',
                overflowY: 'auto',
                maxHeight: '45vh',
              }}
              dangerouslySetInnerHTML={{ __html: previewData.html_body }}
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                style={{
                  padding: '8px 14px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Đóng
              </button>
              {previewData.will_send && (
                <button
                  type="button"
                  onClick={() => handleSendEmailNow(previewData.duty_date)}
                  disabled={sendingDateIso === previewData.duty_date}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    border: 'none',
                    backgroundColor: '#d97706',
                    color: '#ffffff',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <Send size={13} />
                  <span>Gửi Email Ngay</span>
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};
