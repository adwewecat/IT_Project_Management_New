export interface TchMember {
  id: number;
  emp_code: string;
  full_name: string;
  is_active: boolean;
  sort_order: number;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface TchMemberCreate {
  emp_code: string;
  full_name: string;
  is_active?: boolean;
  sort_order?: number;
}

export interface TchMemberUpdate {
  emp_code?: string;
  full_name?: string;
  is_active?: boolean;
  sort_order?: number;
}

export interface TchScheduleDay {
  id?: number | null;
  duty_date: string; // YYYY-MM-DD
  weekday_label: string;
  is_weekend: boolean;
  morning_emp_codes: string[];
  morning_staff_details: TchMember[];
  morning_staff_text: string;
  evening_emp_codes: string[];
  evening_staff_details: TchMember[];
  evening_policy_text: string;
  backup_time?: string | null;
  backup_emp_codes: string[];
  backup_staff_details: TchMember[];
  backup_staff_text: string;
  note?: string | null;
  updated_by?: string | null;
  updated_at?: string | null;
}

export interface TchScheduleDayUpsert {
  duty_date: string;
  morning_emp_codes: string[];
  evening_emp_codes: string[];
  backup_time?: string | null;
  backup_emp_codes: string[];
  note?: string | null;
}

export interface TchHistoryItem {
  row_key: string;
  log_id?: number | null;
  duty_date: string;
  weekday_label: string;
  morning_staff_text: string;
  evening_policy_text: string;
  backup_staff_text?: string;
  status: 'SENT' | 'SCHEDULED' | 'SKIPPED' | 'FAILED' | string;
  recipients?: string | null;
  triggered_by?: string | null;
  error_message?: string | null;
  note?: string | null;
  sent_at?: string | null;
}

export interface TchEmailPreview {
  duty_date: string;
  weekday_label: string;
  will_send: boolean;
  reason: string;
  subject: string;
  morning_staff_text: string;
  evening_policy_text: string;
  backup_staff_text?: string;
  plain_body: string;
  html_body: string;
}

export interface TchDispatchResult {
  status: 'SENT' | 'SKIPPED' | 'FAILED' | string;
  duty_date: string;
  morning_staff_text: string;
  evening_policy_text: string;
  backup_staff_text?: string;
  recipients?: string | null;
  subject?: string | null;
  message: string;
  log_id?: number | null;
}
