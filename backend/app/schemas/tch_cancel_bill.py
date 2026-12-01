# -*- coding: utf-8 -*-
"""
Pydantic v2 Schemas cho phân hệ Lịch Hủy Bill TCH (/api/v1/tch-cancel-bill).
Tương thích 100% Python 3.10.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import List, Optional
from pydantic import BaseModel, ConfigDict, Field


class TchMemberBase(BaseModel):
    """Thông tin cơ bản nhân sự Hủy Bill TCH."""

    emp_code: str = Field(..., min_length=1, max_length=50, description="Mã nhân viên (VD: E2332)")
    full_name: str = Field(..., min_length=1, max_length=150, description="Họ và tên nhân viên")
    is_active: bool = Field(default=True, description="Trạng thái hoạt động")
    sort_order: int = Field(default=10, description="Thứ tự hiển thị")


class TchMemberCreate(TchMemberBase):
    """Payload thêm mới nhân sự TCH."""

    pass


class TchMemberUpdate(BaseModel):
    """Payload chỉnh sửa nhân sự TCH."""

    emp_code: Optional[str] = Field(default=None, min_length=1, max_length=50)
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None


class TchMemberOut(TchMemberBase):
    """Thông tin trả về của nhân sự TCH."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class TchScheduleDayUpsert(BaseModel):
    """Cấu hình Ca Sáng, Ca Tối (tùy chọn) & Backup Hủy Bill TCH cho một ngày cụ thể (mỗi nhóm tối đa 2 nhân sự)."""

    duty_date: date
    morning_emp_codes: List[str] = Field(
        default_factory=list,
        description="Danh sách mã nhân sự Ca Sáng (tối đa 2 người)",
    )
    evening_emp_codes: List[str] = Field(
        default_factory=list,
        description="Danh sách mã nhân sự Ca Tối (tối đa 2 người; để trống -> Theo lịch trực chính hotline)",
    )
    backup_time: Optional[str] = Field(
        default=None,
        max_length=10,
        description="Giờ hẹn tự động gửi mail Backup 24h HH:mm (VD: 11:30)",
    )
    backup_emp_codes: List[str] = Field(
        default_factory=list,
        description="Danh sách mã nhân sự Backup khi NS chính nghỉ (tối đa 2 người)",
    )
    note: Optional[str] = Field(default=None, max_length=500)


class TchScheduleDayOut(BaseModel):
    """Thông tin hiển thị một ngày trong tuần T2-T6 của Lịch Hủy Bill TCH."""

    id: Optional[int] = None
    duty_date: date
    weekday_label: str
    is_weekend: bool = False
    morning_emp_codes: List[str] = Field(default_factory=list)
    morning_staff_details: List[TchMemberOut] = Field(default_factory=list)
    morning_staff_text: str = ""
    evening_emp_codes: List[str] = Field(default_factory=list)
    evening_staff_details: List[TchMemberOut] = Field(default_factory=list)
    evening_policy_text: str = "Theo lịch trực chính hotline"
    backup_time: Optional[str] = None
    backup_emp_codes: List[str] = Field(default_factory=list)
    backup_staff_details: List[TchMemberOut] = Field(default_factory=list)
    backup_staff_text: str = ""
    note: Optional[str] = None
    updated_by: Optional[str] = None
    updated_at: Optional[datetime] = None


class TchScheduleBulkSaveRequest(BaseModel):
    """Payload lưu hàng loạt lịch T2-T6."""

    days: List[TchScheduleDayUpsert]


class TchHistoryItem(BaseModel):
    """Một dòng trong Tab Lịch Sử & Xuất Excel (gộp log gửi mail và lịch đã phân công)."""

    row_key: str
    log_id: Optional[int] = None
    duty_date: date
    weekday_label: str
    morning_staff_text: str
    evening_policy_text: str = "Theo lịch trực chính hotline"
    backup_staff_text: str = ""
    status: str  # SENT | SKIPPED | FAILED | SCHEDULED
    recipients: Optional[str] = None
    triggered_by: Optional[str] = None
    error_message: Optional[str] = None
    note: Optional[str] = None
    sent_at: Optional[datetime] = None


class TchSendNowRequest(BaseModel):
    """Yêu cầu gửi email / xem thử email Lịch Hủy Bill TCH cho một ngày (mặc định hôm nay)."""

    duty_date: Optional[date] = None
    recipients: Optional[str] = None
    is_backup: bool = False


class TchDispatchResultOut(BaseModel):
    """Kết quả thực thi gửi email Lịch Hủy Bill TCH."""

    status: str  # SENT | SKIPPED | FAILED
    duty_date: date
    morning_staff_text: str
    evening_policy_text: str = "Theo lịch trực chính hotline"
    backup_staff_text: str = ""
    recipients: str = ""
    subject: str = ""
    message: str = ""
    log_id: Optional[int] = None


class TchEmailPreviewOut(BaseModel):
    """Bản xem trước nội dung email sẽ gửi cho ngày mục tiêu."""

    duty_date: date
    weekday_label: str
    will_send: bool
    reason: str = ""
    subject: str
    morning_staff_text: str
    evening_policy_text: str = "Theo lịch trực chính hotline"
    backup_staff_text: str = ""
    plain_body: str
    html_body: str
