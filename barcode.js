/**
 * ============================================================================
 * GERADOR DE CÓDIGO DE BARRAS PURO (ZERO DEPENDÊNCIAS — 100% OFFLINE)
 *
 * Suporta:
 * - Code 128 (ISO/IEC 15417) com otimização automática Code B / Code C
 * - EAN-13 (GS1 / ISO/IEC 15420) com cálculo e validação de dígito verificador
 * - Exportação vetorial (SVG) com quiet zone e renderização em Canvas (PNG)
 * ============================================================================
 */
(function (global) {
  "use strict";

  // Tabela oficial Code 128 (códigos 0..106) — cada padrão tem 6 larguras (barra/espaço),
  // exceto STOP (106) que tem 7 larguras (13 módulos).
  const CODE128_PATTERNS = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
    "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
    "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
    "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
    "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
    "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
    "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
    "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
    "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
    "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
    "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
    "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
    "114311", "411113", "411311", "113141", "114131", "311141", "411131",
    "211412", // 103: START A
    "211214", // 104: START B
    "211232", // 105: START C
    "2331112", // 106: STOP
  ];

  const CODE_C_SWITCH = 99;
  const CODE_B_SWITCH = 100;
  const START_B = 104;
  const START_C = 105;
  const STOP_CODE = 106;

  // Tabelas oficiais EAN-13 (dígitos 0..9)
  const EAN_L = [
    "0001101", "0011001", "0010011", "0111101", "0100011",
    "0110001", "0101111", "0111011", "0110111", "0001011",
  ];
  const EAN_G = [
    "0100111", "0110011", "0011011", "0100001", "0011101",
    "0111001", "0000101", "0010001", "0001001", "0010111",
  ];
  const EAN_R = [
    "1110010", "1100110", "1101100", "1000010", "1011100",
    "1001110", "1010000", "1000100", "1001000", "1110100",
  ];
  const EAN_PARITY = [
    "LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
    "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL",
  ];

  function escapeXml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Calcula o dígito verificador EAN-13 para 12 dígitos.
   */
  function computeEan13CheckDigit(digits12) {
    const clean = String(digits12 || "").replace(/\D/g, "");
    if (clean.length !== 12) return -1;
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      const d = clean.charCodeAt(i) - 48;
      sum += i % 2 === 0 ? d : d * 3;
    }
    return (10 - (sum % 10)) % 10;
  }

  /**
   * Verifica se uma string de 13 dígitos possui dígito verificador EAN-13 válido.
   */
  function isValidEan13(value) {
    const clean = String(value || "").replace(/\D/g, "");
    if (clean.length !== 13) return false;
    const expected = computeEan13CheckDigit(clean.slice(0, 12));
    return expected === clean.charCodeAt(12) - 48;
  }

  /**
   * Remove acentos e normaliza caracteres fora do ASCII imprimível para Code 128B.
   */
  function sanitizeCode128Text(raw) {
    return String(raw || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7e]/g, "")
      .trim();
  }

  function countLeadingDigits(str, startIdx) {
    let i = startIdx;
    while (i < str.length) {
      const c = str.charCodeAt(i);
      if (c < 48 || c > 57) break;
      i++;
    }
    return i - startIdx;
  }

  /**
   * Codifica texto ASCII imprimível em Code 128 (alternância inteligente B/C).
   */
  function encodeCode128(rawText) {
    const text = sanitizeCode128Text(rawText);
    if (!text) {
      return { error: "Digite um código válido (letras, números ou símbolos ASCII)." };
    }

    const values = [];
    let i = 0;
    let mode = "B";

    // Começa em Code C se houver 4+ dígitos iniciais ou se for 2 dígitos exatos
    const initDigits = countLeadingDigits(text, 0);
    if (initDigits >= 4 || (initDigits === 2 && text.length === 2)) {
      mode = "C";
      values.push(START_C);
    } else {
      mode = "B";
      values.push(START_B);
    }

    while (i < text.length) {
      if (mode === "C") {
        const remDigits = countLeadingDigits(text, i);
        if (remDigits >= 2) {
          values.push(parseInt(text.slice(i, i + 2), 10));
          i += 2;
        } else {
          values.push(CODE_B_SWITCH);
          mode = "B";
        }
      } else {
        const remDigits = countLeadingDigits(text, i);
        // Vale trocar para Code C quando há 4+ dígitos (ou 4+ pares no final)
        if (remDigits >= 6 || (remDigits >= 4 && i + remDigits === text.length)) {
          if (remDigits % 2 === 1) {
            // Consome 1 dígito em B para alinhar pares no final
            values.push(text.charCodeAt(i) - 32);
            i += 1;
          }
          values.push(CODE_C_SWITCH);
          mode = "C";
        } else {
          const code = text.charCodeAt(i) - 32;
          if (code < 0 || code > 94) {
            return { error: "Caractere não suportado no Code 128." };
          }
          values.push(code);
          i += 1;
        }
      }
    }

    // Dígito verificador módulo 103
    let checksum = values[0];
    for (let idx = 1; idx < values.length; idx++) {
      checksum += values[idx] * idx;
    }
    values.push(checksum % 103);
    values.push(STOP_CODE);

    // Expande larguras em bits 0/1
    let bits = "";
    for (let idx = 0; idx < values.length; idx++) {
      const pattern = CODE128_PATTERNS[values[idx]];
      for (let p = 0; p < pattern.length; p++) {
        const isBar = p % 2 === 0;
        const width = pattern.charCodeAt(p) - 48;
        bits += (isBar ? "1" : "0").repeat(width);
      }
    }

    return {
      format: "code128",
      formatLabel: "Code 128",
      text: text,
      bits: bits,
      guardIndices: null,
      quietModules: 10,
    };
  }

  /**
   * Codifica código EAN-13 (aceita 12 dígitos e calcula o 13º, ou valida 13 dígitos).
   */
  function encodeEan13(rawText) {
    const digits = String(rawText || "").replace(/\D/g, "");
    if (digits.length !== 12 && digits.length !== 13) {
      return {
        error: "EAN-13 exige 12 dígitos (calcula o verificador) ou 13 dígitos numéricos.",
        digitsCount: digits.length,
      };
    }

    const base12 = digits.slice(0, 12);
    const expectedCheck = computeEan13CheckDigit(base12);
    let full13 = base12 + String(expectedCheck);
    let warning = null;

    if (digits.length === 13) {
      const givenCheck = digits.charCodeAt(12) - 48;
      if (givenCheck !== expectedCheck) {
        return {
          error:
            "Dígito verificador EAN-13 inválido (informado " +
            givenCheck +
            ", esperado " +
            expectedCheck +
            ").",
          suggestedValue: full13,
          expectedCheck: expectedCheck,
        };
      }
      full13 = digits;
    } else {
      warning = "Dígito verificador calculado automaticamente: " + expectedCheck;
    }

    const firstDigit = full13.charCodeAt(0) - 48;
    const parity = EAN_PARITY[firstDigit];
    const guardSet = new Set();

    let bits = "101"; // Start guard (0..2)
    guardSet.add(0);
    guardSet.add(1);
    guardSet.add(2);

    // 6 dígitos da esquerda (posições 1..6)
    for (let i = 0; i < 6; i++) {
      const d = full13.charCodeAt(i + 1) - 48;
      bits += parity[i] === "L" ? EAN_L[d] : EAN_G[d];
    }

    // Center guard (45..49)
    const centerStart = bits.length;
    bits += "01010";
    for (let g = 0; g < 5; g++) guardSet.add(centerStart + g);

    // 6 dígitos da direita (posições 7..12)
    for (let i = 7; i < 13; i++) {
      const d = full13.charCodeAt(i) - 48;
      bits += EAN_R[d];
    }

    // End guard (92..94)
    const endStart = bits.length;
    bits += "101";
    for (let g = 0; g < 3; g++) guardSet.add(endStart + g);

    return {
      format: "ean13",
      formatLabel: "EAN-13",
      text: full13,
      bits: bits,
      guardSet: guardSet,
      quietModules: 11,
      checkDigit: expectedCheck,
      warning: warning,
    };
  }

  /**
   * Codifica automaticamente ou no formato especificado ("auto" | "code128" | "ean13").
   */
  function encode(text, format) {
    const mode = String(format || "auto").toLowerCase();
    if (mode === "ean13") {
      return encodeEan13(text);
    }
    if (mode === "code128") {
      return encodeCode128(text);
    }
    // Modo auto: usa EAN-13 apenas se for exatamente 13 dígitos com DV válido
    const trimmed = String(text || "").trim();
    if (/^\d{13}$/.test(trimmed) && isValidEan13(trimmed)) {
      return encodeEan13(trimmed);
    }
    return encodeCode128(trimmed);
  }

  /**
   * Agrupa runs contíguos de bits "1" para gerar SVG/Canvas mais leve e nítido.
   */
  function extractBarRuns(bits, guardSet) {
    const runs = [];
    let i = 0;
    while (i < bits.length) {
      if (bits[i] === "1") {
        const start = i;
        const isGuard = guardSet ? guardSet.has(i) : false;
        while (
          i < bits.length &&
          bits[i] === "1" &&
          (guardSet ? guardSet.has(i) === isGuard : true)
        ) {
          i++;
        }
        runs.push({ x: start, w: i - start, isGuard: isGuard });
      } else {
        i++;
      }
    }
    return runs;
  }

  /**
   * Gera string SVG vetorial nítida do código de barras.
   */
  function toSVGString(text, options) {
    const opts = options || {};
    const encoded = encode(text, opts.format || "auto");
    if (encoded.error) {
      throw new Error(encoded.error);
    }

    const moduleW = typeof opts.moduleWidth === "number" ? opts.moduleWidth : 2;
    const barH = typeof opts.height === "number" ? opts.height : 76;
    const showText = opts.showText !== false;
    const quiet = typeof opts.quietModules === "number" ? opts.quietModules : encoded.quietModules;
    const topPad = typeof opts.paddingTop === "number" ? opts.paddingTop : 10;
    const bottomPad = typeof opts.paddingBottom === "number" ? opts.paddingBottom : 8;
    const fontSize = typeof opts.fontSize === "number" ? opts.fontSize : 15;
    const guardExtra = encoded.format === "ean13" && showText ? 8 : 0;
    const textArea = showText ? Math.max(22, fontSize + 8) : 0;

    const totalModules = encoded.bits.length + quiet * 2;
    const svgW = totalModules * moduleW;
    const svgH = topPad + barH + textArea + bottomPad;

    const runs = extractBarRuns(encoded.bits, encoded.guardSet);
    let rects = "";
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      const rx = (quiet + run.x) * moduleW;
      const rw = run.w * moduleW;
      const rh = barH + (run.isGuard ? guardExtra : 0);
      rects +=
        '<rect x="' + rx + '" y="' + topPad + '" width="' + rw + '" height="' + rh + '"/>';
    }

    let textSvg = "";
    if (showText) {
      const textY = topPad + barH + fontSize + 4;
      const fontFamily = "'JetBrains Mono', 'Courier New', monospace";
      if (encoded.format === "ean13") {
        const t = encoded.text;
        const leftGuardX = quiet * moduleW;
        const leftMidX = (quiet + 3 + 21) * moduleW;
        const rightMidX = (quiet + 3 + 42 + 5 + 21) * moduleW;
        textSvg =
          '<g fill="#000000" font-family="' +
          fontFamily +
          '" font-size="' +
          fontSize +
          '" font-weight="700">' +
          '<text x="' +
          (leftGuardX - 4 * moduleW) +
          '" y="' +
          textY +
          '" text-anchor="end">' +
          escapeXml(t[0]) +
          "</text>" +
          '<text x="' +
          leftMidX +
          '" y="' +
          textY +
          '" text-anchor="middle" letter-spacing="1.5">' +
          escapeXml(t.slice(1, 7)) +
          "</text>" +
          '<text x="' +
          rightMidX +
          '" y="' +
          textY +
          '" text-anchor="middle" letter-spacing="1.5">' +
          escapeXml(t.slice(7, 13)) +
          "</text>" +
          "</g>";
      } else {
        textSvg =
          '<text x="' +
          svgW / 2 +
          '" y="' +
          textY +
          '" text-anchor="middle" fill="#000000" font-family="' +
          fontFamily +
          '" font-size="' +
          fontSize +
          '" font-weight="700" letter-spacing="1">' +
          escapeXml(encoded.text) +
          "</text>";
      }
    }

    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
      svgW +
      " " +
      svgH +
      '" shape-rendering="crispEdges" role="img" aria-label="Código de barras ' +
      escapeXml(encoded.formatLabel + " " + encoded.text) +
      '">' +
      '<rect width="100%" height="100%" fill="#ffffff"/>' +
      '<g fill="#000000">' +
      rects +
      "</g>" +
      textSvg +
      "</svg>"
    );
  }

  /**
   * Desenha o código de barras em um elemento <canvas> em alta resolução (para PNG).
   */
  function drawToCanvas(canvas, text, options) {
    const opts = options || {};
    const encoded = encode(text, opts.format || "auto");
    if (encoded.error) {
      throw new Error(encoded.error);
    }

    const scale = typeof opts.scale === "number" ? opts.scale : 4;
    const barH = typeof opts.height === "number" ? opts.height : 140;
    const showText = opts.showText !== false;
    const label = opts.label ? String(opts.label).trim() : "";
    const quiet = typeof opts.quietModules === "number" ? opts.quietModules : encoded.quietModules;
    const padTop = label ? 52 : 28;
    const padBottom = 24;
    const fontSize = typeof opts.fontSize === "number" ? opts.fontSize : 28;
    const guardExtra = encoded.format === "ean13" && showText ? 16 : 0;
    const textArea = showText ? fontSize + 18 : 0;

    const totalModules = encoded.bits.length + quiet * 2;
    const width = Math.max(460, totalModules * scale);
    const offsetX = Math.floor((width - totalModules * scale) / 2);
    const height = padTop + barH + textArea + padBottom;

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    if (label) {
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 20px 'Plus Jakarta Sans', sans-serif";
      ctx.textAlign = "center";
      const truncated = label.length > 44 ? label.slice(0, 41) + "..." : label;
      ctx.fillText(truncated, width / 2, 32);
    }

    const runs = extractBarRuns(encoded.bits, encoded.guardSet);
    ctx.fillStyle = "#000000";
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      const rx = offsetX + (quiet + run.x) * scale;
      const rw = run.w * scale;
      const rh = barH + (run.isGuard ? guardExtra : 0);
      ctx.fillRect(rx, padTop, rw, rh);
    }

    if (showText) {
      const textY = padTop + barH + fontSize + 8;
      ctx.fillStyle = "#000000";
      ctx.font = "700 " + fontSize + "px 'JetBrains Mono', monospace";

      if (encoded.format === "ean13") {
        const t = encoded.text;
        const leftGuardX = offsetX + quiet * scale;
        const leftMidX = offsetX + (quiet + 3 + 21) * scale;
        const rightMidX = offsetX + (quiet + 3 + 42 + 5 + 21) * scale;
        ctx.textAlign = "right";
        ctx.fillText(t[0], leftGuardX - 3 * scale, textY);
        ctx.textAlign = "center";
        ctx.fillText(t.slice(1, 7), leftMidX, textY);
        ctx.fillText(t.slice(7, 13), rightMidX, textY);
      } else {
        ctx.textAlign = "center";
        ctx.fillText(encoded.text, width / 2, textY);
      }
    }

    return encoded;
  }

  global.BarcodeGenerator = {
    encode: encode,
    encodeCode128: encodeCode128,
    encodeEan13: encodeEan13,
    computeEan13CheckDigit: computeEan13CheckDigit,
    isValidEan13: isValidEan13,
    toSVGString: toSVGString,
    drawToCanvas: drawToCanvas,
  };
})(typeof window !== "undefined" ? window : globalThis);
