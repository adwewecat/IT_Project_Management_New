import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { ChevronDown, Clock, Users, X } from 'lucide-react';
import {
  RecipientSuggestionItem,
  webmailService,
} from '../../services/webmailService';
import { useModalStack } from '../../utils/modalStack';

export interface EmailRecipientInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  inputStyle?: React.CSSProperties;
  autoFocus?: boolean;
  ariaLabel?: string;
}

const AVATAR_PALETTE = [
  '#C2410C',
  '#B45309',
  '#047857',
  '#0F766E',
  '#1D4ED8',
  '#6D28D9',
  '#BE123C',
  '#374151',
];

function getAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

function getInitials(displayName: string, email: string): string {
  const cleanName = (displayName || '').trim();
  if (cleanName) {
    const tokens = cleanName
      .replace(/[(),|[\]-]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 0 && !/^(hcm|hn|its|ops|dcorp|df1)$/i.test(t));
    if (tokens.length >= 2) {
      return (tokens[0][0] + tokens[tokens.length - 1][0]).toUpperCase();
    }
    if (tokens.length === 1 && tokens[0].length >= 2) {
      return tokens[0].slice(0, 2).toUpperCase();
    }
  }
  const local = (email || '').split('@')[0] || 'EM';
  return local.slice(0, 2).toUpperCase();
}

function foldVietnamese(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

interface TokenSlice {
  start: number;
  end: number;
  token: string;
}

function getActiveTokenAtCursor(text: string, cursorPos: number): TokenSlice {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  let start = 0;
  for (let i = safeCursor - 1; i >= 0; i -= 1) {
    if (text[i] === ';' || text[i] === ',') {
      start = i + 1;
      break;
    }
  }
  let end = text.length;
  for (let i = safeCursor; i < text.length; i += 1) {
    if (text[i] === ';' || text[i] === ',') {
      end = i;
      break;
    }
  }
  return {
    start,
    end,
    token: text.slice(start, end).trim(),
  };
}

function extractCompletedEmails(text: string): Set<string> {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const set = new Set<string>();
  text
    .replace(/;/g, ',')
    .split(',')
    .forEach((raw) => {
      const cleaned = raw.trim().toLowerCase();
      if (cleaned && emailRegex.test(cleaned)) {
        set.add(cleaned);
      }
    });
  return set;
}

export const EmailRecipientInput: React.FC<EmailRecipientInputProps> = ({
  value,
  onChange,
  placeholder,
  inputStyle,
  autoFocus,
  ariaLabel,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [recentCache, setRecentCache] = useState<RecipientSuggestionItem[]>([]);
  const [recentItems, setRecentItems] = useState<RecipientSuggestionItem[]>([]);
  const [otherItems, setOtherItems] = useState<RecipientSuggestionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeQuery, setActiveQuery] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState<number>(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<number | null>(null);
  const requestSeqRef = useRef<number>(0);
  const suppressNextOpenRef = useRef<boolean>(false);

  // Đóng dropdown theo LIFO khi bấm Esc (không làm đóng modal soạn mail bên dưới)
  const dropdownZIndex = useModalStack(dropdownOpen, () => setDropdownOpen(false), 1200);

  const getCursorPosition = useCallback((): number => {
    const el = inputRef.current;
    if (el && typeof el.selectionStart === 'number') {
      return el.selectionStart;
    }
    return value.length;
  }, [value.length]);

  const existingSet = useMemo(() => extractCompletedEmails(value), [value]);

  const filteredRecent = useMemo(
    () => recentItems.filter((item) => !existingSet.has(item.email.toLowerCase())),
    [recentItems, existingSet]
  );

  const filteredOther = useMemo(
    () => otherItems.filter((item) => !existingSet.has(item.email.toLowerCase())),
    [otherItems, existingSet]
  );

  const flatSuggestions = useMemo(
    () => [...filteredRecent, ...filteredOther],
    [filteredRecent, filteredOther]
  );

  const fetchSuggestions = useCallback(
    async (queryText: string) => {
      const seq = ++requestSeqRef.current;
      const trimmed = queryText.trim();
      setActiveQuery(trimmed);

      // Lọc ngay từ cache lịch sử gần đây để gõ phím phản hồi tức thì 0ms
      if (recentCache.length > 0) {
        if (!trimmed) {
          setRecentItems(recentCache.slice(0, 10));
        } else {
          const qFold = foldVietnamese(trimmed);
          setRecentItems(
            recentCache
              .filter(
                (i) =>
                  i.email.toLowerCase().includes(qFold) ||
                  foldVietnamese(i.display_name).includes(qFold)
              )
              .slice(0, 10)
          );
        }
      }

      setLoading(true);
      try {
        const res = await webmailService.getRecipientSuggestions(trimmed, 10);
        if (seq !== requestSeqRef.current) return;
        setRecentItems(res.recent || []);
        setOtherItems(res.suggestions || []);
        if (!trimmed) {
          setRecentCache(res.recent || []);
        }
        setHighlightedIdx(0);
      } catch (err) {
        console.error('Lỗi tải gợi ý người nhận webmail:', err);
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [recentCache]
  );

  // Tải sẵn 10 lịch sử gần nhất ngay khi mount
  useEffect(() => {
    webmailService
      .getRecipientSuggestions('', 10)
      .then((res) => {
        setRecentCache(res.recent || []);
        setRecentItems(res.recent || []);
      })
      .catch(() => {
        // Không làm gián đoạn giao diện soạn thư nếu mất kết nối tạm thời
      });
  }, []);

  // Đóng dropdown khi click ra ngoài container
  useEffect(() => {
    if (!dropdownOpen) return undefined;
    const handleOutsideClick = (evt: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(evt.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [dropdownOpen]);

  // Cuộn mục đang được highlight vào tầm nhìn khi dùng phím mũi tên
  useEffect(() => {
    if (!dropdownOpen || !listRef.current) return;
    const activeEl = listRef.current.querySelector(
      `[data-suggestion-idx="${highlightedIdx}"]`
    ) as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIdx, dropdownOpen]);

  const scheduleFetchForToken = useCallback(
    (nextText: string, nextCursor: number, openIfMatched = true) => {
      const slice = getActiveTokenAtCursor(nextText, nextCursor);
      if (debounceRef.current) {
        window.clearTimeout(debounceRef.current);
      }
      if (openIfMatched) {
        setDropdownOpen(true);
      }
      debounceRef.current = window.setTimeout(() => {
        fetchSuggestions(slice.token);
      }, 90);
    },
    [fetchSuggestions]
  );

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, []);

  const handleSelectSuggestion = (item: RecipientSuggestionItem) => {
    const curPos = getCursorPosition();
    const slice = getActiveTokenAtCursor(value, curPos);
    const beforeRaw = value.slice(0, slice.start);
    const afterRaw = value.slice(slice.end).replace(/^[\s;,]+/, '');

    const needsLeadingSpace =
      beforeRaw.length > 0 && !beforeRaw.endsWith(' ') && !beforeRaw.endsWith('\n');
    const insertedPrefix = needsLeadingSpace ? ' ' : '';
    const insertedCore = `${insertedPrefix}${item.email}; `;
    const nextValue = afterRaw ? `${beforeRaw}${insertedCore}${afterRaw}` : `${beforeRaw}${insertedCore}`;

    suppressNextOpenRef.current = true;
    onChange(nextValue);
    setDropdownOpen(false);
    setHighlightedIdx(0);

    // Đưa item vừa chọn lên đầu cache cục bộ cho lần mở sau
    setRecentCache((prev) => {
      const filtered = prev.filter((x) => x.email.toLowerCase() !== item.email.toLowerCase());
      return [{ ...item, source: 'recent' }, ...filtered].slice(0, 20);
    });

    const nextCursor = beforeRaw.length + insertedCore.length;
    window.requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(nextCursor, nextCursor);
      }
      window.setTimeout(() => {
        suppressNextOpenRef.current = false;
      }, 60);
    });
  };

  const handleHideRecentItem = async (
    e: React.MouseEvent<HTMLButtonElement>,
    emailToHide: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const lower = emailToHide.toLowerCase();
    setRecentItems((prev) => prev.filter((x) => x.email.toLowerCase() !== lower));
    setRecentCache((prev) => prev.filter((x) => x.email.toLowerCase() !== lower));
    try {
      await webmailService.hideRecipientSuggestion(emailToHide);
    } catch (err) {
      console.error('Lỗi ẩn gợi ý email:', err);
    }
  };

  const handleInputFocus = () => {
    if (suppressNextOpenRef.current) return;
    const curPos = getCursorPosition();
    const slice = getActiveTokenAtCursor(value, curPos);
    // Chỉ tự mở 10 lịch sử gần nhất khi ô trống hoặc con trỏ đứng ở phần nhập tiếp (token rỗng/chưa là email hoàn chỉnh)
    const isCompleteEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(slice.token);
    if (!isCompleteEmail) {
      setDropdownOpen(true);
      fetchSuggestions(slice.token);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    suppressNextOpenRef.current = false;
    const nextVal = e.target.value;
    const nextCursor = e.target.selectionStart ?? nextVal.length;
    onChange(nextVal);
    scheduleFetchForToken(nextVal, nextCursor, true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!dropdownOpen) {
        const curPos = getCursorPosition();
        const slice = getActiveTokenAtCursor(value, curPos);
        setDropdownOpen(true);
        fetchSuggestions(slice.token);
        return;
      }
      if (flatSuggestions.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % flatSuggestions.length);
      }
      return;
    }

    if (e.key === 'ArrowUp' && dropdownOpen && flatSuggestions.length > 0) {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev - 1 + flatSuggestions.length) % flatSuggestions.length);
      return;
    }

    if ((e.key === 'Enter' || e.key === 'Tab') && dropdownOpen && flatSuggestions.length > 0) {
      const target = flatSuggestions[highlightedIdx] || flatSuggestions[0];
      if (target) {
        e.preventDefault();
        handleSelectSuggestion(target);
      }
    }
  };

  const renderSuggestionRow = (item: RecipientSuggestionItem, globalIdx: number, allowHide: boolean) => {
    const isHighlighted = globalIdx === highlightedIdx;
    const avatarBg = getAvatarColor(item.email);
    const initials = getInitials(item.display_name, item.email);
    const primaryLabel = item.display_name || item.email;

    return (
      <div
        key={`${item.source}_${item.email}`}
        data-suggestion-idx={globalIdx}
        onMouseDown={(e) => {
          // Giữ focus trong input nhưng chưa đóng trước khi click hoàn tất (tránh click xuyên xuống ô Cc bên dưới)
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          handleSelectSuggestion(item);
        }}
        onMouseEnter={() => setHighlightedIdx(globalIdx)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '7px 12px',
          cursor: 'pointer',
          backgroundColor: isHighlighted ? 'rgba(37, 99, 235, 0.1)' : 'transparent',
          borderLeft: isHighlighted ? '3px solid #2563EB' : '3px solid transparent',
          transition: 'background-color 0.1s ease',
        }}
      >
        {/* Avatar chữ cái đầu kiểu Outlook */}
        <div
          style={{
            width: '32px',
            height: '32px',
            borderRadius: '999px',
            backgroundColor: avatarBg,
            color: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '12px',
            fontWeight: 700,
            flexShrink: 0,
            letterSpacing: '0.3px',
          }}
        >
          {initials}
        </div>

        {/* Tên hiển thị & địa chỉ email */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: '13px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {primaryLabel}
          </div>
          <div
            style={{
              fontSize: '11.5px',
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {item.email}
          </div>
        </div>

        {/* Nút xóa khỏi gợi ý gần đây */}
        {allowHide && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => handleHideRecentItem(e, item.email)}
            title="Xóa khỏi gợi ý gần đây"
            style={{
              border: 'none',
              background: 'none',
              padding: '4px',
              borderRadius: '4px',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%' }}>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={handleInputChange}
          onFocus={handleInputFocus}
          onKeyDown={handleKeyDown}
          onClick={() => {
            if (suppressNextOpenRef.current) return;
            const curPos = getCursorPosition();
            const slice = getActiveTokenAtCursor(value, curPos);
            if (!slice.token) {
              setDropdownOpen(true);
              fetchSuggestions('');
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoComplete="off"
          autoFocus={autoFocus}
          className="input-field"
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '7px 32px 7px 10px',
            fontSize: '13px',
            ...inputStyle,
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault();
            if (dropdownOpen) {
              setDropdownOpen(false);
            } else {
              const slice = getActiveTokenAtCursor(value, getCursorPosition());
              setDropdownOpen(true);
              fetchSuggestions(slice.token);
              inputRef.current?.focus();
            }
          }}
          title="Xem 10 người nhận gần đây / gợi ý email"
          style={{
            position: 'absolute',
            right: '6px',
            background: 'none',
            border: 'none',
            color: 'var(--text-secondary)',
            cursor: 'pointer',
            padding: '4px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '4px',
          }}
        >
          <ChevronDown size={14} />
        </button>
      </div>

      {/* Dropdown Gợi ý người nhận To / Cc */}
      {dropdownOpen && (
        <div
          ref={listRef}
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            width: 'min(480px, 100%)',
            marginTop: '4px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '8px',
            boxShadow: '0 10px 25px rgba(0, 0, 0, 0.16)',
            zIndex: dropdownZIndex,
            maxHeight: '340px',
            overflowY: 'auto',
          }}
        >
          {loading && flatSuggestions.length === 0 ? (
            <div style={{ padding: '14px 12px', fontSize: '12.5px', color: 'var(--text-secondary)' }}>
              Đang tìm kiếm gợi ý người nhận...
            </div>
          ) : flatSuggestions.length === 0 ? (
            <div style={{ padding: '14px 12px', fontSize: '12.5px', color: 'var(--text-secondary)' }}>
              {activeQuery
                ? `Không tìm thấy email khớp "${activeQuery}"`
                : 'Chưa có lịch sử người nhận gần đây. Gõ địa chỉ email để gửi.'}
            </div>
          ) : (
            <div style={{ padding: '6px 0' }}>
              {filteredRecent.length > 0 && (
                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '4px 12px 6px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: '#2563EB',
                    }}
                  >
                    <Clock size={12} />
                    <span>
                      {activeQuery ? 'Gửi Gần Đây' : 'Gửi Gần Đây (10 gần nhất)'}
                    </span>
                  </div>
                  {filteredRecent.map((item, idx) => renderSuggestionRow(item, idx, true))}
                </div>
              )}

              {filteredOther.length > 0 && (
                <div
                  style={{
                    marginTop: filteredRecent.length > 0 ? '6px' : 0,
                    paddingTop: filteredRecent.length > 0 ? '6px' : 0,
                    borderTop: filteredRecent.length > 0 ? '1px solid var(--border-color)' : 'none',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '4px 12px 6px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: '#2563EB',
                    }}
                  >
                    <Users size={12} />
                    <span>Gợi Ý Khác</span>
                  </div>
                  {filteredOther.map((item, idx) =>
                    renderSuggestionRow(item, filteredRecent.length + idx, false)
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
