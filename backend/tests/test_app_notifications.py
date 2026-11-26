import ast
import pathlib
from types import SimpleNamespace
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.main import app
from app.api.deps import get_current_user
from app.models.app_notification import AppNotification


def _make_memory_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine, tables=[AppNotification.__table__])
    return TestingSessionLocal


def test_app_notifications_upload_create_update_delete_lifecycle(tmp_path, monkeypatch):
    """Kiem tra upload anh, tao thong bao (payload.tieu_de), sua, ghim va xoa khong loi 500."""
    from app.api.v1 import app_notifications as api_mod

    SessionLocal = _make_memory_db()
    monkeypatch.setattr(api_mod, "UPLOAD_NOTIF_DIR", str(tmp_path))

    # Giam sat LogService.record_log khong ghi vao DB that trong unit test in-memory
    recorded_logs = []

    def _fake_record_log(**kwargs):
        recorded_logs.append(kwargs)

    monkeypatch.setattr(api_mod.LogService, "record_log", staticmethod(_fake_record_log))

    def _override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    admin_user = SimpleNamespace(
        id=2,
        username="admin.normal",
        email="admin@ggg.com.vn",
        phanquyen="1",
        is_super_admin=False,
        roles=["admin"],
        role_name="Admin",
    )
    app_user = SimpleNamespace(
        id=3,
        username="app.member",
        email="app@ggg.com.vn",
        phanquyen="2",
        is_super_admin=False,
        roles=["app"],
        role_name="IT Application",
    )

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_current_user] = lambda: admin_user

    try:
        with TestClient(app) as client:
            # 1. Admin thuong (phanquyen='1') upload 2 anh dan tu clipboard -> 200 OK
            up_res = client.post(
                "/api/v1/app-notifications/upload",
                files=[
                    ("files", ("notif_paste_1.png", b"\x89PNG\r\n\x1a\nIMG1", "image/png")),
                    ("files", ("notif_paste_2.png", b"\x89PNG\r\n\x1a\nIMG2", "image/png")),
                ],
            )
            assert up_res.status_code == 200
            urls = up_res.json()["urls"]
            assert len(urls) == 2
            assert all(u.startswith("/uploads/app_notifications/") for u in urls)

            # 2. Tao thong bao moi (truoc day bi 500 AttributeError: payload.title) -> 201 Created
            create_res = client.post(
                "/api/v1/app-notifications",
                json={
                    "tieu_de": "Setup chuong trinh Ngan Hang Sau VAT",
                    "danh_muc": "Cấu hình hệ thống",
                    "muc_do": "Quan trọng",
                    "noi_dung": "DOITACDOANHNGHIEP khong can setup",
                    "images": urls,
                    "is_pinned": True,
                },
            )
            assert create_res.status_code == 201
            created = create_res.json()
            assert created["tieu_de"] == "Setup chuong trinh Ngan Hang Sau VAT"
            assert created["images"] == urls
            assert created["is_pinned"] is True
            assert len(recorded_logs) == 1
            assert "Setup chuong trinh Ngan Hang Sau VAT" in recorded_logs[0]["mo_ta"]

            # 3. Cap nhat + bo ghim + xoa
            notif_id = created["id"]
            upd_res = client.put(
                f"/api/v1/app-notifications/{notif_id}",
                json={"tieu_de": "Da cap nhat tieu de"},
            )
            assert upd_res.status_code == 200
            assert upd_res.json()["tieu_de"] == "Da cap nhat tieu de"

            pin_res = client.post(f"/api/v1/app-notifications/{notif_id}/toggle-pin")
            assert pin_res.status_code == 200
            assert pin_res.json()["is_pinned"] is False

            # 4. User quyen App (phanquyen='2') chi xem duoc, khong duoc upload/tao
            app.dependency_overrides[get_current_user] = lambda: app_user
            list_res = client.get("/api/v1/app-notifications")
            assert list_res.status_code == 200
            assert list_res.json()["total"] == 1

            forbidden_up = client.post(
                "/api/v1/app-notifications/upload",
                files=[("files", ("a.png", b"abc", "image/png"))],
            )
            assert forbidden_up.status_code == 403

            app.dependency_overrides[get_current_user] = lambda: admin_user
            del_res = client.delete(f"/api/v1/app-notifications/{notif_id}")
            assert del_res.status_code == 200
    finally:
        app.dependency_overrides.clear()


def test_app_notifications_python310_compatible():
    """Dam bao file app_notifications.py khong co BOM va tuong thich 100% Python 3.10."""
    target = pathlib.Path(__file__).resolve().parent.parent / "app" / "api" / "v1" / "app_notifications.py"
    raw = target.read_bytes()
    assert not raw.startswith(b"\xef\xbb\xbf")
    ast.parse(raw.decode("utf-8"), filename=str(target), feature_version=(3, 10))
