import { buildGoogleMapsUrl } from './maps.js';

/**
 * Format star rating visually, e.g. "★★★★☆"
 */
export function formatStars(rating) {
  const r = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return '★'.repeat(r) + '☆'.repeat(5 - r);
}

/**
 * Build ready-to-post SNS share text including shop info, memo, map link, and hashtags.
 */
export function buildShareText(visit, customHashtags = '#食べ歩き #もぐログ') {
  const stars = formatStars(visit.rating);
  const mapUrl = buildGoogleMapsUrl(visit);
  const areaPart = visit.area ? `（${visit.area}）` : '';
  const menuPart = visit.menu ? `🍽 ${visit.menu}\n` : '';
  const memoPart = visit.memo ? `${visit.memo.slice(0, 90)}${visit.memo.length > 90 ? '…' : ''}\n` : '';
  const extraTags = (visit.tags || [])
    .slice(0, 3)
    .map((t) => (t.startsWith('#') ? t : `#${t}`))
    .join(' ');
  const hashtags = [customHashtags.trim(), extraTags].filter(Boolean).join(' ');

  return `${visit.name}${areaPart} ${stars} (${visit.rating}/5)\n${menuPart}${memoPart}📍 ${mapUrl}\n${hashtags}`.trim();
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

  const ratingLabel = `${Number(visit.rating).toFixed(1)}`;
  ctx.font = '700 28px "DM Mono", monospace';
  ctx.fillStyle = p.ink;
  ctx.fillText(ratingLabel, textX + 180, cursorY);

  if (visit.area) {
    ctx.font = '600 25px "Zen Kaku Gothic New", sans-serif';
    const areaText = `📍 ${visit.area}`;
    const areaW = Math.min(ctx.measureText(areaText).width + 36, 360);
    roundRect(ctx, cardX + cardW - innerPad - areaW, cursorY - 32, areaW, 44, 22);
    ctx.fillStyle = p.badgeBg;
    ctx.fill();
    ctx.fillStyle = p.accent;
    ctx.fillText(areaText, cardX + cardW - innerPad - areaW + 18, cursorY - 1);
  }

  cursorY += 64;

  // Shop name
  ctx.font = '800 46px "Zen Kaku Gothic New", sans-serif';
  ctx.fillStyle = p.ink;
  const nameLines = wrapJapaneseText(ctx, visit.name || '名称未設定', maxTextW, 2);
  nameLines.forEach((line) => {
    ctx.fillText(line, textX, cursorY);
    cursorY += 56;
  });

  // Menu highlight
  if (visit.menu) {
    cursorY += 4;
    ctx.font = '700 28px "Zen Kaku Gothic New", sans-serif';
    ctx.fillStyle = p.accent;
    const menuLines = wrapJapaneseText(ctx, `メニュー：${visit.menu}`, maxTextW, 1);
    ctx.fillText(menuLines[0], textX, cursorY);
    cursorY += 42;
  } else {
    cursorY += 8;
  }

  // Memo excerpt
  if (visit.memo) {
    ctx.font = '400 27px "Zen Kaku Gothic New", sans-serif';
    ctx.fillStyle = p.muted;
    const maxLines = aspect === 'square' ? 2 : 3;
    const memoLines = wrapJapaneseText(ctx, visit.memo, maxTextW, maxLines);
    memoLines.forEach((line) => {
      ctx.fillText(line, textX, cursorY);
      cursorY += 38;
    });
  }

  // Footer branding
  const footerY = cardY + cardH - 36;
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(textX, footerY - 38);
  ctx.lineTo(cardX + cardW - innerPad, footerY - 38);
  ctx.stroke();

  ctx.font = '700 22px "Zen Kaku Gothic New", sans-serif';
  ctx.fillStyle = p.accent;
  ctx.fillText('もぐログ | 食べ歩きジャーナル', textX, footerY);

  const tagsLine = (visit.tags || [])
    .slice(0, 3)
    .map((t) => (t.startsWith('#') ? t : `#${t}`))
    .join(' ');
  if (tagsLine) {
    ctx.font = '500 21px "Zen Kaku Gothic New", sans-serif';
    ctx.fillStyle = p.muted;
    ctx.textAlign = 'right';
    ctx.fillText(tagsLine, cardX + cardW - innerPad, footerY);
    ctx.textAlign = 'left';
  }
}

export function downloadShareCard(canvas, shopName = 'mogulog') {
  const safeName = (shopName || 'mogulog').replace(/[^\p{L}\p{N}_-]+/gu, '_');
  const link = document.createElement('a');
  link.download = `${safeName}_share_card.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

export async function nativeShareCard(canvas, visit) {
  if (!navigator.share) {
    throw new Error('このブラウザでは共有シート（Web Share API）に対応していません。画像をダウンロードしてInstagramに投稿してください。');
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const file = new File([blob], 'mogulog-card.png', { type: 'image/png' });
  const text = buildShareText(visit);

  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({
      title: visit.name,
      text,
      files: [file]
    });
  } else {
    await navigator.share({
      title: visit.name,
      text,
      url: buildGoogleMapsUrl(visit)
    });
  }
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
  a.click();
  URL.revokeObjectURL(url);
  return 'downloaded';
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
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
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.slice(0, Math.max(1, last.length - 1)) + '…';
  }
  return lines;
}
