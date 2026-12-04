from __future__ import annotations

from datetime import datetime
from sqlalchemy import Column, DateTime, Integer, Unicode, UnicodeText

from app.core.database import Base


class ScheduledDishUpdateJob(Base):
    """
    Bảng lưu trữ các tác vụ xử lý món ăn hàng loạt (hẹn giờ hoặc thực thi ngay)
    trên MongoDB G_ORDER.CO_MENU_ITEM xuống nhiều nhà hàng đa thương hiệu.
    """

    __tablename__ = "SCHEDULED_DISH_UPDATE_JOBS"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    job_title = Column(Unicode(255), nullable=False)
    run_date = Column(Unicode(20), nullable=False)  # YYYY-MM-DD
    run_time = Column(Unicode(10), nullable=False)  # HH:mm (24h)
    mode = Column(Unicode(50), nullable=False, default="update_existing")  # update_existing | per_row_override
    target_restaurants_json = Column(UnicodeText, nullable=False, default="[]")
    dish_targets_json = Column(UnicodeText, nullable=False, default="[]")
    field_updates_json = Column(UnicodeText, nullable=False, default="{}")
    status = Column(Unicode(50), nullable=False, default="PENDING")  # PENDING | RUNNING | COMPLETED | FAILED | CANCELLED
    result_summary_json = Column(UnicodeText, nullable=True)
    total_restaurants = Column(Integer, default=0)
    success_count = Column(Integer, default=0)
    failed_count = Column(Integer, default=0)
    created_by = Column(Unicode(100), nullable=True)
    created_at = Column(DateTime, default=datetime.now)
    executed_at = Column(DateTime, nullable=True)
