# -*- coding: utf-8 -*-
"""
Unit & Integration tests cho phân hệ Lịch Hủy Bill TCH:
- Tương thích Python 3.10 AST + không BOM trên toàn bộ mã nguồn liên quan
- Seed mặc định 6 nhân sự TCH & CRUD nhân sự
- Lịch phân ca T2-T6: Ca Sáng tối đa 2 nhân sự, Ca Tối cố định "Theo lịch trực chính hotline"
- Gửi mail tự động lúc 09:00 (bỏ qua không gửi nếu ngày chưa điền nhân sự hoặc T7/CN; chống trùng khi Auto)
- Tìm kiếm lịch sử & xuất Excel (.xlsx)
- Cấu hình Job `job_tch_cancel_bill_schedule` trong JobSchedulerService & API FastAPI
"""

import ast
from datetime import date
import io
from pathlib import Path

from fastapi.testclient import TestClient
import openpyxl
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool


class _MockAdminUser:
    username = "admin"
    full_name = "Quản Trị Viên"
    is_super_admin = True
    phanquyen = "0"


def _make_memory_db():
    from app.core.database import Base
    from app.models.tch_cancel_bill import (  # noqa: F401
        TchCancelBillLog,
        TchCancelBillMember,
        TchCancelBillSchedule,
    )

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(
        engine,
        tables=[
            TchCancelBillMember.__table__,
            TchCancelBillSchedule.__table__,
            TchCancelBillLog.__table__,
        ],
    )
    SessionTesting = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return SessionTesting()


def test_python310_ast_and_no_bom():
    root = Path(__file__).resolve().parents[1]
    targets = [
        root / "app" / "models" / "tch_cancel_bill.py",
        root / "app" / "schemas" / "tch_cancel_bill.py",
        root / "app" / "services" / "tch_cancel_bill_service.py",
        root / "app" / "api" / "v1" / "tch_cancel_bill.py",
        root / "app" / "services" / "job_scheduler_service.py",
        root / "app" / "api" / "v1" / "router.py",
        root / "app" / "main.py",
    ]
    for path in targets:
        raw_bytes = path.read_bytes()
        assert not raw_bytes.startswith(b"\xef\xbb\xbf"), f"BOM found in {path}"
        source = raw_bytes.decode("utf-8")
        ast.parse(source, filename=str(path), feature_version=(3, 10))


def test_seed_and_member_crud():
    from app.schemas.tch_cancel_bill import TchMemberCreate, TchMemberUpdate
    from app.services.tch_cancel_bill_service import (
        create_member,
        delete_member,
        list_members,
        update_member,
    )

    db = _make_memory_db()
    try:
        members = list_members(db)
        expected = [
            ("E2332", "Ngô Nhựt Duy"),
            ("E2343", "Phạm Trần Mạnh Hùng"),
            ("N0569", "Nguyễn Vũ Minh Thức"),
            ("1068182", "Tô Thị Quyên"),
            ("1051640", "Nguyễn Vi Trầm"),
            ("1085262", "Lê Hoàng Lực"),
        ]
        assert [(m.emp_code, m.full_name) for m in members] == expected

        created = create_member(
            db,
            TchMemberCreate(
                emp_code="E9999",
                full_name="Nhân Viên Mới",
                is_active=True,
                sort_order=70,
            ),
        )
        assert created.emp_code == "E9999"

        with pytest.raises(ValueError):
            create_member(
                db,
                TchMemberCreate(emp_code="E2332", full_name="Trùng Mã"),
            )

        updated = update_member(
            db,
            created.id,
            TchMemberUpdate(full_name="Nhân Viên Đã Sửa", is_active=False),
        )
        assert updated.full_name == "Nhân Viên Đã Sửa"
        assert updated.is_active is False

        delete_member(db, created.id)
        assert all(m.id != created.id for m in list_members(db))
    finally:
        db.close()


def test_schedule_t2_t6_max_two_and_fixed_evening_policy():
    from app.schemas.tch_cancel_bill import TchScheduleDayUpsert
    from app.services.tch_cancel_bill_service import (
        EVENING_POLICY_TEXT,
        get_week_schedules,
        upsert_schedules,
    )

    db = _make_memory_db()
    try:
        # 2026-11-30 là Thứ Hai
        monday = date(2026, 11, 30)
        week_days = get_week_schedules(db, monday)
        assert len(week_days) == 5
        assert [d.duty_date for d in week_days] == [
            date(2026, 11, 30),
            date(2026, 12, 1),
            date(2026, 12, 2),
            date(2026, 12, 3),
            date(2026, 12, 4),
        ]
        assert all(d.evening_policy_text == EVENING_POLICY_TEXT for d in week_days)
        assert all(d.is_weekend is False for d in week_days)

        saved = upsert_schedules(
            db,
            [
                TchScheduleDayUpsert(
                    duty_date=monday,
                    morning_emp_codes=["E2332", "E2343"],
                    evening_emp_codes=[],
                    note="Ca tuần đầu tháng",
                ),
                TchScheduleDayUpsert(
                    duty_date=date(2026, 12, 1),
                    morning_emp_codes=["E2332"],
                    evening_emp_codes=["N0569", "1068182"],
                    note="Thứ Ba có cấu hình riêng Ca Tối",
                ),
            ],
            updated_by="admin",
        )
        assert len(saved) == 5
        assert saved[0].morning_emp_codes == ["E2332", "E2343"]
        assert saved[0].evening_emp_codes == []
        assert saved[0].evening_policy_text == EVENING_POLICY_TEXT
        assert "Ngô Nhựt Duy - E2332" in saved[0].morning_staff_text
        assert "Phạm Trần Mạnh Hùng - E2343" in saved[0].morning_staff_text

        # Ngày đã cấu hình riêng Ca Tối -> không hiển thị 'Theo lịch trực chính hotline'
        assert saved[1].evening_emp_codes == ["N0569", "1068182"]
        assert "Nguyễn Vũ Minh Thức - N0569" in saved[1].evening_policy_text
        assert "Tô Thị Quyên - 1068182" in saved[1].evening_policy_text
        assert EVENING_POLICY_TEXT not in saved[1].evening_policy_text

        with pytest.raises(ValueError):
            upsert_schedules(
                db,
                [
                    TchScheduleDayUpsert(
                        duty_date=monday,
                        morning_emp_codes=["E2332", "E2343", "N0569"],
                    )
                ],
                updated_by="admin",
            )

        with pytest.raises(ValueError):
            upsert_schedules(
                db,
                [
                    TchScheduleDayUpsert(
                        duty_date=monday,
                        morning_emp_codes=["E2332"],
                        evening_emp_codes=["N0569", "1068182", "1051640"],
                    )
                ],
                updated_by="admin",
            )
    finally:
        db.close()


def test_dispatch_skips_when_empty_or_weekend_and_sends_formatted_email():
    from app.schemas.tch_cancel_bill import TchScheduleDayUpsert
    from app.services.tch_cancel_bill_service import (
        EVENING_POLICY_TEXT,
        run_daily_tch_cancel_bill_dispatch,
        upsert_schedules,
    )

    db = _make_memory_db()
    sent_calls = []

    def _fake_send(subject: str, html_body: str, plain_body: str, recipients):
        sent_calls.append(
            {
                "subject": subject,
                "html_body": html_body,
                "plain_body": plain_body,
                "recipients": list(recipients),
            }
        )

    try:
        monday = date(2026, 11, 30)
        saturday = date(2026, 12, 5)

        # 1. Cuối tuần Auto -> Bỏ qua, không gửi mail
        res_weekend = run_daily_tch_cancel_bill_dispatch(
            db,
            target_date=saturday,
            triggered_by="Hệ thống (Auto)",
            send_fn=_fake_send,
        )
        assert res_weekend.status == "SKIPPED"
        assert len(sent_calls) == 0

        # 2. Ngày thường chưa điền lịch Ca Sáng -> Bỏ qua, không gửi mail
        res_empty = run_daily_tch_cancel_bill_dispatch(
            db,
            target_date=monday,
            triggered_by="Hệ thống (Auto)",
            send_fn=_fake_send,
        )
        assert res_empty.status == "SKIPPED"
        assert len(sent_calls) == 0

        # 3. Điền lịch Ca Sáng -> Gửi email với định dạng chuẩn
        upsert_schedules(
            db,
            [TchScheduleDayUpsert(duty_date=monday, morning_emp_codes=["E2332"])],
            updated_by="admin",
        )
        res_sent = run_daily_tch_cancel_bill_dispatch(
            db,
            target_date=monday,
            triggered_by="Hệ thống (Auto)",
            send_fn=_fake_send,
        )
        assert res_sent.status == "SENT"
        assert len(sent_calls) == 1
        assert "30-11-2026" in sent_calls[0]["subject"]
        assert "Nhân viên : Ngô Nhựt Duy - E2332" in sent_calls[0]["plain_body"]
        assert EVENING_POLICY_TEXT in sent_calls[0]["plain_body"]
        assert sent_calls[0]["recipients"] == ["hcm.it.appsupport@ggg.com.vn"]

        # 4. Chạy Auto lần 2 cùng ngày -> Chống trùng, không gửi lại
        res_dup = run_daily_tch_cancel_bill_dispatch(
            db,
            target_date=monday,
            triggered_by="Hệ thống (Auto)",
            send_fn=_fake_send,
        )
        assert res_dup.status == "SKIPPED"
        assert len(sent_calls) == 1

        # 5. Ngày có cấu hình riêng Ca Tối -> Email hiển thị nhân sự Ca Tối, không điền "Theo lịch trực chính hotline"
        tuesday = date(2026, 12, 1)
        upsert_schedules(
            db,
            [
                TchScheduleDayUpsert(
                    duty_date=tuesday,
                    morning_emp_codes=["E2343"],
                    evening_emp_codes=["N0569", "1085262"],
                    backup_time="11:30",
                    backup_emp_codes=["1068182"],
                )
            ],
            updated_by="admin",
        )
        res_custom_evening = run_daily_tch_cancel_bill_dispatch(
            db,
            target_date=tuesday,
            triggered_by="Hệ thống (Auto)",
            send_fn=_fake_send,
        )
        assert res_custom_evening.status == "SENT"
        assert len(sent_calls) == 2
        assert "Dear Team App,\nThông tin nhân sự phụ trách Hủy Bill TCH ngày 01-12-2026 (Thứ Ba):" in sent_calls[1]["plain_body"]
        assert "Nhân viên : Nguyễn Vũ Minh Thức - N0569; Lê Hoàng Lực - 1085262" in sent_calls[1]["plain_body"]
        assert "Backup (Nếu nhân sự chính nghỉ) : Nhân viên : Tô Thị Quyên - 1068182" in sent_calls[1]["plain_body"]
        assert "Dear Team App," in sent_calls[1]["html_body"]
        assert "Backup (Nếu nhân sự chính nghỉ)" in sent_calls[1]["html_body"]
        assert EVENING_POLICY_TEXT not in sent_calls[1]["plain_body"]

        # 6. Hẹn giờ Backup tới hạn + gửi mail Backup & chống trùng
        from app.services.tch_cancel_bill_service import (
            get_due_tch_backup_dispatches,
            has_tch_backup_sent_for_slot,
        )

        assert get_due_tch_backup_dispatches(db, tuesday, "11:30") == ["11:30"]
        assert not has_tch_backup_sent_for_slot(db, tuesday, "11:30")

        res_backup = run_daily_tch_cancel_bill_dispatch(
            db,
            target_date=tuesday,
            triggered_by="Hẹn giờ Backup (11:30)",
            send_fn=_fake_send,
            is_backup=True,
        )
        assert res_backup.status == "SENT"
        assert len(sent_calls) == 3
        assert "Backup" in sent_calls[2]["subject"]
        assert "Tô Thị Quyên - 1068182" in sent_calls[2]["plain_body"]
        assert has_tch_backup_sent_for_slot(db, tuesday, "11:30")

        # 7. Giờ hẹn Backup sai định dạng bị từ chối
        with pytest.raises(ValueError):
            upsert_schedules(
                db,
                [
                    TchScheduleDayUpsert(
                        duty_date=tuesday,
                        morning_emp_codes=["E2343"],
                        backup_time="25:99",
                        backup_emp_codes=["1068182"],
                    )
                ],
                updated_by="admin",
            )
    finally:
        db.close()


def test_history_filter_and_excel_export():
    from app.schemas.tch_cancel_bill import TchScheduleDayUpsert
    from app.services.tch_cancel_bill_service import (
        EVENING_POLICY_TEXT,
        export_history_excel_bytes,
        list_history,
        run_daily_tch_cancel_bill_dispatch,
        upsert_schedules,
    )

    db = _make_memory_db()
    try:
        monday = date(2026, 11, 30)
        tuesday = date(2026, 12, 1)
        upsert_schedules(
            db,
            [
                TchScheduleDayUpsert(duty_date=monday, morning_emp_codes=["E2332"]),
                TchScheduleDayUpsert(duty_date=tuesday, morning_emp_codes=["1068182"]),
            ],
            updated_by="admin",
        )
        run_daily_tch_cancel_bill_dispatch(
            db,
            target_date=monday,
            triggered_by="admin",
            send_fn=lambda s, h, p, r: None,
        )

        items = list_history(db, search="Quyên")
        assert len(items) == 1
        assert "Tô Thị Quyên" in items[0].morning_staff_text
        assert items[0].evening_policy_text == EVENING_POLICY_TEXT

        all_items = list_history(db)
        xlsx_bytes = export_history_excel_bytes(all_items)
        wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes))
        ws = wb.active
        rows_values = list(ws.iter_rows(values_only=True))
        assert len(rows_values) >= 4
        flattened = " ".join(str(cell or "") for row in rows_values for cell in row)
        assert EVENING_POLICY_TEXT in flattened
        assert "Ngô Nhựt Duy" in flattened
    finally:
        db.close()


def test_job_scheduler_default_registration_and_api_routes():
    from app.api.deps import require_admin
    from app.core.database import get_db
    from app.main import app
    from app.services.job_scheduler_service import DEFAULT_JOBS

    tch_job = next((j for j in DEFAULT_JOBS if j["job_id"] == "job_tch_cancel_bill_schedule"), None)
    assert tch_job is not None
    assert tch_job["category"] != "dung_utility"
    assert tch_job["restricted_to_dung"] is False
    assert tch_job["is_hidden"] is False
    assert tch_job["email_recipients"] == "hcm.it.appsupport@ggg.com.vn"
    assert tch_job["schedule"]["time"] == "09:00"
    assert tch_job["schedule"]["days_of_week"] == [1, 2, 3, 4, 5]

    db = _make_memory_db()
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[require_admin] = lambda: _MockAdminUser()
    try:
        client = TestClient(app)
        resp_members = client.get("/api/v1/tch-cancel-bill/members")
        assert resp_members.status_code == 200
        assert len(resp_members.json()) == 6

        resp_sched = client.get("/api/v1/tch-cancel-bill/schedules?start_date=2026-11-30")
        assert resp_sched.status_code == 200
        data_sched = resp_sched.json()
        assert len(data_sched) == 5
        assert all(d["evening_policy_text"] == "Theo lịch trực chính hotline" for d in data_sched)

        resp_bad = client.put(
            "/api/v1/tch-cancel-bill/schedules",
            json={
                "days": [
                    {
                        "duty_date": "2026-11-30",
                        "morning_emp_codes": ["E2332", "E2343", "N0569"],
                    }
                ]
            },
        )
        assert resp_bad.status_code == 400
    finally:
        app.dependency_overrides.clear()
        db.close()
