'use strict';

const zlib = require('node:zlib');
const { VIEWPORT } = require('./definitions');
const { PALETTE, bannerColors } = require('./svg_html_renderer');

/**
 * Pure zero-dependency deterministic 1024x640 RGBA PNG rasterizer.
 * Uses Node.js built-in zlib + embedded 5x7 ASCII bitmap font (scaled cleanly at 2x)
 * so real, crisp, high-contrast PNG screenshots are generated on every OS without
 * requiring headless Chromium, Canvas, or Pillow.
 */

// Complete crisp 5x7 bitmap font for ASCII 32..126 (each glyph = 7 rows of 5-bit patterns)
const FONT_5X7 = {
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '!': [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  '"': [0x0a, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00],
  '#': [0x0a, 0x1f, 0x0a, 0x0a, 0x1f, 0x0a, 0x00],
  '$': [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
  '&': [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  "'": [0x04, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '*': [0x00, 0x04, 0x15, 0x0e, 0x15, 0x04, 0x00],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
  ',': [0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x08],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  '/': [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  ':': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x0c, 0x00],
  ';': [0x00, 0x0c, 0x0c, 0x00, 0x0c, 0x04, 0x08],
  '<': [0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02],
  '=': [0x00, 0x00, 0x1f, 0x00, 0x1f, 0x00, 0x00],
  '>': [0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08],
  '?': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x00, 0x04],
  '@': [0x0e, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0e],
  'A': [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'B': [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  'C': [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  'D': [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  'E': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  'F': [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  'G': [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  'H': [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  'I': [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  'J': [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  'K': [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  'L': [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  'M': [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  'N': [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  'O': [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'P': [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  'Q': [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  'R': [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  'S': [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  'T': [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  'U': [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'V': [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  'W': [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  'X': [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  'Y': [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  'Z': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '[': [0x0e, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0e],
  '\\': [0x10, 0x08, 0x08, 0x04, 0x02, 0x02, 0x01],
  ']': [0x0e, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0e],
  '^': [0x04, 0x0a, 0x11, 0x00, 0x00, 0x00, 0x00],
  '_': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1f],
  '`': [0x08, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00],
  'a': [0x00, 0x00, 0x0e, 0x01, 0x0f, 0x11, 0x0f],
  'b': [0x10, 0x10, 0x1e, 0x11, 0x11, 0x11, 0x1e],
  'c': [0x00, 0x00, 0x0e, 0x11, 0x10, 0x11, 0x0e],
  'd': [0x01, 0x01, 0x0f, 0x11, 0x11, 0x11, 0x0f],
  'e': [0x00, 0x00, 0x0e, 0x11, 0x1f, 0x10, 0x0e],
  'f': [0x06, 0x08, 0x1c, 0x08, 0x08, 0x08, 0x08],
  'g': [0x00, 0x00, 0x0f, 0x11, 0x0f, 0x01, 0x0e],
  'h': [0x10, 0x10, 0x16, 0x19, 0x11, 0x11, 0x11],
  'i': [0x04, 0x00, 0x0c, 0x04, 0x04, 0x04, 0x0e],
  'j': [0x02, 0x00, 0x06, 0x02, 0x02, 0x12, 0x0c],
  'k': [0x10, 0x10, 0x12, 0x14, 0x18, 0x14, 0x12],
  'l': [0x0c, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  'm': [0x00, 0x00, 0x1a, 0x15, 0x15, 0x15, 0x11],
  'n': [0x00, 0x00, 0x16, 0x19, 0x11, 0x11, 0x11],
  'o': [0x00, 0x00, 0x0e, 0x11, 0x11, 0x11, 0x0e],
  'p': [0x00, 0x00, 0x1e, 0x11, 0x11, 0x1e, 0x10],
  'q': [0x00, 0x00, 0x0f, 0x11, 0x11, 0x0f, 0x01],
  'r': [0x00, 0x00, 0x16, 0x19, 0x10, 0x10, 0x10],
  's': [0x00, 0x00, 0x0f, 0x10, 0x0e, 0x01, 0x1e],
  't': [0x08, 0x08, 0x1c, 0x08, 0x08, 0x09, 0x06],
  'u': [0x00, 0x00, 0x11, 0x11, 0x11, 0x13, 0x0d],
  'v': [0x00, 0x00, 0x11, 0x11, 0x11, 0x0a, 0x04],
  'w': [0x00, 0x00, 0x11, 0x11, 0x15, 0x15, 0x0a],
  'x': [0x00, 0x00, 0x11, 0x0a, 0x04, 0x0a, 0x11],
  'y': [0x00, 0x00, 0x11, 0x11, 0x0f, 0x01, 0x0e],
  'z': [0x00, 0x00, 0x1f, 0x02, 0x04, 0x08, 0x1f],
  '|': [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  '—': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
};

function parseHexColor(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    255,
  ];
}

class Canvas {
  constructor(width, height, bgHex) {
    this.width = width;
    this.height = height;
    this.buf = Buffer.alloc(width * height * 4);
    const [r, g, b, a] = parseHexColor(bgHex);
    for (let i = 0; i < this.buf.length; i += 4) {
      this.buf[i] = r;
      this.buf[i + 1] = g;
      this.buf[i + 2] = b;
      this.buf[i + 3] = a;
    }
  }

  setPixel(x, y, rgba) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    const idx = (iy * this.width + ix) * 4;
    this.buf[idx] = rgba[0];
    this.buf[idx + 1] = rgba[1];
    this.buf[idx + 2] = rgba[2];
    this.buf[idx + 3] = rgba[3];
  }

  fillRect(x, y, w, h, hex) {
    const rgba = parseHexColor(hex);
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const idx = (py * this.width + px) * 4;
        this.buf[idx] = rgba[0];
        this.buf[idx + 1] = rgba[1];
        this.buf[idx + 2] = rgba[2];
        this.buf[idx + 3] = rgba[3];
      }
    }
  }

  fillRoundedRect(x, y, w, h, r, fillHex, strokeHex = null, strokeWidth = 1) {
    const fillRgba = fillHex ? parseHexColor(fillHex) : null;
    const strokeRgba = strokeHex ? parseHexColor(strokeHex) : null;
    const rad = Math.min(r, Math.floor(w / 2), Math.floor(h / 2));
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));

    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const lx = px - x;
        const ly = py - y;
        let dx = 0;
        let dy = 0;
        if (lx < rad) dx = rad - lx;
        else if (lx > w - 1 - rad) dx = lx - (w - 1 - rad);
        if (ly < rad) dy = rad - ly;
        else if (ly > h - 1 - rad) dy = ly - (h - 1 - rad);
        const dist = Math.hypot(dx, dy);
        if (dist > rad + 0.35) continue;

        const onBorder =
          strokeRgba &&
          (lx < strokeWidth ||
            ly < strokeWidth ||
            lx >= w - strokeWidth ||
            ly >= h - strokeWidth ||
            (dx > 0 && dy > 0 && dist >= rad - strokeWidth));

        const chosen = onBorder ? strokeRgba : fillRgba;
        if (!chosen) continue;
        const idx = (py * this.width + px) * 4;
        this.buf[idx] = chosen[0];
        this.buf[idx + 1] = chosen[1];
        this.buf[idx + 2] = chosen[2];
        this.buf[idx + 3] = chosen[3];
      }
    }
  }

  fillCircle(cx, cy, r, fillHex) {
    const rgba = parseHexColor(fillHex);
    const x0 = Math.max(0, Math.floor(cx - r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        if ((px - cx) * (px - cx) + (py - cy) * (py - cy) <= r * r) {
          const idx = (py * this.width + px) * 4;
          this.buf[idx] = rgba[0];
          this.buf[idx + 1] = rgba[1];
          this.buf[idx + 2] = rgba[2];
          this.buf[idx + 3] = rgba[3];
        }
      }
    }
  }

  measureText(text, scale = 2) {
    return String(text).length * (6 * scale);
  }

  drawText(text, x, y, hex, scale = 2, align = 'left') {
    const str = String(text);
    const rgba = parseHexColor(hex);
    const totalW = this.measureText(str, scale);
    let startX = x;
    if (align === 'center') startX = Math.round(x - totalW / 2);
    else if (align === 'right') startX = Math.round(x - totalW);

    for (let ci = 0; ci < str.length; ci++) {
      const ch = str[ci];
      const glyph = FONT_5X7[ch] || FONT_5X7[' '];
      const gx = startX + ci * 6 * scale;
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        for (let col = 0; col < 5; col++) {
          if (bits & (1 << (4 - col))) {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                this.setPixel(gx + col * scale + sx, y + row * scale + sy, rgba);
              }
            }
          }
        }
      }
    }
  }
}

// Standard PNG CRC32 table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgbaBuf) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgbaBuf.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderScreenPng(screen) {
  const { width, height } = VIEWPORT;
  const canvas = new Canvas(width, height, PALETTE.bg);

  // Panels
  for (const el of screen.elements) {
    if (el.kind !== 'panel') continue;
    const { x, y, w, h } = el.bbox;
    if (el.style === 'topbar') {
      canvas.fillRect(x, y, w, h, PALETTE.topbar);
      canvas.fillRect(0, y + h - 1, width, 1, PALETTE.border);
      canvas.fillCircle(28, y + 28, 10, PALETTE.accent);
      canvas.drawText(el.label, 48, y + 20, PALETTE.textPrimary, 2, 'left');
      if (el.subtitle) {
        canvas.drawText(el.subtitle, width - 24, y + 23, PALETTE.textSecondary, 1, 'right');
      }
    } else {
      canvas.fillRect(x, y, w, h, PALETTE.sidebar);
      canvas.fillRoundedRect(x, y, w, h, 0, null, PALETTE.border, 1);
    }
  }

  // Banner
  if (screen.banner) {
    const bc = bannerColors(screen.banner.tone);
    const { x, y, w, h } = screen.banner.bbox;
    canvas.fillRoundedRect(x, y, w, h, 8, bc.bg, bc.border, 2);
    const bannerScale = canvas.measureText(screen.banner.text, 2) <= w - 28 ? 2 : 1;
    const textY = bannerScale === 2 ? y + 15 : y + 19;
    canvas.drawText(screen.banner.text, x + 16, textY, bc.text, bannerScale, 'left');
  }

  // Interactive & content elements
  for (const el of screen.elements) {
    if (el.kind === 'panel') continue;
    const { x, y, w, h } = el.bbox;

    if (el.kind === 'nav_tab') {
      if (el.active) {
        canvas.fillRoundedRect(x, y, w, h, 8, PALETTE.accentSoft, PALETTE.accent, 2);
        canvas.fillRoundedRect(x + 6, y + 10, 4, h - 20, 2, PALETTE.accent);
      }
      const textFill = el.active ? '#5eead4' : PALETTE.textSecondary;
      canvas.drawText(el.label, x + 22, y + Math.round((h - 14) / 2), textFill, 2, 'left');
    } else if (el.kind === 'info_card') {
      canvas.fillRoundedRect(x, y, w, h, 10, PALETTE.surface, PALETTE.border, 2);
      canvas.drawText(el.label, x + 18, y + 20, PALETTE.textPrimary, 2, 'left');
      if (el.value) {
        canvas.drawText(el.value, x + 18, y + 54, PALETTE.textSecondary, 1, 'left');
      }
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

      canvas.fillRoundedRect(x, y, w, h, 10, PALETTE.surface, el.checked ? PALETTE.accent : PALETTE.border, 2);
      canvas.drawText(el.label, textX, y + 18, PALETTE.textPrimary, 2, 'left');
      if (el.description) {
        canvas.drawText(el.description, textX, y + 48, PALETTE.textSecondary, 1, 'left');
      }
      canvas.fillRoundedRect(trackX, trackY, trackW, trackH, 14, el.checked ? PALETTE.toggleOn : PALETTE.toggleOff);
      canvas.fillCircle(knobCx, trackY + 14, 10, PALETTE.knob);
      canvas.drawText(statusLabel, trackX + Math.round(trackW / 2), trackY - 11, statusColor, 1, 'center');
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
      canvas.fillRoundedRect(x, y, w, h, 8, bg, border, 2);
      canvas.drawText(el.label, x + Math.round(w / 2), y + Math.round((h - 14) / 2), fg, 2, 'center');
    }
  }

  return encodePngRgba(width, height, canvas.buf);
}

module.exports = {
  renderScreenPng,
  encodePngRgba,
};
