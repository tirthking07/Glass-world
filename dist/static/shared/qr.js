/**
 * Lightweight, zero-dependency ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level M, V1–V9).
 * Renders crisp scannable SVG QR codes for UPI payment URIs completely offline.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], factor);
      }
    }
  }
  return res.slice(data.length);
}

// Level M (00) specs for Versions 1..9: [maxBytes, ecPerBlock, blocksGroup1, dataLen1, blocksGroup2, dataLen2, alignCoords]
const SPECS_M = [
  null,
  [14,  10, 1, 16, 0, 0, []],
  [26,  16, 1, 28, 0, 0, [6, 18]],
  [42,  26, 1, 44, 0, 0, [6, 22]],
  [62,  18, 2, 32, 0, 0, [6, 26]],
  [84,  24, 2, 43, 0, 0, [6, 30]],
  [106, 16, 4, 27, 0, 0, [6, 34]],
  [122, 18, 4, 31, 0, 0, [6, 22, 38]],
  [152, 22, 2, 38, 2, 39, [6, 24, 42]],
  [180, 22, 3, 36, 2, 37, [6, 26, 46]],
];

function encodeBytes(text) {
  const bytes = new TextEncoder().encode(text);
  let ver = 1;
  while (ver < SPECS_M.length && bytes.length > SPECS_M[ver][0]) ver++;
  if (ver >= SPECS_M.length) {
    throw new Error("UPI payload too long for QR");
  }
  const [, ecLen, g1Count, g1Data, g2Count, g2Data] = SPECS_M[ver];
  const totalDataCw = g1Count * g1Data + g2Count * g2Data;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8); // V1..9 uses 8-bit length
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalDataCw * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataCw.push(val);
  }
  let padIdx = 0;
  while (dataCw.length < totalDataCw) {
    dataCw.push(padIdx++ % 2 === 0 ? 0xec : 0x11);
  }

  // Split into blocks and compute ECC
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1Count; i++) {
    const blk = dataCw.slice(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, ecLen));
  }
  for (let i = 0; i < g2Count; i++) {
    const blk = dataCw.slice(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, ecLen));
  }

  const interleaved = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) interleaved.push(blk[i]);
    }
  }
  for (let i = 0; i < ecLen; i++) {
    for (const ec of ecBlocks) interleaved.push(ec[i]);
  }

  return { ver, codewords: interleaved };
}

function buildMatrix(ver, codewords) {
  const size = ver * 4 + 17;
  const modules = Array.from({ length: size }, () => new Int8Array(size)); // 0 empty, 1 dark, -1 light
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : -1;
    isFunc[r][c] = 1;
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inBox &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const align = SPECS_M[ver][6];
  for (const rCenter of align) {
    for (const cCenter of align) {
      if (
        (rCenter <= 8 && cCenter <= 8) ||
        (rCenter <= 8 && cCenter >= size - 9) ||
        (rCenter >= size - 9 && cCenter <= 8)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(rCenter + dr, cCenter + dc, dark);
        }
      }
    }
  }

  // Dark module
  setFunc(size - 8, 8, true);

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8][size - 1 - i] = 1;
    isFunc[size - 1 - i][8] = 1;
  }

  // Reserve version info cells (V7+)
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ (((rem >>> 11) & 1) * 0x1f25);
    const verBits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((verBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits zigzag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        if (!isFunc[r][c]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx++;
          }
          modules[r][c] = dark ? 1 : -1;
        }
      }
    }
  }

  // Try mask 0..7 and pick lowest penalty
  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  const applyFormat = (mat, maskId) => {
    const data = (0b00 << 3) | maskId; // ECC M = 00
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537);
    const fmt = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const bit = ((fmt >>> i) & 1) === 1;
      const darkVal = bit ? 1 : -1;
      // Copy 1 (top-left finder: LSB at (0,8) -> MSB at (8,0))
      if (i < 6) mat[i][8] = darkVal;
      else if (i === 6) mat[7][8] = darkVal;
      else if (i === 7) mat[8][8] = darkVal;
      else if (i === 8) mat[8][7] = darkVal;
      else mat[8][14 - i] = darkVal;

      // Copy 2 (top-right + bottom-left: LSB at (8,size-1) -> MSB at (size-1,8))
      if (i < 8) mat[8][size - 1 - i] = darkVal;
      else mat[size - 15 + i][8] = darkVal;
    }
  };

  let bestMat = null;
  let bestPenalty = Infinity;

  for (let m = 0; m < 8; m++) {
    const candidate = modules.map((row, r) =>
      row.map((val, c) => (!isFunc[r][c] && maskFns[m](r, c) ? -val : val))
    );
    applyFormat(candidate, m);
    const penalty = scoreMatrix(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMat = candidate;
    }
  }

  return { size, modules: bestMat };
}

function scoreMatrix(mat, size) {
  let penalty = 0;
  // Rule 1: runs of 5+
  for (let r = 0; r < size; r++) {
    let runColor = 0;
    let runLen = 0;
    for (let c = 0; c < size; c++) {
      if (mat[r][c] === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = mat[r][c];
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = 0;
    let runLen = 0;
    for (let r = 0; r < size; r++) {
      if (mat[r][c] === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = mat[r][c];
        runLen = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }
  return penalty;
}

export function renderQrSvg(text, sizePx = 180) {
  if (!text) return "";
  try {
    const { ver, codewords } = encodeBytes(text);
    const { size, modules } = buildMatrix(ver, codewords);
    const paths = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r][c] === 1) {
          paths.push(`M${c},${r}h1v1h-1z`);
        }
      }
    }
    const vb = size + 4;
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${vb} ${vb}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="UPI Payment QR Code">
        <rect x="-2" y="-2" width="${vb}" height="${vb}" fill="#ffffff"/>
        <path d="${paths.join("")}" fill="#0f172a"/>
      </svg>
    `;
  } catch {
    return "";
  }
}
