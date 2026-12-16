/**
 * Sao chep van ban vao clipboard an toan va tuong thich moi moi truong
 * (hoat dong tot tren ca HTTPS, localhost va HTTP qua dia chi IP may chu noi bo)
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  // 1. Thu dung Clipboard API hien dai neu moi truong ho tro (HTTPS hoac localhost)
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      console.warn('navigator.clipboard.writeText that bai, chuyen sang fallback execCommand:', err);
    }
  }

  // 2. Fallback dung textarea + document.execCommand('copy') - tuong thich 100% khi truy cap qua HTTP IP
  const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let textArea: HTMLTextAreaElement | null = null;
  try {
    textArea = document.createElement('textarea');
    textArea.value = text;
    // Dam bao textarea khong lam lech trang, khong gay cuon man hinh va tuong thich trong Modal
    textArea.style.position = 'fixed';
    textArea.style.top = '0';
    textArea.style.left = '0';
    textArea.style.width = '1px';
    textArea.style.height = '1px';
    textArea.style.padding = '0';
    textArea.style.border = 'none';
    textArea.style.outline = 'none';
    textArea.style.boxShadow = 'none';
    textArea.style.background = 'transparent';
    textArea.style.opacity = '0';
    textArea.setAttribute('readonly', '');

    document.body.appendChild(textArea);
    try {
      textArea.focus({ preventScroll: true });
    } catch {
      textArea.focus();
    }
    textArea.select();
    textArea.setSelectionRange(0, text.length);

    const successful = document.execCommand('copy');
    return !!successful;
  } catch (fallbackErr) {
    console.error('Khong the copy vao clipboard qua fallback:', fallbackErr);
    return false;
  } finally {
    if (textArea && textArea.parentNode) {
      textArea.parentNode.removeChild(textArea);
    }
    if (prevActive && document.contains(prevActive)) {
      try {
        prevActive.focus({ preventScroll: true });
      } catch {
        // Bo qua neu element cu khong focus lai duoc
      }
    }
  }
}

/**
 * Sao chep anh vao Clipboard duoi dang bitmap PNG (de dan truc tiep Ctrl+V vao Outlook/Zalo/Teams).
 * Neu trinh duyet khong ho tro ClipboardItem (hoac chay HTTP IP noi bo), tu dong fallback sang copy link anh day du.
 */
export async function copyImageToClipboard(imageUrl: string): Promise<'image' | 'url' | 'failed'> {
  if (!imageUrl) return 'failed';

  const absoluteUrl = imageUrl.startsWith('http')
    ? imageUrl
    : `${window.location.origin}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof (navigator.clipboard as any).write === 'function' &&
    typeof (window as any).ClipboardItem !== 'undefined' &&
    window.isSecureContext
  ) {
    try {
      const resp = await fetch(absoluteUrl);
      const rawBlob = await resp.blob();
      let pngBlob = rawBlob;

      // ClipboardItem tren Chrome/Edge yeu cau dinh dang chuan 'image/png'
      if (rawBlob.type !== 'image/png') {
        pngBlob = await new Promise<Blob>((resolve, reject) => {
          const objUrl = URL.createObjectURL(rawBlob);
          const imgEl = new window.Image();
          imgEl.crossOrigin = 'anonymous';
          imgEl.onload = () => {
            URL.revokeObjectURL(objUrl);
            const canvas = document.createElement('canvas');
            canvas.width = imgEl.naturalWidth || imgEl.width;
            canvas.height = imgEl.naturalHeight || imgEl.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('Canvas context unavailable'));
              return;
            }
            ctx.drawImage(imgEl, 0, 0);
            canvas.toBlob((out) => {
              if (out) resolve(out);
              else reject(new Error('Failed to encode PNG'));
            }, 'image/png');
          };
          imgEl.onerror = () => {
            URL.revokeObjectURL(objUrl);
            reject(new Error('Failed to load image'));
          };
          imgEl.src = objUrl;
        });
      }

      const ClipboardItemCtor = (window as any).ClipboardItem;
      await navigator.clipboard.write([new ClipboardItemCtor({ 'image/png': pngBlob })]);
      return 'image';
    } catch (err) {
      console.warn('Khong copy duoc bitmap anh, fallback sang copy link anh:', err);
    }
  }

  const copiedUrl = await copyToClipboard(absoluteUrl);
  return copiedUrl ? 'url' : 'failed';
}
