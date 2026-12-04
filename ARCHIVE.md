# Progress Archive

> Older milestones rotated out of `PROGRESS.md` (entries older than the latest 10). Do NOT read on session startup unless specifically requested by a task.
> Full legacy granular troubleshooting notes remain preserved in `Script/README.md`, `Script/GEMINI.md`, and `AGENTS.md`.

<!-- Archived entries go below, newest archived at top -->

- **[2026-11-19] Sửa triệt để lỗi dán (Copy/Paste) nội dung từ Outlook/Word vào trình Soạn Email (`WebmailComposeModal.tsx`)**
  - **Root Cause:** `handleEditorPaste` kiểm tra `hasTsvData = textData.includes('\t') && (textData.includes('\n') || textData.includes('\r'))`. Khi copy email có danh sách bullet từ Outlook (`•\tPhụ thu 10%...`), `text/plain` chứa `\t` khiến hàm nhận nhầm toàn bộ email thành bảng TSV, rơi vào `tsvToHtmlTable(textData)` rồi dựng thành bảng 2 cột có viền và xóa sạch định dạng gốc (in đậm, highlight vàng, dòng trống, dấu bullet). Đồng thời trường hợp có bảng kèm văn bản cũng bị `sanitizeSpreadsheetHtml` cắt bỏ hết văn bản ngoài bảng.
  - **Done:** Tách helper [webmailPaste.ts](file:///d:/LAPTRINH/IT_Project_Management_New/frontend/src/utils/webmailPaste.ts) với `isGenuineTsv`, `isPureTableHtml`, `isImageOnlyHtml`, `sanitizeRichEmailHtml` và `resolveEditorPaste`; cập nhật `WebmailComposeModal.tsx` gọi `resolveEditorPaste`. Giữ nguyên 100% đoạn văn bản, dòng trống (`<o:p>`), highlight vàng, bullet `MsoListParagraph` (`•`), hỗn hợp văn bản + bảng, trong khi vẫn giữ nguyên cơ chế dán bảng Excel/Google Sheets, plain TSV nhiều dòng, ảnh chụp màn hình và đính kèm file từ Explorer.
  - **Verification:** `cmd /c "npm run build"` exit 0 (`dist/web.config` True), Playwright live UI paste test trên `/webmail` (`WebmailComposeModal`): kiểm thử cả 4 kịch bản (Outlook email có bullet `•\t` + highlight vàng → `tables: 0, hasBullet: true, hasHighlight: true, hasBr: true`; email hỗn hợp văn bản + bảng → giữ đủ lời chào + bảng + lời kết; Excel `Excel.Sheet` → bảng có viền; plain TSV → bảng sạch).

- **[2026-11-19] Bổ sung tính năng Chỉnh Sửa Lịch Hẹn Giờ Đẩy Param Chưa Chạy (`PENDING`)**
  - **Done:** Tách helper backend/frontend và bổ sung API `PUT /api/v1/mongodb/scheduled-param-jobs/{job_id}` cùng chế độ sửa cho dòng `PENDING` trong `MongoDbParamManagementTask.tsx`.
  - **Verification:** `4 passed` (`pytest tests/test_scheduled_param_job_edit.py`), `cmd /c "npm run build"` exit 0, Playwright MCP verified `0` console errors.

- **[2026-11-19] Khắc phục triệt để lỗi "nhà hàng ma" TCH, lệch checkbox & nhảy bộ đếm tại `Quản Lý Lịch Hẹn Giờ Đẩy Param` (`MongoDbParamManagementTask.tsx`)**
  - **Root Cause:** Hai cặp nhà hàng active trong `dbo.RESTAURANT` dùng chung địa chỉ `ip` (`1080`/`1163` dùng chung `10.60.10.x/24`, `1095`/`1162` dùng chung `10.60.40.x/24`). Lưới chọn nhà hàng dùng `key={ip}` nên khi lọc theo từ khóa (`TCH`, `gogi`, `ashima`), React fiber Map bị ghi đè khóa trùng khiến các DOM `<label>` (`The Coffee House 771 Phan Văn Trị`, `The Coffee House Cư Xá Bình Thới`) bị bỏ lại vĩnh viễn làm "node ma", nhân bản nhiều bản sao và tách rời trạng thái checkbox khỏi React state. Ngoài ra `handleCreateScheduledJob` thiếu điều kiện `&& newJobTargetScope !== 'CURRENT'` khi kiểm tra mảng chọn.
  - **Done:** Đổi React `key` sang `r.id != null ? String(r.id) : `${ip}_${idx}`` cho cả hai danh sách `matchedNewJobRestaurants` & `matchedBatchRestaurants`; tách helper dùng chung `getRestaurantMongoIp`, `toggleSelectAllMatchedIps`, `toggleSingleSelectedIp`, `areAllMatchedIpsSelected` (loại trùng bằng `Set`); hiển thị động nút `✓ Chọn Tất Cả (N)` / `✕ Bỏ Chọn (N)` và nút `Xóa đã chọn`; sửa guard `newJobTargetScope !== 'CURRENT'` trong `handleCreateScheduledJob`.
  - **Verification:** `cmd /c "npm run build"` exit 0 (`dist/web.config` True), Playwright live UI test trên `http://localhost:5173/app/mongo-analysis` (với DB thật chứa các cặp IP trùng): tìm `TCH` -> `51/51` checked (`0` ghost TCH), tìm `gogi` -> `106` kết quả (`0` ghost TCH), tìm `ashima` -> `6` kết quả (`0` ghost TCH), tìm `771 Phan` -> tick bật `51 -> 52` (`checked: true`) và tick tắt `52 -> 51` (`checked: false`).

- **[2026-11-19] Bổ sung nút "Áp Dụng Liền" 1-chạm cho ca Backup & các ca trực Hotline 3CX, làm rõ cơ chế nạp lại mã mới Relay Worker**
  - **Done:** Bổ sung nút `⚡ Áp dụng liền` trên từng ô lịch (`ScheduleTab.tsx`), tự lưu nháp và chạy `applyNow` tức thì, chuyển tab Nhật ký. Làm rõ tiến trình CMD Worker giữ cache RAM cũ trên máy trạm.
  - **Verification:** `cmd /c "npm run build"` exit code 0 (`dist/web.config` True), `pytest -k "hotline_3cx"` 44/44 PASS, backend `compileall` + `from app.main import app` PASSED 100%.

- **[2026-11-19] Sửa lỗi timeout chọn máy nhánh 3CX (`8778`) & thêm 2 cột Hẹn Giờ Backup Manual (Ca Sáng / Ca Tối) cho Hotline 3CX**
  - **Root Cause:** Probe DOM thực tế trên `https://ggg.ringbot.co:5001` cho thấy `textContent` của option là `"8778Duy Ngo Nhut HCM IT Dept"` (số máy nằm trong `<span data-qa="peer-number">`, không có khoảng trắng) nên regex `^\s*8778\b` không bao giờ khớp -> `Locator.wait_for: Timeout 10000ms exceeded`. Nút Save của 3CX cũng bị `disabled` khi danh sách không đổi.
  - **Done:** Cả `backend/app/services/hotline_3cx_auto_service.py` và `backend/app/assets/3cx_sync_relay/3cx_sync_relay.py` chọn option bằng `[data-qa='peer-number']` (khớp chính xác) + fallback `^\s*{ext}(?:\D|$)`, chỉ click Save khi `is_enabled()`. Bỏ 2 nút `Sao Chép Tuần Trước → Tuần Này` & `Áp Dụng Mẫu Cho Cả Tháng` khỏi `ScheduleTab.tsx` (xóa `ApplyMonthModal.tsx` không còn dùng), nới modal lên `1480px`, bọc bảng bằng `TopScrollTable`, thêm 2 cột `Ca Sáng Backup` / `Ca Tối Backup` (ô giờ hẹn 24h `HH:mm` + chọn người backup). Thêm 4 cột `morning_backup_time`, `morning_backup_lines_json`, `evening_backup_time`, `evening_backup_lines_json` vào `HOTLINE_3CX_SCHEDULES` (đã chạy DDL trên `.25` & local `ITDEPT`, `main.py` lifespan, `Script/Full_SCRIPT_SQL_TABLE.sql`). Thêm shift `MORNING_BACKUP` / `EVENING_BACKUP` vào `resolve_shift_plan` / `run_shift_sync`, `get_due_manual_backup_shifts`, `has_backup_sync_for_slot` (chống chạy trùng theo mốc giờ) và vòng quét mỗi 20s trong `job_schedule_worker` (chạy cả khi tác vụ chung đang Tạm Dừng; hỗ trợ Direct lẫn Relay). Màn hình `Áp Dụng Ca Ngay` và tab Lịch Sử có thêm ca Backup.
  - **Verification:** `58 passed` (`pytest` test_hotline_3cx_backup_and_selector / relay / auto / models / jobs / gprocess_close_mission), `npm run build` exit 0 (`dist/web.config` True), Python 3.10 AST + `compileall` + `from app.main import app` PASSED. Probe Playwright chỉ-đọc trên 3CX thật xác nhận chọn được `8778` và Skill Group `2` (không lưu). Playwright UI harness render `ScheduleTab`: không còn 2 nút Sao Chép/Áp Dụng Mẫu, có 7 cột (2 cột Backup), badge `Đã hẹn` hiển thị đúng 2 mốc hợp lệ và cảnh báo `Sai định dạng` với giờ `9:99`. Chưa chạy thật ca Backup tới giờ hẹn trên 3CX (chỉ kiểm thử bằng unit test).

- **[2026-11-17] Khắc phục triệt để lỗi nút Copy không hoạt động trên HTTP nội bộ (`Xử Lý SSO` & `ConfigTab`)**
  - **Root Cause:** Trên môi trường truy cập qua HTTP IP nội bộ (`http://172.16.8.25:...`), `window.isSecureContext` là `false` và `navigator.clipboard` là `undefined`. Các nút `Copy Toàn Bộ Pass` và copy từng mật khẩu trong `SsoBatchPasteModal.tsx` (cùng `SsoBulkImportModal.tsx`, `SsoManagementPage.tsx`, `ConfigTab.tsx`) gọi trực tiếp `navigator.clipboard.writeText(...)` nên văng `TypeError` và không có tác dụng.
  - **Done:** Chuyển toàn bộ các nút copy trong `SsoBatchPasteModal.tsx`, `SsoBulkImportModal.tsx`, `SsoManagementPage.tsx` và `ConfigTab.tsx` sang dùng helper `copyToClipboard` (`frontend/src/utils/clipboard.ts`); đồng thời nâng cấp fallback `execCommand('copy')` trong `clipboard.ts` (`focus({ preventScroll: true })`, `setSelectionRange`, `opacity: '0'`, khôi phục focus an toàn trong modal) và hiển thị nhãn `"Đã chép"` khi sao chép từng mật khẩu.
  - **Verification:** `cmd /c "npm run build"` exit code 0 (`dist/web.config` True), kiểm thử Playwright trực tiếp trên origin HTTP LAN IP (`http://172.16.20.47:5173`, `isSecureContext: false`, `hasNavigatorClipboard: false`): bấm copy và `Control+v` dán thành công đúng chuỗi `$IgzulQId0` (`clipResult: true`, `0` console errors).

- **[2026-11-16] Triển khai kiến trúc 3CX Sync Relay Worker (Phương Án 2) vượt chặn Firewall cổng 5001 trên Server Production `.25`**
  - **Root Cause:** Kiểm tra thực tế từ `172.16.8.25` xác nhận tường lửa mạng Datacenter chặn kết nối đi ra tới `103.146.20.65:5001` (`TcpTestSucceeded: False` ngay cả sau khi mở Windows Firewall Outbound port 5001), trong khi máy văn phòng/ngoài LAN mở `https://ggg.ringbot.co:5001/#/login` thành công chỉ sau `1.35s`.
  - **Done:** Mở rộng `HOTLINE_3CX_CONFIG` (`execution_mode`, `relay_token`, `relay_worker_name`, `relay_last_ip`, `relay_last_seen_at`) và thêm bảng `HOTLINE_3CX_RELAY_TASKS` (SQL Server `.25` & local `ITDEPT`, `main.py` lifespan, `Script/Full_SCRIPT_SQL_TABLE.sql`). Khi bật chế độ `RELAY`, `run_shift_sync` và `job_auto_sync_3cx_hotline_duty` xếp hàng tác vụ `PENDING` thay vì nghẽn tại `.25`, kèm tự quét quá hạn 15 phút (`TIMEOUT` / `FAILED` + cảnh báo SMTP). Bổ sung 5 endpoint `/api/v1/hotline-3cx-auto/relay/*` xác thực `X-Relay-Token`, đóng gói trọn bộ `backend/app/assets/3cx_sync_relay/` (`3cx_sync_relay.py` pure stdlib + Playwright, `Chay_3CX_Sync_Relay.bat`, `Chay_Ngam_3CX_Relay.vbs`, `Cai_Dat_Khoi_Dong_Cung_Windows.bat`, `Dung_3CX_Relay.bat`, chuẩn Pure ASCII & CRLF) để chỉ cần copy `backend/app` + `frontend/dist` lên Server. Cập nhật UI Tab 3 `ConfigTab.tsx` (chọn `DIRECT`/`RELAY`, trạng thái Worker Online/Offline, xem/copy/tạo mới token, tải `.zip`), `LogsTab.tsx` (badge `Chờ Relay` / `Relay đang chạy...`) và `Hotline3cxDutyModal.tsx` (auto-poll 3s).
  - **Verification:** `53 passed` (`pytest tests/test_hotline_3cx_relay.py tests/test_hotline_3cx_auto.py tests/test_hotline_3cx_models.py tests/test_jobs.py tests/test_gprocess_close_mission.py`), `cmd /c "npm run build"` exit 0 (`dist/web.config` True), `compileall -q app` ✓, `from app.main import app` `>>> PASSED 100%` ✓, Python 3.10 AST check `0` lỗi ✓, và E2E Playwright Live Test tải `3CX_Sync_Relay_Worker.zip` chạy `--once` `DRY_RUN` thật lên `https://ggg.ringbot.co:5001` rồi đồng bộ ảnh chụp & trạng thái `Relay Đang Online` (`PC_CTY`) về Web UI (`0` console errors).

- **[2026-11-16] Khắc phục triệt để lỗi G-Process báo "Thành công" giả dù GPMS chưa thực thi (`ticket_batch_service.py`)**
  - **Root Cause:** Trên GPMS, (1) `label:has-text("Không đạt")` chỉ là header tĩnh nên radio `Không đạt` & textarea `styles_checkListComment__kiJXw` chưa bao giờ mở/nhập, (2) `label:has-text("Kết thúc quy trình")` dính thẻ `<label for="">` lồng nhau khiến radio vẫn kẹt ở `Quay lại`, (3) Khi bấm `Xác nhận` lần 1, hàm GPMS `Pn()` mở modal `Khai báo Timesheet` rồi thoát sớm trước `handleUpdateTask`; bot lưu Timesheet xong thấy toast `"thành công"` của Timesheet nên ngộ nhận nhiệm vụ đã xong, trong khi nhiệm vụ vẫn `Đang thực hiện`.
  - **Done:** Click đúng radio thứ 2 trong `[class*="checkListItem"]` mở `textarea.styles_checkListComment__kiJXw` và blur lưu comment (`PUT /objects/{id}/customizes`), click `span.ant-radio` / `input.ant-radio-input` của `Không phê duyệt` & `Kết thúc quy trình`, tự bấm `Xác nhận` lần 2 sau khi modal Timesheet đóng, và chỉ xác nhận thành công qua URL rời chi tiết / API `process-gpms` `/tasks` / `ProcessStatus_stepContainer` chuyển `Không duyệt|Hoàn thành` + `Xác nhận` disabled.
  - **Verification:** `48 passed` (`pytest tests/test_gprocess_close_mission.py tests/test_hotline_3cx_models.py tests/test_hotline_3cx_auto.py tests/test_jobs.py`), `compileall -q app` ✓, `from app.main import app` `>>> PASSED 100%` ✓, live Playwright selector check trên `#688278` (chặn POST/PUT xác nhận 100% radio/textarea khớp).

- **[2026-11-16] Bổ sung quản lý Ngày Lễ Riêng (nghỉ lễ phát sinh không theo lịch nhà nước) cho Hotline 3CX**
  - **Done:** Thêm bảng `HOTLINE_3CX_HOLIDAYS` (`Hotline3cxHoliday` model, `main.py` lifespan, `Script/Full_SCRIPT_SQL_TABLE.sql`, tạo sẵn trên Production `.25` & local `ITDEPT`), 3 API `/api/v1/hotline-3cx-auto/holidays` (`GET`/`POST`/`DELETE`), cập nhật `compute_effective_mode`/`resolve_shift_plan`/`run_shift_sync` và bảo vệ ngày lễ trong `clone_previous_week_schedules` & `apply_week_template_to_month`. Frontend bổ sung `HolidayManagerModal.tsx` (chọn 1 ngày hoặc dải ngày `dd-mm-yyyy`, tên lễ, gán nhanh Chính/Phụ 06:00, nút `Xem` nhảy tới tuần, `Xóa`), nút `Ngày Lễ Riêng (N)` trên thanh công cụ và badge `🎉 Ngày Lễ` + nút bật/bỏ nhanh từng dòng trong `ScheduleTab.tsx` (không làm mất unsaved edits).
  - **Verification:** `44 passed` (`pytest tests/test_hotline_3cx_models.py tests/test_hotline_3cx_auto.py tests/test_jobs.py`), `cmd /c "npm run build"` exit 0 (`dist/web.config` True), `compileall -q app` ✓, `from app.main import app` `>>> PASSED 100%` ✓, Python 3.10 AST `0` lỗi ✓, và Playwright MCP live UI test (bật/tạo/xóa ngày lễ `18-11-2026`, kiểm tra LIFO `Esc`, `0` console errors).

- **[2026-11-16] Khắc phục chẩn đoán lỗi kết nối Portal 3CX (`ERR_CONNECTION_TIMED_OUT` / loại bỏ báo nhầm 600s)**
  - **Root Cause:** Trên Server `.25` ghi nhận `HOTLINE_3CX_SYNC_LOGS` thất bại ở giây thứ 25 với `Page.goto: net::ERR_CONNECTION_TIMED_OUT at https://ggg.ringbot.co:5001/#/login` (trong khi máy ngoài LAN truy cập `103.146.20.65:5001` mất 1.35s → `200 OK`), đồng thời `hotline_3cx_auto_service.py` dùng lại `format_friendly_error` của GPMS nên in nhầm thông báo `"kết nối 600s"`.
  - **Done:** Bổ sung `probe_portal_tcp()`, `format_3cx_sync_error()` báo rõ `host:port -> IP` và nguyên nhân Firewall/NAT Loopback/Proxy cổng `5001` (không bao giờ báo nhầm 600s); chuyển `page.goto(..., wait_until="domcontentloaded")` + `_safe_wait_network_idle_3cx` tránh kẹt WebSocket 3CX; tự thử lại bằng `--no-proxy-server` khi TCP trực tiếp thông nhưng Chromium bị proxy nghẽn.
  - **Verification:** `39 passed` (`pytest tests/test_hotline_3cx_models.py tests/test_hotline_3cx_auto.py tests/test_jobs.py`), `compileall -q app` ✓, `from app.main import app` `>>> PASSED 100%` ✓, Python 3.10 AST `0` lỗi ✓.

- **[2026-11-16] Xây dựng tác vụ ngầm Tự Động Chỉnh Trực Hotline 3CX (IT HCM App Day & Night)**
  - **Done:** Tạo 4 bảng `HOTLINE_3CX_*` (SQL Server `.25`, local `ITDEPT`, `main.py` lifespan, `Script/Full_SCRIPT_SQL_TABLE.sql`) và nạp sẵn 7 nhân sự mặc định; xây dựng engine `resolve_shift_plan` (ca sáng song song 06:00 T2-T6, ca tối chính/phụ 16:29 Skill 1/2, tự động đảo ca T7-CN/Lễ lúc 16:29, zero-wipe safety, retry 2 lần x 60s, chụp ảnh PNG, SMTP alert), 13 API `/api/v1/hotline-3cx-auto/*`, tích hợp scheduler `job_auto_sync_3cx_hotline_duty` (`06:00` & `16:29`), và modal UI 4 tab `Hotline3cxDutyModal` (`dd-mm-yyyy`, LIFO Esc/X).
  - **Verification:** `35 passed` (`pytest tests/test_hotline_3cx_models.py tests/test_hotline_3cx_auto.py tests/test_jobs.py`, bao gồm test hồi quy T-SQL `== True/False` & selector tabpanel), Playwright live E2E với 3CX (`DRY_RUN` vào đúng `Edit Queue 0006 -> Users`, Lightbox load ảnh, LIFO `Esc`, 0 console errors), `npm run build` exit 0 (`web.config` OK), và Python 3.10 AST check (`0` lỗi).

- **[2026-11-14] Xây dựng màn hình Báo Cáo GPMS tương tác đa chiều tại mục Báo Cáo & Nhật Ký**
  - **Done:** Phát triển trọn bộ Backend + Frontend phân hệ **Báo Cáo GPMS** (`/reports/gpms`) đọc file Excel GPMS (`ChiTietCongViec_*.xlsx`, lưu nén gzip+b64 vào SQL Server `GPMS_REPORT_BATCHES` + tự động nạp từ `REPORT/`), cấu hình User Miền Nam (`GPMS_REGION_CONFIG` — còn lại tự động vào Miền Bắc), bộ lọc nhanh `Vùng miền` (`Tất cả vùng` / `Miền Nam` / `Miền Bắc`) ngay trên thanh công cụ đầu trang, modal cấu hình User Miền Nam giữ nguyên vị trí cuộn & thứ tự danh sách khi tích chọn cho tới khi bấm `Lưu Cấu Hình` (không giật/nhảy đầu trang), và 6 chiều phân tích tương tác động + lọc chéo: (1) Top 5 Người gửi (mở rộng, bật/tắt Anonymous), (2) Top 5 Người nhận với biểu đồ 1 cột 3 màu (`Trễ hạn YCHT`, `Chưa trễ hạn YCHT`, `Hủy`) + mở rộng xem tất cả, (3) Donut & thanh 5 tiêu chí SLA (`HT đúng hạn`, `HT trễ hạn`, `Chưa HT chưa trễ`, `Chưa HT trễ hạn`, `Đã hủy`), (4) So sánh Miền Nam vs Miền Bắc kèm danh sách user từng miền & modal cấu hình có tìm kiếm, (5) Phân loại theo cột `Phân loại`, (6) Danh mục công việc (`DMCV cấp 1 -> cấp 2`). Áp dụng phân quyền Rule 10 (`gpms_report` / `view_gpms_report` / `update_gpms_report`), tự động tạo bảng trong `main.py` lifespan và bổ sung DDL vào `Script/Full_SCRIPT_SQL_TABLE.sql`.
  - **Verification:** `python -m unittest tests/test_gpms_report.py` (5/5 PASS trên 18.414 ticket thực tế + RBAC + Python 3.10 AST), `python -m compileall app`, smoke test `from app.main import app` PASSED 100%, `cmd /c "npm run build"` exit code 0 (zero TS6133), và kiểm thử Playwright live UI Desktop (Light/Dark, modal tick không nhảy `scrollTop === 220`, lọc riêng `Miền Nam` 4.270/18.414 ticket & `0` console errors) + Mobile 390px.

- **[2026-11-13] Sửa lỗi bể giao diện Modal Ghi Nhận Nghỉ Phép / Xin Về Sớm**
  - **Root Cause:** Modal đặt `maxWidth="600px"` quá chật cho 2 trường `DateTimeInput` (chứa cả input ngày `dd-mm-yyyy`, icon Clock, select Giờ và Phút) trên lưới cố định `1fr 1fr` (~270px/cột), kết hợp với select box không fix width tối ưu khiến ô phút bị đẩy tràn mép phải modal.
  - **Done:** Nâng `maxWidth` của Modal Nghỉ phép từ `600px` lên `680px` (đồng bộ với Modal Loại nghỉ phép `680px`); cấu hình responsive `repeat(auto-fit, minmax(270px, 1fr))` tự động xếp chồng trên mobile; tinh gọn kích thước `DateTimeInput` (`width: 46px, minWidth: 44px, gap: 3px`, icon Clock 13px) giúp 2 cột hiển thị thoáng đãng, sang trọng, không còn bị cắt xén.
  - **Verification:** `cmd /c "npm run build"` (exit code 0, 4.44s), smoke test backend passed 100%.

- **[2026-11-13] Khắc phục triệt để lỗi file .bat chớp tắt khi cài Client Agent (Agent Multitask)** (`24de7d2`)
  - **Root Cause:** Tất cả file `.bat` trong `tools/restaurant_support_agent/` đều dùng Unix LF (`\n`) thay vì Windows CRLF (`\r\n`), khiến `cmd.exe` seek sai byte-offset và quăng lỗi `The system cannot find the batch label specified`. Kết hợp với cấu trúc `for/do (goto :Label)` bên trong ngoặc đơn đa dòng → chớp tắt ngay lập tức.
  - **Done:** Viết lại `Install_Edge_Framework.bat` cấu trúc phẳng hoàn toàn (zero ngoặc đơn đa dòng), UAC safe qua `%BAT_TARGET%`, flat loop `goto :KiemTraServiceLoop`. Convert `Go_Cai_Dat_Dich_Vu.bat`, `Kiem_Tra_Trang_Thai.bat`, `fix_CO_SO_Fail_to_connect.bat` sang CRLF 100%. Cập nhật API `download-package` tự động chuẩn hóa CRLF cho mọi file text khi đóng gói ZIP. Đóng gói lại 2 ZIP tĩnh. 5/5 unit tests PASS.
  - **Verification:** `python -m compileall app` ✓, `npm run build` exit 0 ✓, 5 unit tests PASS ✓.

- **[2026-11-13] Integrated `Skill_Workflow_A.I`, 3 MCP Servers & Standardized Project Files**
  - **Done:** Installed/updated 42 curated workflow skills in `.agents/skills/` (`obra/superpowers` auto backbone + `mattpocock/skills` manual triggers `quy trinh moi`, `nghi ngoi`, `cau hinh`), verified `playwright`, `private-journal`, and `context7` in `~/.gemini/config/mcp_config.json`, streamlined `GEMINI.md` strictly under 300 lines, and initialized `PROGRESS.md` + `ARCHIVE.md`.

- **[2026-11-13] Chuẩn hóa toàn diện định dạng ngày/tháng/giờ Việt Nam (`dd-mm` / `dd-mm-yyyy` / `mm-yyyy` / 24h)** (`de59b31`)
  - **Done:** Tạo `frontend/src/utils/dateFormat.ts`, `DateTimeInput.tsx`, `MonthInput.tsx`, nâng cấp `DateInput.tsx` (`dd-mm-yyyy`), sửa pill Timesheet `formatDateDDMM(day)` (`01-11: 4h`) và thay toàn bộ `<input type="date" | "datetime-local" | "month">` trên các trang/modal.
  - **Verification:** `npm run build` (`exit code 0`), unit tests `dateFormat.ts`, và Edge Playwright headless (`locale="en-US"`).

- **[2026-11-13] Sửa triệt để lỗi đóng ticket 3CX treo 110s & thất bại do popup Timesheet 422 / Toast / `#basic_typeTicket`** (`1484df0`)
  - **Done:** Cập nhật `backend/app/services/ticket_batch_service.py` xử lý xoay vòng ngày trống khi `POST /api/worklog` trả 422, bắt toast `react-hot-toast` (`[role="status"]`) + API `PUT /api/tasks/{id}`, chuẩn hóa radio `#basic_typeTicket input[type='radio'][value='2']`.

- **[2026-11-13] Sửa lỗi quét 0 ticket 3CX & sai Timesheet 24h/ngày trên GPMS** (`d02ba27`)
  - **Done:** Bổ sung phục hồi SSO (`_recover_sso_if_redirected`), phân trang `tasks/paging`, parse Ant Design RangePicker & tiêu đề bảng `/timesheet-management` trên `ticket_batch_service.py`, nâng cấp badge `timesheet_summary` trên `JobManagementPage.tsx`.

- **[2026-11-12] Hỗ trợ tùy chọn dán mã RK7 hoặc SAP thêm món hàng loạt SO-CO** (`0c9cb56`)
  - **Done:** Bổ sung chế độ chọn dán mã RK7 hoặc SAP thêm món hàng loạt và tra cứu tên/đơn giá tự động từ MID/Server.

- **[2026-11-11] Giới hạn hiển thị tối đa 20 phiên lịch hẹn giờ đẩy Param & đồng bộ Báo Cáo Logs Tập Trung** (`d17345c`)
  - **Done:** Giới hạn danh sách hiển thị 20 lịch hẹn gần nhất trên modal Quản Lý Lịch Hẹn Giờ và lưu đầy đủ lịch sử sang Báo Cáo Logs Tập Trung.

- **[2026-11-11] Phát triển tính năng dán mã RK7 thêm món hàng loạt vào nhóm món SO-CO** (`62ef03e`)
  - **Done:** Cho phép paste danh sách mã RK7 để link tự động tên món/đơn giá từ MID và Master RK7.

- **[2026-11-11] Rà soát & chuẩn hóa rule so khớp tài khoản SSO/IAM (Strict Identity Matching)** (`079afb0`, `a0fd2a5`)
  - **Done:** Khắc phục lỗi khớp nhầm user đầu danh sách khi khóa/đổi mật khẩu hàng loạt SSO/IAM (`uyen.hoang` vs `duyen.hoang`), bổ sung bộ lọc nhanh và hiển thị kiểu khớp.

- **[2026-11-10] Nâng cấp Quản Lý Lịch Hẹn Giờ Đẩy Param (Auto-Polling, Chi Tiết Param, Tái Sử Dụng)** (`135233f`)
  - **Done:** Thêm tự động cập nhật trạng thái thời gian thực, xem chi tiết cấu hình param đã đẩy, tái sử dụng (clone) cấu hình và đẩy ngay.

- **[2026-11-10] Ràng buộc bắt buộc nhập Subject Email trên Webmail** (`cabf985`)

- **[2026-11-09] Khắc phục lỗi xóa hình ảnh minh họa phiên bản phần mềm không lưu được** (`2bbc861`)
- **[2026-11-09] Khắc phục lỗi dán bảng Excel vào soạn thư Webmail bị chuyển thành ảnh — giữ nguyên HTML table text chỉnh sửa được** (`2dabae7`)
- **[2026-11-09] Multi-Collection Live Order Tracker cho Logs Order Bàn & Dynamic Fleet Tablet/Thiết Bị Nhà Hàng** (`132d9ee`)
- **[2026-11-09] Tối ưu hiệu năng Webmail tức thì (0ms) & hỗ trợ Ctrl+V / Drag & Drop tệp đính kèm**
- **[2026-11-08] Nâng cấp Remote KDS (Scrcpy v5.0.1 + ADB 37.0.1) & tinh gọn 13 khối tác vụ Phân tích MongoDB**
- **[2026-11-07] Khắc phục SyntaxError f-string Python 3.10; hoàn thiện giả lập CO-SO & KDS; hợp nhất Tab 1-2 MongoDB**
- **[2026-11-06] Chuẩn hóa Agent Multitask 2 (100% Agent-less, LAN Relay đa máy `D:\GPOS-Setup\`, hot-swap, batch IP paste)**
- **[2026-11-05] Phát triển Agent Multitask 2 (SFTP & thực thi lệnh máy trạm) và link API thông tin nhà hàng cho NCC**
- **[2026-11-03] Khóa cố định thư mục ảnh `/opt/gpos/gmonitor/resources/menu`, truyền ảnh xuống `D:\GPOS-Setup\app\img\menu`, nâng hạn mức Webmail 30MB**
- **[2026-11-02] Phòng vệ `paramiko`, tìm kiếm theo FTTH, chọn món đồng bộ ảnh CO 5 cột & xuất Excel chuẩn**
- **[2026-11-01] Tích hợp kỹ năng Matt Pocock & Superpowers; random mã tạm SAP/Cost Center/RK7; nâng cấp Sơ Đồ Bàn CO-SO Tab 3**
- **[2026-10-30] Nâng cấp modal xem ảnh Setup PIM (lướt cuộn tất cả ảnh & chuyển nhanh)**
- **[2026-10-29] Quản lý Role 1 vs Role 3 KDS; tối ưu Reply All & chữ ký email; sửa lỗi đọc email đính kèm rời TCH**
- **[2026-10-28] Tách trạng thái Đã đọc/Chưa đọc Webmail theo từng user; đồng nhất Param Code & Name**
- **[2026-10-27] Bổ sung thêm món vào KDS & gán bếp nấu; khắc phục Agent Multitask tab & phản hồi G-Process**
- **[2026-10-25..26] Tự động điều hướng & nâng cấp Mobile Portal (`/mobile`), lọc G-Process `'IT Xác Nhận Lỗi Kỹ Thuật'`**

