import ast
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.deps import require_app_or_admin
from app.core.database import get_db
from app.main import app
from app.models.audit_log import AuditLog
from app.models.scheduled_dish_job import ScheduledDishUpdateJob
from app.schemas.dish_batch import (
    DishBatchExecuteNowRequest,
    DishBatchFieldUpdates,
    DishBatchTargetItem,
    DishBatchTargetRestaurantItem,
    ScheduledDishJobCreateRequest,
)
from app.services import dish_batch_service
from app.services.dish_batch_service import (
    DishBatchService,
    normalize_kalo_group_code,
)


def _create_sqlite_session():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    ).execution_options(schema_translate_map={"dbo": None})
    ScheduledDishUpdateJob.__table__.create(bind=engine, checkfirst=True)
    AuditLog.__table__.create(bind=engine, checkfirst=True)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    return Session()


def _fake_user():
    return SimpleNamespace(
        id=1,
        username="tester",
        phanquyen="0",
        is_super_admin=True,
        role_name="Admin",
        chucvu="Admin",
    )


def test_normalize_kalo_group_code():
    assert normalize_kalo_group_code("Protein") == "P"
    assert normalize_kalo_group_code("protein") == "P"
    assert normalize_kalo_group_code("p") == "P"
    assert normalize_kalo_group_code("Rau") == "R"
    assert normalize_kalo_group_code("Tinh bột") == "TB"
    assert normalize_kalo_group_code("tb") == "TB"
    assert normalize_kalo_group_code("") is None
    assert normalize_kalo_group_code(None) is None


def test_update_dishes_on_single_device_updates_kalo_group_and_details():
    docs = [
        {
            "_id": "doc1",
            "code": "320",
            "sapCode": "60002044",
            "nameVn": "Ba chỉ bò Mỹ",
            "nameEn": "US Short Plate Beef",
            "kaloGroupCode": "",
            "coMenuItemDetails": [{"code": "320", "price": 0.0, "kalo": 100.0}],
            "maxDishOnSession": 100,
        },
        {
            "_id": "doc2",
            "code": "1364",
            "sapCode": "60000848",
            "nameVn": "Ba chỉ bò Mỹ 2",
            "kaloGroupCode": "P",
            "coMenuItemDetails": [{"code": "1364", "price": 0.0, "kalo": 150.0}],
            "maxDishOnSession": 50,
        },
    ]

    mock_co_col = MagicMock()
    mock_co_col.estimated_document_count.return_value = 2
    mock_co_col.find.return_value = docs

    mock_group_kalo_col = MagicMock()

    mock_db = MagicMock()
    mock_db.list_collection_names.return_value = ["CO_MENU_ITEM", "GROUP_KALO"]

    def _getitem(name):
        if name == "CO_MENU_ITEM":
            return mock_co_col
        if name == "GROUP_KALO":
            return mock_group_kalo_col
        return MagicMock()

    mock_db.__getitem__.side_effect = _getitem
    mock_client = MagicMock()
    mock_client.__getitem__.return_value = mock_db

    with (
        patch.object(dish_batch_service, "_check_tcp_port", return_value=True),
        patch.object(dish_batch_service, "MongoClient", return_value=mock_client),
    ):
        res = dish_batch_service._update_dishes_on_single_device(
            target_ip="10.8.40.41",
            port=27017,
            dish_targets=[
                {"sap_code": "60002044"},
                {"sap_code": "60000848"},
                {"sap_code": "99999999"},
            ],
            global_updates={"kaloGroupCode": "P", "kalo": 150.0, "maxDishOnSession": 50, "ensureGroupKalo": True},
            mode="update_existing",
        )

    assert res["success"] is True
    assert res["matched_dishes"] == 2
    assert res["updated_dishes"] == 1
    assert res["already_synced_dishes"] == 1
    assert res["not_found_keys"] == ["99999999"]
    # Đảm bảo đã $setOnInsert vào GROUP_KALO cho mã P
    mock_group_kalo_col.update_one.assert_called_once()
    call_args = mock_co_col.update_one.call_args[0]
    assert call_args[0] == {"_id": "doc1"}
    set_doc = call_args[1]["$set"]
    assert set_doc["kaloGroupCode"] == "P"
    assert set_doc["maxDishOnSession"] == 50
    assert set_doc["coMenuItemDetails"][0]["kalo"] == 150.0


def test_scheduled_dish_job_crud_and_execute_now():
    db = _create_sqlite_session()
    user = _fake_user()
    try:
        create_req = ScheduledDishJobCreateRequest(
            job_title="Cập nhật Protein đợt 1",
            run_date="2026-12-20",
            run_time="08:30",
            mode="update_existing",
            target_restaurants=[
                DishBatchTargetRestaurantItem(
                    name="Manwah Lê Văn Việt",
                    ip="10.8.83.1",
                    port=27017,
                    sap_code="4350",
                    brand="Manwah",
                )
            ],
            dish_targets=[DishBatchTargetItem(sap_code="60002044", rk7_code="320")],
            field_updates=DishBatchFieldUpdates(kaloGroupCode="Protein"),
        )
        created = DishBatchService.create_scheduled_dish_job(db=db, current_user=user, payload=create_req)
        assert created.status == "PENDING"
        assert created.field_updates.get("kaloGroupCode") == "P"
        assert created.total_restaurants == 1

        update_req = ScheduledDishJobCreateRequest(
            job_title="Cập nhật Protein đợt 1 (Đã sửa)",
            run_date="2026-12-21",
            run_time="09:00",
            mode="update_existing",
            target_restaurants=create_req.target_restaurants,
            dish_targets=[
                DishBatchTargetItem(sap_code="60002044"),
                DishBatchTargetItem(sap_code="60000848"),
            ],
            field_updates=DishBatchFieldUpdates(kaloGroupCode="P", maxDishOnSession=80),
        )
        updated = DishBatchService.update_scheduled_dish_job(
            db=db, current_user=user, job_id=created.id, payload=update_req
        )
        assert updated.job_title == "Cập nhật Protein đợt 1 (Đã sửa)"
        assert len(updated.dish_targets) == 2
        assert updated.field_updates.get("maxDishOnSession") == 80

        fake_rest_result = {
            "restaurant_name": "Manwah Lê Văn Việt",
            "ip": "10.8.83.1",
            "sap_code": "4350",
            "brand": "Manwah",
            "success": True,
            "matched_dishes": 2,
            "updated_dishes": 2,
            "already_synced_dishes": 0,
            "not_found_codes": [],
            "message": "OK",
            "error": None,
            "device_results": [],
        }

        with patch.object(dish_batch_service, "update_dishes_on_restaurant", return_value=fake_rest_result):
            ran = DishBatchService.run_scheduled_dish_job_now(db=db, current_user=user, job_id=created.id)
            assert ran.status == "COMPLETED"
            assert ran.success_count == 1

            with pytest.raises(ValueError):
                DishBatchService.update_scheduled_dish_job(
                    db=db, current_user=user, job_id=created.id, payload=update_req
                )

            exec_now_res = DishBatchService.execute_now(
                db=db,
                current_user=user,
                payload=DishBatchExecuteNowRequest(
                    target_restaurants=create_req.target_restaurants,
                    dish_targets=[DishBatchTargetItem(sap_code="60002044")],
                    field_updates=DishBatchFieldUpdates(kaloGroupCode="P"),
                ),
            )
            assert exec_now_res.success is True
            assert exec_now_res.total_updated_dishes == 2
            assert exec_now_res.job_id is not None

        del_res = DishBatchService.delete_scheduled_dish_job(db=db, current_user=user, job_id=created.id)
        assert del_res["success"] is True
    finally:
        db.close()


def test_dish_batch_api_endpoints():
    db = _create_sqlite_session()
    user = _fake_user()
    app.dependency_overrides[get_db] = lambda: (yield db)
    app.dependency_overrides[require_app_or_admin] = lambda: user
    try:
        client = TestClient(app)

        resp_kg = client.get("/api/v1/mongodb/menu-so-co/kalo-groups")
        assert resp_kg.status_code == 200
        kalo_list = resp_kg.json()
        assert any(g["code"] == "P" and g["name"] == "Protein" for g in kalo_list)

        resp_create = client.post(
            "/api/v1/mongodb/menu-so-co/dish-batch/jobs",
            json={
                "job_title": "API Test Protein",
                "run_date": "2026-12-25",
                "run_time": "10:00",
                "mode": "update_existing",
                "target_restaurants": [
                    {"name": "NH Test", "ip": "10.8.1.1", "port": 27017, "sap_code": "1001", "brand": "Manwah"}
                ],
                "dish_targets": [{"sap_code": "60002044"}],
                "field_updates": {"kaloGroupCode": "Protein"},
            },
        )
        assert resp_create.status_code == 200
        created = resp_create.json()
        assert created["field_updates"]["kaloGroupCode"] == "P"

        resp_list = client.get("/api/v1/mongodb/menu-so-co/dish-batch/jobs")
        assert resp_list.status_code == 200
        assert len(resp_list.json()) == 1

        resp_del = client.delete(f"/api/v1/mongodb/menu-so-co/dish-batch/jobs/{created['id']}")
        assert resp_del.status_code == 200
    finally:
        app.dependency_overrides.clear()
        db.close()


def test_python_310_compatibility_on_new_and_edited_files():
    base = Path(__file__).resolve().parents[1] / "app"
    files = [
        base / "models" / "scheduled_dish_job.py",
        base / "schemas" / "dish_batch.py",
        base / "services" / "dish_batch_service.py",
        base / "services" / "mongo_menu_so_co_service.py",
        base / "api" / "v1" / "mongodb.py",
        base / "main.py",
    ]
    for path in files:
        raw = path.read_bytes()
        assert not raw.startswith(b"\xef\xbb\xbf"), f"UTF-8 BOM detected in {path}"
        ast.parse(raw.decode("utf-8"), filename=str(path))
