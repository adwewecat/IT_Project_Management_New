import io
import openpyxl
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.database import Base
from app.models.memo import MemoTemplateBrand, MemoTemplateConfig
from app.services.memo_service import (
    sync_bm_from_excel,
    sync_bm_from_text,
    _normalize_brand_key,
    _split_brand_labels,
)


def _make_memory_db():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine, tables=[MemoTemplateConfig.__table__, MemoTemplateBrand.__table__])
    Session = sessionmaker(bind=engine)
    db = Session()
    db.add(MemoTemplateConfig(config_key="base_cc_emails", config_val="hcm.it.appsupport@ggg.com.vn; tuan.pham@ggg.com.vn"))
    db.add_all([
        MemoTemplateBrand(brand_name="Sumo Yakiniku", cc_emails="old@ggg.com.vn; hcm.it.appsupport@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Chibo", cc_emails="linh.mai@ggg.com.vn; hcm.it.appsupport@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Chixmax", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Wow!Yakiniku", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="K-Pub", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Gogi House", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Yu Tang", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Phở Inn", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Phở Inn China", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Hàng Cuốn", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="Lách Ta Lách Tách", cc_emails="old@ggg.com.vn", active=True),
        MemoTemplateBrand(brand_name="NgonYa", cc_emails="old@ggg.com.vn", active=True),
    ])
    db.commit()
    return db


def test_split_and_normalize_helpers():
    assert _split_brand_labels("Sumogoya, Chibo") == ["Sumogoya", "Chibo"]
    assert _split_brand_labels("Dao Niu Guo, Hutong,") == ["Dao Niu Guo", "Hutong"]
    assert _normalize_brand_key("Wow!Yakiniku") == "wowyakiniku"
    assert _normalize_brand_key("Phở Inn China") == "phoinnchina"


def test_sync_bm_from_excel_to33_format():
    db = _make_memory_db()
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Danh sách Tổ 33 Updated 2026"
    ws.append([
        "Mã NV", "Phân loại", "Họ tên NV", "Khu vực", "Khối", "Phòng",
        "Bộ phận", "Chức danh", "Email Công ty", "Thông tin Nhãn của tổ 33",
    ])
    ws.append([
        "152263", "BM - Tổ 33", "Hoàng Thị Minh Trang", "VP", "MKT", "MKT",
        "QLTH", "QLTH", "trang.hoangminh@ggg.com.vn", "Sumogoya, Chibo",
    ])
    ws.append([
        "999999", "NV - Tổ 33", "Nhân viên không phải BM", "VP", "MKT", "MKT",
        "QLTH", "Chuyên viên", "notbm@ggg.com.vn", "Chibo",
    ])
    ws.append([
        "178646", "BM - Tổ 33", "Nguyễn Ngọc Trâm", "VP", "MKT", "MKT",
        "QLTH", "QLTH CC", "tram.nn@ggg.com.vn", "Dao Niu Guo, Hutong,",
    ])
    ws.append([
        "K2083", "BM - Tổ 33", "Nguyễn Ngọc Lan Hương", "VP", "MKT", "MKT",
        "QLTH", "QLTH", "huong.nguyenngoc@ggg.com.vn", "K-pub, Gogi House",
    ])
    buf = io.BytesIO()
    wb.save(buf)

    res = sync_bm_from_excel(db, buf.getvalue())
    assert res["status"] == "success"

    sumo = db.query(MemoTemplateBrand).filter_by(brand_name="Sumo Yakiniku").one()
    chibo = db.query(MemoTemplateBrand).filter_by(brand_name="Chibo").one()
    kpub = db.query(MemoTemplateBrand).filter_by(brand_name="K-Pub").one()
    gogi = db.query(MemoTemplateBrand).filter_by(brand_name="Gogi House").one()
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Sumogoya").first() is None
    assert sumo.cc_emails.startswith("trang.hoangminh@ggg.com.vn;")
    assert chibo.cc_emails.startswith("trang.hoangminh@ggg.com.vn;")
    assert "notbm@ggg.com.vn" not in chibo.cc_emails
    assert kpub.cc_emails.startswith("huong.nguyenngoc@ggg.com.vn;")
    assert gogi.cc_emails.startswith("huong.nguyenngoc@ggg.com.vn;")


def test_sync_bm_from_text_sharepoint_tab_and_aliases():
    db = _make_memory_db()
    pasted = "\n".join([
        "Mã NV\tPhân loại\tHọ tên NV\tKhu vực\tKhối\tPhòng\tBộ phận\tChức danh\tEmail Công ty\tThông tin Nhãn của tổ 33",
        "152263\tBM - Tổ 33\tHoàng Thị Minh Trang\tVP\tMKT\tMKT\tQLTH\tQLTH\ttrang.hoangminh@ggg.com.vn\tSumogoya, Chibo",
        "186610\tBM - Tổ 33\tMai Thị Phương Linh\tVP\tMKT\tMKT\tQLTH\tQLTH\tlinh.mai@ggg.com.vn\tKichi Kichi, Pizza 360, Chix max",
        "199282\tBM - Tổ 33\tNguyễn Hồng Thu\tVP\tMKT\tMKT\tQLTH\tQLTH\tThu.nh@ggg.com.vn\tUnion Pizza, Woomaster, Wow yakiniku",
        "1039413\tBM - Tổ 33\tNguyễn Mai Thanh Hằng\tVP\tMKT\tMKT\tQLTH\tQLTH\tHang.nmt@ggg.com.vn\tPhoinn china, Iwanapho.com",
        "1061894\tBM - Tổ 33\tLê Ngọc Tuấn\tVP\tMKT\tMKT\tQLTH\tQLTH\ttuan.ln1@ggg.com.vn\tVuvuzela, Yutang",
        "1074233\tBM - Tổ 33\tPhạm Thị Minh Huyền\tVP\tMKT\tMKT\tQLTH\tQLTH\thuyen.ptm@ggg.com.vn\tHàng Cuốn Phố 37th, Lách Tách",
        "1080164\tBM - Tổ 33\tNguyễn Thị Vân Hồng\tVP\tMKT\tMKT\tQLTH\tQLTH\thong.ntv@ggg.com.vn\tNgonya Ramen",
        "888888\tNV - Tổ 33\tBỏ qua\tVP\tMKT\tMKT\tQLTH\tCV\tskip@ggg.com.vn\tSumogoya",
    ])
    res = sync_bm_from_text(db, pasted)
    assert res["status"] == "success"
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Sumo Yakiniku").one().cc_emails.startswith("trang.hoangminh@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Chibo").one().cc_emails.startswith("trang.hoangminh@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Chixmax").one().cc_emails.startswith("linh.mai@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Wow!Yakiniku").one().cc_emails.startswith("Thu.nh@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Phở Inn China").one().cc_emails.startswith("Hang.nmt@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Phở Inn").one().cc_emails.startswith("Hang.nmt@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Yu Tang").one().cc_emails.startswith("tuan.ln1@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Hàng Cuốn").one().cc_emails.startswith("huyen.ptm@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Lách Ta Lách Tách").one().cc_emails.startswith("huyen.ptm@ggg.com.vn;")
    assert db.query(MemoTemplateBrand).filter_by(brand_name="NgonYa").one().cc_emails.startswith("hong.ntv@ggg.com.vn;")
    assert "skip@ggg.com.vn" not in db.query(MemoTemplateBrand).filter_by(brand_name="Sumo Yakiniku").one().cc_emails


def test_sync_bm_from_text_legacy_two_columns():
    db = _make_memory_db()
    res = sync_bm_from_text(db, "Chibo\ttrang.hoangminh@ggg.com.vn")
    assert res["status"] == "success"
    assert db.query(MemoTemplateBrand).filter_by(brand_name="Chibo").one().cc_emails.startswith("trang.hoangminh@ggg.com.vn;")
