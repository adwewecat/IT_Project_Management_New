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
  Clock,
  Zap,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { DateInput } from '../ui/DateInput';
import { TopScrollTable } from '../ui/TopScrollTable';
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
const HHMM_REGEX = /^([01]?\d|2[0-3]):([0-5]\d)$/;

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
  const [draftEveningSelections, setDraftEveningSelections] = useState<Record<string, string[]>>({});
  const [draftBackupSelections, setDraftBackupSelections] = useState<Record<string, string[]>>({});
  const [draftBackupTimes, setDraftBackupTimes] = useState<Record<string, string>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);

  const [loadingSchedule, setLoadingSchedule] = useState<boolean>(false);
  const [savingSchedule, setSavingSchedule] = useState<boolean>(false);
  const [sendingDateIso, setSendingDateIso] = useState<string | null>(null);

  // Xem trước Email
  const [previewData, setPreviewData] = useState<TchEmailPreview | null>(null);
  const [previewIsBackup, setPreviewIsBackup] = useState<boolean>(false);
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
        const eveMap: Record<string, string[]> = {};
        const bakMap: Record<string, string[]> = {};
        const bakTimeMap: Record<string, string> = {};
        const noteMap: Record<string, string> = {};
        weekData.forEach((d) => {
          selMap[d.duty_date] = [...(d.morning_emp_codes || [])];
          eveMap[d.duty_date] = [...(d.evening_emp_codes || [])];
          bakMap[d.duty_date] = [...(d.backup_emp_codes || [])];
          bakTimeMap[d.duty_date] = d.backup_time || '';
          noteMap[d.duty_date] = d.note || '';
        });
        setDraftSelections(selMap);
        setDraftEveningSelections(eveMap);
        setDraftBackupSelections(bakMap);
        setDraftBackupTimes(bakTimeMap);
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

  const getShiftStateMeta = (shift: 'morning' | 'evening' | 'backup') => {
    if (shift === 'morning') {
      return {
        sourceMap: draftSelections,
        setter: setDraftSelections,
        label: 'Ca Sáng',
      };
    }
    if (shift === 'evening') {
      return {
        sourceMap: draftEveningSelections,
        setter: setDraftEveningSelections,
        label: 'Ca Tối',
      };
    }
    return {
      sourceMap: draftBackupSelections,
      setter: setDraftBackupSelections,
      label: 'Backup',
    };
  };

  const addStaffToShift = (dateIso: string, empCode: string, shift: 'morning' | 'evening' | 'backup') => {
    if (!empCode) return;
    const { sourceMap, setter, label } = getShiftStateMeta(shift);
    const current = sourceMap[dateIso] || [];
    if (current.includes(empCode)) return;
    if (current.length >= MAX_MORNING_STAFF) {
      notify(
        `Ngày ${formatDateDDMMYYYY(dateIso)}: ${label} chỉ được chọn tối đa ${MAX_MORNING_STAFF} nhân sự!`,
        'error'
      );
      return;
    }
    setter((prev) => ({ ...prev, [dateIso]: [...current, empCode] }));
    setHasUnsavedChanges(true);
  };

  const removeStaffFromShift = (
    dateIso: string,
    empCode: string,
    shift: 'morning' | 'evening' | 'backup'
  ) => {
    const { setter } = getShiftStateMeta(shift);
    setter((prev) => ({
      ...prev,
      [dateIso]: (prev[dateIso] || []).filter((c) => c !== empCode),
    }));
    setHasUnsavedChanges(true);
  };

  const clearShiftForDay = (dateIso: string, shift: 'morning' | 'evening' | 'backup') => {
    const { setter } = getShiftStateMeta(shift);
    setter((prev) => ({ ...prev, [dateIso]: [] }));
    setHasUnsavedChanges(true);
  };

  const persistCurrentWeek = async (silent = false): Promise<boolean> => {
    if (scheduleDays.length === 0) return true;
    // Kiểm tra nhanh định dạng giờ hẹn Backup trước khi gọi API
    for (const d of scheduleDays) {
      const bt = (draftBackupTimes[d.duty_date] || '').trim();
      if (bt && !HHMM_REGEX.test(bt)) {
        notify(
          `Ngày ${formatDateDDMMYYYY(d.duty_date)}: Giờ hẹn Backup '${bt}' không đúng định dạng 24h HH:mm (VD: 11:30).`,
          'error'
        );
        return false;
      }
    }

    setSavingSchedule(true);
    try {
      const payload = scheduleDays.map((d) => ({
        duty_date: d.duty_date,
        morning_emp_codes: draftSelections[d.duty_date] || [],
        evening_emp_codes: draftEveningSelections[d.duty_date] || [],
        backup_time: (draftBackupTimes[d.duty_date] || '').trim() || null,
        backup_emp_codes: draftBackupSelections[d.duty_date] || [],
        note: (draftNotes[d.duty_date] || '').trim() || null,
      }));
      const updated = await tchCancelBillService.saveSchedules(payload);
      setScheduleDays(updated);
      const selMap: Record<string, string[]> = {};
      const eveMap: Record<string, string[]> = {};
      const bakMap: Record<string, string[]> = {};
      const bakTimeMap: Record<string, string> = {};
      const noteMap: Record<string, string> = {};
      updated.forEach((d) => {
        selMap[d.duty_date] = [...(d.morning_emp_codes || [])];
        eveMap[d.duty_date] = [...(d.evening_emp_codes || [])];
        bakMap[d.duty_date] = [...(d.backup_emp_codes || [])];
        bakTimeMap[d.duty_date] = d.backup_time || '';
        noteMap[d.duty_date] = d.note || '';
      });
      setDraftSelections(selMap);
      setDraftEveningSelections(eveMap);
      setDraftBackupSelections(bakMap);
      setDraftBackupTimes(bakTimeMap);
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

  const handleOpenPreview = async (targetDateIso: string, isBackup = false) => {
    if (hasUnsavedChanges) {
      const ok = await persistCurrentWeek(true);
      if (!ok) return;
    }
    setLoadingPreview(true);
    try {
      const preview = await tchCancelBillService.previewEmail(targetDateIso, isBackup);
      setPreviewIsBackup(isBackup);
      setPreviewData(preview);
    } catch (err: any) {
      notify(extractApiError(err, 'Không thể tải xem trước nội dung email.'), 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSendEmailNow = async (targetDateIso: string, isBackup = false) => {
    if (hasUnsavedChanges) {
      const ok = await persistCurrentWeek(true);
      if (!ok) return;
    }
    setSendingDateIso(targetDateIso);
    try {
      const res = await tchCancelBillService.sendNow(targetDateIso, emailRecipients, isBackup);
      if (res.status === 'SENT') {
        notify(
          res.message ||
            (isBackup
              ? 'Đã gửi email thông báo nhân sự Backup TCH thành công!'
              : 'Đã gửi email Lịch Hủy Bill TCH thành công!'),
          'success'
        );
        if (onEmailSent) onEmailSent();
      } else if (res.status === 'SKIPPED') {
        notify(res.message || 'Đã bỏ qua vì ngày này chưa điền nhân sự.', 'info');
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

  const renderShiftTagSelector = (
    dateIso: string,
    shift: 'morning' | 'evening' | 'backup',
    accentColor: string,
    selectedBg: string,
    selectedText: string,
    placeholder: string
  ) => {
    const { sourceMap } = getShiftStateMeta(shift);
    const selectedCodes = sourceMap[dateIso] || [];
    const availableMembers = activeMembers.filter(
      (m) => !selectedCodes.includes(m.emp_code)
    );
    const extraInactiveCodes = selectedCodes.filter(
      (c) => !activeMembers.some((m) => m.emp_code === c)
    );

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {/* Danh sách pill đã chọn (giống Hotline 3CX) */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', minHeight: '24px' }}>
          {selectedCodes.map((code, idx) => {
            const found = memberByCode[code];
            const isInactive = extraInactiveCodes.includes(code);
            return (
              <span
                key={code}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '2px 7px',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  backgroundColor: isInactive ? '#fef2f2' : selectedBg,
                  color: isInactive ? '#b91c1c' : selectedText,
                  border: `1px solid ${isInactive ? '#fca5a5' : accentColor}`,
                }}
              >
                <span style={{ opacity: 0.75, fontSize: '10px' }}>{idx + 1}.</span>
                <span>{found ? `${found.emp_code} ${found.full_name}` : code}</span>
                <button
                  type="button"
                  onClick={() => removeStaffFromShift(dateIso, code, shift)}
                  style={{
                    border: 'none',
                    background: 'none',
                    color: '#ef4444',
                    cursor: 'pointer',
                    padding: 0,
                    display: 'flex',
                    alignItems: 'center',
                  }}
                  title="Gỡ nhân sự này"
                >
                  <X size={11} />
                </button>
              </span>
            );
          })}

          {selectedCodes.length === 0 && (
            shift === 'evening' ? (
              <span
                style={{
                  display: 'inline-block',
                  padding: '2px 8px',
                  borderRadius: '5px',
                  backgroundColor: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  color: '#1e40af',
                  fontSize: '11px',
                  fontWeight: 600,
                }}
              >
                Mặc định: {EVENING_POLICY_TEXT}
              </span>
            ) : (
              <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontStyle: 'italic' }}>
                {shift === 'morning' ? 'Chưa chọn nhân sự nào' : 'Chưa chọn người backup'}
              </span>
            )
          )}
        </div>

        {/* Dropdown thêm nhanh kiểu Hotline 3CX */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <select
            value=""
            disabled={selectedCodes.length >= MAX_MORNING_STAFF || availableMembers.length === 0}
            onChange={(e) => addStaffToShift(dateIso, e.target.value, shift)}
            style={{
              flex: 1,
              padding: '5px 8px',
              fontSize: '11.5px',
              borderRadius: '5px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'var(--bg-primary)',
              color: 'var(--text-primary)',
              cursor: selectedCodes.length >= MAX_MORNING_STAFF ? 'not-allowed' : 'pointer',
              opacity: selectedCodes.length >= MAX_MORNING_STAFF ? 0.6 : 1,
            }}
          >
            <option value="">
              {selectedCodes.length >= MAX_MORNING_STAFF
                ? `Đã đủ ${MAX_MORNING_STAFF}/${MAX_MORNING_STAFF} nhân sự`
                : placeholder}
            </option>
            {availableMembers.map((mem) => (
              <option key={mem.emp_code} value={mem.emp_code}>
                {mem.emp_code} — {mem.full_name}
              </option>
            ))}
          </select>

          {selectedCodes.length > 0 && shift === 'evening' && (
            <button
              type="button"
              onClick={() => clearShiftForDay(dateIso, 'evening')}
              style={{
                border: 'none',
                background: 'transparent',
                color: '#dc2626',
                fontSize: '11px',
                cursor: 'pointer',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
              title="Xóa lựa chọn Ca Tối để về mặc định Hotline"
            >
              Về Hotline
            </button>
          )}
        </div>
      </div>
    );
  };

  const renderShiftCell = (dateIso: string, shift: 'morning' | 'evening') => {
    const isMorning = shift === 'morning';
    const accentColor = isMorning ? 'rgba(217, 119, 6, 0.4)' : 'rgba(37, 99, 235, 0.35)';
    const selectedBg = isMorning ? '#fef3c7' : 'rgba(37, 99, 235, 0.1)';
    const selectedText = isMorning ? '#92400e' : '#1d4ed8';
    const placeholder = isMorning ? '+ Thêm nhân sự ca sáng...' : '+ Thêm nhân sự ca tối...';

    return (
      <td style={{ padding: '10px 10px', verticalAlign: 'top' }}>
        {renderShiftTagSelector(dateIso, shift, accentColor, selectedBg, selectedText, placeholder)}
      </td>
    );
  };

  const renderBackupCell = (dateIso: string) => {
    const bt = (draftBackupTimes[dateIso] || '').trim();
    const bCodes = draftBackupSelections[dateIso] || [];
    const timeInvalid = bt.length > 0 && !HHMM_REGEX.test(bt);
    const armed = bt.length > 0 && !timeInvalid && bCodes.length > 0;

    return (
      <td
        style={{
          padding: '10px 10px',
          verticalAlign: 'top',
          borderLeft: '2px solid var(--border-color)',
          backgroundColor: armed ? 'rgba(13, 148, 136, 0.05)' : 'transparent',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {/* Ô nhập giờ hẹn 24h HH:mm giống Hotline 3CX */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <Clock
              size={13}
              style={{
                flexShrink: 0,
                color: timeInvalid ? '#dc2626' : armed ? '#0f766e' : 'var(--text-secondary)',
              }}
            />
            <input
              type="text"
              value={draftBackupTimes[dateIso] || ''}
              onChange={(e) => {
                const rawVal = e.target.value;
                setDraftBackupTimes((prev) => ({ ...prev, [dateIso]: rawVal }));
                setHasUnsavedChanges(true);
              }}
              placeholder="Giờ hẹn (VD: 11:30)"
              maxLength={5}
              style={{
                flex: 1,
                minWidth: '92px',
                padding: '4px 7px',
                fontSize: '11.5px',
                borderRadius: '5px',
                border: timeInvalid
                  ? '1px solid #ef4444'
                  : armed
                    ? '1px solid #0d9488'
                    : '1px solid var(--border-color)',
                backgroundColor: 'var(--bg-primary)',
                color: 'var(--text-primary)',
                fontWeight: armed ? 700 : 400,
              }}
              title="Tùy chọn: nhập giờ 24h HH:mm để hệ thống tự gửi mail Backup đúng giờ hẹn"
            />
            {armed && (
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  padding: '2px 5px',
                  borderRadius: '4px',
                  backgroundColor: 'rgba(13, 148, 136, 0.14)',
                  color: '#0f766e',
                  whiteSpace: 'nowrap',
                }}
              >
                Đã hẹn {bt}
              </span>
            )}
            {timeInvalid && (
              <span style={{ fontSize: '10px', fontWeight: 600, color: '#dc2626', whiteSpace: 'nowrap' }}>
                Sai giờ
              </span>
            )}
          </div>

          {renderShiftTagSelector(
            dateIso,
            'backup',
            'rgba(13, 148, 136, 0.4)',
            'rgba(13, 148, 136, 0.1)',
            '#0f766e',
            '+ Thêm backup...'
          )}

          {bCodes.length > 0 && (
            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => handleOpenPreview(dateIso, true)}
                disabled={loadingPreview}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  padding: '3px 7px',
                  fontSize: '10.5px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                }}
                title="Xem trước nội dung email thông báo Backup"
              >
                <Eye size={10} />
                <span>Xem Mail</span>
              </button>

              <button
                type="button"
                onClick={() => handleSendEmailNow(dateIso, true)}
                disabled={sendingDateIso === dateIso}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  padding: '3px 8px',
                  fontSize: '10.5px',
                  fontWeight: 600,
                  borderRadius: '4px',
                  border: '1px solid #0d9488',
                  backgroundColor: 'rgba(13, 148, 136, 0.08)',
                  color: '#0f766e',
                  cursor: 'pointer',
                }}
                title="Gửi ngay email thông báo nhân sự Backup thay thế khi nhân sự chính nghỉ"
              >
                <Zap size={10} />
                <span>Gửi Mail Backup</span>
              </button>
            </div>
          )}
        </div>
      </td>
    );
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        maxWidth="1420px"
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
                  <strong>Ca Tối (tùy chọn):</strong> trống → <strong>"{EVENING_POLICY_TEXT}"</strong> •{' '}
                  <strong>Backup (nếu NS chính nghỉ):</strong> chọn nhân sự dự phòng + giờ hẹn tùy chọn (<strong>HH:mm</strong>) để hiển thị trong email hoặc gửi thông báo riêng •{' '}
                  Lúc <strong>09:00 (T2–T6)</strong> bỏ qua nếu ngày chưa điền lịch.
                </span>
              </div>

              {/* Bảng lịch T2 - T6 với sticky header & thanh cuộn ngang trên đỉnh */}
              <div
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: '8px',
                  overflow: 'hidden',
                }}
              >
                <TopScrollTable maxHeight="48vh">
                  <table style={{ width: '100%', minWidth: '1200px', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <thead>
                      <tr
                        style={{
                          position: 'sticky',
                          top: 0,
                          zIndex: 10,
                          backgroundColor: 'var(--bg-secondary)',
                          borderBottom: '2px solid var(--border-color)',
                        }}
                      >
                        <th style={{ padding: '10px 10px', textAlign: 'left', width: '110px', color: 'var(--text-primary)' }}>
                          Ngày / Thứ
                        </th>
                        <th style={{ padding: '10px 10px', textAlign: 'left', width: '250px', color: 'var(--text-primary)' }}>
                          Ca Sáng (Tối đa 2 NS)
                        </th>
                        <th style={{ padding: '10px 10px', textAlign: 'left', width: '250px', color: 'var(--text-primary)' }}>
                          Ca Tối (Trống → Hotline)
                        </th>
                        <th
                          style={{
                            padding: '10px 10px',
                            textAlign: 'left',
                            width: '275px',
                            color: '#0f766e',
                            borderLeft: '2px solid var(--border-color)',
                            backgroundColor: 'rgba(13, 148, 136, 0.06)',
                          }}
                        >
                          <div>Backup (Nếu NS chính nghỉ)</div>
                          <div style={{ fontSize: '10.5px', fontWeight: 400, color: 'var(--text-secondary)' }}>
                            Chọn NS dự phòng &amp; giờ hẹn / gửi mail
                          </div>
                        </th>
                        <th style={{ padding: '10px 10px', textAlign: 'left', width: '135px', color: 'var(--text-primary)' }}>
                          Ghi Chú
                        </th>
                        <th style={{ padding: '10px 10px', textAlign: 'center', width: '110px', color: 'var(--text-primary)' }}>
                          Thao Tác Mail
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {loadingSchedule ? (
                        <tr>
                          <td colSpan={6} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                            Đang tải lịch tuần...
                          </td>
                        </tr>
                      ) : scheduleDays.length === 0 ? (
                        <tr>
                          <td colSpan={6} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                            Không có dữ liệu tuần này.
                          </td>
                        </tr>
                      ) : (
                        scheduleDays.map((day) => {
                          const isToday = day.duty_date === todayIso;

                          return (
                            <tr
                              key={day.duty_date}
                              style={{
                                borderBottom: '1px solid var(--border-color)',
                                backgroundColor: isToday ? 'rgba(245, 158, 11, 0.06)' : 'var(--bg-card)',
                              }}
                            >
                              {/* Ngày / Thứ */}
                              <td style={{ padding: '10px 10px', verticalAlign: 'top' }}>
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

                              {/* Ca Sáng */}
                              {renderShiftCell(day.duty_date, 'morning')}

                              {/* Ca Tối */}
                              {renderShiftCell(day.duty_date, 'evening')}

                              {/* Backup (Nếu NS chính nghỉ) */}
                              {renderBackupCell(day.duty_date)}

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
                </TopScrollTable>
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
                      <th style={{ padding: '10px 10px', textAlign: 'left', width: '185px' }}>Ca Tối</th>
                      <th style={{ padding: '10px 10px', textAlign: 'left', width: '185px', color: '#0f766e' }}>
                        Backup (Nếu NS nghỉ)
                      </th>
                      <th style={{ padding: '10px 10px', textAlign: 'center', width: '150px' }}>Trạng Thái</th>
                      <th style={{ padding: '10px 10px', textAlign: 'center', width: '130px' }}>
                        Thời Gian Gửi
                      </th>
                      <th style={{ padding: '10px 10px', textAlign: 'left', width: '175px' }}>Email Nhận</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingHistory ? (
                      <tr>
                        <td colSpan={9} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                          Đang tải dữ liệu lịch sử...
                        </td>
                      </tr>
                    ) : historyItems.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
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
                            <td style={{ padding: '9px 10px', color: '#0f766e', fontWeight: 600 }}>
                              {item.backup_staff_text || '—'}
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
                  onClick={() => handleSendEmailNow(previewData.duty_date, previewIsBackup)}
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
