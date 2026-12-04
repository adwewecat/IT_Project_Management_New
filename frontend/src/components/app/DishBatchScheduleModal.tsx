import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Edit2,
  Eye,
  Play,
  RefreshCw,
  Trash2,
  Zap
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { DateInput } from '../ui/DateInput';
import { RestaurantItem } from '../../types/restaurant';
import {
  DishBatchFieldUpdates,
  DishBatchRestaurantResult,
  DishBatchTargetItem,
  DishBatchTargetRestaurantItem,
  DishMenuItem,
  KaloGroupOption,
  mongoService,
  ScheduledDishJobCreateRequest,
  ScheduledDishJobItem
} from '../../services/mongoService';
import { formatDateDDMMYYYY, getTodayIsoDate } from '../../utils/dateFormat';

interface DishBatchScheduleModalProps {
  isOpen: boolean;
  onClose: () => void;
  restaurants: RestaurantItem[];
  selectedRestaurant?: RestaurantItem | null;
  connectedHost?: string;
  preselectedDishes?: DishMenuItem[];
  showToast: (text: string, type?: 'success' | 'error' | 'info') => void;
  onCompletedSuccess?: () => void;
}

const DEFAULT_FALLBACK_KALO_GROUPS: KaloGroupOption[] = [
  { code: 'P', name: 'Protein', maxKalo: 400 },
  { code: 'R', name: 'Rau', maxKalo: 400 },
  { code: 'TB', name: 'Tinh bột', maxKalo: 400 },
  { code: 'A', name: 'Thịt/Hải sản', maxKalo: 350 },
  { code: 'TH', name: 'THỊT', maxKalo: 1000 },
  { code: 'HS', name: 'HẢI SẢN', maxKalo: 300 },
  { code: 'RM', name: 'RAU MÌ', maxKalo: 810 },
  { code: 'CC', name: 'CƠM CANH', maxKalo: 500 },
  { code: 'KV', name: 'khai vị', maxKalo: 500 },
  { code: 'DR', name: 'Mix Drinks', maxKalo: 800 },
  { code: 'ML', name: 'MỲ LẨU', maxKalo: 1550 },
  { code: 'GK', name: 'NƯỚC GIẢI KHÁT', maxKalo: 420 },
  { code: 'BFL', name: 'QUẦY LINE', maxKalo: 130 },
  { code: 'SO', name: 'SAUCE', maxKalo: 100 },
  { code: 'KE', name: 'KEM', maxKalo: 300 },
  { code: 'BN', name: 'BÁNH NGỌT', maxKalo: 300 },
  { code: 'TM', name: 'TRÁNG MIỆNG', maxKalo: 300 }
];

const removeVietnameseTones = (str: string): string => {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
};

const normalizeDishKaloValue = (rawVal: string): string => {
  const cleaned = (rawVal || '').trim();
  if (!cleaned) return '';
  const norm = removeVietnameseTones(cleaned);
  if (norm === 'protein' || norm === 'p') return 'P';
  if (norm === 'rau' || norm === 'r') return 'R';
  if (norm === 'tinh bot' || norm === 'tb') return 'TB';
  return cleaned;
};

const getRestaurantDisplayName = (r?: RestaurantItem | null): string => {
  if (!r) return '';
  return (r.ten_nha_hang || (r as any).name || r.sap || r.ip || '').trim();
};

const getRestaurantSap = (r?: RestaurantItem | null): string => {
  if (!r) return '';
  return (r.sap || (r as any).ma_sap || (r as any).sap_code || '').trim();
};

const getRestaurantRk7 = (r?: RestaurantItem | null): string => {
  if (!r) return '';
  return (r.rk7 || (r as any).ma_rk7 || (r as any).rk7_code || '').trim();
};

const getRestaurantMongoIp = (r?: RestaurantItem | null): string => {
  if (!r) return '';
  return (r.ip || (r as any).mongo_ip || '').trim();
};

/**
 * Phân tích văn bản dán từ Excel / danh sách mã món thành DishBatchTargetItem[].
 * Hỗ trợ:
 *  - Mỗi dòng 1 mã SAP hoặc RK7 (hoặc cách nhau bởi dấu phẩy / khoảng trắng)
 *  - Copy nhiều cột từ Excel (tab-separated): Mã SAP | RK7 | Tên món | Nhóm Kalo
 */
const parseDishTargetsFromText = (rawText: string): DishBatchTargetItem[] => {
  const text = (rawText || '').trim();
  if (!text) return [];

  const seenKeys = new Set<string>();
  const items: DishBatchTargetItem[] = [];
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.includes('\t')) {
      const cols = line.split('\t').map((c) => c.trim());
      // Hỗ trợ bỏ qua dòng tiêu đề Excel nếu người dùng copy cả header
      const col0Norm = removeVietnameseTones(cols[0] || '');
      if (col0Norm.includes('ma mon') || col0Norm.includes('sap') || col0Norm.includes('ten danh muc')) {
        continue;
      }

      let sapCode = '';
      let rk7Code = '';
      let dishName = '';
      let kaloGroup = '';

      // Tự nhận diện định dạng 2 cột, 3 cột, 4 cột hoặc dải cột từ Excel Foodwaste
      if (cols.length >= 2) {
        const c0 = cols[0] || '';
        const c1 = cols[1] || '';
        const c2 = cols[2] || '';
        const c3 = cols[3] || '';

        if (c0.length >= 6 && /^\d+$/.test(c0)) {
          sapCode = c0;
          if (/^\d+$/.test(c1)) {
            rk7Code = c1;
            dishName = c2;
            kaloGroup = normalizeDishKaloValue(c3);
          } else {
            kaloGroup = normalizeDishKaloValue(c1);
            dishName = c2;
          }
        } else {
          rk7Code = /^\d+$/.test(c0) ? c0 : '';
          sapCode = !rk7Code ? c0 : '';
          const normC1 = removeVietnameseTones(c1);
          if (normC1 === 'protein' || normC1 === 'rau' || normC1 === 'tinh bot' || ['p', 'r', 'tb'].includes(normC1)) {
            kaloGroup = normalizeDishKaloValue(c1);
          } else {
            dishName = c1;
            kaloGroup = normalizeDishKaloValue(c2 || c3);
          }
        }
      }

      const key = `${sapCode}|${rk7Code}`;
      if ((sapCode || rk7Code) && !seenKeys.has(key)) {
        seenKeys.add(key);
        items.push({
          sap_code: sapCode || undefined,
          rk7_code: rk7Code || undefined,
          code: sapCode || rk7Code || undefined,
          name: dishName || undefined,
          override_fields: kaloGroup ? { kaloGroupCode: kaloGroup } : undefined
        });
      }
      continue;
    }

    // Không có tab: tách theo dấu phẩy, chấm phẩy hoặc khoảng trắng
    const tokens = line
      .split(/[,;\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    for (const tok of tokens) {
      if (seenKeys.has(tok)) continue;
      seenKeys.add(tok);
      // Nếu mã dài >= 6 số thường là SAP code (VD: 60002044), còn ngắn hơn có thể là RK7 (VD: 320); backend khớp cả sapCode và code
      items.push({
        code: tok,
        sap_code: tok.length >= 6 && /^\d+$/.test(tok) ? tok : undefined,
        rk7_code: tok.length < 6 && /^\d+$/.test(tok) ? tok : undefined
      });
    }
  }

  return items;
};

export const DishBatchScheduleModal: React.FC<DishBatchScheduleModalProps> = ({
  isOpen,
  onClose,
  restaurants,
  selectedRestaurant,
  connectedHost,
  preselectedDishes = [],
  showToast,
  onCompletedSuccess
}) => {
  const activeHost = connectedHost || selectedRestaurant?.ip || '';

  const [activeTab, setActiveTab] = useState<'LIST' | 'CREATE'>('CREATE');
  const [jobsList, setJobsList] = useState<ScheduledDishJobItem[]>([]);
  const [loadingJobs, setLoadingJobs] = useState<boolean>(false);
  const [editingJobId, setEditingJobId] = useState<number | null>(null);

  // Danh mục Nhóm Kalo chuẩn
  const [kaloGroups, setKaloGroups] = useState<KaloGroupOption[]>(DEFAULT_FALLBACK_KALO_GROUPS);

  // Thông tin đầu mục tác vụ
  const [jobTitle, setJobTitle] = useState<string>('');
  const [runDate, setRunDate] = useState<string>(() => getTodayIsoDate());
  const [runTime, setRunTime] = useState<string>('09:00');
  const [updateMode, setUpdateMode] = useState<'update_existing' | 'per_row_override'>('update_existing');

  // Block 1: Các thông số món ăn CO_MENU_ITEM cần cập nhật
  const [enableKaloGroup, setEnableKaloGroup] = useState<boolean>(true);
  const [selectedKaloGroupCode, setSelectedKaloGroupCode] = useState<string>('P');
  const [ensureGroupKalo, setEnsureGroupKalo] = useState<boolean>(true);

  const [enableKaloValue, setEnableKaloValue] = useState<boolean>(false);
  const [kaloValueInput, setKaloValueInput] = useState<string>('');

  const [enableMaxSession, setEnableMaxSession] = useState<boolean>(false);
  const [maxSessionInput, setMaxSessionInput] = useState<string>('');

  const [enableMaxKit, setEnableMaxKit] = useState<boolean>(false);
  const [maxKitInput, setMaxKitInput] = useState<string>('');

  const [enablePeopleEat, setEnablePeopleEat] = useState<boolean>(false);
  const [peopleEatInput, setPeopleEatInput] = useState<string>('');

  const [enableNoteQuant, setEnableNoteQuant] = useState<boolean>(false);
  const [noteQuantInput, setNoteQuantInput] = useState<string>('');

  const [enableHiddenIcon, setEnableHiddenIcon] = useState<boolean>(false);
  const [hiddenIconInput, setHiddenIconInput] = useState<string>('0');

  const [enableDishNote, setEnableDishNote] = useState<boolean>(false);
  const [dishNoteInput, setDishNoteInput] = useState<string>('');

  // Block 2: Danh sách món ăn mục tiêu
  const [dishPasteText, setDishPasteText] = useState<string>('');

  // Block 3: Chọn nhà hàng mục tiêu (Đa thương hiệu)
  const [targetScope, setTargetScope] = useState<'CURRENT' | 'MULTI'>('MULTI');
  const [selectedBrandFilter, setSelectedBrandFilter] = useState<string>('ALL');
  const [pastedRestCodes, setPastedRestCodes] = useState<string>('');
  const [searchRestName, setSearchRestName] = useState<string>('');
  const [selectedRestIps, setSelectedRestIps] = useState<string[]>([]);

  // Thực thi & Xem kết quả
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [runningJobId, setRunningJobId] = useState<number | null>(null);
  const [viewingResultTitle, setViewingResultTitle] = useState<string>('');
  const [viewingResults, setViewingResults] = useState<DishBatchRestaurantResult[] | null>(null);

  const parsedDishes = useMemo(() => parseDishTargetsFromText(dishPasteText), [dishPasteText]);

  // Trích xuất danh sách Brand duy nhất từ restaurants
  const availableBrands = useMemo(() => {
    const set = new Set<string>();
    restaurants.forEach((r) => {
      const b = (r.brand || '').trim();
      if (b) set.add(b);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [restaurants]);

  // Lọc danh sách nhà hàng theo Brand + SAP/RK7 dán hàng loạt + tên tìm kiếm
  const matchedRestaurants = useMemo(() => {
    const tokens = pastedRestCodes
      .split(/[\r\n,;\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const sClean = removeVietnameseTones(searchRestName);

    return restaurants.filter((r) => {
      const ip = getRestaurantMongoIp(r);
      if (!ip) return false;

      if (selectedBrandFilter !== 'ALL') {
        if ((r.brand || '').trim().toLowerCase() !== selectedBrandFilter.toLowerCase()) {
          return false;
        }
      }

      const sap = getRestaurantSap(r).toUpperCase();
      const rk7 = getRestaurantRk7(r).toUpperCase();
      const nameClean = removeVietnameseTones(getRestaurantDisplayName(r));
      const brandClean = removeVietnameseTones(r.brand || '');

      if (tokens.length > 0 && !tokens.includes(sap) && !tokens.includes(rk7)) {
        return false;
      }

      if (sClean) {
        const hit =
          nameClean.includes(sClean) ||
          brandClean.includes(sClean) ||
          sap.toLowerCase().includes(sClean) ||
          rk7.toLowerCase().includes(sClean) ||
          ip.toLowerCase().includes(sClean);
        if (!hit) return false;
      }

      return true;
    });
  }, [restaurants, selectedBrandFilter, pastedRestCodes, searchRestName]);

  const loadJobs = async () => {
    setLoadingJobs(true);
    try {
      const list = await mongoService.getScheduledDishBatchJobs(undefined, 20);
      setJobsList(list || []);
    } catch (err: any) {
      showToast('Không tải được danh sách lịch xử lý món: ' + (err.response?.data?.detail || err.message), 'error');
    } finally {
      setLoadingJobs(false);
    }
  };

  const loadKaloGroups = async () => {
    try {
      const list = await mongoService.getDishKaloGroups(activeHost || undefined);
      if (list && list.length > 0) {
        setKaloGroups(list);
      }
    } catch {
      // Giữ danh mục fallback
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    loadJobs();
    loadKaloGroups();

    // Nếu người dùng đã tick chọn món trên bảng Check & Xử Lý CO, SO thì nạp sẵn
    if (preselectedDishes.length > 0 && !dishPasteText.trim() && editingJobId === null) {
      const lines = preselectedDishes.map((d) =>
        [d.sap_code || d.rk7_code, d.rk7_code, d.name].filter(Boolean).join('\t')
      );
      setDishPasteText(lines.join('\n'));
    }
    if (activeHost && selectedRestIps.length === 0 && editingJobId === null) {
      const curIp = getRestaurantMongoIp(selectedRestaurant);
      if (curIp) {
        setSelectedRestIps([curIp]);
      }
    }
  }, [isOpen]);

  const resetForm = () => {
    setEditingJobId(null);
    setJobTitle('');
    setRunDate(getTodayIsoDate());
    setRunTime('09:00');
    setUpdateMode('update_existing');
    setEnableKaloGroup(true);
    setSelectedKaloGroupCode('P');
    setEnsureGroupKalo(true);
    setEnableKaloValue(false);
    setKaloValueInput('');
    setEnableMaxSession(false);
    setMaxSessionInput('');
    setEnableMaxKit(false);
    setMaxKitInput('');
    setEnablePeopleEat(false);
    setPeopleEatInput('');
    setEnableNoteQuant(false);
    setNoteQuantInput('');
    setEnableHiddenIcon(false);
    setHiddenIconInput('0');
    setEnableDishNote(false);
    setDishNoteInput('');
    setDishPasteText('');
    setSelectedBrandFilter('ALL');
    setPastedRestCodes('');
    setSearchRestName('');
    setSelectedRestIps([]);
  };

  const handleImportCheckedDishes = () => {
    if (preselectedDishes.length === 0) {
      showToast('Chưa có món nào được tick chọn ở bảng bên ngoài.', 'info');
      return;
    }
    const lines = preselectedDishes.map((d) =>
      [d.sap_code || d.rk7_code, d.rk7_code, d.name].filter(Boolean).join('\t')
    );
    setDishPasteText(lines.join('\n'));
    showToast(`Đã nạp ${preselectedDishes.length} món từ bảng CO/SO hiện tại.`, 'success');
  };

  const buildFieldUpdatesPayload = (): DishBatchFieldUpdates | null => {
    const payload: DishBatchFieldUpdates = {
      ensureGroupKalo
    };
    let hasAny = false;

    if (enableKaloGroup && selectedKaloGroupCode.trim()) {
      payload.kaloGroupCode = selectedKaloGroupCode.trim();
      hasAny = true;
    }
    if (enableKaloValue && kaloValueInput.trim() !== '') {
      const num = Number(kaloValueInput);
      if (isNaN(num)) {
        showToast('Chỉ số Kalo phải là số hợp lệ.', 'error');
        return null;
      }
      payload.kalo = num;
      hasAny = true;
    }
    if (enableMaxSession && maxSessionInput.trim() !== '') {
      const num = parseInt(maxSessionInput, 10);
      if (isNaN(num)) {
        showToast('Giới hạn món / lượt gọi phải là số nguyên.', 'error');
        return null;
      }
      payload.maxDishOnSession = num;
      hasAny = true;
    }
    if (enableMaxKit && maxKitInput.trim() !== '') {
      const num = parseInt(maxKitInput, 10);
      if (isNaN(num)) {
        showToast('Giới hạn món / bếp phải là số nguyên.', 'error');
        return null;
      }
      payload.maxDishToKit = num;
      hasAny = true;
    }
    if (enablePeopleEat && peopleEatInput.trim() !== '') {
      const num = parseInt(peopleEatInput, 10);
      if (isNaN(num)) {
        showToast('Số người ăn phải là số nguyên.', 'error');
        return null;
      }
      payload.numberOfPeopleEat = num;
      hasAny = true;
    }
    if (enableNoteQuant && noteQuantInput.trim() !== '') {
      payload.noteQuantitative = noteQuantInput.trim();
      hasAny = true;
    }
    if (enableHiddenIcon) {
      payload.hiddenIconChooseItem = parseInt(hiddenIconInput, 10) || 0;
      hasAny = true;
    }
    if (enableDishNote && dishNoteInput.trim() !== '') {
      payload.note = dishNoteInput.trim();
      hasAny = true;
    }

    const hasPerRow =
      updateMode === 'per_row_override' &&
      parsedDishes.some((d) => d.override_fields && Object.keys(d.override_fields).length > 0);

    if (!hasAny && !hasPerRow) {
      showToast('Vui lòng chọn ít nhất 1 thông số món cần cập nhật (VD: Nhóm Kalo = Protein).', 'error');
      return null;
    }
    return payload;
  };

  const buildTargetRestaurants = (): DishBatchTargetRestaurantItem[] => {
    if (targetScope === 'CURRENT' && selectedRestaurant) {
      return [
        {
          name: getRestaurantDisplayName(selectedRestaurant),
          ip: activeHost,
          port: 27017,
          sap_code: getRestaurantSap(selectedRestaurant) || undefined,
          rk7_code: getRestaurantRk7(selectedRestaurant) || undefined,
          brand: selectedRestaurant.brand || undefined
        }
      ];
    }

    return selectedRestIps.map((ip) => {
      const found = restaurants.find((r) => getRestaurantMongoIp(r) === ip);
      return {
        name: getRestaurantDisplayName(found) || ip,
        ip,
        port: 27017,
        sap_code: getRestaurantSap(found) || undefined,
        rk7_code: getRestaurantRk7(found) || undefined,
        brand: found?.brand || undefined
      };
    });
  };

  const handleToggleSelectAllMatchedRestaurants = () => {
    const matchedIps = Array.from(new Set(matchedRestaurants.map(getRestaurantMongoIp).filter(Boolean)));
    const allSelected = matchedIps.length > 0 && matchedIps.every((ip) => selectedRestIps.includes(ip));
    if (allSelected) {
      setSelectedRestIps((prev) => prev.filter((ip) => !matchedIps.includes(ip)));
    } else {
      setSelectedRestIps((prev) => Array.from(new Set([...prev, ...matchedIps])));
    }
  };

  const handleToggleSingleRestaurant = (rawIp: string) => {
    const ip = rawIp.trim();
    if (!ip) return;
    setSelectedRestIps((prev) =>
      prev.includes(ip) ? prev.filter((x) => x !== ip) : Array.from(new Set([...prev, ip]))
    );
  };

  const handleExecuteNow = async () => {
    const fieldUpdates = buildFieldUpdatesPayload();
    if (!fieldUpdates) return;

    if (parsedDishes.length === 0) {
      showToast('Vui lòng dán hoặc nạp ít nhất 1 mã món (SAP / RK7) cần xử lý.', 'error');
      return;
    }

    const targets = buildTargetRestaurants();
    if (targets.length === 0) {
      showToast('Vui lòng chọn ít nhất 1 nhà hàng mục tiêu.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await mongoService.executeDishBatchNow({
        job_title: jobTitle.trim() || undefined,
        mode: updateMode,
        target_restaurants: targets,
        dish_targets: parsedDishes,
        field_updates: fieldUpdates
      });
      showToast(res.message, res.success ? 'success' : 'error');
      setViewingResultTitle(jobTitle.trim() || `Kết quả đẩy ngay (${targets.length} nhà hàng)`);
      setViewingResults(res.details || []);
      await loadJobs();
      setActiveTab('LIST');
      if (onCompletedSuccess && targets.some((t) => t.ip === activeHost)) {
        onCompletedSuccess();
      }
    } catch (err: any) {
      showToast('Lỗi xử lý món hàng loạt: ' + (err.response?.data?.detail || err.message), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveSchedule = async () => {
    if (!jobTitle.trim()) {
      showToast('Vui lòng nhập Tiêu Đề Tác Vụ để dễ theo dõi lịch hẹn!', 'error');
      return;
    }
    if (!runDate || !runTime.trim()) {
      showToast('Vui lòng chọn đầy đủ Ngày Chạy và Giờ Chạy.', 'error');
      return;
    }

    const fieldUpdates = buildFieldUpdatesPayload();
    if (!fieldUpdates) return;

    if (parsedDishes.length === 0) {
      showToast('Vui lòng dán hoặc nạp ít nhất 1 mã món cần xử lý.', 'error');
      return;
    }

    const targets = buildTargetRestaurants();
    if (targets.length === 0) {
      showToast('Vui lòng chọn ít nhất 1 nhà hàng mục tiêu.', 'error');
      return;
    }

    const payload: ScheduledDishJobCreateRequest = {
      job_title: jobTitle.trim(),
      run_date: runDate,
      run_time: runTime.trim(),
      mode: updateMode,
      target_restaurants: targets,
      dish_targets: parsedDishes,
      field_updates: fieldUpdates
    };

    setSubmitting(true);
    try {
      if (editingJobId !== null) {
        await mongoService.updateScheduledDishBatchJob(editingJobId, payload);
        showToast(`Đã cập nhật lịch hẹn #${editingJobId} thành công!`, 'success');
      } else {
        const created = await mongoService.createScheduledDishBatchJob(payload);
        showToast(
          `Đã lưu lịch hẹn #${created.id}: chạy lúc ${formatDateDDMMYYYY(created.run_date)} ${created.run_time}`,
          'success'
        );
      }
      resetForm();
      await loadJobs();
      setActiveTab('LIST');
    } catch (err: any) {
      showToast('Lỗi lưu lịch hẹn: ' + (err.response?.data?.detail || err.message), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditPendingJob = (job: ScheduledDishJobItem) => {
    setEditingJobId(job.id);
    setJobTitle(job.job_title || '');
    setRunDate(job.run_date || getTodayIsoDate());
    setRunTime(job.run_time || '09:00');
    setUpdateMode(job.mode === 'per_row_override' ? 'per_row_override' : 'update_existing');

    const fu = job.field_updates || {};
    setEnableKaloGroup(Boolean(fu.kaloGroupCode));
    setSelectedKaloGroupCode(String(fu.kaloGroupCode || 'P'));
    setEnsureGroupKalo(fu.ensureGroupKalo !== false);
    setEnableKaloValue(fu.kalo !== undefined && fu.kalo !== null);
    setKaloValueInput(fu.kalo !== undefined && fu.kalo !== null ? String(fu.kalo) : '');
    setEnableMaxSession(fu.maxDishOnSession !== undefined && fu.maxDishOnSession !== null);
    setMaxSessionInput(fu.maxDishOnSession !== undefined && fu.maxDishOnSession !== null ? String(fu.maxDishOnSession) : '');
    setEnableMaxKit(fu.maxDishToKit !== undefined && fu.maxDishToKit !== null);
    setMaxKitInput(fu.maxDishToKit !== undefined && fu.maxDishToKit !== null ? String(fu.maxDishToKit) : '');
    setEnablePeopleEat(fu.numberOfPeopleEat !== undefined && fu.numberOfPeopleEat !== null);
    setPeopleEatInput(fu.numberOfPeopleEat !== undefined && fu.numberOfPeopleEat !== null ? String(fu.numberOfPeopleEat) : '');
    setEnableNoteQuant(fu.noteQuantitative !== undefined && fu.noteQuantitative !== null);
    setNoteQuantInput(fu.noteQuantitative !== undefined && fu.noteQuantitative !== null ? String(fu.noteQuantitative) : '');
    setEnableHiddenIcon(fu.hiddenIconChooseItem !== undefined && fu.hiddenIconChooseItem !== null);
    setHiddenIconInput(fu.hiddenIconChooseItem !== undefined && fu.hiddenIconChooseItem !== null ? String(fu.hiddenIconChooseItem) : '0');
    setEnableDishNote(Boolean(fu.note));
    setDishNoteInput(fu.note ? String(fu.note) : '');

    // Khôi phục danh sách món dán vào textarea
    const dishLines = (job.dish_targets || []).map((d) => {
      const ovKg = d.override_fields?.kaloGroupCode;
      if (d.sap_code || d.rk7_code || d.name || ovKg) {
        return [d.sap_code || d.code || '', d.rk7_code || '', d.name || '', ovKg || ''].join('\t').trimEnd();
      }
      return d.code || '';
    });
    setDishPasteText(dishLines.filter(Boolean).join('\n'));

    setTargetScope('MULTI');
    setSelectedRestIps((job.target_restaurants || []).map((r) => (r.ip || '').trim()).filter(Boolean));
    setActiveTab('CREATE');
  };

  const handleRunPendingJobNow = async (job: ScheduledDishJobItem) => {
    setRunningJobId(job.id);
    try {
      const res = await mongoService.runScheduledDishBatchJobNow(job.id);
      showToast(
        `Đã thực thi xong lịch #${res.id}: ${res.success_count}/${res.total_restaurants} nhà hàng thành công.`,
        res.success_count > 0 ? 'success' : 'error'
      );
      setViewingResultTitle(`Kết quả lịch #${res.id}: ${res.job_title}`);
      setViewingResults(res.result_summary || []);
      await loadJobs();
      if (onCompletedSuccess) onCompletedSuccess();
    } catch (err: any) {
      showToast('Lỗi chạy lịch hẹn: ' + (err.response?.data?.detail || err.message), 'error');
    } finally {
      setRunningJobId(null);
    }
  };

  const handleDeleteJob = async (job: ScheduledDishJobItem) => {
    try {
      await mongoService.deleteScheduledDishBatchJob(job.id);
      showToast(`Đã xóa lịch hẹn #${job.id}.`, 'info');
      await loadJobs();
    } catch (err: any) {
      showToast('Lỗi xóa lịch: ' + (err.response?.data?.detail || err.message), 'error');
    }
  };

  const renderStatusBadge = (st: string) => {
    const upper = (st || '').toUpperCase();
    if (upper === 'COMPLETED') return <Badge variant="success">Hoàn Tất</Badge>;
    if (upper === 'FAILED') return <Badge variant="danger">Thất Bại</Badge>;
    if (upper === 'RUNNING') return <Badge variant="warning">Đang Chạy</Badge>;
    if (upper === 'PENDING') return <Badge variant="info">Chờ Chạy</Badge>;
    return <Badge variant="neutral">{st}</Badge>;
  };

  const renderFieldUpdatesSummary = (fu: Record<string, any>) => {
    const parts: string[] = [];
    if (fu.kaloGroupCode) {
      const found = kaloGroups.find((g) => g.code === fu.kaloGroupCode);
      parts.push(`Nhóm Kalo: ${fu.kaloGroupCode}${found ? ` (${found.name})` : ''}`);
    }
    if (fu.kalo !== undefined && fu.kalo !== null) parts.push(`Kalo: ${fu.kalo}`);
    if (fu.maxDishOnSession !== undefined && fu.maxDishOnSession !== null) parts.push(`Max/lượt: ${fu.maxDishOnSession}`);
    if (fu.maxDishToKit !== undefined && fu.maxDishToKit !== null) parts.push(`Max/bếp: ${fu.maxDishToKit}`);
    if (fu.numberOfPeopleEat !== undefined && fu.numberOfPeopleEat !== null) parts.push(`Số người: ${fu.numberOfPeopleEat}`);
    if (fu.noteQuantitative !== undefined && fu.noteQuantitative !== null) parts.push(`Định lượng: ${fu.noteQuantitative}`);
    if (fu.hiddenIconChooseItem !== undefined && fu.hiddenIconChooseItem !== null) {
      parts.push(fu.hiddenIconChooseItem === 1 ? 'Ẩn icon chọn' : 'Hiện icon chọn');
    }
    if (fu.note) parts.push(`Ghi chú: ${fu.note}`);
    return parts.length > 0 ? parts.join(' • ') : 'Theo giá trị từng dòng';
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="⚡ Xử Lý Món Ăn Hàng Loạt & Lịch Hẹn Giờ (CO/SO Đa Thương Hiệu)"
        maxWidth="1040px"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center', gap: '12px' }}>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              💡 Hệ thống tự động dò node MongoDB đang chạy <code>G_ORDER.CO_MENU_ITEM</code> (.11 / .12 / .41) và bổ sung <code>GROUP_KALO</code> nếu thiếu.
            </div>
            <Button variant="outline" onClick={onClose}>
              Đóng
            </Button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '78vh', overflowY: 'auto', paddingRight: '4px' }}>
          {/* TABS CHUYỂN ĐỔI */}
          <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--border-color)', paddingBottom: '10px' }}>
            <button
              type="button"
              onClick={() => setActiveTab('LIST')}
              style={{
                padding: '8px 16px',
                borderRadius: '6px',
                border: 'none',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '13px',
                backgroundColor: activeTab === 'LIST' ? '#0284C7' : 'var(--bg-secondary)',
                color: activeTab === 'LIST' ? '#FFFFFF' : 'var(--text-primary)'
              }}
            >
              📋 Danh Sách Lịch Hẹn & Lịch Sử ({jobsList.length})
            </button>
            <button
              type="button"
              onClick={() => {
                if (activeTab === 'LIST' && editingJobId !== null) {
                  resetForm();
                }
                setActiveTab('CREATE');
              }}
              style={{
                padding: '8px 16px',
                borderRadius: '6px',
                border: 'none',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '13px',
                backgroundColor: activeTab === 'CREATE' ? (editingJobId !== null ? '#D97706' : '#0284C7') : 'var(--bg-secondary)',
                color: activeTab === 'CREATE' ? '#FFFFFF' : 'var(--text-primary)'
              }}
            >
              {editingJobId !== null ? `✏️ Chỉnh Sửa Lịch #${editingJobId}` : '➕ Tạo Tác Vụ / Lịch Hẹn Giờ'}
            </button>
          </div>

          {/* TAB 1: DANH SÁCH LỊCH HẸN & LỊCH SỬ THỰC THI */}
          {activeTab === 'LIST' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)' }}>
                  Hiển thị tối đa 20 phiên gần nhất; toàn bộ thao tác được ghi nhận tại <strong>Báo Cáo Logs Tập Trung</strong>.
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={loadJobs}
                  isLoading={loadingJobs}
                  leftIcon={<RefreshCw size={13} />}
                >
                  Làm mới danh sách
                </Button>
              </div>

              <div style={{ maxHeight: '420px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-color)' }}>
                    <tr>
                      <th style={{ padding: '8px 10px', textAlign: 'center', width: '50px' }}>#ID</th>
                      <th style={{ padding: '8px 10px', textAlign: 'left' }}>Tiêu Đề & Thông Số</th>
                      <th style={{ padding: '8px 10px', textAlign: 'center', width: '125px' }}>Thời Gian Hẹn</th>
                      <th style={{ padding: '8px 10px', textAlign: 'center', width: '80px' }}>Số Món</th>
                      <th style={{ padding: '8px 10px', textAlign: 'center', width: '105px' }}>Nhà Hàng</th>
                      <th style={{ padding: '8px 10px', textAlign: 'center', width: '100px' }}>Trạng Thái</th>
                      <th style={{ padding: '8px 10px', textAlign: 'center', width: '195px' }}>Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobsList.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                          Chưa có phiên xử lý món hàng loạt nào. Chuyển sang tab "Tạo Tác Vụ / Lịch Hẹn Giờ" để bắt đầu.
                        </td>
                      </tr>
                    ) : (
                      jobsList.map((job) => (
                        <tr key={job.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                          <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700, color: 'var(--text-secondary)' }}>
                            #{job.id}
                          </td>
                          <td style={{ padding: '8px 10px' }}>
                            <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{job.job_title}</div>
                            <div style={{ fontSize: '11.5px', color: '#0369A1', marginTop: '2px' }}>
                              {renderFieldUpdatesSummary(job.field_updates || {})}
                            </div>
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'center', fontFamily: 'monospace', fontSize: '12px' }}>
                            <div>{formatDateDDMMYYYY(job.run_date)}</div>
                            <div style={{ color: '#0284C7', fontWeight: 700 }}>{job.run_time}</div>
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700 }}>
                            {job.dish_targets?.length || 0}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                            <div style={{ fontWeight: 700 }}>{job.total_restaurants} NH</div>
                            {(job.status === 'COMPLETED' || job.status === 'FAILED') && (
                              <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                                <span style={{ color: '#059669' }}>{job.success_count} OK</span> /{' '}
                                <span style={{ color: '#DC2626' }}>{job.failed_count} Lỗi</span>
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                            {renderStatusBadge(job.status)}
                          </td>
                          <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                            <div style={{ display: 'inline-flex', gap: '4px', flexWrap: 'wrap', justifyContent: 'center' }}>
                              {job.status === 'PENDING' && (
                                <>
                                  <Button
                                    variant="primary"
                                    size="sm"
                                    onClick={() => handleRunPendingJobNow(job)}
                                    isLoading={runningJobId === job.id}
                                    leftIcon={<Play size={12} />}
                                    style={{ backgroundColor: '#059669', borderColor: '#047857', fontSize: '11.5px', padding: '4px 8px' }}
                                  >
                                    Chạy Ngay
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleEditPendingJob(job)}
                                    leftIcon={<Edit2 size={12} />}
                                    style={{ fontSize: '11.5px', padding: '4px 8px' }}
                                  >
                                    Sửa
                                  </Button>
                                </>
                              )}
                              {job.result_summary && job.result_summary.length > 0 && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setViewingResultTitle(`Kết quả phiên #${job.id}: ${job.job_title}`);
                                    setViewingResults(job.result_summary || []);
                                  }}
                                  leftIcon={<Eye size={12} />}
                                  style={{ fontSize: '11.5px', padding: '4px 8px' }}
                                >
                                  KQ
                                </Button>
                              )}
                              {job.status !== 'RUNNING' && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleDeleteJob(job)}
                                  title="Xóa lịch"
                                  style={{ color: '#DC2626', borderColor: '#FCA5A5', padding: '4px 7px' }}
                                >
                                  <Trash2 size={12} />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: TẠO TÁC VỤ MỚI / HẸN GIỜ */}
          {activeTab === 'CREATE' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {editingJobId !== null && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    backgroundColor: '#FFFBEB',
                    border: '1px solid #FCD34D',
                    color: '#92400E',
                    fontSize: '12.5px'
                  }}
                >
                  <span>
                    ✏️ Đang chỉnh sửa lịch hẹn <strong>#{editingJobId}</strong> (chỉ áp dụng cho lịch đang chờ chạy).
                  </span>
                  <Button variant="outline" size="sm" onClick={resetForm}>
                    + Tạo Mới Khác
                  </Button>
                </div>
              )}

              {/* Tiêu đề, Ngày chạy & Giờ chạy */}
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    Tiêu Đề Tác Vụ (khi Hẹn Giờ bắt buộc)
                  </label>
                  <input
                    type="text"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    placeholder="VD: Gán nhóm Kalo Protein (Foodwaste MN) cho MW/SG/WY/KP/ISS/SM"
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      fontSize: '13px'
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    Ngày Chạy (dd-mm-yyyy)
                  </label>
                  <DateInput value={runDate} onChange={setRunDate} required style={{ height: '38px', fontSize: '13px' }} />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>
                    Giờ Chạy (24h HH:mm)
                  </label>
                  <input
                    type="time"
                    value={runTime}
                    onChange={(e) => setRunTime(e.target.value)}
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      fontSize: '13px'
                    }}
                  />
                </div>
              </div>

              {/* 1. CHỌN THÔNG SỐ CẦN CẬP NHẬT TRÊN CO_MENU_ITEM */}
              <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '14px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ fontWeight: 700, fontSize: '13px', color: 'var(--text-primary)' }}>
                    1. Thông Số Món Cần Cập Nhật (<code>G_ORDER.CO_MENU_ITEM</code>):
                  </div>
                  <div style={{ display: 'flex', gap: '12px', fontSize: '12px' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="dishBatchMode"
                        checked={updateMode === 'update_existing'}
                        onChange={() => setUpdateMode('update_existing')}
                      />
                      <span>Áp dụng thông số chung bên dưới</span>
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="dishBatchMode"
                        checked={updateMode === 'per_row_override'}
                        onChange={() => setUpdateMode('per_row_override')}
                      />
                      <span>Ưu tiên giá trị từng dòng Excel (nếu có)</span>
                    </label>
                  </div>
                </div>

                {/* Khối ưu tiên Nhóm Kalo (kaloGroupCode) */}
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '6px',
                    border: enableKaloGroup ? '1.5px solid #0284C7' : '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-primary)',
                    marginBottom: '10px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontWeight: 700, fontSize: '13px', color: '#0369A1' }}>
                      <input
                        type="checkbox"
                        checked={enableKaloGroup}
                        onChange={(e) => setEnableKaloGroup(e.target.checked)}
                      />
                      Cập nhật Nhóm Kalo (<code>kaloGroupCode</code>)
                    </label>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {[
                        { code: 'P', label: 'Protein (P)', bg: '#FEF2F2', border: '#EF4444', color: '#B91C1C' },
                        { code: 'R', label: 'Rau (R)', bg: '#ECFDF5', border: '#10B981', color: '#047857' },
                        { code: 'TB', label: 'Tinh bột (TB)', bg: '#FFFBEB', border: '#F59E0B', color: '#B45309' }
                      ].map((preset) => {
                        const active = enableKaloGroup && selectedKaloGroupCode === preset.code;
                        return (
                          <button
                            key={preset.code}
                            type="button"
                            onClick={() => {
                              setEnableKaloGroup(true);
                              setSelectedKaloGroupCode(preset.code);
                            }}
                            style={{
                              padding: '4px 10px',
                              borderRadius: '14px',
                              border: `1.5px solid ${active ? preset.border : 'var(--border-color)'}`,
                              backgroundColor: active ? preset.bg : 'var(--bg-secondary)',
                              color: active ? preset.color : 'var(--text-secondary)',
                              fontWeight: 700,
                              fontSize: '12px',
                              cursor: 'pointer'
                            }}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {enableKaloGroup && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '10px', flexWrap: 'wrap' }}>
                      <select
                        value={selectedKaloGroupCode}
                        onChange={(e) => setSelectedKaloGroupCode(e.target.value)}
                        style={{
                          minWidth: '280px',
                          padding: '7px 10px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-primary)',
                          color: 'var(--text-primary)',
                          fontSize: '13px',
                          fontWeight: 600
                        }}
                      >
                        {kaloGroups.map((g) => (
                          <option key={g.code} value={g.code}>
                            {g.code} — {g.name} {g.maxKalo ? `(Max ${g.maxKalo} Kalo)` : ''}
                          </option>
                        ))}
                      </select>

                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={ensureGroupKalo}
                          onChange={(e) => setEnsureGroupKalo(e.target.checked)}
                        />
                        Tự động bổ sung vào <code>GROUP_KALO</code> nếu nhà hàng chưa có mã nhóm này
                      </label>
                    </div>
                  )}
                </div>

                {/* Các thông số mở rộng khác của CO_MENU_ITEM */}
                <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                  Thông số mở rộng khác (tick chọn những trường cần cập nhật):
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(225px, 1fr))', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: 'var(--bg-primary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <input type="checkbox" checked={enableKaloValue} onChange={(e) => setEnableKaloValue(e.target.checked)} />
                    <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>Kalo món:</span>
                    <input
                      type="number"
                      step="any"
                      disabled={!enableKaloValue}
                      value={kaloValueInput}
                      onChange={(e) => setKaloValueInput(e.target.value)}
                      placeholder="VD: 111"
                      style={{ width: '100%', padding: '3px 6px', fontSize: '12px', borderRadius: '4px', border: '1px solid var(--border-color)' }}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: 'var(--bg-primary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <input type="checkbox" checked={enableMaxSession} onChange={(e) => setEnableMaxSession(e.target.checked)} />
                    <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>Max/lượt:</span>
                    <input
                      type="number"
                      disabled={!enableMaxSession}
                      value={maxSessionInput}
                      onChange={(e) => setMaxSessionInput(e.target.value)}
                      placeholder="VD: 100"
                      style={{ width: '100%', padding: '3px 6px', fontSize: '12px', borderRadius: '4px', border: '1px solid var(--border-color)' }}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: 'var(--bg-primary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <input type="checkbox" checked={enableMaxKit} onChange={(e) => setEnableMaxKit(e.target.checked)} />
                    <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>Max/bếp:</span>
                    <input
                      type="number"
                      disabled={!enableMaxKit}
                      value={maxKitInput}
                      onChange={(e) => setMaxKitInput(e.target.value)}
                      placeholder="VD: 100"
                      style={{ width: '100%', padding: '3px 6px', fontSize: '12px', borderRadius: '4px', border: '1px solid var(--border-color)' }}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: 'var(--bg-primary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <input type="checkbox" checked={enablePeopleEat} onChange={(e) => setEnablePeopleEat(e.target.checked)} />
                    <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>Số người:</span>
                    <input
                      type="number"
                      disabled={!enablePeopleEat}
                      value={peopleEatInput}
                      onChange={(e) => setPeopleEatInput(e.target.value)}
                      placeholder="VD: 2"
                      style={{ width: '100%', padding: '3px 6px', fontSize: '12px', borderRadius: '4px', border: '1px solid var(--border-color)' }}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: 'var(--bg-primary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <input type="checkbox" checked={enableNoteQuant} onChange={(e) => setEnableNoteQuant(e.target.checked)} />
                    <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>Định lượng:</span>
                    <input
                      type="text"
                      disabled={!enableNoteQuant}
                      value={noteQuantInput}
                      onChange={(e) => setNoteQuantInput(e.target.value)}
                      placeholder="VD: 0 hoặc 1"
                      style={{ width: '100%', padding: '3px 6px', fontSize: '12px', borderRadius: '4px', border: '1px solid var(--border-color)' }}
                    />
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: 'var(--bg-primary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <input type="checkbox" checked={enableHiddenIcon} onChange={(e) => setEnableHiddenIcon(e.target.checked)} />
                    <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>Icon chọn:</span>
                    <select
                      disabled={!enableHiddenIcon}
                      value={hiddenIconInput}
                      onChange={(e) => setHiddenIconInput(e.target.value)}
                      style={{ width: '100%', padding: '3px 6px', fontSize: '12px', borderRadius: '4px', border: '1px solid var(--border-color)' }}
                    >
                      <option value="0">0 - Hiện icon</option>
                      <option value="1">1 - Ẩn icon</option>
                    </select>
                  </div>

                  <div style={{ gridColumn: 'span 2', display: 'flex', alignItems: 'center', gap: '6px', backgroundColor: 'var(--bg-primary)', padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                    <input type="checkbox" checked={enableDishNote} onChange={(e) => setEnableDishNote(e.target.checked)} />
                    <span style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>Ghi chú (note):</span>
                    <input
                      type="text"
                      disabled={!enableDishNote}
                      value={dishNoteInput}
                      onChange={(e) => setDishNoteInput(e.target.value)}
                      placeholder="Nội dung ghi chú món trên CO..."
                      style={{ width: '100%', padding: '3px 6px', fontSize: '12px', borderRadius: '4px', border: '1px solid var(--border-color)' }}
                    />
                  </div>
                </div>
              </div>

              {/* 2. DANH SÁCH MÃ MÓN CẦN XỬ LÝ */}
              <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '14px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ fontWeight: 700, fontSize: '13px', color: 'var(--text-primary)' }}>
                    2. Danh Sách Mã Món Cần Xử Lý (Mã SAP / Mã RK7):
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {preselectedDishes.length > 0 && (
                      <Button variant="outline" size="sm" onClick={handleImportCheckedDishes} style={{ fontSize: '11.5px', padding: '4px 10px' }}>
                        + Nạp {preselectedDishes.length} món đang chọn
                      </Button>
                    )}
                    <Badge variant={parsedDishes.length > 0 ? 'success' : 'neutral'}>
                      Đã nhận diện: {parsedDishes.length} mã món
                    </Badge>
                  </div>
                </div>

                <textarea
                  value={dishPasteText}
                  onChange={(e) => setDishPasteText(e.target.value)}
                  rows={4}
                  placeholder={
                    'Dán danh sách mã món SAP hoặc RK7 (mỗi dòng 1 mã hoặc ngăn cách bởi dấu phẩy), HOẶC copy trực tiếp nhiều cột từ Excel:\nVD: 60002044\n60000848\t1364\tBa Chỉ Bò Mỹ\tProtein'
                  }
                  style={{
                    width: '100%',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--border-color)',
                    backgroundColor: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                    fontSize: '12.5px',
                    fontFamily: 'monospace'
                  }}
                />

                {parsedDishes.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                    {parsedDishes.slice(0, 12).map((d, idx) => (
                      <span
                        key={`${d.sap_code || d.rk7_code || d.code}-${idx}`}
                        style={{
                          padding: '2px 8px',
                          borderRadius: '12px',
                          backgroundColor: '#E0F2FE',
                          color: '#0369A1',
                          fontSize: '11.5px',
                          fontWeight: 600
                        }}
                      >
                        {d.sap_code || d.rk7_code || d.code}
                        {d.name ? ` · ${d.name}` : ''}
                        {d.override_fields?.kaloGroupCode ? ` [${d.override_fields.kaloGroupCode}]` : ''}
                      </span>
                    ))}
                    {parsedDishes.length > 12 && (
                      <span style={{ fontSize: '11.5px', color: 'var(--text-secondary)', alignSelf: 'center', fontWeight: 600 }}>
                        +{parsedDishes.length - 12} món khác...
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* 3. CHỌN DANH SÁCH NHÀ HÀNG MỤC TIÊU */}
              <div style={{ backgroundColor: 'var(--bg-secondary)', padding: '14px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ fontWeight: 700, fontSize: '13px', color: 'var(--text-primary)' }}>
                    3. Chọn Danh Sách Nhà Hàng Mục Tiêu (Hỗ Trợ Đa Thương Hiệu):
                  </div>
                  <div style={{ fontSize: '12px', fontWeight: 700, color: '#0284C7' }}>
                    Đã chọn: {targetScope === 'CURRENT' && activeHost ? 1 : selectedRestIps.length} nhà hàng
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '16px', marginBottom: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                  {activeHost && (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12.5px', fontWeight: 600 }}>
                      <input
                        type="radio"
                        name="dishTargetScope"
                        checked={targetScope === 'CURRENT'}
                        onChange={() => setTargetScope('CURRENT')}
                      />
                      Nhà hàng đang mở ({getRestaurantDisplayName(selectedRestaurant) || activeHost})
                    </label>
                  )}
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12.5px', fontWeight: 600 }}>
                    <input
                      type="radio"
                      name="dishTargetScope"
                      checked={targetScope === 'MULTI'}
                      onChange={() => setTargetScope('MULTI')}
                    />
                    Chọn nhiều nhà hàng / Dán mã SAP, RK7 / Lọc Brand
                  </label>
                </div>

                {targetScope === 'MULTI' && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 180px', gap: '10px', marginBottom: '8px' }}>
                      <textarea
                        rows={2}
                        value={pastedRestCodes}
                        onChange={(e) => setPastedRestCodes(e.target.value)}
                        placeholder="Dán mã SAP hoặc RK7 nhà hàng (VD: 5003, 4350, 4334)..."
                        style={{
                          padding: '6px 10px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-primary)',
                          color: 'var(--text-primary)',
                          fontSize: '12px'
                        }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <input
                          type="text"
                          value={searchRestName}
                          onChange={(e) => setSearchRestName(e.target.value)}
                          placeholder="Tìm theo tên nhà hàng / IP..."
                          style={{
                            padding: '7px 10px',
                            borderRadius: '6px',
                            border: '1px solid var(--border-color)',
                            backgroundColor: 'var(--bg-primary)',
                            color: 'var(--text-primary)',
                            fontSize: '12.5px'
                          }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                          <span>Khớp: <strong>{matchedRestaurants.length}</strong> nhà hàng</span>
                          <button
                            type="button"
                            onClick={handleToggleSelectAllMatchedRestaurants}
                            style={{
                              border: '1px solid #0284C7',
                              backgroundColor: '#E0F2FE',
                              color: '#0369A1',
                              borderRadius: '4px',
                              padding: '2px 8px',
                              fontWeight: 700,
                              fontSize: '11.5px',
                              cursor: 'pointer'
                            }}
                          >
                            {matchedRestaurants.length > 0 &&
                            matchedRestaurants.every((r) => selectedRestIps.includes(getRestaurantMongoIp(r)))
                              ? `Bỏ chọn (${matchedRestaurants.length})`
                              : `✓ Chọn Tất Cả (${matchedRestaurants.length})`}
                          </button>
                        </div>
                      </div>
                      <select
                        value={selectedBrandFilter}
                        onChange={(e) => setSelectedBrandFilter(e.target.value)}
                        style={{
                          height: '36px',
                          padding: '6px 8px',
                          borderRadius: '6px',
                          border: '1px solid var(--border-color)',
                          backgroundColor: 'var(--bg-primary)',
                          color: 'var(--text-primary)',
                          fontSize: '12.5px',
                          fontWeight: 600
                        }}
                      >
                        <option value="ALL">Tất cả Brand ({availableBrands.length})</option>
                        {availableBrands.map((b) => (
                          <option key={b} value={b}>
                            Brand: {b}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div
                      style={{
                        maxHeight: '190px',
                        overflowY: 'auto',
                        display: 'grid',
                        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                        gap: '6px',
                        backgroundColor: 'var(--bg-primary)',
                        padding: '8px',
                        borderRadius: '6px',
                        border: '1px solid var(--border-color)'
                      }}
                    >
                      {matchedRestaurants.map((r) => {
                        const ip = getRestaurantMongoIp(r);
                        const checked = selectedRestIps.includes(ip);
                        const sap = getRestaurantSap(r);
                        const rk7 = getRestaurantRk7(r);
                        return (
                          <label
                            key={`${sap}-${rk7}-${ip}`}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: '6px',
                              padding: '5px 7px',
                              borderRadius: '5px',
                              border: checked ? '1px solid #0284C7' : '1px solid transparent',
                              backgroundColor: checked ? '#F0F9FF' : 'transparent',
                              cursor: 'pointer',
                              fontSize: '12px'
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleSingleRestaurant(ip)}
                              style={{ marginTop: '2px' }}
                            />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {getRestaurantDisplayName(r)}
                              </div>
                              <div style={{ fontSize: '11px', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                                {r.brand ? `${r.brand} · ` : ''}SAP:{sap || '—'} · {ip}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                      {matchedRestaurants.length === 0 && (
                        <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '16px', color: 'var(--text-muted)', fontSize: '12px' }}>
                          Không có nhà hàng nào khớp bộ lọc.
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* NÚT HÀNH ĐỘNG */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '4px' }}>
                <Button variant="outline" onClick={onClose} disabled={submitting}>
                  Hủy Bỏ
                </Button>
                <Button
                  variant="primary"
                  onClick={handleExecuteNow}
                  isLoading={submitting}
                  leftIcon={<Zap size={15} />}
                  style={{ backgroundColor: '#10B981', borderColor: '#059669' }}
                >
                  ⚡ Đẩy Xuống Nhà Hàng Ngay
                </Button>
                <Button
                  variant="primary"
                  onClick={handleSaveSchedule}
                  isLoading={submitting}
                  leftIcon={<Clock size={15} />}
                  style={{ backgroundColor: '#0284C7', borderColor: '#0369A1' }}
                >
                  {editingJobId !== null ? '💾 Cập Nhật Lịch Hẹn' : '🕒 Lưu Lịch Hẹn Giờ'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* MODAL XEM CHI TIẾT KẾT QUẢ TỪNG NHÀ HÀNG */}
      {viewingResults !== null && (
        <Modal
          isOpen={true}
          onClose={() => setViewingResults(null)}
          title={viewingResultTitle || 'Chi Tiết Kết Quả Xử Lý Món Hàng Loạt'}
          maxWidth="880px"
          footer={
            <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
              <Button variant="outline" onClick={() => setViewingResults(null)}>
                Đóng
              </Button>
            </div>
          }
        >
          <div style={{ maxHeight: '65vh', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '6px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-color)' }}>
                <tr>
                  <th style={{ padding: '8px 10px', textAlign: 'left' }}>Nhà Hàng / Brand</th>
                  <th style={{ padding: '8px 10px', textAlign: 'center', width: '95px' }}>Trạng Thái</th>
                  <th style={{ padding: '8px 10px', textAlign: 'center', width: '80px' }}>Khớp / Sửa</th>
                  <th style={{ padding: '8px 10px', textAlign: 'left' }}>Chi Tiết / Mã Không Có Trong CO</th>
                </tr>
              </thead>
              <tbody>
                {viewingResults.map((r, idx) => (
                  <tr key={`${r.ip}-${idx}`} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '8px 10px' }}>
                      <div style={{ fontWeight: 700 }}>{r.restaurant_name}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                        {r.brand ? `${r.brand} · ` : ''}SAP:{r.sap_code || '—'} · {r.ip}
                      </div>
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                      {r.success ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#059669', fontWeight: 700 }}>
                          <CheckCircle2 size={14} /> OK
                        </span>
                      ) : (
                        <Badge variant="danger">Lỗi</Badge>
                      )}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 700 }}>
                      {r.matched_dishes} / <span style={{ color: '#059669' }}>{r.updated_dishes}</span>
                    </td>
                    <td style={{ padding: '8px 10px', fontSize: '12px' }}>
                      <div>{r.message || r.error}</div>
                      {r.not_found_codes && r.not_found_codes.length > 0 && (
                        <div style={{ fontSize: '11px', color: '#B45309', marginTop: '3px' }}>
                          Chưa có ở CO: {r.not_found_codes.slice(0, 10).join(', ')}
                          {r.not_found_codes.length > 10 ? ` (+${r.not_found_codes.length - 10})` : ''}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </>
  );
};
