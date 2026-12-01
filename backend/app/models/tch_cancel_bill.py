# -*- coding: utf-8 -*-
"""
SQLAlchemy ORM Models cho phân hệ Lịch Hủy Bill TCH (The Coffee House):
- TCH_CANCEL_BILL_MEMBERS: Danh mục nhân sự được phép phân công Hủy Bill TCH
- TCH_CANCEL_BILL_SCHEDULES: Lịch phân ca Hủy Bill TCH theo ngày (Thứ 2 - Thứ 6, Ca Sáng tối đa 2 nhân sự)
- TCH_CANCEL_BILL_LOGS: Nhật ký lịch sử gửi email thông báo tự động lúc 09:00 & chạy thủ công
"""

from datetime import datetime
from sqlalchemy import Boolean, Column, Date, DateTime, Integer, Unicode, UnicodeText
from app.core.database import Base


class TchCancelBillMember(Base):
    """Danh mục nhân sự thực hiện Hủy Bill TCH (có thể thêm/sửa/ẩn/xóa)."""

    __tablename__ = "TCH_CANCEL_BILL_MEMBERS"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    emp_code = Column(Unicode(50), unique=True, nullable=False, index=True)
    full_name = Column(Unicode(150), nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    sort_order = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime, default=datetime.now, nullable=False)
    updated_at = Column(DateTime, default=datetime.now, onupdate=datetime.now, nullable=False)


class TchCancelBillSchedule(Base):
    """Lịch phân công nhân sự Hủy Bill TCH theo từng ngày Thứ 2 - Thứ 6."""

    __tablename__ = "TCH_CANCEL_BILL_SCHEDULES"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    duty_date = Column(Date, unique=True, nullable=False, index=True)
    morning_staff_json = Column(UnicodeText, nullable=True)  # JSON mảng mã nhân viên Ca Sáng (tối đa 2)
    evening_staff_json = Column(UnicodeText, nullable=True)  # JSON mảng mã nhân viên Ca Tối (nếu trống -> Theo lịch trực chính hotline)
    backup_time = Column(Unicode(10), nullable=True)  # Giờ hẹn gửi mail Backup 24h HH:mm (tùy chọn)
    backup_staff_json = Column(UnicodeText, nullable=True)  # JSON mảng mã nhân viên Backup khi NS chính nghỉ (tối đa 2)
    note = Column(Unicode(500), nullable=True)
    updated_by = Column(Unicode(100), nullable=True)
    updated_at = Column(DateTime, default=datetime.now, onupdate=datetime.now, nullable=False)


class TchCancelBillLog(Base):
    """Nhật ký gửi email & kết quả phân công Hủy Bill TCH hàng ngày."""

    __tablename__ = "TCH_CANCEL_BILL_LOGS"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    duty_date = Column(Date, nullable=False, index=True)
    morning_staff_text = Column(Unicode(500), nullable=False, default="")
    evening_policy_text = Column(
        Unicode(255), nullable=False, default="Theo lịch trực chính hotline"
    )
    backup_staff_text = Column(Unicode(500), nullable=True, default="")
    status = Column(Unicode(30), nullable=False, default="SENT")  # SENT | SKIPPED | FAILED
    recipients = Column(Unicode(500), nullable=True)
    triggered_by = Column(Unicode(100), nullable=True)
    error_message = Column(UnicodeText, nullable=True)
    sent_at = Column(DateTime, default=datetime.now, nullable=False, index=True)
