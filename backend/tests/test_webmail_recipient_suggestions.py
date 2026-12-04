# -*- coding: utf-8 -*-
"""
Unit & Integration tests cho tính năng Gợi ý & Lịch sử người nhận To/Cc trên Webmail:
- Tương thích Python 3.10 AST + không BOM
- Tạo & cập nhật WEBMAIL_RECIPIENT_HISTORY sau khi gửi email thành công
- Trả về tối đa 10 lịch sử gần nhất (có backfill từ WEBMAIL_SENT_LOG khi chưa có đủ trong bảng history)
- Tìm kiếm không dấu tiếng Việt theo tên hoặc email: phân tách rõ Recent People (`recent`) và Other Suggestions (`suggestions`)
- Ẩn/xóa khỏi lịch sử gợi ý (`is_hidden=True`) và tự mở khóa lại nếu user chủ động gửi lại
- FastAPI GET / DELETE `/api/v1/webmail/recipient-suggestions`
"""

import ast
from datetime import datetime, timedelta
import json
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool


class _MockWebmailUser:
    username = "dung.nguyenanh"
    full_name = "Nguyễn Anh Dũng"
    is_super_admin = True
    phanquyen = "0"


def _make_memory_db():
    from app.core.database import Base
    from app.models.restaurant import Restaurant
    from app.models.user import User
    from app.models.webmail import (
        WebmailDetailCache,
        WebmailInboxCache,
        WebmailRecipientHistory,
        WebmailSentLog,
    )

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"dbo": None}},
    )
    Base.metadata.create_all(
        engine,
        tables=[
            User.__table__,
            Restaurant.__table__,
            WebmailSentLog.__table__,
            WebmailInboxCache.__table__,
            WebmailDetailCache.__table__,
            WebmailRecipientHistory.__table__,
        ],
    )
    SessionTesting = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return SessionTesting()


def test_python310_ast_and_no_bom():
    root = Path(__file__).resolve().parents[1]
    targets = [
        root / "app" / "models" / "webmail.py",
        root / "app" / "services" / "webmail_service.py",
        root / "app" / "api" / "v1" / "webmail.py",
        root / "app" / "main.py",
    ]
    for path in targets:
        raw_bytes = path.read_bytes()
        assert not raw_bytes.startswith(b"\xef\xbb\xbf"), f"BOM found in {path}"
        ast.parse(raw_bytes.decode("utf-8"), filename=str(path), feature_version=(3, 10))


def test_recent_top_10_backfill_and_ordering():
    from app.models.user import User
    from app.models.webmail import WebmailDetailCache, WebmailSentLog
    from app.services.webmail_service import WebmailService

    db = _make_memory_db()
    try:
        now = datetime.now()
        # Nạp 12 người từ WEBMAIL_SENT_LOG để kiểm tra backfill giới hạn 10 gần nhất
        for idx in range(12):
            db.add(
                WebmailSentLog(
                    sender_username="dung.nguyenanh",
                    from_email="ss.it.application@ggg.com.vn",
                    to_emails=f"user{idx:02d}@ggg.com.vn",
                    cc_emails="",
                    subject=f"Mail {idx}",
                    status="SUCCESS",
                    sent_at=now - timedelta(minutes=20 - idx),
                )
            )

        # Thêm tên hiển thị trong Detail Cache cho user11
        db.add(
            WebmailDetailCache(
                id="msg_1",
                subject="FW: Test",
                sender_name="Tuan, Pham Anh ( HCM | ITS )",
                sender_email="user11@ggg.com.vn",
                to_recipients_json=json.dumps(
                    [{"name": "Trung, Hoang Duc", "email": "trung.hd@thecoffeehouse.vn"}]
                ),
                cached_at=now,
            )
        )
        db.add(
            User(
                user_name1="tuan.nd",
                pass_="x",
                full_name="Nguyễn Duy Tuấn",
                email="tuan.nd@ggg.com.vn",
                active=True,
            )
        )
        db.commit()

        res = WebmailService.get_recipient_suggestions(db, "dung.nguyenanh", query="", limit_recent=10)
        assert len(res["recent"]) == 10
        assert res["suggestions"] == []
        # user11 gửi gần nhất -> đứng đầu tiên kèm tên từ DetailCache
        assert res["recent"][0]["email"] == "user11@ggg.com.vn"
        assert res["recent"][0]["display_name"] == "Tuan, Pham Anh ( HCM | ITS )"
        assert res["recent"][9]["email"] == "user02@ggg.com.vn"

        # Ghi nhận gửi mới cho tuan.pham -> vượt lên vị trí #1
        WebmailService.record_recipient_history(db, "dung.nguyenanh", ["tuan.pham@ggg.com.vn"])
        res_after = WebmailService.get_recipient_suggestions(db, "dung.nguyenanh", query="", limit_recent=10)
        assert len(res_after["recent"]) == 10
        assert res_after["recent"][0]["email"] == "tuan.pham@ggg.com.vn"
    finally:
        db.close()


def test_search_splits_recent_and_other_suggestions_and_hide():
    from app.models.restaurant import Restaurant
    from app.models.user import User
    from app.models.webmail import WebmailInboxCache
    from app.services.webmail_service import WebmailService

    db = _make_memory_db()
    try:
        WebmailService.record_recipient_history(
            db, "dung.nguyenanh", ["tuan.pham@ggg.com.vn", "linh.le@ggg.com.vn"]
        )
        db.add(
            User(
                user_name1="tuan.nd",
                pass_="x",
                full_name="Nguyễn Duy Tuấn",
                email="tuan.nd@ggg.com.vn",
                active=True,
            )
        )
        db.add(
            WebmailInboxCache(
                id="inbox_1",
                sender_name="Tuan, Nguyen Minh ( HN | ITS )",
                sender_email="tuan.nguyenminh@ggg.com.vn",
                received_datetime=datetime.now(),
            )
        )
        db.add(
            Restaurant(
                res="Kichi Kichi Tuấn Ngọc",
                email="hcm.kk.tn@ggg.com.vn",
                trangthai="ON",
            )
        )
        db.commit()

        # Tìm không dấu "tuan" -> tuan.pham ở recent; tuan.nd, tuan.nguyenminh, hcm.kk.tn ở suggestions
        res = WebmailService.get_recipient_suggestions(db, "dung.nguyenanh", query="tuan")
        recent_emails = [x["email"] for x in res["recent"]]
        other_emails = [x["email"] for x in res["suggestions"]]
        assert recent_emails == ["tuan.pham@ggg.com.vn"]
        assert "tuan.nd@ggg.com.vn" in other_emails
        assert "tuan.nguyenminh@ggg.com.vn" in other_emails
        assert "hcm.kk.tn@ggg.com.vn" in other_emails
        assert "tuan.pham@ggg.com.vn" not in other_emails

        # Ẩn tuan.pham khỏi lịch sử gần đây -> không còn trong recent
        WebmailService.hide_recipient_suggestion(db, "dung.nguyenanh", "tuan.pham@ggg.com.vn")
        res_empty = WebmailService.get_recipient_suggestions(db, "dung.nguyenanh", query="")
        assert [x["email"] for x in res_empty["recent"]] == ["linh.le@ggg.com.vn"]
    finally:
        db.close()


def test_api_recipient_suggestions_endpoints():
    from app.api.deps import get_current_user, get_db
    from app.main import app
    from app.services.webmail_service import WebmailService

    db = _make_memory_db()
    WebmailService.record_recipient_history(db, "dung.nguyenanh", ["support@dcorp.com.vn"])

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: _MockWebmailUser()
    try:
        client = TestClient(app)
        resp = client.get("/api/v1/webmail/recipient-suggestions")
        assert resp.status_code == 200
        payload = resp.json()
        assert [x["email"] for x in payload["recent"]] == ["support@dcorp.com.vn"]

        resp_del = client.delete(
            "/api/v1/webmail/recipient-suggestions",
            params={"email": "support@dcorp.com.vn"},
        )
        assert resp_del.status_code == 200
        assert resp_del.json()["status"] == "HIDDEN"

        resp_after = client.get("/api/v1/webmail/recipient-suggestions")
        assert resp_after.status_code == 200
        assert resp_after.json()["recent"] == []
    finally:
        app.dependency_overrides.clear()
        db.close()
