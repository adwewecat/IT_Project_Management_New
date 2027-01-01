import re
from types import SimpleNamespace
from unittest.mock import patch

from app.schemas.mongodb import AppParamUpdateRequest
from app.services.mongodb_service import MongoDBService


class _FakeCursor:
    def __init__(self, docs):
        self._docs = list(docs)

    def sort(self, field, direction):
        self._docs.sort(key=lambda d: str(d.get(field) or ""), reverse=(direction < 0))
        return self

    def __iter__(self):
        return iter(self._docs)


class _FakeCollection:
    def __init__(self, docs):
        self.docs = docs

    def find(self, query):
        return _FakeCursor(self.docs)

    def find_one(self, query):
        for d in self.docs:
            if "paramCode" in query:
                cond = query["paramCode"]
                if isinstance(cond, dict) and "$regex" in cond:
                    flags = re.IGNORECASE if "i" in str(cond.get("$options") or "") else 0
                    if re.search(cond["$regex"], str(d.get("paramCode") or ""), flags=flags):
                        return d
                elif d.get("paramCode") == cond:
                    return d
        return None

    def update_one(self, filt, update):
        for d in self.docs:
            if d.get("_id") == filt.get("_id"):
                d.update(update.get("$set", {}))
                return SimpleNamespace(modified_count=1)
        return SimpleNamespace(modified_count=0)

    def delete_one(self, filt):
        for idx, d in enumerate(self.docs):
            if d.get("_id") == filt.get("_id"):
                self.docs.pop(idx)
                return SimpleNamespace(deleted_count=1)
        return SimpleNamespace(deleted_count=0)


class _FakeMongoClient:
    def __init__(self, col):
        self._col = col

    def __getitem__(self, name):
        return {"APP_PARAM": self._col}

    def close(self):
        pass


class _FakeDB:
    def __init__(self):
        self.added = []
        self.committed = False

    def add(self, obj):
        self.added.append(obj)

    def commit(self):
        self.committed = True


def test_app_param_handles_trailing_tab_on_get_update_delete():
    doc = {
        "_id": "obj1",
        "paramCode": "ROLE_SETUP_SHOW_HIDE_ITEM\t",
        "paramName": "ROLE_SETUP_SHOW_HIDE_ITEM\t",
        "paramType": "FUNCTION",
        "status": 0,
        "value": "0",
        "note": '"Cấu hình phân quyền"\t',
    }
    col = _FakeCollection([doc])
    fake_db = _FakeDB()
    user = SimpleNamespace(username="admin")

    with patch("app.services.mongodb_service.MongoClient", return_value=_FakeMongoClient(col)):
        items = MongoDBService.get_app_params("10.8.81.12", 27017, search="hide")
        assert len(items) == 1
        assert items[0].paramCode == "ROLE_SETUP_SHOW_HIDE_ITEM"
        assert items[0].note == '"Cấu hình phân quyền"'

        res = MongoDBService.update_app_param(
            db=fake_db,
            current_user=user,
            param_code="ROLE_SETUP_SHOW_HIDE_ITEM",
            payload=AppParamUpdateRequest(
                host="10.8.81.12",
                port=27017,
                paramName="ROLE_SETUP_SHOW_HIDE_ITEM",
                paramType="FUNCTION",
                status=1,
                value="1",
                note='"Cấu hình phân quyền"',
            ),
        )
        assert res["success"] is True
        assert doc["paramCode"] == "ROLE_SETUP_SHOW_HIDE_ITEM"
        assert doc["paramName"] == "ROLE_SETUP_SHOW_HIDE_ITEM"
        assert doc["status"] == 1
        assert doc["value"] == "1"
        assert fake_db.committed is True

        del_res = MongoDBService.delete_app_param(
            db=fake_db,
            current_user=user,
            param_code="ROLE_SETUP_SHOW_HIDE_ITEM",
            host="10.8.81.12",
            port=27017,
        )
        assert del_res["success"] is True
        assert len(col.docs) == 0


def test_app_param_deletes_exact_duplicate_by_object_id():
    from bson import ObjectId

    id_keep = ObjectId("66d82d5ccc50ea010c64b407")
    id_del = ObjectId("6a0c09026857b02200807e0b")
    docs = [
        {"_id": id_keep, "paramCode": "FUNC_SHOW_PAYMENT_QR_ORDER", "paramName": "FUNC_SHOW_PAYMENT_QR_ORDER", "note": "keep"},
        {"_id": id_del, "paramCode": "FUNC_SHOW_PAYMENT_QR_ORDER ", "paramName": "FUNC_SHOW_PAYMENT_QR_ORDER ", "note": "dup"},
    ]
    col = _FakeCollection(docs)
    # Hỗ trợ tìm theo _id trong fake collection
    orig_find_one = col.find_one
    def find_one_with_id(query):
        if "_id" in query:
            return next((d for d in col.docs if d.get("_id") == query["_id"]), None)
        return orig_find_one(query)
    col.find_one = find_one_with_id

    fake_db = _FakeDB()
    user = SimpleNamespace(username="admin")
    with patch("app.services.mongodb_service.MongoClient", return_value=_FakeMongoClient(col)):
        res = MongoDBService.delete_app_param(
            db=fake_db,
            current_user=user,
            param_code="FUNC_SHOW_PAYMENT_QR_ORDER",
            host="10.8.81.12",
            port=27017,
            doc_id=str(id_del),
        )
        assert res["success"] is True
        assert len(col.docs) == 1
        assert col.docs[0]["_id"] == id_keep
        assert col.docs[0]["note"] == "keep"


def test_create_app_param_blocks_case_and_whitespace_duplicates():
    import pytest
    from app.schemas.mongodb import AppParamCreateRequest

    col = _FakeCollection([
        {"_id": "1", "paramCode": "func_show_payment_qr_order\t", "paramName": "func_show_payment_qr_order\t"},
    ])
    fake_db = _FakeDB()
    user = SimpleNamespace(username="admin")
    with patch("app.services.mongodb_service.MongoClient", return_value=_FakeMongoClient(col)):
        with pytest.raises(ValueError, match="đã tồn tại"):
            MongoDBService.create_app_param(
                db=fake_db,
                current_user=user,
                payload=AppParamCreateRequest(
                    host="10.8.81.12",
                    port=27017,
                    paramCode="FUNC_SHOW_PAYMENT_QR_ORDER",
                    paramType="FUNCTION",
                    status=1,
                    value="1",
                    note="",
                ),
            )
