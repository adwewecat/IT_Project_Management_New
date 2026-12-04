from __future__ import annotations

import asyncio
import datetime
import json
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Set, Tuple

from pymongo import MongoClient
from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.models.scheduled_dish_job import ScheduledDishUpdateJob
from app.schemas.auth import UserInfo
from app.schemas.dish_batch import (
    DishBatchExecuteNowRequest,
    DishBatchExecuteResponse,
    DishBatchFieldUpdates,
    DishBatchTargetItem,
    KaloGroupOption,
    ScheduledDishJobCreateRequest,
    ScheduledDishJobItem,
)
from app.services.mongo_menu_so_co_service import remove_vietnamese_tones
from app.services.mongodb_service import (
    MongoDBService,
    _check_tcp_port,
    get_param_default_tails,
)

logger = logging.getLogger(__name__)

# Bộ định nghĩa chuẩn G_ORDER.GROUP_KALO từ hệ thống nhà hàng Golden Gate.
# Ưu tiên xếp Protein (P), Rau (R), Tinh bột (TB) lên đầu để thao tác nhanh.
DEFAULT_KALO_GROUPS: List[Dict[str, Any]] = [
    {"code": "P", "name": "Protein", "maxKalo": 400},
    {"code": "R", "name": "Rau", "maxKalo": 400},
    {"code": "TB", "name": "Tinh bột", "maxKalo": 400},
    {"code": "A", "name": "Thịt/Hải sản", "maxKalo": 350},
    {"code": "B", "name": "Rau", "maxKalo": 200},
    {"code": "TH", "name": "THỊT", "maxKalo": 1000},
    {"code": "HS", "name": "HẢI SẢN", "maxKalo": 300},
    {"code": "RM", "name": "RAU MÌ", "maxKalo": 810},
    {"code": "CC", "name": "CƠM CANH", "maxKalo": 500},
    {"code": "KV", "name": "khai vị", "maxKalo": 500},
    {"code": "DR", "name": "Mix Drinks", "maxKalo": 800},
    {"code": "ML", "name": "MỲ LẨU", "maxKalo": 1550},
    {"code": "GK", "name": "NƯỚC GIẢI KHÁT", "maxKalo": 420},
    {"code": "BFL", "name": "QUẦY LINE", "maxKalo": 130},
    {"code": "SO", "name": "SAUCE", "maxKalo": 100},
    {"code": "ĐV", "name": "VIÊN - HANDMADE", "maxKalo": 100},
    {"code": "KE", "name": "KEM", "maxKalo": 300},
    {"code": "BN", "name": "BÁNH NGỌT", "maxKalo": 300},
    {"code": "TM", "name": "TRÁNG MIỆNG", "maxKalo": 300},
    {"code": "T", "name": "NHÓM TÁU", "maxKalo": 80},
    {"code": "100", "name": "100", "maxKalo": 200},
]

_DEFAULT_KALO_MAP: Dict[str, Dict[str, Any]] = {
    item["code"]: item for item in DEFAULT_KALO_GROUPS
}

_KALO_NAME_ALIAS_TO_CODE: Dict[str, str] = {
    "p": "P",
    "protein": "P",
    "r": "R",
    "rau": "R",
    "tb": "TB",
    "tinh bot": "TB",
    "thit/hai san": "A",
    "thit hai san": "A",
    "thit": "TH",
    "hai san": "HS",
    "rau mi": "RM",
    "com canh": "CC",
    "khai vi": "KV",
    "mix drinks": "DR",
    "my lau": "ML",
    "nuoc giai khat": "GK",
    "quay line": "BFL",
    "sauce": "SO",
    "vien - handmade": "ĐV",
    "vien handmade": "ĐV",
    "kem": "KE",
    "banh ngot": "BN",
    "trang mieng": "TM",
    "nhom tau": "T",
}

_PRIORITY_KALO_ORDER = {"P": 0, "R": 1, "TB": 2}


def _model_to_dict(obj: Any) -> Dict[str, Any]:
    """Tương thích cả Pydantic v1 (.dict()) và Pydantic v2 (.model_dump())."""
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if hasattr(obj, "dict"):
        return obj.dict()
    return dict(obj)


def normalize_kalo_group_code(raw_val: Optional[str]) -> Optional[str]:
    """
    Chuẩn hóa giá trị Nhóm Kalo nhập từ UI hoặc dán từ Excel ('Protein' -> 'P', 'Rau' -> 'R', 'Tinh bột' -> 'TB').
    Giữ nguyên mã gốc nếu đã là mã code hợp lệ trong GROUP_KALO.
    """
    if raw_val is None:
        return None
    cleaned = str(raw_val).strip()
    if not cleaned:
        return None

    upper_val = cleaned.upper()
    # Tránh nhầm giữa B ('Rau' cũ) và R ('Rau' mới): chuẩn ưu tiên 'R' khi user gõ tên 'Rau'
    if upper_val in _DEFAULT_KALO_MAP:
        return upper_val

    norm_text = remove_vietnamese_tones(cleaned)
    if norm_text in _KALO_NAME_ALIAS_TO_CODE:
        return _KALO_NAME_ALIAS_TO_CODE[norm_text]

    return cleaned


def _resolve_kalo_group_meta(code: str) -> Dict[str, Any]:
    """Lấy thông tin {code, name, maxKalo} để tự bổ sung vào G_ORDER.GROUP_KALO nếu nhà hàng chưa có."""
    if code in _DEFAULT_KALO_MAP:
        return _DEFAULT_KALO_MAP[code]
    return {"code": code, "name": code, "maxKalo": 400}


def get_kalo_groups(host: Optional[str] = None, port: int = 27017) -> List[KaloGroupOption]:
    """
    Lấy danh sách Nhóm Kalo từ G_ORDER.GROUP_KALO của nhà hàng (nếu truyền host & kết nối được),
    gộp cùng danh mục chuẩn DEFAULT_KALO_GROUPS (đưa Protein P, Rau R, Tinh bột TB lên đầu).
    """
    merged: Dict[str, Dict[str, Any]] = {
        item["code"]: dict(item) for item in DEFAULT_KALO_GROUPS
    }

    target_host = (host or "").strip()
    if target_host and _check_tcp_port(target_host, port, timeout=0.8):
        client = None
        try:
            client = MongoClient(
                target_host,
                port,
                serverSelectionTimeoutMS=1500,
                connectTimeoutMS=1500,
                socketTimeoutMS=2500,
            )
            docs = list(client["G_ORDER"]["GROUP_KALO"].find({}, {"_id": 0}))
            for d in docs:
                code = str(d.get("code", "")).strip()
                if not code:
                    continue
                merged[code] = {
                    "code": code,
                    "name": str(d.get("name") or code).strip(),
                    "maxKalo": d.get("maxKalo", 400),
                }
        except Exception as e:
            logger.debug("Không đọc được GROUP_KALO từ %s:%s (%s), dùng bộ chuẩn.", target_host, port, e)
        finally:
            if client is not None:
                try:
                    client.close()
                except Exception:
                    pass

    sorted_items = sorted(
        merged.values(),
        key=lambda x: (_PRIORITY_KALO_ORDER.get(x["code"], 99), str(x["code"])),
    )
    return [KaloGroupOption(**item) for item in sorted_items]


def _normalize_field_updates_dict(raw_updates: Dict[str, Any]) -> Dict[str, Any]:
    """
    Chuẩn hóa tập thông số cập nhật CO_MENU_ITEM: chỉ giữ các khóa có giá trị thực sự (không None).
    """
    cleaned: Dict[str, Any] = {}
    if not isinstance(raw_updates, dict):
        return cleaned

    if raw_updates.get("kaloGroupCode") is not None:
        k_code = normalize_kalo_group_code(raw_updates.get("kaloGroupCode"))
        if k_code:
            cleaned["kaloGroupCode"] = k_code

    if raw_updates.get("kalo") is not None and str(raw_updates.get("kalo")).strip() != "":
        cleaned["kalo"] = float(raw_updates["kalo"])

    for int_key in ("maxDishOnSession", "maxDishToKit", "hiddenIconChooseItem", "numberOfPeopleEat"):
        val = raw_updates.get(int_key)
        if val is not None and str(val).strip() != "":
            cleaned[int_key] = int(float(val))

    if raw_updates.get("noteQuantitative") is not None and str(raw_updates.get("noteQuantitative")).strip() != "":
        nq_raw = raw_updates.get("noteQuantitative")
        try:
            # Nếu là số nguyên hợp lệ, giữ kiểu int chuẩn của MongoDB (0/1...)
            if str(nq_raw).strip().isdigit():
                cleaned["noteQuantitative"] = int(str(nq_raw).strip())
            else:
                cleaned["noteQuantitative"] = str(nq_raw).strip()
        except Exception:
            cleaned["noteQuantitative"] = str(nq_raw).strip()

    if raw_updates.get("note") is not None:
        note_str = str(raw_updates.get("note")).strip()
        if note_str != "":
            cleaned["note"] = note_str

    cleaned["ensureGroupKalo"] = bool(raw_updates.get("ensureGroupKalo", True))
    return cleaned


def _has_effective_updates(updates_dict: Dict[str, Any], dish_targets: List[Dict[str, Any]], mode: str) -> bool:
    """Kiểm tra có ít nhất 1 thông số món sẽ được cập nhật (chung hoặc theo dòng)."""
    data_keys = [k for k in updates_dict.keys() if k != "ensureGroupKalo"]
    if data_keys:
        return True
    if mode == "per_row_override":
        for d in dish_targets:
            ov = _normalize_field_updates_dict(d.get("override_fields") or {})
            if any(k != "ensureGroupKalo" for k in ov.keys()):
                return True
    return False


def _build_code_variants(raw_val: Optional[str]) -> List[Any]:
    """
    Sinh các biến thể string/int của mã món (ví dụ '320' và 320) vì một số nhà hàng cũ lưu code dạng int hoặc string.
    """
    if raw_val is None:
        return []
    s = str(raw_val).strip()
    if not s:
        return []
    variants: List[Any] = [s]
    if s.isdigit():
        try:
            variants.append(int(s))
        except Exception:
            pass
    return variants


def _resolve_target_ips_for_restaurant(raw_ip: str) -> List[str]:
    """Lấy danh sách các IP POS/KDS (.11, .12, .41...) cần kiểm tra của nhà hàng."""
    subnet = MongoDBService.extract_subnet_prefix(raw_ip)
    tails = get_param_default_tails()  # Mặc định: ['11', '12', '41']
    target_ips = [f"{subnet}{t}" for t in tails]

    clean_raw = raw_ip.strip().lower()
    if not clean_raw.endswith(".1") and not clean_raw.endswith(".x") and not clean_raw.endswith("."):
        if raw_ip.strip() not in target_ips:
            target_ips.append(raw_ip.strip())
    return target_ips


def _build_co_dish_query_and_target_map(
    dish_targets: List[Dict[str, Any]],
) -> Tuple[List[Dict[str, Any]], Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]], List[str]]:
    """
    Chuẩn bị điều kiện truy vấn MongoDB CO_MENU_ITEM và bảng tra cứu nhanh theo sapCode / rk7Code.
    Trả về: (or_clauses, by_sap, by_rk7, display_keys)
    """
    sap_variants: List[Any] = []
    rk7_variants: List[Any] = []
    by_sap: Dict[str, Dict[str, Any]] = {}
    by_rk7: Dict[str, Dict[str, Any]] = {}
    display_keys: List[str] = []

    for item in dish_targets:
        sap_raw = str(item.get("sap_code") or "").strip()
        rk7_raw = str(item.get("rk7_code") or "").strip()
        gen_raw = str(item.get("code") or "").strip()

        effective_sap = sap_raw or gen_raw
        effective_rk7 = rk7_raw or gen_raw

        if effective_sap:
            by_sap[effective_sap] = item
            sap_variants.extend(_build_code_variants(effective_sap))
        if effective_rk7:
            by_rk7[effective_rk7] = item
            rk7_variants.extend(_build_code_variants(effective_rk7))

        label = sap_raw or rk7_raw or gen_raw
        if label and label not in display_keys:
            display_keys.append(label)

    or_clauses: List[Dict[str, Any]] = []
    if sap_variants:
        or_clauses.append({"sapCode": {"$in": sap_variants}})
    if rk7_variants:
        or_clauses.append({"code": {"$in": rk7_variants}})

    return or_clauses, by_sap, by_rk7, display_keys


def _update_dishes_on_single_device(
    target_ip: str,
    port: int,
    dish_targets: List[Dict[str, Any]],
    global_updates: Dict[str, Any],
    mode: str,
) -> Dict[str, Any]:
    """
    Kết nối tới một máy POS/MongoDB cụ thể và cập nhật thông số món trong G_ORDER.CO_MENU_ITEM.
    """
    if not _check_tcp_port(target_ip, port, timeout=0.7):
        return {
            "ip": target_ip,
            "connected": False,
            "has_co_menu_item": False,
            "success": False,
            "matched_dishes": 0,
            "updated_dishes": 0,
            "already_synced_dishes": 0,
            "not_found_keys": [],
            "error": "Không mở được port MongoDB (Offline/Timeout)",
        }

    client = None
    try:
        client = MongoClient(
            target_ip,
            port,
            serverSelectionTimeoutMS=2000,
            connectTimeoutMS=1500,
            socketTimeoutMS=5000,
        )
        db = client["G_ORDER"]
        col_names = set(db.list_collection_names())
        if "CO_MENU_ITEM" not in col_names:
            return {
                "ip": target_ip,
                "connected": True,
                "has_co_menu_item": False,
                "success": False,
                "matched_dishes": 0,
                "updated_dishes": 0,
                "already_synced_dishes": 0,
                "not_found_keys": [],
                "error": "Máy không có collection CO_MENU_ITEM (KDS/Standby)",
            }

        co_col = db["CO_MENU_ITEM"]
        co_count = co_col.estimated_document_count()
        if co_count == 0:
            return {
                "ip": target_ip,
                "connected": True,
                "has_co_menu_item": False,
                "success": False,
                "matched_dishes": 0,
                "updated_dishes": 0,
                "already_synced_dishes": 0,
                "not_found_keys": [],
                "error": "CO_MENU_ITEM rỗng (0 bản ghi)",
            }

        or_clauses, by_sap, by_rk7, display_keys = _build_co_dish_query_and_target_map(dish_targets)
        if not or_clauses:
            return {
                "ip": target_ip,
                "connected": True,
                "has_co_menu_item": True,
                "success": False,
                "matched_dishes": 0,
                "updated_dishes": 0,
                "already_synced_dishes": 0,
                "not_found_keys": display_keys,
                "error": "Danh sách mã món cần xử lý đang trống",
            }

        matched_docs = list(co_col.find({"$or": or_clauses}))
        matched_keys: Set[str] = set()
        ensured_kalo_codes: Set[str] = set()
        updated_dishes = 0
        already_synced_dishes = 0
        now_ms = int(time.time() * 1000)

        for doc in matched_docs:
            doc_sap = str(doc.get("sapCode") or "").strip()
            doc_rk7 = str(doc.get("code") or "").strip()

            # Ưu tiên khớp theo SAP (mã chuẩn ERP), sau đó khớp theo mã RK7
            target_cfg = by_sap.get(doc_sap) or by_rk7.get(doc_rk7)
            if not target_cfg:
                continue

            if doc_sap and doc_sap in by_sap:
                matched_keys.add(doc_sap)
            if doc_rk7 and doc_rk7 in by_rk7:
                matched_keys.add(doc_rk7)

            # Xác định thông số áp dụng cho món hiện tại
            eff_updates = dict(global_updates)
            if mode == "per_row_override" and target_cfg.get("override_fields"):
                row_ov = _normalize_field_updates_dict(target_cfg.get("override_fields") or {})
                for k, v in row_ov.items():
                    if k != "ensureGroupKalo":
                        eff_updates[k] = v

            set_payload: Dict[str, Any] = {}
            changed = False

            # 1. Cập nhật Nhóm Kalo (kaloGroupCode)
            if "kaloGroupCode" in eff_updates:
                new_kg = str(eff_updates["kaloGroupCode"]).strip()
                if new_kg:
                    if str(doc.get("kaloGroupCode") or "").strip() != new_kg:
                        set_payload["kaloGroupCode"] = new_kg
                        changed = True

                    # Tự động bổ sung GROUP_KALO nếu nhà hàng thiếu định nghĩa nhóm (tránh mất nhãn Protein trên POS)
                    if eff_updates.get("ensureGroupKalo", True) and new_kg not in ensured_kalo_codes:
                        meta = _resolve_kalo_group_meta(new_kg)
                        db["GROUP_KALO"].update_one(
                            {"code": new_kg},
                            {"$setOnInsert": meta},
                            upsert=True,
                        )
                        ensured_kalo_codes.add(new_kg)

            # 2. Cập nhật chỉ số Kalo bên trong coMenuItemDetails[]
            if "kalo" in eff_updates:
                new_kalo = float(eff_updates["kalo"])
                details = doc.get("coMenuItemDetails")
                if isinstance(details, list) and len(details) > 0:
                    new_details = []
                    details_changed = False
                    for det in details:
                        det_copy = dict(det) if isinstance(det, dict) else {}
                        if det_copy.get("kalo") != new_kalo:
                            det_copy["kalo"] = new_kalo
                            details_changed = True
                        new_details.append(det_copy)
                    if details_changed:
                        set_payload["coMenuItemDetails"] = new_details
                        changed = True
                else:
                    set_payload["coMenuItemDetails"] = [
                        {
                            "price": 0.0,
                            "kalo": new_kalo,
                            "code": doc_rk7,
                            "nameVn": str(doc.get("nameVn") or ""),
                            "nameEn": str(doc.get("nameEn") or ""),
                        }
                    ]
                    changed = True

            # 3. Các thông số trực tiếp khác trên CO_MENU_ITEM
            for field_name in (
                "maxDishOnSession",
                "maxDishToKit",
                "hiddenIconChooseItem",
                "numberOfPeopleEat",
                "noteQuantitative",
                "note",
            ):
                if field_name in eff_updates:
                    new_val = eff_updates[field_name]
                    if doc.get(field_name) != new_val:
                        set_payload[field_name] = new_val
                        changed = True

            if changed and set_payload:
                set_payload["timeModify"] = now_ms
                co_col.update_one({"_id": doc["_id"]}, {"$set": set_payload})
                updated_dishes += 1
            else:
                already_synced_dishes += 1

        not_found = [k for k in display_keys if k not in matched_keys]
        return {
            "ip": target_ip,
            "connected": True,
            "has_co_menu_item": True,
            "success": True,
            "matched_dishes": len(matched_docs),
            "updated_dishes": updated_dishes,
            "already_synced_dishes": already_synced_dishes,
            "not_found_keys": not_found,
            "error": None,
        }
    except Exception as e:
        return {
            "ip": target_ip,
            "connected": False,
            "has_co_menu_item": False,
            "success": False,
            "matched_dishes": 0,
            "updated_dishes": 0,
            "already_synced_dishes": 0,
            "not_found_keys": [],
            "error": str(e),
        }
    finally:
        if client is not None:
            try:
                client.close()
            except Exception:
                pass


def update_dishes_on_restaurant(
    r_info: Dict[str, Any],
    dish_targets: List[Dict[str, Any]],
    field_updates: Dict[str, Any],
    mode: str = "update_existing",
) -> Dict[str, Any]:
    """
    Dò tìm và cập nhật CO_MENU_ITEM trên các node MongoDB đang chạy G_ORDER của 1 nhà hàng (.11, .12, .41...).
    """
    r_name = r_info.get("name") or r_info.get("restaurant_name") or r_info.get("ip") or "Chưa rõ"
    raw_ip = (r_info.get("ip") or "").strip()
    r_port = int(r_info.get("port") or 27017)
    r_sap = r_info.get("sap_code")
    r_rk7 = r_info.get("rk7_code")
    r_brand = r_info.get("brand")

    if not raw_ip:
        return {
            "restaurant_name": r_name,
            "ip": "",
            "sap_code": r_sap,
            "rk7_code": r_rk7,
            "brand": r_brand,
            "success": False,
            "matched_dishes": 0,
            "updated_dishes": 0,
            "already_synced_dishes": 0,
            "not_found_codes": [],
            "message": "Thiếu địa chỉ IP nhà hàng",
            "error": "Thiếu địa chỉ IP nhà hàng",
            "device_results": [],
        }

    target_ips = _resolve_target_ips_for_restaurant(raw_ip)
    with ThreadPoolExecutor(max_workers=max(1, len(target_ips))) as dev_executor:
        dev_results = list(
            dev_executor.map(
                lambda tip: _update_dishes_on_single_device(
                    tip, r_port, dish_targets, field_updates, mode
                ),
                target_ips,
            )
        )

    successful_devs = [d for d in dev_results if d.get("success")]
    co_devs = [d for d in dev_results if d.get("has_co_menu_item")]

    if successful_devs:
        primary = successful_devs[0]
        total_matched = max(d.get("matched_dishes", 0) for d in successful_devs)
        total_updated = sum(d.get("updated_dishes", 0) for d in successful_devs)
        total_already = sum(d.get("already_synced_dishes", 0) for d in successful_devs)
        not_found = primary.get("not_found_keys", [])
        active_ips = ", ".join(d["ip"] for d in successful_devs)

        if total_matched == 0:
            msg = f"Kết nối {active_ips} OK nhưng không tìm thấy mã món nào khớp trong CO_MENU_ITEM."
        else:
            msg = (
                f"Đã xử lý tại {active_ips}: khớp {total_matched} món "
                f"({total_updated} mới cập nhật, {total_already} đã đúng sẵn)."
            )

        return {
            "restaurant_name": r_name,
            "ip": raw_ip,
            "sap_code": r_sap,
            "rk7_code": r_rk7,
            "brand": r_brand,
            "success": True,
            "matched_dishes": total_matched,
            "updated_dishes": total_updated,
            "already_synced_dishes": total_already,
            "not_found_codes": not_found[:100],
            "message": msg,
            "error": None,
            "device_results": dev_results,
        }

    # Không có node nào có CO_MENU_ITEM chạy thành công
    err_reason = "Không kết nối được MongoDB nhà hàng (.11/.12/.41) có G_ORDER.CO_MENU_ITEM."
    if co_devs:
        err_reason = co_devs[0].get("error") or err_reason

    return {
        "restaurant_name": r_name,
        "ip": raw_ip,
        "sap_code": r_sap,
        "rk7_code": r_rk7,
        "brand": r_brand,
        "success": False,
        "matched_dishes": 0,
        "updated_dishes": 0,
        "already_synced_dishes": 0,
        "not_found_codes": [],
        "message": err_reason,
        "error": err_reason,
        "device_results": dev_results,
    }


def _to_scheduled_dish_job_item(job: ScheduledDishUpdateJob) -> ScheduledDishJobItem:
    """Chuyển đổi bản ghi ScheduledDishUpdateJob sang schema ScheduledDishJobItem."""
    try:
        targets = json.loads(job.target_restaurants_json or "[]")
    except Exception:
        targets = []
    try:
        dishes = json.loads(job.dish_targets_json or "[]")
    except Exception:
        dishes = []
    try:
        updates = json.loads(job.field_updates_json or "{}")
    except Exception:
        updates = {}
    try:
        summary = json.loads(job.result_summary_json) if job.result_summary_json else None
    except Exception:
        summary = None

    return ScheduledDishJobItem(
        id=job.id,
        job_title=job.job_title,
        run_date=job.run_date,
        run_time=job.run_time,
        mode=job.mode,
        target_restaurants=targets,
        dish_targets=dishes,
        field_updates=updates,
        status=job.status,
        total_restaurants=job.total_restaurants or 0,
        success_count=job.success_count or 0,
        failed_count=job.failed_count or 0,
        result_summary=summary,
        created_by=job.created_by,
        created_at=job.created_at,
        executed_at=job.executed_at,
    )


def _record_centralized_log(
    db: Session,
    action: str,
    title: str,
    detail: str,
    user_thuchien: str,
    status_text: str,
    result_json: Optional[str] = None,
) -> None:
    """Ghi nhận AuditLog nội bộ và Logs Tập Trung an toàn."""
    try:
        db.add(
            AuditLog(
                manhinh="SCHEDULED_DISH_JOB",
                noidung=f"[{action}] {title}: {detail}",
                user_thuchien=user_thuchien,
            )
        )
        db.commit()
    except Exception as e_audit:
        logger.warning("Lỗi ghi AuditLog xử lý món hàng loạt: %s", e_audit)

    try:
        from app.services.log_service import LogService

        LogService.record_log(
            db=db,
            nhom_quyen="APP",
            man_hinh="XỬ LÝ MÓN HÀNG LOẠT CO/SO",
            hanh_dong=action,
            noi_dung=f"{title}: {detail}",
            user_thuchien=user_thuchien or "SYSTEM",
            status=status_text,
            du_lieu_moi=result_json,
            force_log=True,
        )
    except Exception as e_log:
        logger.warning("Lỗi ghi LogService xử lý món hàng loạt: %s", e_log)


class DishBatchService:
    """Service nghiệp vụ Xử lý món ăn hàng loạt & Quản lý lịch hẹn giờ CO/SO."""

    @staticmethod
    def _validate_and_normalize_payload(
        target_restaurants: List[Any],
        dish_targets: List[DishBatchTargetItem],
        field_updates: DishBatchFieldUpdates,
        mode: str,
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], Dict[str, Any], str]:
        if not target_restaurants:
            raise ValueError("Vui lòng chọn ít nhất 1 nhà hàng mục tiêu.")
        if not dish_targets:
            raise ValueError("Vui lòng nhập hoặc chọn ít nhất 1 mã món cần xử lý.")

        rest_dicts = [_model_to_dict(r) for r in target_restaurants]
        dish_dicts = [_model_to_dict(d) for d in dish_targets]
        # Loại bỏ các dòng món hoàn toàn trống cả code, sap_code, rk7_code
        valid_dishes = [
            d
            for d in dish_dicts
            if str(d.get("sap_code") or d.get("rk7_code") or d.get("code") or "").strip()
        ]
        if not valid_dishes:
            raise ValueError("Không tìm thấy mã món (SAP hoặc RK7) hợp lệ trong danh sách đã nhập.")

        norm_mode = (mode or "update_existing").strip().lower()
        if norm_mode not in ("update_existing", "per_row_override"):
            norm_mode = "update_existing"

        norm_updates = _normalize_field_updates_dict(_model_to_dict(field_updates))
        if not _has_effective_updates(norm_updates, valid_dishes, norm_mode):
            raise ValueError("Vui lòng chọn ít nhất 1 thông số cần cập nhật (VD: Nhóm Kalo = Protein).")

        return rest_dicts, valid_dishes, norm_updates, norm_mode

    @staticmethod
    def execute_now(
        db: Session,
        current_user: UserInfo,
        payload: DishBatchExecuteNowRequest,
    ) -> DishBatchExecuteResponse:
        """Thực thi xử lý món hàng loạt ngay lập tức và lưu lại lịch sử phiên chạy."""
        rest_dicts, dish_dicts, norm_updates, norm_mode = DishBatchService._validate_and_normalize_payload(
            payload.target_restaurants,
            payload.dish_targets,
            payload.field_updates,
            payload.mode,
        )

        now_dt = datetime.datetime.now()
        title = (payload.job_title or "").strip()
        if not title:
            kg = norm_updates.get("kaloGroupCode")
            suffix = f"Nhóm Kalo {kg}" if kg else "Thông số CO"
            title = f"Xử lý ngay ({len(dish_dicts)} món - {suffix})"

        job = ScheduledDishUpdateJob(
            job_title=title[:250],
            run_date=now_dt.strftime("%Y-%m-%d"),
            run_time=now_dt.strftime("%H:%M"),
            mode=norm_mode,
            target_restaurants_json=json.dumps(rest_dicts, ensure_ascii=False),
            dish_targets_json=json.dumps(dish_dicts, ensure_ascii=False),
            field_updates_json=json.dumps(norm_updates, ensure_ascii=False),
            status="RUNNING",
            total_restaurants=len(rest_dicts),
            success_count=0,
            failed_count=0,
            created_by=current_user.username,
            created_at=now_dt,
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        executed_job = DishBatchService.execute_scheduled_dish_job(
            db=db,
            job=job,
            triggered_by=current_user.username,
        )
        results = json.loads(executed_job.result_summary_json or "[]")
        total_matched = sum(int(r.get("matched_dishes") or 0) for r in results)
        total_updated = sum(int(r.get("updated_dishes") or 0) for r in results)

        return DishBatchExecuteResponse(
            success=(executed_job.success_count or 0) > 0,
            message=(
                f"Đã xử lý {len(rest_dicts)} nhà hàng: "
                f"{executed_job.success_count} kết nối thành công, {executed_job.failed_count} lỗi, "
                f"tổng {total_updated} món mới cập nhật (khớp {total_matched})."
            ),
            job_id=executed_job.id,
            total_restaurants=len(rest_dicts),
            success_count=executed_job.success_count or 0,
            failed_count=executed_job.failed_count or 0,
            total_matched_dishes=total_matched,
            total_updated_dishes=total_updated,
            details=results,
        )

    @staticmethod
    def get_scheduled_dish_jobs(
        db: Session,
        status: Optional[str] = None,
        limit: Optional[int] = 20,
    ) -> List[ScheduledDishJobItem]:
        query = db.query(ScheduledDishUpdateJob)
        if status and status.strip():
            query = query.filter(ScheduledDishUpdateJob.status == status.strip().upper())
        query = query.order_by(
            ScheduledDishUpdateJob.run_date.desc(),
            ScheduledDishUpdateJob.run_time.desc(),
            ScheduledDishUpdateJob.id.desc(),
        )
        if limit and limit > 0:
            query = query.limit(limit)
        records = query.all()
        return [_to_scheduled_dish_job_item(r) for r in records]

    @staticmethod
    def create_scheduled_dish_job(
        db: Session,
        current_user: UserInfo,
        payload: ScheduledDishJobCreateRequest,
    ) -> ScheduledDishJobItem:
        if not payload.job_title or not payload.job_title.strip():
            raise ValueError("Vui lòng nhập Tiêu Đề Tác Vụ.")
        if not payload.run_date or not payload.run_time:
            raise ValueError("Vui lòng nhập đầy đủ Ngày Chạy và Giờ Chạy.")

        rest_dicts, dish_dicts, norm_updates, norm_mode = DishBatchService._validate_and_normalize_payload(
            payload.target_restaurants,
            payload.dish_targets,
            payload.field_updates,
            payload.mode,
        )

        job = ScheduledDishUpdateJob(
            job_title=payload.job_title.strip()[:250],
            run_date=payload.run_date.strip(),
            run_time=payload.run_time.strip(),
            mode=norm_mode,
            target_restaurants_json=json.dumps(rest_dicts, ensure_ascii=False),
            dish_targets_json=json.dumps(dish_dicts, ensure_ascii=False),
            field_updates_json=json.dumps(norm_updates, ensure_ascii=False),
            status="PENDING",
            total_restaurants=len(rest_dicts),
            success_count=0,
            failed_count=0,
            created_by=current_user.username,
            created_at=datetime.datetime.now(),
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        _record_centralized_log(
            db=db,
            action="TẠO LỊCH HẸN MÓN",
            title=job.job_title,
            detail=f"Ngày {job.run_date} {job.run_time}, {len(dish_dicts)} món, {len(rest_dicts)} nhà hàng",
            user_thuchien=current_user.username,
            status_text="SUCCESS",
        )
        return _to_scheduled_dish_job_item(job)

    @staticmethod
    def update_scheduled_dish_job(
        db: Session,
        current_user: UserInfo,
        job_id: int,
        payload: ScheduledDishJobCreateRequest,
    ) -> ScheduledDishJobItem:
        job = db.query(ScheduledDishUpdateJob).filter(ScheduledDishUpdateJob.id == job_id).first()
        if not job:
            raise ValueError(f"Không tìm thấy lịch hẹn xử lý món #{job_id}")
        if job.status != "PENDING":
            raise ValueError(f"Chỉ có thể sửa lịch ở trạng thái Đang chờ (hiện tại: {job.status}).")

        rest_dicts, dish_dicts, norm_updates, norm_mode = DishBatchService._validate_and_normalize_payload(
            payload.target_restaurants,
            payload.dish_targets,
            payload.field_updates,
            payload.mode,
        )

        job.job_title = payload.job_title.strip()[:250]
        job.run_date = payload.run_date.strip()
        job.run_time = payload.run_time.strip()
        job.mode = norm_mode
        job.target_restaurants_json = json.dumps(rest_dicts, ensure_ascii=False)
        job.dish_targets_json = json.dumps(dish_dicts, ensure_ascii=False)
        job.field_updates_json = json.dumps(norm_updates, ensure_ascii=False)
        job.total_restaurants = len(rest_dicts)
        db.commit()
        db.refresh(job)

        _record_centralized_log(
            db=db,
            action="CẬP NHẬT LỊCH HẸN MÓN",
            title=job.job_title,
            detail=f"Lịch #{job.id}: Ngày {job.run_date} {job.run_time}, {len(dish_dicts)} món, {len(rest_dicts)} nhà hàng",
            user_thuchien=current_user.username,
            status_text="SUCCESS",
        )
        return _to_scheduled_dish_job_item(job)

    @staticmethod
    def delete_scheduled_dish_job(
        db: Session,
        current_user: UserInfo,
        job_id: int,
    ) -> Dict[str, Any]:
        job = db.query(ScheduledDishUpdateJob).filter(ScheduledDishUpdateJob.id == job_id).first()
        if not job:
            raise ValueError(f"Không tìm thấy lịch hẹn xử lý món #{job_id}")
        if job.status == "RUNNING":
            raise ValueError("Tác vụ đang chạy không thể xóa ngay lúc này.")

        title = job.job_title
        db.delete(job)
        db.commit()

        _record_centralized_log(
            db=db,
            action="XÓA LỊCH HẸN MÓN",
            title=title,
            detail=f"Đã xóa lịch #{job_id}",
            user_thuchien=current_user.username,
            status_text="SUCCESS",
        )
        return {"success": True, "message": f"Đã xóa lịch hẹn #{job_id} thành công."}

    @staticmethod
    def execute_scheduled_dish_job(
        db: Session,
        job: ScheduledDishUpdateJob,
        triggered_by: str = "System (Scheduler)",
    ) -> ScheduledDishUpdateJob:
        """Thực thi song song một tác vụ xử lý món hàng loạt xuống tất cả nhà hàng đã cấu hình."""
        job.status = "RUNNING"
        db.commit()

        try:
            target_restaurants = json.loads(job.target_restaurants_json or "[]")
            dish_targets = json.loads(job.dish_targets_json or "[]")
            field_updates = json.loads(job.field_updates_json or "{}")
        except Exception as e:
            job.status = "FAILED"
            job.result_summary_json = json.dumps(
                [{"error": f"Lỗi giải mã JSON cấu hình: {e}"}],
                ensure_ascii=False,
            )
            job.executed_at = datetime.datetime.now()
            db.commit()
            return job

        mode = (job.mode or "update_existing").strip().lower()
        workers = min(12, max(1, len(target_restaurants)))
        with ThreadPoolExecutor(max_workers=workers) as executor:
            run_fn = lambda r_item: update_dishes_on_restaurant(
                r_info=r_item,
                dish_targets=dish_targets,
                field_updates=field_updates,
                mode=mode,
            )
            results = list(executor.map(run_fn, target_restaurants))

        success_count = sum(1 for res in results if res.get("success"))
        failed_count = sum(1 for res in results if not res.get("success"))

        job.status = "COMPLETED" if success_count > 0 else "FAILED"
        job.total_restaurants = len(target_restaurants)
        job.success_count = success_count
        job.failed_count = failed_count
        job.executed_at = datetime.datetime.now()
        job.result_summary_json = json.dumps(results, ensure_ascii=False)
        db.commit()
        db.refresh(job)

        total_updated = sum(int(r.get("updated_dishes") or 0) for r in results)
        _record_centralized_log(
            db=db,
            action="THỰC THI XỬ LÝ MÓN",
            title=f"#{job.id} {job.job_title}",
            detail=(
                f"{success_count}/{len(target_restaurants)} nhà hàng OK, "
                f"{failed_count} lỗi, {total_updated} món mới cập nhật (Trigger: {triggered_by})"
            ),
            user_thuchien=triggered_by,
            status_text="SUCCESS" if success_count > 0 else "FAILED",
            result_json=job.result_summary_json,
        )
        return job

    @staticmethod
    def execute_scheduled_dish_job_by_id(
        job_id: int,
        triggered_by: str = "System (Scheduler)",
    ) -> Optional[ScheduledDishUpdateJob]:
        """Thread-safe wrapper dùng cho worker nền chạy trên Session riêng."""
        from app.core.database import SessionLocal

        with SessionLocal() as db:
            job = db.query(ScheduledDishUpdateJob).filter(ScheduledDishUpdateJob.id == job_id).first()
            if not job:
                logger.error("Không tìm thấy ScheduledDishUpdateJob #%s", job_id)
                return None
            return DishBatchService.execute_scheduled_dish_job(
                db=db,
                job=job,
                triggered_by=triggered_by,
            )

    @staticmethod
    def run_scheduled_dish_job_now(
        db: Session,
        current_user: UserInfo,
        job_id: int,
    ) -> ScheduledDishJobItem:
        job = db.query(ScheduledDishUpdateJob).filter(ScheduledDishUpdateJob.id == job_id).first()
        if not job:
            raise ValueError(f"Không tìm thấy lịch hẹn #{job_id}")
        if job.status == "RUNNING":
            raise ValueError(f"Lịch #{job_id} đang chạy rồi.")
        executed = DishBatchService.execute_scheduled_dish_job(
            db=db,
            job=job,
            triggered_by=current_user.username,
        )
        return _to_scheduled_dish_job_item(executed)


async def dish_batch_schedule_worker(stop_event: asyncio.Event) -> None:
    """
    Tiến trình nền kiểm tra các tác vụ SCHEDULED_DISH_UPDATE_JOBS ở trạng thái PENDING.
    Khi đến ngày/giờ hẹn (run_date + run_time <= hiện tại), tự động kích hoạt xử lý món hàng loạt.
    """
    logger.info("Khởi động tiến trình nền Scheduled Dish Batch Worker...")
    while not stop_event.is_set():
        try:
            from app.core.database import SessionLocal

            jobs_to_trigger: List[Tuple[int, str, str, str]] = []
            with SessionLocal() as db:
                now_dt = datetime.datetime.now()
                today_str = now_dt.strftime("%Y-%m-%d")
                curr_time_str = now_dt.strftime("%H:%M")

                pending_jobs = (
                    db.query(ScheduledDishUpdateJob)
                    .filter(ScheduledDishUpdateJob.status == "PENDING")
                    .all()
                )

                for job in pending_jobs:
                    should_run = False
                    j_date = (job.run_date or "").strip()
                    j_time = (job.run_time or "").strip()
                    try:
                        if len(j_time) == 4 and ":" in j_time and j_time[1] == ":":
                            j_time = f"0{j_time}"
                        j_dt_str = f"{j_date} {j_time}"
                        fmt = "%Y-%m-%d %H:%M:%S" if len(j_time) > 5 else "%Y-%m-%d %H:%M"
                        job_dt = datetime.datetime.strptime(j_dt_str, fmt)
                        if job_dt <= now_dt:
                            should_run = True
                    except Exception:
                        if j_date < today_str or (j_date == today_str and j_time <= curr_time_str):
                            should_run = True

                    if should_run:
                        job.status = "RUNNING"
                        jobs_to_trigger.append((job.id, job.job_title, job.run_date, job.run_time))

                if jobs_to_trigger:
                    db.commit()

            for j_id, j_title, j_date, j_time in jobs_to_trigger:
                logger.info(
                    "Kích hoạt chạy job hẹn giờ xử lý món hàng loạt: #%s '%s' (%s %s)",
                    j_id,
                    j_title,
                    j_date,
                    j_time,
                )
                asyncio.create_task(
                    asyncio.to_thread(
                        DishBatchService.execute_scheduled_dish_job_by_id,
                        job_id=j_id,
                        triggered_by="System (Scheduler)",
                    )
                )
        except Exception as e:
            logger.error("Lỗi trong dish_batch_schedule_worker: %s", e)

        try:
            await asyncio.wait_for(stop_event.wait(), timeout=10.0)
        except asyncio.TimeoutError:
            pass

    logger.info("Dừng tiến trình Scheduled Dish Batch Worker.")
