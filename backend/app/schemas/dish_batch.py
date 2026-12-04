from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field

from app.schemas.mongodb import BatchTargetRestaurantItem


class DishBatchTargetRestaurantItem(BatchTargetRestaurantItem):
    """Thông tin nhà hàng đích kèm thương hiệu (tùy chọn) cho tác vụ xử lý món hàng loạt."""

    brand: Optional[str] = None


class KaloGroupOption(BaseModel):
    """Thông tin một nhóm Kalo chuẩn trong G_ORDER.GROUP_KALO."""

    code: str
    name: str
    maxKalo: Optional[float] = 400


class DishBatchTargetItem(BaseModel):
    """
    Định nghĩa một món ăn mục tiêu cần xử lý hàng loạt.
    Hỗ trợ khớp theo sap_code (Mã món SAP), rk7_code (Mã RK7) hoặc code tổng quát.
    """

    code: Optional[str] = Field(default=None, description="Mã bất kỳ (SAP hoặc RK7) dùng để tìm khớp")
    sap_code: Optional[str] = Field(default=None, description="Mã SAP trong CO_MENU_ITEM.sapCode")
    rk7_code: Optional[str] = Field(default=None, description="Mã RK7 trong CO_MENU_ITEM.code")
    name: Optional[str] = Field(default=None, description="Tên món tham chiếu để hiển thị log")
    override_fields: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Thông số ghi đè riêng cho dòng món này (ví dụ khi dán từ Excel)"
    )


class DishBatchFieldUpdates(BaseModel):
    """
    Tập các thông số món ăn trong G_ORDER.CO_MENU_ITEM có thể cập nhật hàng loạt.
    Chỉ các trường khác None mới được ghi đè xuống MongoDB nhà hàng.
    """

    kaloGroupCode: Optional[str] = Field(
        default=None,
        description="Mã Nhóm Kalo (VD: 'P' = Protein, 'R' = Rau, 'TB' = Tinh bột)"
    )
    kalo: Optional[float] = Field(
        default=None,
        description="Chỉ số Kalo trong coMenuItemDetails[].kalo"
    )
    maxDishOnSession: Optional[int] = Field(
        default=None,
        description="Số lượng món tối đa trong 1 lượt gọi"
    )
    maxDishToKit: Optional[int] = Field(
        default=None,
        description="Số lượng món tối đa gửi bếp cùng lúc"
    )
    hiddenIconChooseItem: Optional[int] = Field(
        default=None,
        description="Ẩn icon chọn món (0 = Hiện, 1 = Ẩn)"
    )
    numberOfPeopleEat: Optional[int] = Field(
        default=None,
        description="Số người ăn khuyến nghị"
    )
    noteQuantitative: Optional[Any] = Field(
        default=None,
        description="Định lượng món ăn (noteQuantitative)"
    )
    note: Optional[str] = Field(
        default=None,
        description="Ghi chú hiển thị của món"
    )
    ensureGroupKalo: bool = Field(
        default=True,
        description="Tự động bổ sung định nghĩa vào GROUP_KALO nếu nhà hàng chưa có mã nhóm"
    )


class DishBatchDeviceResult(BaseModel):
    ip: str
    connected: bool
    has_co_menu_item: bool = False
    success: bool
    matched_dishes: int = 0
    updated_dishes: int = 0
    already_synced_dishes: int = 0
    error: Optional[str] = None


class DishBatchRestaurantResult(BaseModel):
    restaurant_name: str
    ip: str
    sap_code: Optional[str] = None
    rk7_code: Optional[str] = None
    brand: Optional[str] = None
    success: bool
    matched_dishes: int = 0
    updated_dishes: int = 0
    already_synced_dishes: int = 0
    not_found_codes: List[str] = []
    message: str = ""
    error: Optional[str] = None
    device_results: List[DishBatchDeviceResult] = []


class DishBatchExecuteNowRequest(BaseModel):
    job_title: Optional[str] = Field(
        default=None,
        description="Tiêu đề phiên xử lý (tự sinh nếu bỏ trống)"
    )
    mode: str = Field(
        default="update_existing",
        description="'update_existing' (áp dụng field_updates chung) | 'per_row_override' (ưu tiên giá trị riêng từng dòng)"
    )
    target_restaurants: List[DishBatchTargetRestaurantItem]
    dish_targets: List[DishBatchTargetItem]
    field_updates: DishBatchFieldUpdates


class DishBatchExecuteResponse(BaseModel):
    success: bool
    message: str
    job_id: Optional[int] = None
    total_restaurants: int
    success_count: int
    failed_count: int
    total_matched_dishes: int = 0
    total_updated_dishes: int = 0
    details: List[DishBatchRestaurantResult]


class ScheduledDishJobCreateRequest(BaseModel):
    job_title: str
    run_date: str
    run_time: str
    mode: str = Field(default="update_existing")
    target_restaurants: List[DishBatchTargetRestaurantItem]
    dish_targets: List[DishBatchTargetItem]
    field_updates: DishBatchFieldUpdates


class ScheduledDishJobItem(BaseModel):
    id: int
    job_title: str
    run_date: str
    run_time: str
    mode: str
    target_restaurants: List[Dict[str, Any]]
    dish_targets: List[Dict[str, Any]]
    field_updates: Dict[str, Any]
    status: str
    total_restaurants: int = 0
    success_count: int = 0
    failed_count: int = 0
    result_summary: Optional[List[Dict[str, Any]]] = None
    created_by: Optional[str] = None
    created_at: Optional[datetime] = None
    executed_at: Optional[datetime] = None
