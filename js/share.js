import { buildShareGoogleMapsUrl } from './maps.js';
import { isSafeImageSrc } from './db.js';

/**
 * Format star rating visually, e.g. "★★★★☆"
 */
export function formatStars(rating) {
  const r = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return '★'.repeat(r) + '☆'.repeat(5 - r);
}

/**
 * Build ready-to-post SNS share text including shop info, memo, optional map link, and hashtags.
 */
export function buildShareText(visit, customHashtags = '#食べ歩き #もぐログ', options = {}) {
  const { includeMapUrl = true } = options || {};
  const ratingNum = Math.max(0, Math.min(5, Math.round(Number(visit?.rating) || 0)));
  const stars = formatStars(ratingNum);
  const mapUrl = includeMapUrl ? buildShareGoogleMapsUrl(visit) : '';
  const areaPart = visit?.area ? `（${visit.area}）` : '';
  const memoTrimmed = String(visit?.memo || '').trim();
  const memoChars = Array.from(memoTrimmed);
  const memoShort = memoChars.length
    ? `${memoChars.slice(0, 90).join('')}${memoChars.length > 90 ? '…' : ''}`
    : '';

  const baseHashtagStr = customHashtags == null ? '' : String(customHashtags).trim();
  const rawBaseTags = baseHashtagStr ? baseHashtagStr.split(/\s+/).filter(Boolean) : [];
  const rawExtraTags = (visit?.tags || [])
    .slice(0, 3)
    .map((t) => String(t || '').replace(/\s+/g, '').trim())
    .filter(Boolean);

  const seenTags = new Set();
  const mergedTags = [];
  for (const raw of [...rawBaseTags, ...rawExtraTags]) {
    const normalized = raw.startsWith('#') ? raw : `#${raw}`;
    const key = normalized.toLowerCase();
    if (normalized.length > 1 && !seenTags.has(key)) {
      seenTags.add(key);
      mergedTags.push(normalized);
    }
  }
  const hashtags = mergedTags.join(' ');
  const name = String(visit?.name || '').trim();

  const lines = [`${name}${areaPart} ${stars} (${ratingNum}/5)`];
  if (visit?.menu) lines.push(`🍽 ${visit.menu}`);
  if (memoShort) lines.push(memoShort);
  if (mapUrl) lines.push(`📍 ${mapUrl}`);
  if (hashtags) lines.push(hashtags);

  return lines.join('\n').trim();
}

export function buildXShareUrl(text) {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`;
}

export function buildLineShareUrl(text) {
  return `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;
}

/**
 * Render an Instagram-ready share card image onto an HTMLCanvasElement.
 * Supports templates: 'editorial' | 'polaroid' | 'night'
 * Supports aspect: 'portrait' (1080x1350) | 'square' (1080x1080)
 */
export async function renderInstagramCard(canvas, visit, options = {}) {
  const { template = 'editorial', aspect = 'portrait' } = options;
  const width = 1080;
  const height = aspect === 'square' ? 1080 : 1350;
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  const palettes = {
    editorial: {
      bg: '#FAF6EF',
      card: '#FFFFFF',
      ink: '#1F1B18',
      muted: '#6E655E',
      accent: '#C84B31',
      badgeBg: '#F4E6DF',
      border: '#E6DDD0'
    },
    polaroid: {
      bg: '#EAE2D6',
      card: '#FFFFFF',
      ink: '#221E1B',
      muted: '#756C64',
      accent: '#346751',
      badgeBg: '#E3EFE9',
      border: '#DCD3C6'
    },
    night: {
      bg: '#161412',
      card: '#211D1A',
      ink: '#FAF6F0',
      muted: '#B6ADA4',
      accent: '#EE6F57',
      badgeBg: '#362622',
      border: '#38312B'
    }
  };

  const p = palettes[template] || palettes.editorial;

  // Background
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, width, height);

  const pad = template === 'polaroid' ? 68 : 56;
  const cardX = pad;
  const cardY = pad;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;

  // Card shadow & body
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.12)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundRect(ctx, cardX, cardY, cardW, cardH, template === 'polaroid' ? 12 : 34);
  ctx.fillStyle = p.card;
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = p.border;
  ctx.lineWidth = 2;
  roundRect(ctx, cardX, cardY, cardW, cardH, template === 'polaroid' ? 12 : 34);
  ctx.stroke();

  // Photo box
  const innerPad = template === 'polaroid' ? 38 : 36;
  const photoX = cardX + innerPad;
  const photoY = cardY + innerPad;
  const photoW = cardW - innerPad * 2;
  const photoH = aspect === 'square' ? Math.round(cardH * 0.56) : Math.round(cardH * 0.58);

  ctx.save();
  roundRect(ctx, photoX, photoY, photoW, photoH, template === 'polaroid' ? 6 : 24);
  ctx.clip();

  if (visit.photos && visit.photos.length > 0) {
    try {
      const img = await loadImage(visit.photos[0]);
      drawCoverImage(ctx, img, photoX, photoY, photoW, photoH);
    } catch {
      drawPhotoFallback(ctx, photoX, photoY, photoW, photoH, p);
    }
  } else {
    drawPhotoFallback(ctx, photoX, photoY, photoW, photoH, p);
  }

  // Subtle bottom gradient inside photo for badge contrast
  const grad = ctx.createLinearGradient(0, photoY + photoH - 140, 0, photoY + photoH);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.52)');
  ctx.fillStyle = grad;
  ctx.fillRect(photoX, photoY + photoH - 140, photoW, 140);

  // Category pill on photo
  if (visit.category) {
    ctx.font = '700 26px "Zen Kaku Gothic New", sans-serif';
    const pillText = visit.category;
    const pillW = ctx.measureText(pillText).width + 40;
    roundRect(ctx, photoX + 24, photoY + 24, pillW, 50, 25);
    ctx.fillStyle = 'rgba(20, 18, 16, 0.72)';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(pillText, photoX + 44, photoY + 58);
  }

  // Date stamp bottom-right of photo
  if (visit.visitDate) {
    ctx.font = '600 24px "DM Mono", monospace';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.textAlign = 'right';
    ctx.fillText(visit.visitDate, photoX + photoW - 26, photoY + photoH - 26);
    ctx.textAlign = 'left';
  }
  ctx.restore();

  // Text section below photo
  let cursorY = photoY + photoH + 62;
  const textX = cardX + innerPad;
  const maxTextW = cardW - innerPad * 2;

  // Star rating + area badge
  ctx.font = '700 32px sans-serif';
  ctx.fillStyle = '#E09117';
  ctx.fillText(formatStars(visit.rating), textX, cursorY);

  const ratingLabel = `${Math.max(0, Math.min(5, Number(visit?.rating) || 0)).toFixed(1)}`;
  ctx.font = '700 28px "DM Mono", monospace';
  ctx.fillStyle = p.ink;
  ctx.fillText(ratingLabel, textX + 180, cursorY);

  if (visit?.area) {
    ctx.font = '600 25px "Zen Kaku Gothic New", sans-serif';
    const areaText = wrapJapaneseText(ctx, `📍 ${visit.area}`, 360 - 36, 1)[0] || '';
    if (areaText) {
      const areaW = Math.min(ctx.measureText(areaText).width + 36, 360);
      roundRect(ctx, cardX + cardW - innerPad - areaW, cursorY - 32, areaW, 44, 22);
      ctx.fillStyle = p.badgeBg;
      ctx.fill();
      ctx.fillStyle = p.accent;
      ctx.fillText(areaText, cardX + cardW - innerPad - areaW + 18, cursorY - 1);
    }
  }

  cursorY += 64;

  // Shop name
  ctx.font = '800 46px "Zen Kaku Gothic New", sans-serif';
  ctx.fillStyle = p.ink;
  const nameLines = wrapJapaneseText(ctx, visit?.name || '名称未設定', maxTextW, 2);
  nameLines.forEach((line) => {
    ctx.fillText(line, textX, cursorY);
    cursorY += 56;
  });

  // Menu highlight
  if (visit?.menu) {
    cursorY += 4;
    ctx.font = '700 28px "Zen Kaku Gothic New", sans-serif';
    ctx.fillStyle = p.accent;
    const menuLines = wrapJapaneseText(ctx, `メニュー：${visit.menu}`, maxTextW, 1);
    ctx.fillText(menuLines[0], textX, cursorY);
    cursorY += 42;
  } else {
    cursorY += 8;
  }

  const footerY = cardY + cardH - 36;
  const dividerY = footerY - 38;

  // Memo excerpt
  if (visit?.memo) {
    ctx.font = '400 27px "Zen Kaku Gothic New", sans-serif';
    ctx.fillStyle = p.muted;
    const availableLines = Math.max(0, Math.floor((dividerY - 14 - cursorY) / 38));
    const maxLines = Math.min(aspect === 'square' ? 2 : 3, availableLines);
    if (maxLines > 0) {
      const memoLines = wrapJapaneseText(ctx, visit.memo, maxTextW, maxLines);
      memoLines.forEach((line) => {
        ctx.fillText(line, textX, cursorY);
        cursorY += 38;
      });
    }
  }

  // Footer branding
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(textX, dividerY);
  ctx.lineTo(cardX + cardW - innerPad, dividerY);
  ctx.stroke();

  ctx.font = '700 22px "Zen Kaku Gothic New", sans-serif';
  ctx.fillStyle = p.accent;
  const brandText = 'もぐログ | 食べ歩きジャーナル';
  const brandW = ctx.measureText(brandText).width;
  ctx.fillText(brandText, textX, footerY);

  const rawTagsLine = (visit?.tags || [])
    .slice(0, 3)
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t : `#${t}`))
    .join(' ');
  const maxTagsW = maxTextW - brandW - 24;
  if (rawTagsLine && maxTagsW > 60) {
    ctx.font = '500 21px "Zen Kaku Gothic New", sans-serif';
    ctx.fillStyle = p.muted;
    const fittedTags = wrapJapaneseText(ctx, rawTagsLine, maxTagsW, 1)[0] || '';
    if (fittedTags) {
      ctx.textAlign = 'right';
      ctx.fillText(fittedTags, cardX + cardW - innerPad, footerY);
      ctx.textAlign = 'left';
    }
  }
}

export function downloadShareCard(canvas, shopName = 'mogulog') {
  const cleaned = String(shopName || 'mogulog')
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  const safeName = cleaned || 'mogulog';
  const link = document.createElement('a');
  link.download = `${safeName}_share_card.png`;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function isIOSDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '');
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1;
}

export async function nativeShareCard(canvas, visit, customHashtags = '#食べ歩き #もぐログ', options = {}) {
  if (typeof navigator === 'undefined' || !navigator.share) {
    throw new Error('このブラウザでは共有シート（Web Share API）に対応していません。画像をダウンロードしてInstagramに投稿してください。');
  }
  const { isIOS = isIOSDevice() } = options || {};
  const text = buildShareText(visit, customHashtags);
  const copyPromise = copyTextSafely(text).catch(() => false);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const mapUrl = buildShareGoogleMapsUrl(visit);

  if (blob) {
    const file = new File([blob], 'mogulog-card.png', { type: 'image/png' });
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      // On iOS, passing title or text alongside files causes apps like LINE/WhatsApp to ignore files.
      const shareData = isIOS ? { files: [file] } : { title: visit.name, text, files: [file] };
      await navigator.share(shareData);
      const copied = await copyPromise;
      return { mode: 'shared', fileCount: 1, copied, filesOnlyTextCopied: isIOS && copied };
    }
  }

  await navigator.share({
    title: visit.name,
    text,
    url: mapUrl
  });
  const copied = await copyPromise;
  return { mode: 'shared', fileCount: 0, copied, filesOnlyTextCopied: false };
}

const MIME_EXT_MAP = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png'
};

function sanitizeBaseFilename(name) {
  const cleaned = String(name || 'mogulog')
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'mogulog';
}

function dataUrlToBlobSync(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  if (mime === 'image/svg+xml') return null;
  const binary = atob(match[2].replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

async function transcodeToJpegBlob(srcOrBlob) {
  if (typeof document === 'undefined') return null;
  let objectUrl = '';
  try {
    const targetSrc = srcOrBlob instanceof Blob ? (objectUrl = URL.createObjectURL(srcOrBlob)) : srcOrBlob;
    const img = await loadImage(targetSrc);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  } catch {
    return null;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export async function photoSrcToFile(src, index = 0, shopName = 'mogulog') {
  if (!isSafeImageSrc(src)) return null;
  const trimmed = String(src).trim();
  const baseName = sanitizeBaseFilename(shopName);
  let blob = null;

  if (/^data:/i.test(trimmed)) {
    try {
      blob = dataUrlToBlobSync(trimmed);
    } catch {
      blob = null;
    }
  }

  if (!blob && typeof fetch === 'function') {
    try {
      const res = await fetch(trimmed);
      if (res.ok) {
        const fetched = await res.blob();
        if (fetched && fetched.size > 0 && /^image\//i.test(fetched.type) && fetched.type !== 'image/svg+xml') {
          blob = fetched;
        }
      }
    } catch {
      // Fallback to canvas re-encode below
    }
  }

  // Convert non-JPEG/PNG formats (e.g. webp/avif) to JPEG so iOS LINE/X extensions accept them reliably
  if (blob && !MIME_EXT_MAP[blob.type?.toLowerCase()]) {
    const transcoded = await transcodeToJpegBlob(blob);
    if (transcoded) blob = transcoded;
  }

  if (!blob && typeof document !== 'undefined') {
    blob = await transcodeToJpegBlob(trimmed);
  }

  if (!blob) return null;
  const mime = MIME_EXT_MAP[blob.type?.toLowerCase()] ? blob.type.toLowerCase() : 'image/jpeg';
  const ext = MIME_EXT_MAP[mime] || '.jpg';
  const finalBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });
  return new File([finalBlob], `${baseName}_${index + 1}${ext}`, { type: mime });
}

export async function prepareSharePhotoFiles(visit, maxPhotos = 4) {
  const safePhotos = (visit?.photos || [])
    .filter((p) => isSafeImageSrc(p))
    .slice(0, Math.max(1, Math.min(4, Number(maxPhotos) || 4)));
  if (!safePhotos.length) return [];
  const settled = await Promise.all(safePhotos.map((src, idx) => photoSrcToFile(src, idx, visit?.name || 'mogulog')));
  return settled.filter(Boolean);
}

function downloadPhotoFiles(files) {
  if (typeof document === 'undefined' || !files.length) return;
  files.forEach((file, idx) => {
    setTimeout(() => {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 2500);
    }, idx * 180);
  });
}

/**
 * Share up to maxPhotos (default 4 for X/Twitter limit) of a visit's original photos
 * via Web Share API Level 2.
 * On iOS, passes { files } only (omitting title/text) because iOS Share Extensions
 * such as LINE and WhatsApp drop attached images when text/title are included together.
 * Copies the share text to the clipboard in parallel so the user can paste it right away.
 */
export async function nativeSharePhotos(visit, text, options = {}) {
  const { maxPhotos = 4, copyText = true, preloadedFiles = null, isIOS = isIOSDevice() } = options || {};

  // Kick off clipboard copy synchronously without awaiting before navigator.share so transient user activation is preserved
  const copyPromise = copyText && text ? copyTextSafely(text).catch(() => false) : Promise.resolve(false);

  const files =
    Array.isArray(preloadedFiles) && preloadedFiles.length > 0
      ? preloadedFiles.slice(0, Math.max(1, Math.min(4, Number(maxPhotos) || 4)))
      : await prepareSharePhotoFiles(visit, maxPhotos);

  if (!files.length) {
    throw new Error('共有できる写真がありません。');
  }

  const buildPayload = (targetFiles) =>
    isIOS ? { files: targetFiles } : { title: visit?.name || 'もぐログ', text, files: targetFiles };

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const canShareAll = !navigator.canShare || navigator.canShare({ files });
    if (canShareAll) {
      try {
        await navigator.share(buildPayload(files));
        const copied = await copyPromise;
        return { mode: 'shared', fileCount: files.length, copied, filesOnlyTextCopied: isIOS && copied };
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        // Retry with cover photo only if multi-file share was rejected by target platform
        if (files.length > 1 && (!navigator.canShare || navigator.canShare({ files: [files[0]] }))) {
          try {
            await navigator.share(buildPayload([files[0]]));
            const copied = await copyPromise;
            return { mode: 'shared', fileCount: 1, copied, filesOnlyTextCopied: isIOS && copied };
          } catch (retryErr) {
            if (retryErr?.name === 'AbortError') throw retryErr;
          }
        }
      }
    }
  }

  downloadPhotoFiles(files);
  const copied = await copyPromise;
  return { mode: 'downloaded', fileCount: files.length, copied, filesOnlyTextCopied: false };
}

export async function copyTextSafely(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document === 'undefined') return false;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    document.body.removeChild(ta);
  }
  return ok;
}

export async function shareBackupJsonFile(jsonText, filename) {
  const blob = new Blob([jsonText], { type: 'application/json' });
  const file = new File([blob], filename, { type: 'application/json' });
  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
    await navigator.share({
      title: 'もぐログ バックアップ',
      text: 'もぐログの食べ歩き記録データ（他端末の「データ・設定 → JSONファイルから復元」で読み込めます）',
      files: [file]
    });
    return 'shared';
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return 'downloaded';
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(String(src || '').trim())) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function drawCoverImage(ctx, img, x, y, w, h) {
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;
  if (imgRatio > boxRatio) {
    sw = img.height * boxRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / boxRatio;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function drawPhotoFallback(ctx, x, y, w, h, palette) {
  ctx.fillStyle = palette.badgeBg;
  ctx.fillRect(x, y, w, h);
  ctx.font = '700 42px sans-serif';
  ctx.fillStyle = palette.accent;
  ctx.textAlign = 'center';
  ctx.fillText('🍽 NO PHOTO', x + w / 2, y + h / 2);
  ctx.textAlign = 'left';
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapJapaneseText(ctx, text, maxWidth, maxLines) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ' '));
  const lines = [];
  let current = '';

  for (const ch of chars) {
    const test = current + ch;
    if (ctx.measureText(test).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
      if (lines.length === maxLines) break;
    } else {
      current = test;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (lines.length === maxLines && current) {
    const lastChars = Array.from(lines[maxLines - 1]);
    lines[maxLines - 1] = lastChars.slice(0, Math.max(1, lastChars.length - 1)).join('') + '…';
  }
  return lines;
}
