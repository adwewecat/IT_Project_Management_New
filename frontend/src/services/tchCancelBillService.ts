import apiClient from './api';
import {
  TchDispatchResult,
  TchEmailPreview,
  TchHistoryItem,
  TchMember,
  TchMemberCreate,
  TchMemberUpdate,
  TchScheduleDay,
  TchScheduleDayUpsert,
} from '../types/tchCancelBill';

export interface TchHistoryQuery {
  from_date?: string;
  to_date?: string;
  search?: string;
  status_filter?: string;
}

export const tchCancelBillService = {
  // Danh sách nhân sự
  getMembers: async (activeOnly = false): Promise<TchMember[]> => {
    const res = await apiClient.get<TchMember[]>('/tch-cancel-bill/members', {
      params: activeOnly ? { active_only: true } : undefined,
    });
    return res.data;
  },

  createMember: async (payload: TchMemberCreate): Promise<TchMember> => {
    const res = await apiClient.post<TchMember>('/tch-cancel-bill/members', payload);
    return res.data;
  },

  updateMember: async (memberId: number, payload: TchMemberUpdate): Promise<TchMember> => {
    const res = await apiClient.put<TchMember>(`/tch-cancel-bill/members/${memberId}`, payload);
    return res.data;
  },

  deleteMember: async (memberId: number): Promise<void> => {
    await apiClient.delete(`/tch-cancel-bill/members/${memberId}`);
  },

  // Lịch phân ca tuần (T2 - T6)
  getWeekSchedules: async (startDateIso: string): Promise<TchScheduleDay[]> => {
    const res = await apiClient.get<TchScheduleDay[]>('/tch-cancel-bill/schedules', {
      params: { start_date: startDateIso },
    });
    return res.data;
  },

  saveSchedules: async (days: TchScheduleDayUpsert[]): Promise<TchScheduleDay[]> => {
    const res = await apiClient.put<TchScheduleDay[]>('/tch-cancel-bill/schedules', { days });
    return res.data;
  },

  // Lịch sử & Xuất Excel
  getHistory: async (query: TchHistoryQuery = {}): Promise<TchHistoryItem[]> => {
    const params: Record<string, string> = {};
    if (query.from_date) params.from_date = query.from_date;
    if (query.to_date) params.to_date = query.to_date;
    if (query.search) params.search = query.search;
    if (query.status_filter && query.status_filter !== 'ALL') {
      params.status_filter = query.status_filter;
    }
    const res = await apiClient.get<TchHistoryItem[]>('/tch-cancel-bill/history', { params });
    return res.data;
  },

  exportHistoryExcel: async (query: TchHistoryQuery = {}): Promise<void> => {
    const params: Record<string, string> = {};
    if (query.from_date) params.from_date = query.from_date;
    if (query.to_date) params.to_date = query.to_date;
    if (query.search) params.search = query.search;
    if (query.status_filter && query.status_filter !== 'ALL') {
      params.status_filter = query.status_filter;
    }
    const res = await apiClient.get('/tch-cancel-bill/history/export-excel', {
      params,
      responseType: 'blob',
    });
    const blob = new Blob([res.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const todayTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    link.setAttribute('download', `Lich_Huy_Bill_TCH_${todayTag}.xlsx`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  // Xem trước & Gửi email
  previewEmail: async (dutyDateIso?: string, isBackup = false): Promise<TchEmailPreview> => {
    const params: Record<string, string | boolean> = {};
    if (dutyDateIso) params.duty_date = dutyDateIso;
    if (isBackup) params.is_backup = true;
    const res = await apiClient.get<TchEmailPreview>('/tch-cancel-bill/preview-email', {
      params: Object.keys(params).length ? params : undefined,
    });
    return res.data;
  },

  sendNow: async (
    dutyDateIso?: string,
    recipients?: string,
    isBackup = false
  ): Promise<TchDispatchResult> => {
    const res = await apiClient.post<TchDispatchResult>('/tch-cancel-bill/send-now', {
      duty_date: dutyDateIso || undefined,
      recipients: recipients || undefined,
      is_backup: isBackup,
    });
    return res.data;
  },
};
