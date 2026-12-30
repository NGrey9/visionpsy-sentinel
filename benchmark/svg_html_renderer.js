'use strict';

const { VIEWPORT } = require('./definitions');

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PALETTE = {
  bg: '#0b1220',
  surface: '#111b2e',
  sidebar: '#0f172a',
  topbar: '#09101d',
  border: '#24344d',
  textPrimary: '#f1f5f9',
  textSecondary: '#94a3b8',
  accent: '#14b8a6',
  accentHover: '#0d9488',
  accentSoft: '#10353b',
  primaryBtn: '#0d9488',
  primaryText: '#ffffff',
  secondaryBtn: '#1e293b',
  secondaryBorder: '#334155',
  dangerBtn: '#dc2626',
  dangerBorder: '#f87171',
  bannerInfoBg: '#0f2942',
  bannerInfoBorder: '#38bdf8',
  bannerInfoText: '#bae6fd',
  bannerWarnBg: '#3b240b',
  bannerWarnBorder: '#f59e0b',
  bannerWarnText: '#fde68a',
  bannerSuccessBg: '#0b352a',
  bannerSuccessBorder: '#10b981',
  bannerSuccessText: '#a7f3d0',
  bannerDangerBg: '#3f1116',
  bannerDangerBorder: '#ef4444',
  bannerDangerText: '#fecaca',
  toggleOff: '#334155',
  toggleOn: '#10b981',
  knob: '#ffffff',
};

function bannerColors(tone) {
  if (tone === 'success') return { bg: PALETTE.bannerSuccessBg, border: PALETTE.bannerSuccessBorder, text: PALETTE.bannerSuccessText };
  if (tone === 'warn') return { bg: PALETTE.bannerWarnBg, border: PALETTE.bannerWarnBorder, text: PALETTE.bannerWarnText };
  if (tone === 'danger') return { bg: PALETTE.bannerDangerBg, border: PALETTE.bannerDangerBorder, text: PALETTE.bannerDangerText };
  return { bg: PALETTE.bannerInfoBg, border: PALETTE.bannerInfoBorder, text: PALETTE.bannerInfoText };
}

/**
 * Render a benchmark screen into deterministic standalone 1024x640 SVG.
 * Includes clean data-ui-* attributes (label, kind, bbox) strictly for visual layout inspection.
 * Note: Ground-truth expected targets are NEVER written into SVG/HTML artifacts.
 */
function renderScreenSvg(screen) {
  const { width, height } = VIEWPORT;
  const parts = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(screen.title)}">`
  );
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${PALETTE.bg}" />`);

  // Render background panels first
  for (const el of screen.elements) {
    if (el.kind !== 'panel') continue;
    const { x, y, w, h } = el.bbox;
    if (el.style === 'topbar') {
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${PALETTE.topbar}" />`);
      parts.push(`<line x1="0" y1="${y + h}" x2="${width}" y2="${y + h}" stroke="${PALETTE.border}" stroke-width="1" />`);
      parts.push(`<circle cx="28" cy="${y + 28}" r="10" fill="${PALETTE.accent}" />`);
      parts.push(`<text x="48" y="${y + 34}" fill="${PALETTE.textPrimary}" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="700">${escapeXml(el.label)}</text>`);
      if (el.subtitle) {
        parts.push(`<text x="${width - 24}" y="${y + 33}" text-anchor="end" fill="${PALETTE.textSecondary}" font-family="Segoe UI, Arial, sans-serif" font-size="13">${escapeXml(el.subtitle)}</text>`);
      }
    } else {
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${PALETTE.sidebar}" stroke="${PALETTE.border}" stroke-width="1" />`);
    }
  }

  // Banner
  if (screen.banner) {
    const bc = bannerColors(screen.banner.tone);
    const { x, y, w, h } = screen.banner.bbox;
    parts.push(`<g data-ui-kind="banner">`);
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${bc.bg}" stroke="${bc.border}" stroke-width="1.5" />`);
    parts.push(`<text x="${x + 16}" y="${y + 27}" fill="${bc.text}" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="600">${escapeXml(screen.banner.text)}</text>`);
    parts.push(`</g>`);
  }

  // Render interactive and content elements
  for (const el of screen.elements) {
    if (el.kind === 'panel') continue;
    const { x, y, w, h } = el.bbox;
    const interactiveAttr = el.interactive ? 'true' : 'false';
    const dataAttrs = `data-ui-kind="${escapeXml(el.kind)}" data-ui-label="${escapeXml(el.label)}" data-ui-interactive="${interactiveAttr}" data-ui-bbox="${x},${y},${w},${h}"`;

    if (el.kind === 'nav_tab') {
      const fill = el.active ? PALETTE.accentSoft : 'transparent';
      const stroke = el.active ? PALETTE.accent : 'transparent';
      const textFill = el.active ? '#5eead4' : PALETTE.textSecondary;
      parts.push(`<g ${dataAttrs}>`);
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5" />`);
      if (el.active) {
        parts.push(`<rect x="${x + 6}" y="${y + 10}" width="4" height="${h - 20}" rx="2" fill="${PALETTE.accent}" />`);
      }
      parts.push(`<text x="${x + 22}" y="${y + Math.round(h / 2) + 5}" fill="${textFill}" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="${el.active ? '700' : '500'}">${escapeXml(el.label)}</text>`);
      parts.push(`</g>`);
    } else if (el.kind === 'info_card') {
      parts.push(`<g ${dataAttrs}>`);
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${PALETTE.surface}" stroke="${PALETTE.border}" stroke-width="1.5" />`);
      parts.push(`<text x="${x + 18}" y="${y + 34}" fill="${PALETTE.textPrimary}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700">${escapeXml(el.label)}</text>`);
      if (el.value) {
        parts.push(`<text x="${x + 18}" y="${y + 66}" fill="${PALETTE.textSecondary}" font-family="Segoe UI, Arial, sans-serif" font-size="14">${escapeXml(el.value)}</text>`);
      }
      parts.push(`</g>`);
    } else if (el.kind === 'toggle') {
      const isMirrored = screen.layout_mode === 'mirrored';
      const trackW = 54;
      const trackH = 28;
      const trackX = isMirrored ? x + 20 : x + w - trackW - 20;
      const trackY = y + Math.round((h - trackH) / 2);
      const knobCx = el.checked ? trackX + trackW - 14 : trackX + 14;
      const textX = isMirrored ? x + 94 : x + 20;
      const statusLabel = el.checked ? 'ON' : 'OFF';
      const statusColor = el.checked ? '#34d399' : '#94a3b8';

      parts.push(`<g ${dataAttrs} data-ui-checked="${el.checked ? 'true' : 'false'}">`);
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${PALETTE.surface}" stroke="${el.checked ? PALETTE.accent : PALETTE.border}" stroke-width="1.5" />`);
      parts.push(`<text x="${textX}" y="${y + 30}" fill="${PALETTE.textPrimary}" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="700">${escapeXml(el.label)}</text>`);
      if (el.description) {
        parts.push(`<text x="${textX}" y="${y + 52}" fill="${PALETTE.textSecondary}" font-family="Segoe UI, Arial, sans-serif" font-size="12">${escapeXml(el.description)}</text>`);
      }
      parts.push(`<rect x="${trackX}" y="${trackY}" width="${trackW}" height="${trackH}" rx="14" fill="${el.checked ? PALETTE.toggleOn : PALETTE.toggleOff}" />`);
      parts.push(`<circle cx="${knobCx}" cy="${trackY + 14}" r="10" fill="${PALETTE.knob}" />`);
      parts.push(`<text x="${trackX + Math.round(trackW / 2)}" y="${trackY - 5}" text-anchor="middle" fill="${statusColor}" font-family="Segoe UI, Arial, sans-serif" font-size="11" font-weight="700">${statusLabel}</text>`);
      parts.push(`</g>`);
    } else if (el.kind === 'button') {
      let bg = PALETTE.secondaryBtn;
      let border = PALETTE.secondaryBorder;
      let fg = PALETTE.textPrimary;
      if (el.variant === 'primary') {
        bg = PALETTE.primaryBtn;
        border = '#2dd4bf';
        fg = PALETTE.primaryText;
      } else if (el.variant === 'danger') {
        bg = PALETTE.dangerBtn;
        border = PALETTE.dangerBorder;
        fg = '#ffffff';
      }
      parts.push(`<g ${dataAttrs} data-ui-variant="${escapeXml(el.variant || 'secondary')}">`);
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${bg}" stroke="${border}" stroke-width="1.5" />`);
      parts.push(`<text x="${x + Math.round(w / 2)}" y="${y + Math.round(h / 2) + 5}" text-anchor="middle" fill="${fg}" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="700">${escapeXml(el.label)}</text>`);
      parts.push(`</g>`);
    }
  }

  parts.push('</svg>');
  return parts.join('\n');
}

function renderScreenHtml(screen, svgMarkup) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeXml(screen.title)} — NovaEdge Node Console</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: ${VIEWPORT.width}px; height: ${VIEWPORT.height}px; overflow: hidden; background: #0b1220; }
    svg { display: block; width: ${VIEWPORT.width}px; height: ${VIEWPORT.height}px; }
  </style>
</head>
<body>
${svgMarkup}
</body>
</html>
`;
}

module.exports = {
  PALETTE,
  bannerColors,
  renderScreenSvg,
  renderScreenHtml,
};
