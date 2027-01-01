import zlib from 'zlib';

export interface CandleBar {
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface CandlestickChartOptions {
  symbol: string;
  timeframe: string;
  horizon?: string; // 'SHORT_TERM' | 'MEDIUM_TERM' | 'LONG_TERM'
  direction?: 'LONG' | 'SHORT' | 'BULLISH' | 'BEARISH' | 'BUY' | 'SELL';
  strengthPct?: number;
  entryPrice?: number;
  tp1?: number;
  tp2?: number;
  stopLoss?: number;
  support?: number;
  resistance?: number;
  candles: CandleBar[];
  width?: number;
  height?: number;
}

type RGB = [number, number, number];

const FONT_5X7: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  'D': ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  'I': ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  'J': ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  'Q': ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  'V': ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  'W': ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  'X': ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  'Z': ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  '$': ['00100', '01111', '10100', '01110', '00101', '11110', '00100'],
  '|': ['00100', '00100', '00100', '00100', '00100', '00100', '00100'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function formatPriceLabel(price: number): string {
  if (!Number.isFinite(price)) return '0';
  if (price >= 1000) return price.toFixed(1);
  if (price >= 10) return price.toFixed(2);
  if (price >= 1) return price.toFixed(3);
  if (price >= 0.05) return price.toFixed(4);
  return price.toFixed(6).replace(/0+$/, '');
}

export function renderCandlestickPng(opts: CandlestickChartOptions): Buffer {
  const width = opts.width || 960;
  const height = opts.height || 540;
  const bg: RGB = [11, 18, 32]; // #0b1220
  const panelBg: RGB = [15, 23, 42]; // #0f172a
  const borderCol: RGB = [30, 41, 59]; // #1e293b
  const gridCol: RGB = [26, 36, 56];
  const bullCol: RGB = [16, 185, 129]; // #10b981
  const bearCol: RGB = [239, 68, 68]; // #ef4444
  const textLight: RGB = [226, 232, 240];
  const textMuted: RGB = [148, 163, 184];
  const blueCol: RGB = [59, 130, 246];
  const greenTag: RGB = [22, 163, 74];
  const redTag: RGB = [225, 29, 72];
  const amberCol: RGB = [245, 158, 11];

  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    pixels[i * 3] = bg[0];
    pixels[i * 3 + 1] = bg[1];
    pixels[i * 3 + 2] = bg[2];
  }

  const setPx = (x: number, y: number, col: RGB, alpha = 1) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
    const idx = (iy * width + ix) * 3;
    if (alpha >= 0.999) {
      pixels[idx] = col[0];
      pixels[idx + 1] = col[1];
      pixels[idx + 2] = col[2];
    } else {
      const inv = 1 - alpha;
      pixels[idx] = Math.round(pixels[idx] * inv + col[0] * alpha);
      pixels[idx + 1] = Math.round(pixels[idx + 1] * inv + col[1] * alpha);
      pixels[idx + 2] = Math.round(pixels[idx + 2] * inv + col[2] * alpha);
    }
  };

  const fillRect = (x: number, y: number, w: number, h: number, col: RGB, alpha = 1) => {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(width, Math.ceil(x + w));
    const y1 = Math.min(height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        setPx(px, py, col, alpha);
      }
    }
  };

  const drawHLine = (x0: number, x1: number, y: number, col: RGB, dashed = false, alpha = 1) => {
    const iy = Math.round(y);
    if (iy < 0 || iy >= height) return;
    for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(width - 1, Math.ceil(x1)); x++) {
      if (dashed && Math.floor(x / 6) % 2 === 1) continue;
      setPx(x, iy, col, alpha);
    }
  };

  const drawVLine = (x: number, y0: number, y1: number, col: RGB, thickness = 1) => {
    const half = Math.floor(thickness / 2);
    for (let py = Math.max(0, Math.floor(y0)); py <= Math.min(height - 1, Math.ceil(y1)); py++) {
      for (let dx = -half; dx <= half; dx++) {
        setPx(x + dx, py, col);
      }
    }
  };

  const drawText = (text: string, x: number, y: number, col: RGB, scale = 2) => {
    const upper = String(text || '').toUpperCase();
    let cursorX = Math.round(x);
    const startY = Math.round(y);
    for (let i = 0; i < upper.length; i++) {
      const ch = upper[i];
      const glyph = FONT_5X7[ch] || FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        for (let colIdx = 0; colIdx < 5; colIdx++) {
          if (bits[colIdx] === '1') {
            fillRect(cursorX + colIdx * scale, startY + row * scale, scale, scale, col);
          }
        }
      }
      cursorX += 6 * scale;
    }
  };

  const textWidth = (text: string, scale = 2) => Math.max(0, String(text || '').length * 6 * scale - scale);

  // Layout
  const headerH = 58;
  const padLeft = 24;
  const padRight = 136;
  const padTop = headerH + 16;
  const padBottom = 42;
  const plotX = padLeft;
  const plotY = padTop;
  const plotW = width - padLeft - padRight;
  const totalPlotH = height - padTop - padBottom;
  const volH = Math.round(totalPlotH * 0.18);
  const priceH = totalPlotH - volH - 14;
  const volY = plotY + priceH + 14;

  // Header bar
  fillRect(0, 0, width, headerH, panelBg);
  drawHLine(0, width - 1, headerH, borderCol);

  const horizonShort =
    opts.horizon === 'LONG_TERM'
      ? 'LONG-TERM'
      : opts.horizon === 'MEDIUM_TERM'
        ? 'MEDIUM-TERM'
        : 'SHORT-TERM';

  const isBuy =
    opts.direction === 'LONG' ||
    opts.direction === 'BULLISH' ||
    opts.direction === 'BUY';
  const dirLabel = isBuy ? 'LONG' : opts.direction ? 'SHORT' : '';
  const dirColor = isBuy ? bullCol : bearCol;

  const tfDisplay = opts.timeframe === '1M' ? '1MO' : opts.timeframe.toUpperCase();
  const title = `${opts.symbol}  ${tfDisplay}`;
  drawText(title, 22, 18, textLight, 3);
  let badgeX = 22 + textWidth(title, 3) + 18;

  // Horizon badge
  const hBadgeW = textWidth(horizonShort, 2) + 16;
  fillRect(badgeX, 16, hBadgeW, 26, [30, 58, 138], 0.9);
  drawText(horizonShort, badgeX + 8, 22, [191, 219, 254], 2);
  badgeX += hBadgeW + 10;

  // Direction badge
  if (dirLabel) {
    const dBadgeW = textWidth(dirLabel, 2) + 16;
    fillRect(badgeX, 16, dBadgeW, 26, dirColor, 0.25);
    drawHLine(badgeX, badgeX + dBadgeW, 16, dirColor, false, 0.9);
    drawHLine(badgeX, badgeX + dBadgeW, 42, dirColor, false, 0.9);
    drawText(dirLabel, badgeX + 8, 22, dirColor, 2);
    badgeX += dBadgeW + 10;
  }

  // Strength badge
  if (typeof opts.strengthPct === 'number' && Number.isFinite(opts.strengthPct) && opts.strengthPct > 0) {
    const sText = `${Math.round(opts.strengthPct)}%`;
    const sBadgeW = textWidth(sText, 2) + 16;
    fillRect(badgeX, 16, sBadgeW, 26, amberCol, 0.22);
    drawText(sText, badgeX + 8, 22, [253, 224, 71], 2);
  }

  // Candles frame
  fillRect(plotX, plotY, plotW, totalPlotH, [13, 20, 36]);
  drawHLine(plotX, plotX + plotW, plotY, borderCol);
  drawHLine(plotX, plotX + plotW, plotY + priceH, borderCol);
  drawHLine(plotX, plotX + plotW, plotY + totalPlotH, borderCol);
  drawVLine(plotX, plotY, plotY + totalPlotH, borderCol, 1);
  drawVLine(plotX + plotW, plotY, plotY + totalPlotH, borderCol, 1);

  const rawCandles = opts.candles.filter(
    (c) => Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && c.close > 0
  );
  const candles = rawCandles.slice(-42);
  if (candles.length === 0) {
    drawText('NO CANDLE DATA', plotX + plotW / 2 - 80, plotY + priceH / 2, textMuted, 2);
  } else {
    let minP = Math.min(...candles.map((c) => c.low));
    let maxP = Math.max(...candles.map((c) => c.high));

    const extraLevels = [opts.entryPrice, opts.tp1, opts.tp2, opts.stopLoss, opts.support, opts.resistance].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
    );
    // Include overlay levels only if within a reasonable visual band so candles remain clear
    const rawSpan = Math.max(maxP - minP, minP * 0.004);
    for (const lvl of extraLevels) {
      if (lvl >= minP - rawSpan * 1.4 && lvl <= maxP + rawSpan * 1.4) {
        minP = Math.min(minP, lvl);
        maxP = Math.max(maxP, lvl);
      }
    }
    const padSpan = Math.max(maxP - minP, maxP * 0.003) * 0.09;
    minP -= padSpan;
    maxP += padSpan;
    const priceSpan = Math.max(1e-12, maxP - minP);
    const priceToY = (p: number) => plotY + ((maxP - p) / priceSpan) * priceH;

    // Horizontal grid + right Y-axis labels
    const gridSteps = 5;
    for (let i = 0; i <= gridSteps; i++) {
      const frac = i / gridSteps;
      const y = plotY + frac * priceH;
      const priceVal = maxP - frac * priceSpan;
      if (i > 0 && i < gridSteps) {
        drawHLine(plotX + 1, plotX + plotW - 1, y, gridCol, true);
      }
      drawText(formatPriceLabel(priceVal), plotX + plotW + 10, y - 6, textMuted, 1);
    }

    // Volume bars
    const maxVol = Math.max(1e-9, ...candles.map((c) => Number(c.volume) || 0));
    const slotW = plotW / candles.length;
    const bodyW = Math.max(3, Math.floor(slotW * 0.62));

    candles.forEach((c, idx) => {
      const cx = plotX + idx * slotW + slotW / 2;
      const isUp = c.close >= c.open;
      const col = isUp ? bullCol : bearCol;

      // Wick
      const highY = priceToY(c.high);
      const lowY = priceToY(c.low);
      drawVLine(cx, highY, lowY, col, slotW >= 12 ? 2 : 1);

      // Body
      const openY = priceToY(c.open);
      const closeY = priceToY(c.close);
      const topY = Math.min(openY, closeY);
      const rectH = Math.max(2, Math.abs(closeY - openY));
      fillRect(cx - bodyW / 2, topY, bodyW, rectH, col);

      // Highlight last candle slightly
      if (idx === candles.length - 1) {
        fillRect(cx - bodyW / 2 - 1, topY - 1, bodyW + 2, rectH + 2, col, 0.25);
      }

      // Volume
      const vol = Number(c.volume) || 0;
      if (vol > 0) {
        const barH = Math.max(2, (vol / maxVol) * (volH - 4));
        fillRect(cx - bodyW / 2, volY + volH - barH, bodyW, barH, col, 0.45);
      }
    });

    // Helper for level lines + right-side tag pill
    const usedTagYs: number[] = [];
    const drawPriceLevel = (price: number | undefined, label: string, col: RGB, dashed = true) => {
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return;
      if (price < minP || price > maxP) return;
      const y = priceToY(price);
      drawHLine(plotX + 1, plotX + plotW - 1, y, col, dashed, 0.92);

      let tagY = Math.max(plotY + 2, Math.min(plotY + priceH - 18, y - 9));
      for (const prevY of usedTagYs) {
        if (Math.abs(tagY - prevY) < 18) {
          tagY = prevY + 18 <= plotY + priceH - 18 ? prevY + 18 : prevY - 18;
        }
      }
      usedTagYs.push(tagY);

      const tagText = `${label} ${formatPriceLabel(price)}`;
      const tagW = Math.min(padRight - 10, textWidth(tagText, 1) + 12);
      fillRect(plotX + plotW + 6, tagY, tagW, 16, col);
      drawText(tagText, plotX + plotW + 12, tagY + 4, [255, 255, 255], 1);
    };

    const lastPrice = candles[candles.length - 1].close;
    drawPriceLevel(opts.support, 'SUP', [100, 116, 139], true);
    drawPriceLevel(opts.resistance, 'RES', [100, 116, 139], true);
    drawPriceLevel(opts.tp2, 'TP2', [21, 128, 61], true);
    drawPriceLevel(opts.tp1, 'TP1', greenTag, true);
    drawPriceLevel(opts.stopLoss, 'SL', redTag, true);
    drawPriceLevel(opts.entryPrice || lastPrice, 'NOW', blueCol, false);
  }

  // Footer legend
  const footerY = height - 24;
  drawText('VOL', plotX + 4, footerY, textMuted, 1);
  drawText('NOW', plotX + 68, footerY, blueCol, 1);
  drawText('TP1 / TP2', plotX + 128, footerY, greenTag, 1);
  drawText('SL', plotX + 236, footerY, redTag, 1);
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  drawText(stamp, width - padRight - textWidth(stamp, 1) - 4, footerY, textMuted, 1);

  // Encode RGB pixels into PNG scanlines (filter type 0)
  const rawLen = height * (1 + width * 3);
  const raw = Buffer.alloc(rawLen);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0; // no filter
    pixels.copy(raw, rowStart + 1, y * width * 3, (y + 1) * width * 3);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB color type
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, { level: 6 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
