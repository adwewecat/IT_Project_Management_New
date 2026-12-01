# -*- coding: utf-8 -*-
"""
FastAPI Router cho phân hệ Lịch Hủy Bill TCH (/api/v1/tch-cancel-bill).
Cung cấp các API quản lý:
- Danh mục nhân sự TCH (CRUD, tự động seed 6 nhân sự mặc định)
- Lịch phân ca T2 - T6 (Ca Sáng tối đa 2 nhân sự; Ca Tối cố định "Theo lịch trực chính hotline")
- Lịch sử phân công & gửi email + Xuất file Excel (.xlsx)
- Xem trước & Gửi email ngay lập tức
Tương thích 100% Python 3.10.
"""

from __future__ import annotations

from datetime import date
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.api.deps import require_admin
from app.core.database import get_db
from app.schemas.tch_cancel_bill import (
    TchDispatchResultOut,
    TchEmailPreviewOut,
    TchHistoryItem,
    TchMemberCreate,
    TchMemberOut,
    TchMemberUpdate,
    TchScheduleBulkSaveRequest,
    TchScheduleDayOut,
    TchSendNowRequest,
)
from app.services import tch_cancel_bill_service

router = APIRouter(prefix="/tch-cancel-bill", tags=["Lịch Hủy Bill TCH"])


@router.get("/members", response_model=List[TchMemberOut])
def get_members(
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Lấy danh sách nhân sự Hủy Bill TCH (tự seed 6 nhân sự mặc định nếu trống)."""
    return tch_cancel_bill_service.list_members(db, active_only=False)


@router.post("/members", response_model=TchMemberOut, status_code=status.HTTP_201_CREATED)
def add_member(
    payload: TchMemberCreate,
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Thêm mới nhân sự Hủy Bill TCH."""
    try:
        return tch_cancel_bill_service.create_member(db, payload)
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))


@router.put("/members/{member_id}", response_model=TchMemberOut)
def edit_member(
    member_id: int,
    payload: TchMemberUpdate,
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Chỉnh sửa thông tin nhân sự Hủy Bill TCH."""
    try:
        updated = tch_cancel_bill_service.update_member(db, member_id, payload)
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy nhân sự yêu cầu.",
        )
    return updated


@router.delete("/members/{member_id}")
def remove_member(
    member_id: int,
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Xóa nhân sự Hủy Bill TCH theo ID."""
    ok = tch_cancel_bill_service.delete_member(db, member_id)
    if not ok:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy nhân sự yêu cầu.",
        )
    return {"success": True}


@router.get("/schedules", response_model=List[TchScheduleDayOut])
def get_week_schedules(
    start_date: Optional[date] = Query(None, description="Ngày bất kỳ thuộc tuần cần xem (YYYY-MM-DD)"),
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Lấy lịch phân ca T2 - T6 cho tuần mục tiêu (mặc định tuần hiện tại)."""
    return tch_cancel_bill_service.get_week_schedules(db, start_date=start_date)


@router.put("/schedules", response_model=List[TchScheduleDayOut])
def save_week_schedules(
    payload: TchScheduleBulkSaveRequest,
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Lưu lịch phân ca T2 - T6 (mỗi ngày Ca Sáng tối đa 2 nhân sự)."""
    username = getattr(current_user, "username", "Admin")
    try:
        return tch_cancel_bill_service.upsert_schedules(
            db, payload.days, updated_by=username
        )
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))


@router.get("/history", response_model=List[TchHistoryItem])
def get_history(
    from_date: Optional[date] = Query(None, description="Từ ngày (YYYY-MM-DD)"),
    to_date: Optional[date] = Query(None, description="Đến ngày (YYYY-MM-DD)"),
    search: Optional[str] = Query(None, description="Từ khóa tìm theo tên, mã NV, ngày, email..."),
    status_filter: Optional[str] = Query(None, description="Lọc trạng thái: ALL, SENT, SCHEDULED, SKIPPED, FAILED"),
    limit: int = Query(300, ge=1, le=1000),
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Tra cứu lịch sử phân công & gửi email Hủy Bill TCH."""
    return tch_cancel_bill_service.list_history(
        db,
        from_date=from_date,
        to_date=to_date,
        search=search,
        status_filter=status_filter,
        limit=limit,
    )


@router.get("/history/export-excel")
def export_history_excel(
    from_date: Optional[date] = Query(None),
    to_date: Optional[date] = Query(None),
    search: Optional[str] = Query(None),
    status_filter: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Xuất file Excel (.xlsx) lịch sử phân công & gửi email Hủy Bill TCH."""
    items = tch_cancel_bill_service.list_history(
        db,
        from_date=from_date,
        to_date=to_date,
        search=search,
        status_filter=status_filter,
        limit=1000,
    )
    xlsx_bytes = tch_cancel_bill_service.export_history_excel_bytes(items)
    today_tag = date.today().strftime("%Y%m%d")
    filename = f"Lich_Huy_Bill_TCH_{today_tag}.xlsx"
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename={filename}",
        },
    )


@router.get("/preview-email", response_model=TchEmailPreviewOut)
def preview_email(
    duty_date: Optional[date] = Query(None, description="Ngày cần xem trước (YYYY-MM-DD)"),
    is_backup: bool = Query(False, description="Xem trước email thông báo Backup"),
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Xem trước nội dung email sẽ gửi cho ngày được chọn."""
    return tch_cancel_bill_service.preview_tch_email(
        db, target_date=duty_date, is_backup=is_backup
    )


@router.post("/send-now", response_model=TchDispatchResultOut)
def send_email_now(
    payload: Optional[TchSendNowRequest] = None,
    db: Session = Depends(get_db),
    current_user=Depends(require_admin),
):
    """Gửi ngay email Lịch Hủy Bill TCH cho ngày chỉ định (mặc định hôm nay)."""
    from app.services.job_scheduler_service import job_scheduler_service

    username = getattr(current_user, "user_name1", None) or getattr(current_user, "username", "Admin")
    target_d = payload.duty_date if payload else None
    is_backup = bool(payload.is_backup) if payload else False
    job_cfg = job_scheduler_service._jobs.get("job_tch_cancel_bill_schedule") or {}
    default_rec = job_cfg.get("email_recipients") or tch_cancel_bill_service.DEFAULT_TCH_RECIPIENTS
    eff_rec = (payload.recipients if payload and payload.recipients else None) or default_rec

    return tch_cancel_bill_service.run_daily_tch_cancel_bill_dispatch(
        db=db,
        target_date=target_d,
        recipients_str=eff_rec,
        triggered_by=username,
        is_backup=is_backup,
    )
