# -*- coding: utf-8 -*-
"""
Service nghiệp vụ phân hệ Lịch Hủy Bill TCH (The Coffee House):
- Quản lý danh sách nhân sự Hủy Bill TCH (mặc định seed 6 nhân sự chuẩn)
- Quản lý lịch phân ca Thứ 2 - Thứ 6 (Ca Sáng tối đa 2 nhân sự; Ca Tối cố định "Theo lịch trực chính hotline")
- Tự động gửi email lúc 09:00 T2-T6 tới hcm.it.appsupport@ggg.com.vn (nếu ngày chưa điền nhân sự thì bỏ qua không gửi)
- Tra cứu lịch sử & xuất báo cáo Excel (.xlsx)
Tương thích 100% Python 3.10.
"""

from __future__ import annotations

import io
import json
import logging
import re
import smtplib
import ssl
from datetime import date, datetime, timedelta
from email.message import EmailMessage
from typing import Any, Callable, Dict, List, Optional, Tuple

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.models.tch_cancel_bill import (
    TchCancelBillLog,
    TchCancelBillMember,
    TchCancelBillSchedule,
)
from app.schemas.tch_cancel_bill import (
    TchDispatchResultOut,
    TchEmailPreviewOut,
    TchHistoryItem,
    TchMemberCreate,
    TchMemberOut,
    TchMemberUpdate,
    TchScheduleDayOut,
    TchScheduleDayUpsert,
)

logger = logging.getLogger("app.tch_cancel_bill")

EVENING_POLICY_TEXT = "Theo lịch trực chính hotline"
DEFAULT_TCH_RECIPIENTS = "hcm.it.appsupport@ggg.com.vn"
MAX_MORNING_STAFF = 2

WEEKDAY_NAMES_VI = {
    1: "Thứ Hai",
    2: "Thứ Ba",
    3: "Thứ Tư",
    4: "Thứ Năm",
    5: "Thứ Sáu",
    6: "Thứ Bảy",
    7: "Chủ Nhật",
}

DEFAULT_TCH_MEMBERS = [
    ("E2332", "Ngô Nhựt Duy", 10),
    ("E2343", "Phạm Trần Mạnh Hùng", 20),
    ("N0569", "Nguyễn Vũ Minh Thức", 30),
    ("1068182", "Tô Thị Quyên", 40),
    ("1051640", "Nguyễn Vi Trầm", 50),
    ("1085262", "Lê Hoàng Lực", 60),
]


def ensure_tch_seeded_data(db: Session) -> None:
    """Tự động khởi tạo 6 nhân sự mặc định nếu bảng TCH_CANCEL_BILL_MEMBERS đang trống."""
    count = db.query(TchCancelBillMember).count()
    if count > 0:
        return

    now_ts = datetime.now()
    for emp_code, full_name, sort_order in DEFAULT_TCH_MEMBERS:
        db.add(
            TchCancelBillMember(
                emp_code=emp_code,
                full_name=full_name,
                is_active=True,
                sort_order=sort_order,
                created_at=now_ts,
                updated_at=now_ts,
            )
        )
    db.commit()


def _parse_emp_codes_json(raw_json: Optional[str]) -> List[str]:
    if not raw_json:
        return []
    try:
        parsed = json.loads(raw_json)
        if isinstance(parsed, list):
            result: List[str] = []
            for item in parsed:
                cleaned = str(item or "").strip()
                if cleaned and cleaned not in result:
                    result.append(cleaned)
            return result
    except Exception:
        pass
    return []


def list_members(db: Session, active_only: bool = False) -> List[TchCancelBillMember]:
    """Lấy danh sách nhân sự Hủy Bill TCH theo thứ tự sort_order."""
    ensure_tch_seeded_data(db)
    query = db.query(TchCancelBillMember)
    if active_only:
        # Dùng == True thay vì .is_(True) cho tương thích SQL Server T-SQL
        query = query.filter(TchCancelBillMember.is_active == True)  # noqa: E712
    return query.order_by(TchCancelBillMember.sort_order.asc(), TchCancelBillMember.id.asc()).all()


def create_member(db: Session, payload: TchMemberCreate) -> TchCancelBillMember:
    """Thêm mới nhân sự Hủy Bill TCH."""
    ensure_tch_seeded_data(db)
    clean_code = payload.emp_code.strip()
    clean_name = payload.full_name.strip()
    if not clean_code or not clean_name:
        raise ValueError("Vui lòng nhập đầy đủ Mã nhân viên và Họ tên.")

    existing = (
        db.query(TchCancelBillMember)
        .filter(TchCancelBillMember.emp_code == clean_code)
        .first()
    )
    if existing:
        raise ValueError(f"Mã nhân viên '{clean_code}' đã tồn tại trong danh sách.")

    now_ts = datetime.now()
    mem = TchCancelBillMember(
        emp_code=clean_code,
        full_name=clean_name,
        is_active=bool(payload.is_active),
        sort_order=int(payload.sort_order or 10),
        created_at=now_ts,
        updated_at=now_ts,
    )
    db.add(mem)
    db.commit()
    db.refresh(mem)
    return mem


def update_member(
    db: Session, member_id: int, payload: TchMemberUpdate
) -> Optional[TchCancelBillMember]:
    """Cập nhật thông tin nhân sự Hủy Bill TCH theo ID."""
    mem = (
        db.query(TchCancelBillMember)
        .filter(TchCancelBillMember.id == member_id)
        .first()
    )
    if not mem:
        return None

    old_code = mem.emp_code
    if payload.emp_code is not None:
        new_code = payload.emp_code.strip()
        if not new_code:
            raise ValueError("Mã nhân viên không được để trống.")
        dup = (
            db.query(TchCancelBillMember)
            .filter(
                TchCancelBillMember.emp_code == new_code,
                TchCancelBillMember.id != member_id,
            )
            .first()
        )
        if dup:
            raise ValueError(f"Mã nhân viên '{new_code}' đã được sử dụng cho nhân sự khác.")
        mem.emp_code = new_code

    if payload.full_name is not None:
        clean_name = payload.full_name.strip()
        if not clean_name:
            raise ValueError("Họ tên nhân viên không được để trống.")
        mem.full_name = clean_name

    if payload.is_active is not None:
        mem.is_active = bool(payload.is_active)
    if payload.sort_order is not None:
        mem.sort_order = int(payload.sort_order)

    mem.updated_at = datetime.now()

    # Nếu đổi emp_code -> đồng bộ lại các ngày lịch chưa chạy đang tham chiếu old_code
    if payload.emp_code is not None and mem.emp_code != old_code:
        all_scheds = db.query(TchCancelBillSchedule).all()
        for sched in all_scheds:
            m_codes = _parse_emp_codes_json(sched.morning_staff_json)
            if old_code in m_codes:
                sched.morning_staff_json = json.dumps(
                    [mem.emp_code if c == old_code else c for c in m_codes],
                    ensure_ascii=False,
                )
            e_codes = _parse_emp_codes_json(sched.evening_staff_json)
            if old_code in e_codes:
                sched.evening_staff_json = json.dumps(
                    [mem.emp_code if c == old_code else c for c in e_codes],
                    ensure_ascii=False,
                )
            b_codes = _parse_emp_codes_json(sched.backup_staff_json)
            if old_code in b_codes:
                sched.backup_staff_json = json.dumps(
                    [mem.emp_code if c == old_code else c for c in b_codes],
                    ensure_ascii=False,
                )

    db.commit()
    db.refresh(mem)
    return mem


def delete_member(db: Session, member_id: int) -> bool:
    """Xóa một nhân sự khỏi danh mục TCH."""
    mem = (
        db.query(TchCancelBillMember)
        .filter(TchCancelBillMember.id == member_id)
        .first()
    )
    if not mem:
        return False
    db.delete(mem)
    db.commit()
    return True


def get_week_monday(anchor: date) -> date:
    """Trả về ngày Thứ Hai của tuần chứa ngày anchor."""
    return anchor - timedelta(days=anchor.weekday())


def format_morning_staff_text(details: List[TchMemberOut], raw_codes: List[str]) -> str:
    """Định dạng chuỗi hiển thị Ca Sáng: 'Ngô Nhựt Duy - E2332; Phạm Trần Mạnh Hùng - E2343'."""
    if details:
        parts = [f"{m.full_name} - {m.emp_code}" for m in details]
        return "; ".join(parts)
    if raw_codes:
        return "; ".join(raw_codes)
    return ""


def get_week_schedules(
    db: Session, start_date: Optional[date] = None
) -> List[TchScheduleDayOut]:
    """
    Lấy lịch 5 ngày làm việc (Thứ 2 -> Thứ 6) của tuần chứa start_date (mặc định tuần hiện tại).
    """
    monday = get_week_monday(start_date or date.today())
    friday = monday + timedelta(days=4)

    members = list_members(db, active_only=False)
    member_by_code: Dict[str, TchMemberOut] = {
        m.emp_code: TchMemberOut.model_validate(m) for m in members
    }

    rows = (
        db.query(TchCancelBillSchedule)
        .filter(
            TchCancelBillSchedule.duty_date >= monday,
            TchCancelBillSchedule.duty_date <= friday,
        )
        .all()
    )
    row_map = {r.duty_date: r for r in rows}

    result: List[TchScheduleDayOut] = []
    for offset in range(5):
        cur_date = monday + timedelta(days=offset)
        dow = cur_date.isoweekday()
        row = row_map.get(cur_date)
        morning_codes = _parse_emp_codes_json(row.morning_staff_json) if row else []
        morning_details = [member_by_code[c] for c in morning_codes if c in member_by_code]
        staff_text = format_morning_staff_text(morning_details, morning_codes)

        evening_codes = _parse_emp_codes_json(row.evening_staff_json) if row else []
        evening_details = [member_by_code[c] for c in evening_codes if c in member_by_code]
        evening_display = (
            format_morning_staff_text(evening_details, evening_codes)
            if evening_codes
            else EVENING_POLICY_TEXT
        )

        backup_codes = _parse_emp_codes_json(row.backup_staff_json) if row else []
        backup_details = [member_by_code[c] for c in backup_codes if c in member_by_code]
        backup_text = format_morning_staff_text(backup_details, backup_codes)
        backup_time_val = row.backup_time if row else None

        result.append(
            TchScheduleDayOut(
                id=row.id if row else None,
                duty_date=cur_date,
                weekday_label=WEEKDAY_NAMES_VI.get(dow, ""),
                is_weekend=(dow >= 6),
                morning_emp_codes=morning_codes,
                morning_staff_details=morning_details,
                morning_staff_text=staff_text,
                evening_emp_codes=evening_codes,
                evening_staff_details=evening_details,
                evening_policy_text=evening_display,
                backup_time=backup_time_val,
                backup_emp_codes=backup_codes,
                backup_staff_details=backup_details,
                backup_staff_text=backup_text,
                note=row.note if row else None,
                updated_by=row.updated_by if row else None,
                updated_at=row.updated_at if row else None,
            )
        )
    return result


_HHMM_RE = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")


def normalize_backup_time_str(raw_time: Optional[str], duty_date: date) -> Optional[str]:
    """Chuẩn hóa giờ hẹn Backup 24h HH:mm; báo lỗi rõ nếu sai định dạng."""
    cleaned = (raw_time or "").strip()
    if not cleaned:
        return None
    m = _HHMM_RE.match(cleaned)
    if not m:
        date_label = duty_date.strftime("%d-%m-%Y")
        raise ValueError(
            f"Ngày {date_label}: Giờ hẹn Backup '{cleaned}' không hợp lệ (nhập dạng 24h HH:mm, VD: 11:30)."
        )
    return f"{int(m.group(1)):02d}:{m.group(2)}"


def _clean_and_validate_shift_codes(
    raw_codes: Optional[List[str]],
    duty_date: date,
    shift_label: str,
) -> List[str]:
    """Loại bỏ mã trùng và kiểm tra chặt giới hạn tối đa 2 nhân sự cho mỗi ca."""
    cleaned: List[str] = []
    for raw_c in raw_codes or []:
        c = str(raw_c or "").strip()
        if c and c not in cleaned:
            cleaned.append(c)

    if len(cleaned) > MAX_MORNING_STAFF:
        date_label = duty_date.strftime("%d-%m-%Y")
        raise ValueError(
            f"Ngày {date_label}: {shift_label} chỉ được chọn tối đa {MAX_MORNING_STAFF} nhân sự."
        )
    return cleaned


def upsert_schedules(
    db: Session,
    days: List[TchScheduleDayUpsert],
    updated_by: str = "Admin",
) -> List[TchScheduleDayOut]:
    """Lưu cấu hình lịch phân ca T2-T6 (Ca Sáng, Ca Tối & Backup tối đa 2 nhân sự/nhóm)."""
    ensure_tch_seeded_data(db)
    if not days:
        return []

    now_ts = datetime.now()
    for day_in in days:
        cleaned_morning = _clean_and_validate_shift_codes(
            day_in.morning_emp_codes, day_in.duty_date, "Ca Sáng"
        )
        cleaned_evening = _clean_and_validate_shift_codes(
            day_in.evening_emp_codes, day_in.duty_date, "Ca Tối"
        )
        cleaned_backup = _clean_and_validate_shift_codes(
            day_in.backup_emp_codes, day_in.duty_date, "Backup"
        )
        norm_backup_time = normalize_backup_time_str(day_in.backup_time, day_in.duty_date)

        existing = (
            db.query(TchCancelBillSchedule)
            .filter(TchCancelBillSchedule.duty_date == day_in.duty_date)
            .first()
        )
        encoded_morning = json.dumps(cleaned_morning, ensure_ascii=False)
        encoded_evening = json.dumps(cleaned_evening, ensure_ascii=False) if cleaned_evening else None
        encoded_backup = json.dumps(cleaned_backup, ensure_ascii=False) if cleaned_backup else None
        clean_note = (day_in.note or "").strip() or None

        if existing:
            existing.morning_staff_json = encoded_morning
            existing.evening_staff_json = encoded_evening
            existing.backup_time = norm_backup_time
            existing.backup_staff_json = encoded_backup
            existing.note = clean_note
            existing.updated_by = updated_by
            existing.updated_at = now_ts
        else:
            db.add(
                TchCancelBillSchedule(
                    duty_date=day_in.duty_date,
                    morning_staff_json=encoded_morning,
                    evening_staff_json=encoded_evening,
                    backup_time=norm_backup_time,
                    backup_staff_json=encoded_backup,
                    note=clean_note,
                    updated_by=updated_by,
                    updated_at=now_ts,
                )
            )

    db.commit()
    anchor = min(d.duty_date for d in days)
    return get_week_schedules(db, start_date=anchor)


def _resolve_day_shifts(
    db: Session, target_date: date
) -> Tuple[List[str], str, List[str], str, List[str], str]:
    """Trả về (morning_codes, morning_text, evening_codes, evening_display_text, backup_codes, backup_text) của ngày target_date."""
    members = list_members(db, active_only=False)
    member_by_code: Dict[str, TchMemberOut] = {
        m.emp_code: TchMemberOut.model_validate(m) for m in members
    }
    sched = (
        db.query(TchCancelBillSchedule)
        .filter(TchCancelBillSchedule.duty_date == target_date)
        .first()
    )
    m_codes = _parse_emp_codes_json(sched.morning_staff_json) if sched else []
    m_details = [member_by_code[c] for c in m_codes if c in member_by_code]
    m_text = format_morning_staff_text(m_details, m_codes)

    e_codes = _parse_emp_codes_json(sched.evening_staff_json) if sched else []
    e_details = [member_by_code[c] for c in e_codes if c in member_by_code]
    e_display = (
        format_morning_staff_text(e_details, e_codes)
        if e_codes
        else EVENING_POLICY_TEXT
    )

    b_codes = _parse_emp_codes_json(sched.backup_staff_json) if sched else []
    b_details = [member_by_code[c] for c in b_codes if c in member_by_code]
    b_text = format_morning_staff_text(b_details, b_codes)
    return m_codes, m_text, e_codes, e_display, b_codes, b_text


def build_tch_cancel_bill_email(
    duty_date: date,
    staff_text: str,
    evening_text: str = EVENING_POLICY_TEXT,
    has_evening_staff: bool = False,
    backup_text: str = "",
    is_backup_dispatch: bool = False,
) -> Tuple[str, str, str]:
    """
    Tạo tiêu đề, nội dung plain-text và nội dung HTML cho email thông báo Lịch Hủy Bill TCH.
    Định dạng rõ ràng:
      - Ca Sáng: Nhân viên : <Họ Tên - Mã NV>
      - Ca Tối : Nếu có cấu hình -> Nhân viên : <Họ Tên - Mã NV>; nếu chưa cấu hình -> Theo lịch trực chính hotline
      - Backup (nếu nhân sự chính nghỉ): Nhân viên : <Họ Tên - Mã NV> (hiển thị thêm 1 dòng khi có cấu hình Backup)
    """
    date_str = duty_date.strftime("%d-%m-%Y")
    weekday_label = WEEKDAY_NAMES_VI.get(duty_date.isoweekday(), "")
    if is_backup_dispatch:
        subject = f"[Lịch Hủy Bill TCH - Backup] Cập nhật nhân sự thay thế ngày {date_str}"
    else:
        subject = f"[Lịch Hủy Bill TCH] Nhân sự hủy bill ngày {date_str}"

    morning_line_value = f"Nhân viên : {staff_text}" if staff_text else "(Chưa phân công)"
    evening_line_value = (
        f"Nhân viên : {evening_text}" if has_evening_staff else (evening_text or EVENING_POLICY_TEXT)
    )
    clean_backup = (backup_text or "").strip()
    backup_plain_line = (
        f"- Backup (Nếu nhân sự chính nghỉ) : Nhân viên : {clean_backup}\n"
        if clean_backup
        else ""
    )

    plain_body = (
        "Dear Team App,\n"
        f"Thông tin nhân sự phụ trách Hủy Bill TCH ngày {date_str} ({weekday_label}):\n"
        f"- Ca Sáng: {morning_line_value}\n"
        f"- Ca Tối: {evening_line_value}\n"
        f"{backup_plain_line}\n"
        "Email được gửi tự động từ Hệ Thống Quản Lý Dự Án & Vận Hành IT Golden Gate."
    )

    safe_morning = (
        morning_line_value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    )
    safe_evening = (
        evening_line_value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
    safe_backup_val = (
        f"Nhân viên : {clean_backup}"
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
    backup_row_html = ""
    if clean_backup:
        backup_row_html = f"""
            <tr>
              <td style="padding: 10px 12px; border: 1px solid #E5E7EB; background: #F0FDFA; font-weight: 700; color: #0F766E;">
                Backup (Nếu nhân sự chính nghỉ)
              </td>
              <td style="padding: 10px 12px; border: 1px solid #E5E7EB; font-weight: 600; color: #0F766E;">
                {safe_backup_val}
              </td>
            </tr>"""

    header_grad = (
        "linear-gradient(90deg, #0D9488, #0F766E)"
        if is_backup_dispatch
        else "linear-gradient(90deg, #F59E0B, #D97706)"
    )
    header_title = (
        "LỊCH HỦY BILL TCH — CẬP NHẬT BACKUP"
        if is_backup_dispatch
        else "LỊCH NHÂN SỰ HỦY BILL TCH"
    )

    html_body = f"""
    <html>
    <head>
      <meta charset="utf-8" />
    </head>
    <body style="font-family: 'Segoe UI', Tahoma, Arial, sans-serif; color: #1F2937; font-size: 14px; line-height: 1.6;">
      <div style="max-width: 640px; margin: 0 auto; border: 1px solid #E5E7EB; border-radius: 10px; overflow: hidden; background: #FFFFFF;">
        <div style="background: {header_grad}; color: #FFFFFF; padding: 14px 20px;">
          <div style="font-size: 16px; font-weight: 700;">{header_title}</div>
          <div style="font-size: 12.5px; opacity: 0.95;">Ngày {date_str} ({weekday_label})</div>
        </div>
        <div style="padding: 18px 20px;">
          <p style="margin: 0 0 4px 0;">Dear Team App,</p>
          <p style="margin: 0 0 12px 0;">
            Thông tin nhân sự phụ trách <strong>Hủy Bill TCH</strong> ngày <strong>{date_str} ({weekday_label})</strong>:
          </p>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 13.5px;">
            <tr>
              <td style="padding: 10px 12px; border: 1px solid #E5E7EB; background: #FFFBEB; font-weight: 700; width: 225px; color: #92400E;">
                Ca Sáng
              </td>
              <td style="padding: 10px 12px; border: 1px solid #E5E7EB; font-weight: 600; color: #111827;">
                {safe_morning}
              </td>
            </tr>
            <tr>
              <td style="padding: 10px 12px; border: 1px solid #E5E7EB; background: #F8FAFC; font-weight: 700; color: #334155;">
                Ca Tối
              </td>
              <td style="padding: 10px 12px; border: 1px solid #E5E7EB; font-weight: {'600' if has_evening_staff else '500'}; color: {'#111827' if has_evening_staff else '#475569'};">
                {safe_evening}
              </td>
            </tr>{backup_row_html}
          </table>
          <div style="font-size: 12px; color: #6B7280; border-top: 1px solid #F3F4F6; padding-top: 10px;">
            Email được gửi tự động từ Hệ Thống Quản Lý Dự Án &amp; Vận Hành IT Golden Gate.
          </div>
        </div>
      </div>
    </body>
    </html>
    """
    return subject, html_body, plain_body


def preview_tch_email(
    db: Session,
    target_date: Optional[date] = None,
    is_backup: bool = False,
) -> TchEmailPreviewOut:
    """Tạo bản xem trước email Lịch Hủy Bill TCH cho ngày được chọn."""
    eff_date = target_date or date.today()
    dow = eff_date.isoweekday()
    weekday_label = WEEKDAY_NAMES_VI.get(dow, "")
    m_codes, staff_text, e_codes, evening_display, b_codes, backup_text = _resolve_day_shifts(
        db, eff_date
    )

    will_send = True
    reason = "Sẵn sàng gửi email thông báo."
    if is_backup:
        if not b_codes:
            will_send = False
            reason = "Ngày này chưa chọn nhân sự Backup — chưa thể gửi thông báo Backup."
        else:
            reason = "Sẵn sàng gửi email thông báo nhân sự Backup (khi nhân sự chính nghỉ)."
    else:
        if dow >= 6:
            will_send = False
            reason = "Thứ Bảy / Chủ Nhật không nằm trong lịch T2–T6 — hệ thống sẽ bỏ qua không gửi mail."
        elif not m_codes and not e_codes and not b_codes:
            will_send = False
            reason = "Ngày này chưa điền lịch nhân sự — lúc 09:00 hệ thống sẽ tự động bỏ qua không gửi mail."

    display_staff = staff_text or "(Chưa điền nhân sự Ca Sáng)"
    subject, html_body, plain_body = build_tch_cancel_bill_email(
        eff_date,
        display_staff,
        evening_text=evening_display,
        has_evening_staff=bool(e_codes),
        backup_text=backup_text,
        is_backup_dispatch=is_backup,
    )
    return TchEmailPreviewOut(
        duty_date=eff_date,
        weekday_label=weekday_label,
        will_send=will_send,
        reason=reason,
        subject=subject,
        morning_staff_text=staff_text,
        evening_policy_text=evening_display,
        backup_staff_text=backup_text,
        plain_body=plain_body,
        html_body=html_body,
    )


def _default_send_smtp_email(
    subject: str,
    html_body: str,
    plain_body: str,
    recipients: List[str],
) -> None:
    """Gửi email SMTP sử dụng cấu hình chuẩn từ JobSchedulerService."""
    from app.services.job_scheduler_service import JobSchedulerService

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"Hệ Thống Quản Trị ITSS <{JobSchedulerService.SMTP_USER}>"
    msg["To"] = ", ".join(recipients)
    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    context = ssl.create_default_context()
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.maximum_version = ssl.TLSVersion.TLSv1_2

    with smtplib.SMTP(
        JobSchedulerService.SMTP_HOST,
        JobSchedulerService.SMTP_PORT,
        timeout=20,
    ) as server:
        server.ehlo()
        server.starttls(context=context)
        server.login(JobSchedulerService.SMTP_USER, JobSchedulerService.SMTP_PASSWORD)
        server.send_message(msg)


def _parse_recipients(recipients_str: Optional[str]) -> List[str]:
    raw = (recipients_str or "").strip() or DEFAULT_TCH_RECIPIENTS
    cleaned: List[str] = []
    for part in raw.replace(";", ",").split(","):
        item = part.strip().rstrip(",")
        if item and "@" in item and item not in cleaned:
            cleaned.append(item)
    if not cleaned:
        cleaned.append(DEFAULT_TCH_RECIPIENTS)
    return cleaned


def has_sent_email_for_date(db: Session, duty_date: date) -> bool:
    """Kiểm tra ngày duty_date đã gửi thành công email Lịch Hủy Bill TCH hay chưa."""
    row = (
        db.query(TchCancelBillLog)
        .filter(
            TchCancelBillLog.duty_date == duty_date,
            TchCancelBillLog.status == "SENT",
        )
        .first()
    )
    return row is not None


def has_tch_backup_sent_for_slot(db: Session, duty_date: date, hhmm: str) -> bool:
    """Kiểm tra mốc giờ Backup hhmm trong ngày duty_date đã gửi mail thành công chưa (chống trùng)."""
    marker = f"Hẹn giờ Backup ({hhmm})"
    row = (
        db.query(TchCancelBillLog)
        .filter(
            TchCancelBillLog.duty_date == duty_date,
            TchCancelBillLog.status == "SENT",
            TchCancelBillLog.triggered_by == marker,
        )
        .first()
    )
    return row is not None


def get_due_tch_backup_dispatches(
    db: Session, duty_date: date, current_hhmm: str
) -> List[str]:
    """Trả về danh sách mốc giờ Backup tới hạn trong ngày duty_date (chỉ khi có backup_time == current_hhmm và có nhân sự Backup)."""
    sched = (
        db.query(TchCancelBillSchedule)
        .filter(TchCancelBillSchedule.duty_date == duty_date)
        .first()
    )
    if not sched:
        return []
    b_time = (sched.backup_time or "").strip()
    b_codes = _parse_emp_codes_json(sched.backup_staff_json)
    if b_time == current_hhmm and len(b_codes) > 0:
        return [b_time]
    return []


def run_daily_tch_cancel_bill_dispatch(
    db: Session,
    target_date: Optional[date] = None,
    recipients_str: Optional[str] = None,
    triggered_by: str = "Hệ thống (Auto)",
    send_fn: Optional[Callable[[str, str, str, List[str]], None]] = None,
    is_backup: bool = False,
) -> TchDispatchResultOut:
    """
    Thực thi gửi email Lịch Hủy Bill TCH cho ngày target_date:
    - Nếu is_backup=False (lịch chính 09:00 / gửi ngay):
      + T7/CN hoặc chưa điền nhân sự nào -> Bỏ qua (SKIPPED).
      + Gửi email gồm Ca Sáng, Ca Tối (cấu hình riêng hoặc "Theo lịch trực chính hotline"), và dòng Backup nếu có.
    - Nếu is_backup=True (Hẹn giờ Backup hoặc Gửi Mail Backup ngay khi NS chính nghỉ):
      + Chưa chọn nhân sự Backup -> Bỏ qua (SKIPPED).
      + Gửi email tiêu đề Backup cập nhật nhân sự thay thế + dòng Backup nổi bật.
    """
    ensure_tch_seeded_data(db)
    eff_date = target_date or date.today()
    date_label = eff_date.strftime("%d-%m-%Y")
    recipients = _parse_recipients(recipients_str)
    recipients_joined = ", ".join(recipients)
    is_auto = triggered_by == "Hệ thống (Auto)"

    if not is_backup and is_auto and eff_date.isoweekday() >= 6:
        msg = f"Ngày {date_label} là cuối tuần (T7/CN) — Bỏ qua không gửi mail."
        return TchDispatchResultOut(
            status="SKIPPED",
            duty_date=eff_date,
            morning_staff_text="",
            evening_policy_text=EVENING_POLICY_TEXT,
            backup_staff_text="",
            recipients=recipients_joined,
            message=msg,
        )

    if not is_backup and is_auto and has_sent_email_for_date(db, eff_date):
        msg = f"Lịch Hủy Bill TCH ngày {date_label} đã được gửi email trước đó."
        return TchDispatchResultOut(
            status="SKIPPED",
            duty_date=eff_date,
            morning_staff_text="",
            evening_policy_text=EVENING_POLICY_TEXT,
            backup_staff_text="",
            recipients=recipients_joined,
            message=msg,
        )

    m_codes, staff_text, e_codes, evening_display, b_codes, backup_text = _resolve_day_shifts(
        db, eff_date
    )
    if is_backup and not b_codes:
        msg = f"Ngày {date_label} chưa chọn nhân sự Backup — Bỏ qua không gửi mail Backup."
        skip_log = TchCancelBillLog(
            duty_date=eff_date,
            morning_staff_text=staff_text,
            evening_policy_text=evening_display,
            backup_staff_text="",
            status="SKIPPED",
            recipients=recipients_joined,
            triggered_by=triggered_by,
            error_message=msg,
            sent_at=datetime.now(),
        )
        db.add(skip_log)
        db.commit()
        db.refresh(skip_log)
        return TchDispatchResultOut(
            status="SKIPPED",
            duty_date=eff_date,
            morning_staff_text=staff_text,
            evening_policy_text=evening_display,
            backup_staff_text="",
            recipients=recipients_joined,
            message=msg,
            log_id=skip_log.id,
        )

    if not is_backup and not m_codes and not e_codes and not b_codes:
        msg = f"Ngày {date_label} chưa điền lịch nhân sự — Bỏ qua không gửi mail."
        skip_log = TchCancelBillLog(
            duty_date=eff_date,
            morning_staff_text="",
            evening_policy_text=EVENING_POLICY_TEXT,
            backup_staff_text="",
            status="SKIPPED",
            recipients=recipients_joined,
            triggered_by=triggered_by,
            error_message=msg,
            sent_at=datetime.now(),
        )
        db.add(skip_log)
        db.commit()
        db.refresh(skip_log)
        return TchDispatchResultOut(
            status="SKIPPED",
            duty_date=eff_date,
            morning_staff_text="",
            evening_policy_text=EVENING_POLICY_TEXT,
            backup_staff_text="",
            recipients=recipients_joined,
            message=msg,
            log_id=skip_log.id,
        )

    subject, html_body, plain_body = build_tch_cancel_bill_email(
        eff_date,
        staff_text,
        evening_text=evening_display,
        has_evening_staff=bool(e_codes),
        backup_text=backup_text,
        is_backup_dispatch=is_backup,
    )
    actual_sender = send_fn or _default_send_smtp_email

    try:
        actual_sender(subject, html_body, plain_body, recipients)
        log_row = TchCancelBillLog(
            duty_date=eff_date,
            morning_staff_text=staff_text or "(Chưa phân công Ca Sáng)",
            evening_policy_text=evening_display,
            backup_staff_text=backup_text,
            status="SENT",
            recipients=recipients_joined,
            triggered_by=triggered_by,
            error_message=None,
            sent_at=datetime.now(),
        )
        db.add(log_row)
        db.commit()
        db.refresh(log_row)
        logger.info(
            "[TCH_CANCEL_BILL] Đã gửi mail ngày %s (Sáng: %s | Tối: %s | Backup: %s) tới %s",
            date_label,
            staff_text or "Trống",
            evening_display,
            backup_text or "Không",
            recipients_joined,
        )
        return TchDispatchResultOut(
            status="SENT",
            duty_date=eff_date,
            morning_staff_text=staff_text,
            evening_policy_text=evening_display,
            backup_staff_text=backup_text,
            recipients=recipients_joined,
            subject=subject,
            message=f"Đã gửi email thành công tới {recipients_joined}.",
            log_id=log_row.id,
        )
    except Exception as exc:
        err_msg = str(exc)
        fail_row = TchCancelBillLog(
            duty_date=eff_date,
            morning_staff_text=staff_text or "(Chưa phân công Ca Sáng)",
            evening_policy_text=evening_display,
            backup_staff_text=backup_text,
            status="FAILED",
            recipients=recipients_joined,
            triggered_by=triggered_by,
            error_message=err_msg,
            sent_at=datetime.now(),
        )
        db.add(fail_row)
        db.commit()
        db.refresh(fail_row)
        logger.error("[TCH_CANCEL_BILL] Lỗi gửi mail ngày %s: %s", date_label, err_msg)
        return TchDispatchResultOut(
            status="FAILED",
            duty_date=eff_date,
            morning_staff_text=staff_text,
            evening_policy_text=evening_display,
            backup_staff_text=backup_text,
            recipients=recipients_joined,
            subject=subject,
            message=f"Lỗi gửi email: {err_msg}",
            log_id=fail_row.id,
        )


def list_history(
    db: Session,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    search: Optional[str] = None,
    status_filter: Optional[str] = None,
    limit: int = 300,
) -> List[TchHistoryItem]:
    """
    Trả về lịch sử phân ca & gửi email Lịch Hủy Bill TCH (hỗ trợ lọc khoảng ngày, từ khóa và trạng thái).
    Gộp bản ghi nhật ký TCH_CANCEL_BILL_LOGS và các ngày đã phân công trong TCH_CANCEL_BILL_SCHEDULES chưa gửi mail.
    """
    ensure_tch_seeded_data(db)
    members = list_members(db, active_only=False)
    member_by_code: Dict[str, TchMemberOut] = {
        m.emp_code: TchMemberOut.model_validate(m) for m in members
    }

    log_query = db.query(TchCancelBillLog)
    sched_query = db.query(TchCancelBillSchedule)
    if from_date:
        log_query = log_query.filter(TchCancelBillLog.duty_date >= from_date)
        sched_query = sched_query.filter(TchCancelBillSchedule.duty_date >= from_date)
    if to_date:
        log_query = log_query.filter(TchCancelBillLog.duty_date <= to_date)
        sched_query = sched_query.filter(TchCancelBillSchedule.duty_date <= to_date)

    logs = (
        log_query.order_by(desc(TchCancelBillLog.duty_date), desc(TchCancelBillLog.sent_at))
        .limit(limit)
        .all()
    )
    schedules = sched_query.order_by(desc(TchCancelBillSchedule.duty_date)).all()
    sched_note_map = {s.duty_date: s.note for s in schedules}
    logged_sent_dates = {l.duty_date for l in logs if l.status == "SENT"}

    combined: List[TchHistoryItem] = []
    for l in logs:
        dow = l.duty_date.isoweekday()
        combined.append(
            TchHistoryItem(
                row_key=f"log_{l.id}",
                log_id=l.id,
                duty_date=l.duty_date,
                weekday_label=WEEKDAY_NAMES_VI.get(dow, ""),
                morning_staff_text=l.morning_staff_text or "(Chưa phân nhân sự)",
                evening_policy_text=l.evening_policy_text or EVENING_POLICY_TEXT,
                backup_staff_text=getattr(l, "backup_staff_text", None) or "",
                status=l.status,
                recipients=l.recipients,
                triggered_by=l.triggered_by,
                error_message=l.error_message,
                note=sched_note_map.get(l.duty_date),
                sent_at=l.sent_at,
            )
        )

    # Thêm các ngày đã điền lịch nhưng chưa có bản ghi SENT (chờ gửi)
    for s in schedules:
        if s.duty_date in logged_sent_dates:
            continue
        m_codes = _parse_emp_codes_json(s.morning_staff_json)
        e_codes = _parse_emp_codes_json(s.evening_staff_json)
        b_codes = _parse_emp_codes_json(s.backup_staff_json)
        if not m_codes and not e_codes and not b_codes:
            continue
        m_details = [member_by_code[c] for c in m_codes if c in member_by_code]
        staff_text = format_morning_staff_text(m_details, m_codes) or "(Chưa phân nhân sự)"
        e_details = [member_by_code[c] for c in e_codes if c in member_by_code]
        evening_display = (
            format_morning_staff_text(e_details, e_codes)
            if e_codes
            else EVENING_POLICY_TEXT
        )
        b_details = [member_by_code[c] for c in b_codes if c in member_by_code]
        backup_display = format_morning_staff_text(b_details, b_codes)
        dow = s.duty_date.isoweekday()
        combined.append(
            TchHistoryItem(
                row_key=f"sched_{s.duty_date.isoformat()}",
                log_id=None,
                duty_date=s.duty_date,
                weekday_label=WEEKDAY_NAMES_VI.get(dow, ""),
                morning_staff_text=staff_text,
                evening_policy_text=evening_display,
                backup_staff_text=backup_display,
                status="SCHEDULED",
                recipients=DEFAULT_TCH_RECIPIENTS,
                triggered_by=s.updated_by,
                error_message=None,
                note=s.note,
                sent_at=None,
            )
        )

    # Sắp xếp mới nhất lên trên theo duty_date và sent_at
    combined.sort(
        key=lambda item: (
            item.duty_date.toordinal(),
            item.sent_at.timestamp() if item.sent_at else 0.0,
        ),
        reverse=True,
    )

    clean_status = (status_filter or "").strip().upper()
    if clean_status and clean_status != "ALL":
        combined = [i for i in combined if i.status.upper() == clean_status]

    clean_search = (search or "").strip().lower()
    if clean_search:
        filtered: List[TchHistoryItem] = []
        for item in combined:
            date_str = item.duty_date.strftime("%d-%m-%Y").lower()
            haystack = " | ".join(
                [
                    date_str,
                    item.weekday_label.lower(),
                    (item.morning_staff_text or "").lower(),
                    (item.evening_policy_text or "").lower(),
                    (item.backup_staff_text or "").lower(),
                    (item.recipients or "").lower(),
                    (item.note or "").lower(),
                    (item.triggered_by or "").lower(),
                ]
            )
            if clean_search in haystack:
                filtered.append(item)
        combined = filtered

    return combined[:limit]


def export_history_excel_bytes(items: List[TchHistoryItem]) -> bytes:
    """Xuất danh sách Lịch Sử Hủy Bill TCH ra file Excel (.xlsx)."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Lich Huy Bill TCH"

    title_font = Font(name="Calibri", size=14, bold=True, color="92400E")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    header_fill = PatternFill(start_color="D97706", end_color="D97706", fill_type="solid")
    border_thin = Border(
        left=Side(style="thin", color="D1D5DB"),
        right=Side(style="thin", color="D1D5DB"),
        top=Side(style="thin", color="D1D5DB"),
        bottom=Side(style="thin", color="D1D5DB"),
    )

    ws.merge_cells("A1:J1")
    ws["A1"] = "LỊCH SỬ PHÂN CÔNG & GỬI EMAIL HỦY BILL TCH"
    ws["A1"].font = title_font
    ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 28

    headers = [
        "STT",
        "Ngày (dd-mm-yyyy)",
        "Thứ",
        "Ca Sáng (Nhân sự Hủy Bill TCH)",
        "Ca Tối",
        "Backup (Nếu NS chính nghỉ)",
        "Trạng Thái",
        "Thời Gian Gửi Mail",
        "Email Nhận",
        "Ghi Chú / Chi Tiết",
    ]
    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=2, column=col_idx)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border_thin
    ws.row_dimensions[2].height = 24

    status_map = {
        "SENT": "Đã gửi email",
        "SCHEDULED": "Đã lên lịch (chờ 09:00)",
        "SKIPPED": "Bỏ qua (Chưa điền lịch)",
        "FAILED": "Gửi lỗi",
    }

    for idx, item in enumerate(items, start=1):
        sent_str = item.sent_at.strftime("%d-%m-%Y %H:%M") if item.sent_at else "—"
        note_text = item.error_message or item.note or ""
        row_vals = [
            idx,
            item.duty_date.strftime("%d-%m-%Y"),
            item.weekday_label,
            item.morning_staff_text,
            item.evening_policy_text or EVENING_POLICY_TEXT,
            item.backup_staff_text or "—",
            status_map.get(item.status, item.status),
            sent_str,
            item.recipients or "",
            note_text,
        ]
        ws.append(row_vals)
        cur_row = idx + 2
        for col_idx in range(1, len(headers) + 1):
            c = ws.cell(row=cur_row, column=col_idx)
            c.border = border_thin
            c.alignment = Alignment(
                horizontal="center" if col_idx in (1, 2, 3, 7, 8) else "left",
                vertical="center",
                wrap_text=True,
            )

    col_widths = [6, 18, 12, 36, 28, 34, 24, 18, 30, 32]
    for col_idx, width in enumerate(col_widths, start=1):
        col_letter = openpyxl.utils.get_column_letter(col_idx)
        ws.column_dimensions[col_letter].width = width

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
