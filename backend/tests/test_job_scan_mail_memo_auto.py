import asyncio
from unittest.mock import patch

from app.services.job_scheduler_service import JobSchedulerService
from app.services.mail_memo_service import MailMemoService


def _make_scheduler():
    svc = JobSchedulerService.__new__(JobSchedulerService)
    svc._jobs = {
        "job_scan_mail_memo_auto": {
            "job_id": "job_scan_mail_memo_auto",
            "job_name": "Quét Mail Memo AUTO (Outlook/Salesforce)",
            "has_email_notification": False,
            "email_recipients": "",
            "status": "idle",
            "total_runs": 0,
            "success_runs": 0,
            "failed_runs": 0,
        }
    }
    svc._logs = []
    svc._save_config = lambda: None
    svc._save_logs = lambda: None
    svc._send_job_execution_email = lambda job, entry: None
    return svc


def test_job_scan_mail_memo_uses_agent_when_online_with_new_items():
    svc = _make_scheduler()
    fake_res = {
        "success": True,
        "total_found": 5,
        "total_imported": 2,
        "total_skipped": 3,
        "new_items": [
            {"memo_code": "402600MW001", "ten_memo": "Menu A", "it_setup": "duy.ngo"},
            {"memo_code": "402600MW002", "ten_memo": "Menu B", "it_setup": "hung.phamtran"},
        ],
    }
    with patch("app.services.mail_memo_service.mail_memo_service.is_agent_online", return_value=True), \
         patch("app.services.mail_memo_service.mail_memo_service.request_agent_scan", return_value=fake_res) as mock_agent, \
         patch("app.services.mail_memo_service.mail_memo_service.scan_and_import_memos") as mock_desktop:
        log = asyncio.run(svc.trigger_job_dry_run("job_scan_mail_memo_auto", triggered_by="Hệ thống (Auto)"))

    mock_agent.assert_called_once_with(45, 60)
    mock_desktop.assert_not_called()
    assert log.status == "success"
    assert "2 Memo mới" in log.message
    assert "402600MW001" in log.details
    assert "402600MW002" in log.details
    assert "Có 2 Memo mới" in svc._logs[0]["custom_subject"]


def test_job_scan_mail_memo_online_zero_new_shows_found_and_skipped():
    svc = _make_scheduler()
    fake_res = {
        "success": True,
        "total_found": 4,
        "total_imported": 0,
        "total_skipped": 4,
        "new_items": [],
    }
    with patch("app.services.mail_memo_service.mail_memo_service.is_agent_online", return_value=True), \
         patch("app.services.mail_memo_service.mail_memo_service.request_agent_scan", return_value=fake_res):
        log = asyncio.run(svc.trigger_job_dry_run("job_scan_mail_memo_auto", triggered_by="Hệ thống (Auto)"))

    assert log.status == "success"
    assert "0 có cái mới" not in svc._logs[0]["custom_subject"]
    assert "Không có Memo mới" in svc._logs[0]["custom_subject"]
    assert "Tìm thấy 4 email, bỏ qua 4 mã đã có" in svc._logs[0]["custom_plain"]


def test_job_scan_mail_memo_fails_when_desktop_unavailable():
    svc = _make_scheduler()
    fake_err = {
        "success": False,
        "message": "Không thể kết nối Outlook Desktop: No module named 'win32com'.",
        "total_found": 0,
        "total_imported": 0,
        "new_items": [],
    }
    with patch("app.services.mail_memo_service.mail_memo_service.is_agent_online", return_value=False), \
         patch("app.services.mail_memo_service.mail_memo_service.scan_and_import_memos", return_value=fake_err):
        log = asyncio.run(svc.trigger_job_dry_run("job_scan_mail_memo_auto", triggered_by="Hệ thống (Auto)"))

    assert log.status == "failed"
    assert svc._jobs["job_scan_mail_memo_auto"]["last_status"] == "failed"
    assert svc._jobs["job_scan_mail_memo_auto"]["failed_runs"] == 1
    assert "Không thể kết nối Outlook Desktop" in log.message


def test_job_scan_mail_memo_reports_timeout_when_agent_still_running():
    svc = _make_scheduler()
    fake_timeout = {
        "success": True,
        "timed_out": True,
        "message": "Đã gửi lệnh quét tới Agent trên máy bạn.",
        "total_found": 0,
        "total_imported": 0,
        "total_skipped": 0,
        "new_items": [],
    }
    with patch("app.services.mail_memo_service.mail_memo_service.is_agent_online", return_value=True), \
         patch("app.services.mail_memo_service.mail_memo_service.request_agent_scan", return_value=fake_timeout):
        log = asyncio.run(svc.trigger_job_dry_run("job_scan_mail_memo_auto", triggered_by="Hệ thống (Auto)"))

    assert log.status == "success"
    assert "Đang xử lý ngầm qua Agent" in svc._logs[0]["custom_subject"]
    assert "đang xử lý ngầm" in svc._logs[0]["custom_plain"]


def test_process_empty_items_sets_scan_done_event():
    ms = MailMemoService.__new__(MailMemoService)
    ms._config = {}
    ms._save_config = lambda: None
    ms.record_agent_heartbeat = lambda info: None
    import threading
    ms._scan_done_event = threading.Event()
    ms._last_scan_result = None

    res = ms.process_and_import_parsed_items([])
    assert res["success"] is True
    assert ms._scan_done_event.is_set() is True
    assert ms._last_scan_result == res
