import time
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.core.database import SessionLocal
from app.models.setup_restaurant import (
    ListSetupNhNew,
    ChecklistSetupNhNewDetail,
    SetupNhChecklistStep,
)

client = TestClient(app)


@pytest.fixture(scope="module")
def admin_token():
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin9528077"}
    )
    assert response.status_code == 200
    return response.json()["access_token"]


def test_setup_restaurant_list(admin_token):
    headers = {"Authorization": f"Bearer {admin_token}"}
    res = client.get("/api/v1/setup-restaurants", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert "items" in data
    assert "total" in data
    assert "total_in_progress" in data
    assert "total_completed" in data


def test_setup_restaurant_crud_and_completion_rule(admin_token):
    headers = {"Authorization": f"Bearer {admin_token}"}
    ts = int(time.time())
    res_name = f"TEST_NH_SETUP_{ts}"

    # 1. Create new setup restaurant
    create_payload = {
        "TEN_NH": res_name,
        "NGAY_DUKIEN_KHAITRUONG": "2026-11-01T00:00:00",
        "IT_PHUTRACH": "Hùng",
        "AM_PHUTRACH": "Nguyễn Văn AM",
        "NOTE_THEM": "Test unit note"
    }
    create_res = client.post("/api/v1/setup-restaurants", json=create_payload, headers=headers)
    assert create_res.status_code == 201
    res_data = create_res.json()
    res_id = res_data["id"]
    assert res_data["TEN_NH"] == res_name
    assert res_data["TRANGTHAI"] == "Mới - Đang Setup"
    assert res_data["total_checklist"] == 8
    assert res_data["completed_checklist"] == 0
    assert res_data["can_complete"] is False

    db = SessionLocal()
    try:
        # 2. Get simple 8-step checklist (PIM-style)
        chk_res = client.get(f"/api/v1/setup-restaurants/{res_id}/simple-checklist", headers=headers)
        assert chk_res.status_code == 200
        chk_data = chk_res.json()
        assert chk_data["total_steps"] == 8
        assert chk_data["completed_steps"] == 0
        assert chk_data["is_all_completed"] is False
        assert len(chk_data["steps"]) == 8
        assert chk_data["steps"][0]["title"] == "Tạo Tài khoản gửi tới nhà hàng"
        assert chk_data["steps"][7]["title"] == "Điền thông tin Ngày Khai Trương , mã SAP, Mã RK7,..... Lên Web IT"

        # 3. Try to update status to "Đã Hoàn Thành" when checklist is NOT completed
        # USER RULE: NH mới cần phải hoàn thành checklist hết mới được xem là hoàn thành!
        invalid_update = client.put(
            f"/api/v1/setup-restaurants/{res_id}",
            json={"TRANGTHAI": "Đã Hoàn Thành"},
            headers=headers
        )
        assert invalid_update.status_code == 400
        assert "hoàn thành toàn bộ checklist" in invalid_update.json()["detail"].lower()

        # 4. Complete 1 step with note, image, and file attachment -> stays "Mới - Đang Setup"
        steps_payload_partial = []
        for idx, st in enumerate(chk_data["steps"]):
            if idx == 0:
                steps_payload_partial.append({
                    "id": st["id"],
                    "step_order": st["step_order"],
                    "is_completed": True,
                    "note": "Đã tạo tài khoản và gửi mail NH",
                    "images": ["/uploads/setup_checklist/sample_note.png"],
                    "files": [{"name": "huong_dan.pdf", "url": "/uploads/setup_checklist/huong_dan.pdf", "size": 2048}],
                })
            else:
                steps_payload_partial.append({
                    "id": st["id"],
                    "step_order": st["step_order"],
                    "is_completed": False,
                    "note": "",
                    "images": [],
                    "files": [],
                })

        save_partial = client.put(
            f"/api/v1/setup-restaurants/{res_id}/simple-checklist",
            json={
                "steps": steps_payload_partial,
                "checklist_note": "Đã tạo tài khoản và gửi mail NH",
                "checklist_images": ["/uploads/setup_checklist/sample_note.png"],
                "checklist_files": [{"name": "huong_dan.pdf", "url": "/uploads/setup_checklist/huong_dan.pdf", "size": 2048}],
            },
            headers=headers,
        )
        assert save_partial.status_code == 200
        sp_data = save_partial.json()
        assert sp_data["completed_steps"] == 1
        assert sp_data["is_all_completed"] is False
        assert sp_data["trangthai"] == "Mới - Đang Setup"
        assert sp_data["steps"][0]["is_completed"] is True
        assert sp_data["checklist_note"] == "Đã tạo tài khoản và gửi mail NH"
        assert sp_data["checklist_images"] == ["/uploads/setup_checklist/sample_note.png"]
        assert len(sp_data["checklist_files"]) == 1
        assert sp_data["checklist_files"][0]["name"] == "huong_dan.pdf"

        # 5. Complete all 8 steps -> restaurant automatically becomes "Đã Hoàn Thành"
        steps_payload_all = [
            {
                "id": st["id"],
                "step_order": st["step_order"],
                "is_completed": True,
                "note": st.get("note", ""),
                "images": st.get("images", []),
                "files": st.get("files", []),
            }
            for st in sp_data["steps"]
        ]
        save_all = client.put(
            f"/api/v1/setup-restaurants/{res_id}/simple-checklist",
            json={"steps": steps_payload_all},
            headers=headers,
        )
        assert save_all.status_code == 200
        sa_data = save_all.json()
        assert sa_data["completed_steps"] == 8
        assert sa_data["is_all_completed"] is True
        assert sa_data["trangthai"] == "Đã Hoàn Thành"

        # 6. Uncheck step 1 -> restaurant automatically reverts to "Mới - Đang Setup"
        steps_payload_uncheck = [
            {
                "id": st["id"],
                "step_order": st["step_order"],
                "is_completed": False if st["step_order"] == 1 else True,
                "note": st.get("note", ""),
                "images": st.get("images", []),
                "files": st.get("files", []),
            }
            for st in sa_data["steps"]
        ]
        save_uncheck = client.put(
            f"/api/v1/setup-restaurants/{res_id}/simple-checklist",
            json={"steps": steps_payload_uncheck},
            headers=headers,
        )
        assert save_uncheck.status_code == 200
        assert save_uncheck.json()["completed_steps"] == 7
        assert save_uncheck.json()["trangthai"] == "Mới - Đang Setup"

        # 7. Export checklist
        exp_res = client.get(f"/api/v1/setup-restaurants/{res_id}/checklist/export", headers=headers)
        assert exp_res.status_code == 200
        assert len(exp_res.content) > 500

    finally:
        # Cleanup
        db.query(SetupNhChecklistStep).filter(SetupNhChecklistStep.id_nh_new == res_id).delete()
        db.query(ChecklistSetupNhNewDetail).filter(ChecklistSetupNhNewDetail.ID_NH_NEW == res_id).delete()
        r = db.get(ListSetupNhNew, res_id)
        if r:
            db.delete(r)
        db.commit()
        db.close()


def test_checklist_excel_template_and_import(admin_token):
    headers = {"Authorization": f"Bearer {admin_token}"}

    # 1. Download template
    tmpl_res = client.get("/api/v1/setup-restaurants/checklist/template-excel", headers=headers)
    assert tmpl_res.status_code == 200
    assert len(tmpl_res.content) > 500

    # 2. Create test restaurant
    ts = int(time.time())
    res_name = f"TEST_IMPORT_EXCEL_{ts}"
    create_res = client.post(
        "/api/v1/setup-restaurants",
        json={"TEN_NH": res_name},
        headers=headers
    )
    assert create_res.status_code == 201
    res_id = create_res.json()["id"]

    db = SessionLocal()
    try:
        # 3. Create sample Excel file in memory
        import io
        import openpyxl
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.append(["Nhóm Hạng Mục", "Nội Dung Công Việc", "Ghi Chú"])
        ws.append(["MẠNG NỘI BỘ", "Cấu hình Router Mikrotik", "VLAN 10, 20"])
        ws.append(["MẠNG NỘI BỘ", "Lắp đặt Switch PoE", "Port 1-8"])
        ws.append(["ÂM THANH", "Lắp đặt loa phân vùng", "4 loa"])
        out = io.BytesIO()
        wb.save(out)
        out.seek(0)

        # 4. Import Excel
        files = {
            "file": ("test_import.xlsx", out.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        }
        data = {"save_to_master": "false"}
        import_res = client.post(
            f"/api/v1/setup-restaurants/{res_id}/checklist/import-excel",
            files=files,
            data=data,
            headers=headers
        )
        assert import_res.status_code == 200
        import_data = import_res.json()
        assert import_data["success"] is True
        assert import_data["imported_count"] == 3
        assert import_data["groups_count"] == 2

        # 5. Verify checklist has 3 imported items (new restaurants no longer pre-copy 83 master items)
        chk_res = client.get(f"/api/v1/setup-restaurants/{res_id}/checklist", headers=headers)
        assert chk_res.status_code == 200
        assert chk_res.json()["total_items"] == 3

    finally:
        db.query(SetupNhChecklistStep).filter(SetupNhChecklistStep.id_nh_new == res_id).delete()
        db.query(ChecklistSetupNhNewDetail).filter(ChecklistSetupNhNewDetail.ID_NH_NEW == res_id).delete()
        r = db.get(ListSetupNhNew, res_id)
        if r:
            db.delete(r)
        db.commit()
        db.close()


def test_setup_restaurant_bulk_toggle(admin_token):
    headers = {"Authorization": f"Bearer {admin_token}"}
    ts = int(time.time())
    res_name = f"TEST_BULK_TOGGLE_{ts}"

    # 1. Create restaurant
    create_res = client.post(
        "/api/v1/setup-restaurants",
        json={"TEN_NH": res_name},
        headers=headers
    )
    assert create_res.status_code == 201
    res_id = create_res.json()["id"]

    db = SessionLocal()
    try:
        # Seed legacy detail rows to verify legacy /checklist/bulk-toggle endpoint
        db.add_all([
            ChecklistSetupNhNewDetail(ID_NH_NEW=res_id, NHOM="RK7-MANAGER", STT=1, NOIDUNG="Task 1", ACTIVE=True),
            ChecklistSetupNhNewDetail(ID_NH_NEW=res_id, NHOM="RK7-MANAGER", STT=2, NOIDUNG="Task 2", ACTIVE=True),
            ChecklistSetupNhNewDetail(ID_NH_NEW=res_id, NHOM="POS", STT=3, NOIDUNG="Task 3", ACTIVE=True),
        ])
        db.commit()

        # 2. Bulk check all in group 'RK7-MANAGER'
        bulk_grp_res = client.put(
            f"/api/v1/setup-restaurants/{res_id}/checklist/bulk-toggle",
            json={"is_completed": True, "group_name": "RK7-MANAGER"},
            headers=headers
        )
        assert bulk_grp_res.status_code == 200
        assert bulk_grp_res.json()["success"] is True
        assert bulk_grp_res.json()["updated_count"] == 2
        assert bulk_grp_res.json()["restaurant_status"] == "Mới - Đang Setup"

        # Verify RK7-MANAGER items are now completed
        chk_res = client.get(f"/api/v1/setup-restaurants/{res_id}/checklist", headers=headers)
        assert chk_res.status_code == 200
        chk_data = chk_res.json()
        assert chk_data["completed_items"] == 2

        # 3. Bulk uncheck group 'RK7-MANAGER'
        uncheck_grp_res = client.put(
            f"/api/v1/setup-restaurants/{res_id}/checklist/bulk-toggle",
            json={"is_completed": False, "group_name": "RK7-MANAGER"},
            headers=headers
        )
        assert uncheck_grp_res.status_code == 200
        assert uncheck_grp_res.json()["updated_count"] == 2
        chk_res2 = client.get(f"/api/v1/setup-restaurants/{res_id}/checklist", headers=headers)
        assert chk_res2.json()["completed_items"] == 0

        # 4. Bulk check ALL 3 seeded items
        bulk_all_res = client.put(
            f"/api/v1/setup-restaurants/{res_id}/checklist/bulk-toggle",
            json={"is_completed": True, "group_name": "ALL"},
            headers=headers
        )
        assert bulk_all_res.status_code == 200
        assert bulk_all_res.json()["updated_count"] == 3
        assert bulk_all_res.json()["restaurant_status"] == "Đã Hoàn Thành"

        # 5. Bulk uncheck ALL 3 seeded items
        uncheck_all_res = client.put(
            f"/api/v1/setup-restaurants/{res_id}/checklist/bulk-toggle",
            json={"is_completed": False, "group_name": "ALL"},
            headers=headers
        )
        assert uncheck_all_res.status_code == 200
        assert uncheck_all_res.json()["updated_count"] == 3
        assert uncheck_all_res.json()["restaurant_status"] == "Mới - Đang Setup"

    finally:
        db.query(SetupNhChecklistStep).filter(SetupNhChecklistStep.id_nh_new == res_id).delete()
        db.query(ChecklistSetupNhNewDetail).filter(ChecklistSetupNhNewDetail.ID_NH_NEW == res_id).delete()
        r = db.get(ListSetupNhNew, res_id)
        if r:
            db.delete(r)
        db.commit()
        db.close()


def test_setup_restaurant_brand_selection(admin_token):
    headers = {"Authorization": f"Bearer {admin_token}"}
    ts = int(time.time())
    res_name = f"TEST_TCH_{ts}"

    # 1. Create with brand = Thecoffeehouse
    create_payload = {
        "ten_nh": res_name,
        "brand": "Thecoffeehouse",
        "it_phutrach": "Hùng"
    }
    create_res = client.post("/api/v1/setup-restaurants", json=create_payload, headers=headers)
    assert create_res.status_code == 201
    res_data = create_res.json()
    res_id = res_data["id"]
    assert res_data["ten_nh"] == res_name
    assert res_data["brand"] == "Thecoffeehouse"
    # Mọi nhà hàng setup mới đều có sẵn 8 hạng mục checklist chuẩn (PIM-style)
    assert res_data["total_checklist"] == 8
    assert res_data["completed_checklist"] == 0

    db = SessionLocal()
    try:
        # Check database records in SETUP_NH_CHECKLIST_STEPS
        steps = db.query(SetupNhChecklistStep).filter(SetupNhChecklistStep.id_nh_new == res_id).all()
        assert len(steps) == 8

        # Update brand to GGG
        update_res = client.put(f"/api/v1/setup-restaurants/{res_id}", json={"brand": "GGG"}, headers=headers)
        assert update_res.status_code == 200
        assert update_res.json()["brand"] == "GGG"

    finally:
        db.query(SetupNhChecklistStep).filter(SetupNhChecklistStep.id_nh_new == res_id).delete()
        db.query(ChecklistSetupNhNewDetail).filter(ChecklistSetupNhNewDetail.ID_NH_NEW == res_id).delete()
        r = db.get(ListSetupNhNew, res_id)
        if r:
            db.delete(r)
        db.commit()
        db.close()


def test_setup_checklist_upload_files_endpoint(admin_token):
    import os
    headers = {"Authorization": f"Bearer {admin_token}"}
    uploaded_paths = []
    try:
        # 1. Valid image upload
        res_ok = client.post(
            "/api/v1/setup-restaurants/upload-checklist-files",
            files={"files": ("evidence.png", b"\x89PNG\r\n\x1a\nfake", "image/png")},
            headers=headers,
        )
        assert res_ok.status_code == 200
        files_out = res_ok.json()["files"]
        assert len(files_out) == 1
        assert files_out[0]["name"] == "evidence.png"
        assert files_out[0]["url"].startswith("/uploads/setup_checklist/")
        uploaded_paths.append(os.path.join("uploads", "setup_checklist", os.path.basename(files_out[0]["url"])))

        # 2. Blocked executable upload
        res_bad = client.post(
            "/api/v1/setup-restaurants/upload-checklist-files",
            files={"files": ("malware.exe", b"MZ", "application/octet-stream")},
            headers=headers,
        )
        assert res_bad.status_code == 400
    finally:
        for rel in uploaded_paths:
            if os.path.exists(rel):
                os.remove(rel)

