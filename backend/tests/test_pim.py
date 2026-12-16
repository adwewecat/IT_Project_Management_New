import pytest
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


@pytest.fixture(scope="module")
def admin_token():
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin9528077"}
    )
    assert response.status_code == 200
    return response.json()["access_token"]


def test_pim_unauthorized():
    res = client.get("/api/v1/pim/pending")
    assert res.status_code in (401, 403)


def test_pim_pending_list(admin_token):
    res = client.get(
        "/api/v1/pim/pending",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert res.status_code == 200
    assert isinstance(res.json(), list)


def test_pim_completed_list(admin_token):
    res = client.get(
        "/api/v1/pim/completed",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert res.status_code == 200
    assert isinstance(res.json(), list)


def test_pim_export_excel(admin_token):
    res = client.get(
        "/api/v1/pim/export/excel?tab=all",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert "attachment;" in res.headers["content-disposition"]
    assert len(res.content) > 1000


def test_pim_note_evidence_update_and_search():
    import json
    from types import SimpleNamespace
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool
    from app.models.pim import PIMRequest, PIMLog
    from app.schemas.pim import PIMStatusUpdate
    from app.services import pim_service

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    ).execution_options(schema_translate_map={"dbo": None})
    PIMRequest.__table__.create(bind=engine, checkfirst=True)
    PIMLog.__table__.create(bind=engine, checkfirst=True)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = Session()
    try:
        req = PIMRequest(
            id_yeu_cau="999001",
            chuoi="AS - Ashima",
            ten_menu="Menu Test",
            mo_ta="Mô tả test",
            trang_thai_thuc_hien="chưa hoàn thành",
            so="chưa hoàn thành",
            gui_mail="chưa hoàn thành",
        )
        db.add(req)
        db.commit()
        db.refresh(req)

        updated = pim_service.update_request_status(
            db=db,
            pim_id=req.id,
            status_update=PIMStatusUpdate(
                ghi_chu="Thiếu mã SAP món lẩu bò",
                ghi_chu_images=json.dumps(["/uploads/pim/notes/test_img.png"]),
                ghi_chu_files=json.dumps([{"name": "bang_chung.xlsx", "url": "/uploads/pim/notes/test.xlsx", "size": 2048}]),
                ma_sap_list="60002044, 60000848",
            ),
            current_username="tester",
        )
        assert updated.ghi_chu == "Thiếu mã SAP món lẩu bò"
        assert "/uploads/pim/notes/test_img.png" in (updated.ghi_chu_images or "")
        assert "bang_chung.xlsx" in (updated.ghi_chu_files or "")
        assert updated.ma_sap_list == "60002044, 60000848"

        found = pim_service.get_pending_requests(db=db, search="Thiếu mã SAP")
        assert len(found) == 1
        assert found[0].id_yeu_cau == "999001"

        found_by_sap = pim_service.get_pending_requests(db=db, search="60002044")
        assert len(found_by_sap) == 1
        assert found_by_sap[0].id_yeu_cau == "999001"

        logs = db.query(PIMLog).filter(PIMLog.id_yeu_cau == "999001").all()
        assert len(logs) == 1
        assert "ghi chú vấn đề" in (logs[0].noi_dung or "").lower()
    finally:
        db.close()


def test_pim_upload_note_files_endpoint_and_security(admin_token):
    import os
    from app.api.v1.pim import UPLOAD_PIM_NOTES_DIR

    res_ok = client.post(
        "/api/v1/pim/upload-note-files",
        headers={"Authorization": f"Bearer {admin_token}"},
        files=[("files", ("bang_chung_test.png", b"\x89PNG\r\n\x1a\nfake", "image/png"))],
    )
    assert res_ok.status_code == 200
    payload = res_ok.json()
    assert len(payload["files"]) == 1
    uploaded = payload["files"][0]
    assert uploaded["name"] == "bang_chung_test.png"
    assert uploaded["url"].startswith("/uploads/pim/notes/")
    assert uploaded["size"] > 0

    saved_path = os.path.join(UPLOAD_PIM_NOTES_DIR, os.path.basename(uploaded["url"]))
    if os.path.exists(saved_path):
        os.remove(saved_path)

    res_blocked = client.post(
        "/api/v1/pim/upload-note-files",
        headers={"Authorization": f"Bearer {admin_token}"},
        files=[("files", ("virus.exe", b"MZ", "application/octet-stream"))],
    )
    assert res_blocked.status_code == 400


def test_pim_python_310_ast_and_no_bom():
    import ast
    from pathlib import Path

    base = Path(__file__).resolve().parents[1] / "app"
    for rel in (
        "models/pim.py",
        "schemas/pim.py",
        "services/pim_service.py",
        "api/v1/pim.py",
        "main.py",
    ):
        p = base / rel
        raw = p.read_bytes()
        assert not raw.startswith(b"\xef\xbb\xbf"), f"UTF-8 BOM in {p}"
        ast.parse(raw.decode("utf-8"), filename=str(p))
