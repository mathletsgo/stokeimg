/**
 * ============================================================================
 * PARSER DE LISTA DE SEPARAÇÃO LINX (100% NO NAVEGADOR COM PDF.JS)
 *
 * Extrai:
 *  - Texto reconstruído por coordenadas (x, y) em linhas e colunas
 *  - Detecção dinâmica das colunas do cabeçalho (PRODUTO, CORES, TAM., SKU)
 *    de cada grupo + fallback por separação de 2+ espaços
 *  - Fotos dos produtos via getOperatorList + paintImageXObject (JPEG ~640px, q=0.8)
 *  - Agrupa itens repetidos (mesmo SKU + sufixo) somando quantidade (q)
 * ============================================================================
 */
(function (global) {
  "use strict";

  const GROUP_LABELS = {
    VESTUARIO: "Vestuário",
    CALCADOS: "Calçados",
    ACESSORIOS: "Acessórios",
  };

  // Marcas conhecidas detectadas no nome (ordem evita colisões parciais)
  const BRAND_RULES = [
    { label: "New Era", rx: /\bnew\s+era\b/i },
    { label: "Braziline", rx: /\bbraziline\b/i },
    { label: "Fanatics", rx: /\bfanatics\b/i },
    { label: "Nike", rx: /\bnike\b/i },
    { label: "adidas", rx: /\badidas\b/i },
    { label: "Oxer", rx: /\boxer\b/i },
    { label: "Asics", rx: /\basics\b/i },
    { label: "Puma", rx: /\bpuma\b/i },
    { label: "Adams", rx: /\badams\b/i },
    { label: "NBA", rx: /\bnba\b/i },
  ];

  // Padrões de cabeçalho/rodapé/ruído de página do Linx
  const NOISE_LINE_RX =
    /Linx\s*-\s*Omni|instore\.linxoms|Lista\s+de\s+separa[cç][aã]o|^\s*P[aá]gina\s+\d+|^\s*\d+\s*\/\s*\d+\s*$/i;

  const NOISE_COR_RX =
    /^(Cart[aã]o|Pix|Vale|Cr[eé]dito|D[eé]bito|Boleto|Dinheiro|Centauro|Loja|Entrega|Retira|Pedido|Cliente|,)/i;

  function detectBrand(name) {
    if (!name) return "Outras";
    for (const rule of BRAND_RULES) {
      if (rule.rx.test(name)) return rule.label;
    }
    return "Outras";
  }

  function formatGroup(rawGroup) {
    if (!rawGroup) return "Outros";
    const key = rawGroup
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z]/g, "");
    return GROUP_LABELS[key] || rawGroup;
  }

  /**
   * Separa cor + tamanho quando o tamanho vem colado na cor
   * Ex.: "preto/branco43" -> { cor: "preto/branco", size: "43" }
   *      "branco/pretoúnico" -> { cor: "branco/preto", size: "único" }
   */
  function splitColorAndSize(restText, rawTok) {
    let cor = (restText || "").trim();
    let tok = (rawTok || "").trim();

    cor = cor.replace(/\bCentauro\b/gi, "").replace(/\s{2,}/g, " ").trim();

    // Caso 1: tok contém cor colada com "único" / "unico"
    const gluedUnico = tok.match(/^(.+?)(u[nñ]ico|único)$/i);
    if (gluedUnico && gluedUnico[1].length >= 2 && /[a-zà-ú]/i.test(gluedUnico[1])) {
      cor = (cor ? cor + " " : "") + gluedUnico[1].trim();
      tok = "único";
    } else {
      // Caso 2: tok contém cor colada com tamanho numérico ou faixa (ex: "preto/branco43", "preto39-44")
      const gluedNum = tok.match(/^([a-zà-ú/.\-]{2,}?)(\d{1,2}(?:-\d{1,2})?)$/i);
      if (gluedNum) {
        cor = (cor ? cor + " " : "") + gluedNum[1].trim();
        tok = gluedNum[2];
      } else {
        // Caso 3: cor minúscula colada com letra de tamanho maiúscula
        const gluedLetter = tok.match(/^([a-zà-ú/.\-]{3,}?)(PP|GG|XG|EG|P|M|G)$/);
        if (gluedLetter) {
          cor = (cor ? cor + " " : "") + gluedLetter[1].trim();
          tok = gluedLetter[2];
        }
      }
    }

    if (/^unico$/i.test(tok)) tok = "único";
    cor = cor.replace(/\bCentauro\b/gi, "").replace(/\s+/g, " ").trim();

    return { cor, size: tok };
  }

  /**
   * Reconstrói linhas visuais de uma página usando coordenadas (x, y) do pdf.js.
   * Retorna array de { page, y, minX, text, trimmed, items } ordenados de cima para baixo.
   */
  function buildVisualLines(textContent, pageNum) {
    const rawItems = (textContent.items || [])
      .filter((it) => it && typeof it.str === "string" && it.str.length > 0)
      .map((it) => {
        const tx = it.transform || [1, 0, 0, 1, 0, 0];
        const x = tx[4];
        const y = tx[5];
        const h = Math.abs(tx[3]) || it.height || 10;
        const w = it.width || 0;
        return { str: it.str, x, y, w, h };
      });

    if (!rawItems.length) return [];

    // Ordena por Y descendente (topo -> base em coordenadas PDF), depois X ascendente
    rawItems.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 2.5) return b.y - a.y;
      return a.x - b.x;
    });

    // Agrupa em linhas com tolerância de Y (~3pt)
    const lines = [];
    for (const item of rawItems) {
      let target = null;
      for (let i = lines.length - 1; i >= Math.max(0, lines.length - 5); i--) {
        if (Math.abs(lines[i].y - item.y) <= 3.0) {
          target = lines[i];
          break;
        }
      }
      if (!target) {
        target = { y: item.y, items: [item] };
        lines.push(target);
      } else {
        target.items.push(item);
      }
    }

    return lines
      .map((ln) => {
        ln.items.sort((a, b) => a.x - b.x);
        let text = "";
        let prevEnd = null;
        let minX = Infinity;

        for (const it of ln.items) {
          if (!it.str.trim() && text === "") continue;
          if (it.x < minX) minX = it.x;

          if (prevEnd !== null) {
            const gap = it.x - prevEnd;
            const avgChar = it.h * 0.48 || 4.5;
            if (gap > Math.max(6, avgChar * 1.9)) {
              const spaces = Math.min(20, Math.max(2, Math.round(gap / avgChar)));
              text += " ".repeat(spaces);
            } else if (gap > Math.max(1.2, avgChar * 0.3)) {
              if (!text.endsWith(" ") && !it.str.startsWith(" ")) {
                text += " ";
              }
            }
          }
          text += it.str;
          prevEnd = it.x + it.w;
        }

        return {
          page: pageNum || 1,
          y: ln.y,
          minX: minX === Infinity ? 0 : minX,
          text: text.trimEnd(),
          trimmed: text.trim(),
          items: ln.items,
        };
      })
      .filter((ln) => ln.trimmed.length > 0);
  }

  /**
   * Detecta se uma linha é o cabeçalho de tabela do Linx (PRODUTO / CORES / TAM. / SKU)
   * e retorna os limites X de cada coluna.
   */
  function detectTableHeaderCols(line) {
    const t = line.trimmed.toUpperCase();
    if (!/\bPRODUTO\b/.test(t) || !/\bSKU\b/.test(t)) return null;

    // Agrupa itens próximos da linha de cabeçalho em tokens de coluna com seu x inicial
    const tokens = [];
    for (const it of line.items) {
      const s = it.str.trim();
      if (!s) continue;
      const last = tokens[tokens.length - 1];
      if (last && it.x - last.endX < 10) {
        last.text += (it.x - last.endX > 1.5 ? " " : "") + s;
        last.endX = Math.max(last.endX, it.x + (it.w || s.length * 4));
      } else {
        tokens.push({
          text: s,
          x: it.x,
          endX: it.x + (it.w || s.length * 4),
        });
      }
    }

    const findCol = (rx) => tokens.find((tk) => rx.test(tk.text.toUpperCase()));
    const prod = findCol(/^PRODUTO/);
    const cores = findCol(/^COR/);
    const tam = findCol(/^TAM/);
    const sku = findCol(/^SKU/);
    const pedido = findCol(/^PEDIDO/);
    if (!prod || !sku) return null;

    const sorted = tokens.slice().sort((a, b) => a.x - b.x);
    const nextAfter = (col) => {
      if (!col) return Infinity;
      const nxt = sorted.find((tk) => tk.x > col.x + 8);
      return nxt ? nxt.x : Infinity;
    };

    return {
      prodMin: prod.x - 8,
      prodMax: nextAfter(prod) - 4,
      coresMin: cores ? cores.x - 8 : null,
      coresMax: cores ? nextAfter(cores) - 4 : null,
      tamMin: tam ? tam.x - 8 : null,
      tamMax: tam ? nextAfter(tam) - 4 : null,
      skuMin: sku.x - 8,
      skuMax: nextAfter(sku) - 4,
      pedidoMin: pedido ? pedido.x - 8 : null,
      pedidoMax: pedido ? nextAfter(pedido) - 4 : null,
    };
  }

  /**
   * Extrai o texto de uma linha pertencente a um intervalo [minX, maxX).
   */
  function getColumnText(line, minX, maxX) {
    if (minX === null || minX === undefined) return "";
    const parts = [];
    let prevEnd = null;
    for (const it of line.items) {
      if (it.x < minX || it.x >= maxX) continue;
      const s = it.str;
      if (!s) continue;
      if (prevEnd !== null && it.x - prevEnd > 1.5 && !parts[parts.length - 1].endsWith(" ") && !s.startsWith(" ")) {
        parts.push(" ");
      }
      parts.push(s);
      prevEnd = it.x + (it.w || 0);
    }
    return parts.join("").replace(/\s+/g, " ").trim();
  }

  /**
   * Faz o parse de todas as linhas visuais extraídas de todas as páginas do PDF.
   */
  function parseLinesToRows(allLines) {
    const rows = [];
    let grp = null;
    let cols = null;
    let cur = null;
    let pendingName = null;
    let nameColX = null;

    function finalizeCurrent() {
      if (!cur) return;
      const corFull = [cur.cor, cur.cor2]
        .filter(Boolean)
        .join(" ")
        .replace(/\bCentauro\b/gi, "")
        .replace(/\s+/g, " ")
        .trim();

      const cleanName = cur.name.replace(/\s+/g, " ").trim();
      rows.push({
        page: cur.page || 1,
        y: cur.y,
        grp: cur.grp,
        name: cleanName,
        brand: detectBrand(cleanName),
        cor: corFull,
        tok: cur.tok,
        sku: cur.sku,
        suf: cur.suf,
        ean: cur.ean || "",
        pedido: cur.pedido || "",
      });
      cur = null;
    }

    for (let idx = 0; idx < allLines.length; idx++) {
      const ln = allLines[idx];
      const trimmed = ln.trimmed;

      // 1. Cabeçalho de grupo: "GRUPO: VESTUARIO", "GRUPO: CALCADOS", "GRUPO: ACESSORIOS"
      const gm = trimmed.match(/^GRUPO:\s*(\S+)/i);
      if (gm) {
        finalizeCurrent();
        pendingName = null;
        grp = gm[1].toUpperCase();
        continue;
      }

      // 2. Cabeçalho de tabela (detecta coordenadas X exatas das colunas do grupo)
      const headerCols = detectTableHeaderCols(ln);
      if (headerCols) {
        cols = headerCols;
        nameColX = headerCols.prodMin + 8;
        continue;
      }

      // Ignora ruído de cabeçalho/rodapé (exceto se contiver EAN)
      if (NOISE_LINE_RX.test(trimmed) && !/EAN:/i.test(trimmed)) {
        continue;
      }

      // 3. Linha de EAN
      const eanMatch = trimmed.match(/EAN:\s*(\d+)/i);
      if (eanMatch) {
        if (cur) {
          cur.ean = eanMatch[1];
        }
        pendingName = null;
        continue;
      }

      if (!grp) continue;

      // 4. Verifica se a linha tem um SKU ("XXXXXX YYYYY*")
      const skuColText = cols ? getColumnText(ln, cols.skuMin, cols.skuMax) : trimmed;
      const skuColMatch = skuColText.match(/([0-9A-Z]{6})\s+([0-9A-Z]{5})\*?/);
      const fallbackSkuMatch = !skuColMatch
        ? trimmed.match(/(\S+)\s+([0-9A-Z]{6})\s+([0-9A-Z]{5})\*?/)
        : null;

      if ((skuColMatch || fallbackSkuMatch) && !/EAN/i.test(trimmed) && !/Linx/i.test(trimmed)) {
        finalizeCurrent();

        let sku = "";
        let suf = "";
        let name = "";
        let rawCor = "";
        let rawTok = "";

        if (cols && skuColMatch) {
          sku = skuColMatch[1];
          suf = skuColMatch[2];
          name = getColumnText(ln, cols.prodMin, cols.prodMax);
          rawCor = getColumnText(ln, cols.coresMin, cols.coresMax);
          rawTok = getColumnText(ln, cols.tamMin, cols.tamMax);

          // Caso especial: SKU em linha posterior à do nome
          if (!name && pendingName) {
            name = pendingName.text;
          }
          // Caso especial: tamanho vazio na coluna TAM. mas colado na coluna CORES
          if (!rawTok && rawCor) {
            const sp = splitColorAndSize("", rawCor);
            rawCor = sp.cor;
            rawTok = sp.size;
          } else {
            const sp = splitColorAndSize(rawCor, rawTok);
            rawCor = sp.cor;
            rawTok = sp.size;
          }
        } else {
          // Fallback por separação de 2+ espaços (caso PDF sem cabeçalho de tabela)
          const sm = fallbackSkuMatch || trimmed.match(/(\S+)\s+([0-9A-Z]{6})\s+([0-9A-Z]{5})\*?/);
          sku = sm[2];
          suf = sm[3];
          const beforeSku = trimmed.slice(0, sm.index).trim();
          const parts = beforeSku ? beforeSku.split(/\s{2,}/) : [];
          name = parts[0] || (pendingName ? pendingName.text : "");
          // Se houver "Centauro" nas colunas, pega só o que vier DEPOIS de Centauro (evita duplicar CLASSES)
          const centIdx = parts.findIndex((p) => /^centauro$/i.test(p.trim()));
          const corSource =
            centIdx >= 0 ? parts.slice(centIdx + 1).join(" ") : parts.slice(1).join(" ");
          const sp = splitColorAndSize(corSource, sm[1]);
          rawCor = sp.cor;
          rawTok = sp.size;
        }

        // Extrai nº do pedido (ex.: 1006397632-02) da coluna PEDIDO ou por padrão na linha
        let pedido = "";
        if (cols && cols.pedidoMin !== null) {
          const pCol = getColumnText(ln, cols.pedidoMin, cols.pedidoMax);
          const pm = pCol.match(/\b(\d{7,14}-\d{1,3})\b/);
          if (pm) pedido = pm[1];
        }
        if (!pedido) {
          const pm2 = trimmed.match(/\b(\d{8,14}-\d{1,3})\b/);
          if (pm2) pedido = pm2[1];
        }

        pendingName = null;
        cur = {
          page: ln.page || 1,
          y: ln.y,
          grp,
          nameX: nameColX !== null ? nameColX : ln.minX,
          name,
          cor: rawCor,
          cor2: "",
          tok: rawTok,
          sku,
          suf,
          ean: "",
          pedido,
        };
        continue;
      }

      // 5. Linhas sem SKU: continuação de nome/cor OU nome pendente de produto cujo SKU vem depois
      if (cur && cur.ean) {
        // Produto atual já encerrou no EAN -> pode ser o nome de um próximo produto cujo SKU está em linha posterior
        const prodPart = cols
          ? getColumnText(ln, cols.prodMin, cols.prodMax)
          : trimmed.split(/\s{2,}/)[0];
        if (prodPart && prodPart.length >= 3 && !NOISE_COR_RX.test(prodPart)) {
          if (pendingName) {
            pendingName.text += " " + prodPart;
          } else {
            pendingName = { minX: ln.minX, text: prodPart };
          }
        }
        continue;
      }

      if (!cur) {
        const prodPart = cols
          ? getColumnText(ln, cols.prodMin, cols.prodMax)
          : trimmed.split(/\s{2,}/)[0];
        if (prodPart && prodPart.length >= 3 && !NOISE_COR_RX.test(prodPart)) {
          if (pendingName) pendingName.text += " " + prodPart;
          else pendingName = { minX: ln.minX, text: prodPart };
        }
        continue;
      }

      // Continuação do produto atual (antes do EAN)
      if (cols) {
        const prodCont = getColumnText(ln, cols.prodMin, cols.prodMax);
        const corCont = getColumnText(ln, cols.coresMin, cols.coresMax);
        if (prodCont && !/^Centauro$/i.test(prodCont)) {
          cur.name += " " + prodCont;
        }
        if (corCont && !NOISE_COR_RX.test(corCont) && !/^\d+$/.test(corCont)) {
          cur.cor2 += (cur.cor2 ? " " : "") + corCont;
        }
      } else {
        const dx = ln.minX - cur.nameX;
        const lineCols = trimmed.split(/\s{2,}/);
        if (Math.abs(dx) <= 14) {
          const namePart = lineCols[0].trim();
          if (namePart && !/^Centauro$/i.test(namePart)) {
            cur.name += " " + namePart;
          }
        } else if (dx > 80 && dx < 360) {
          const maybeCor = lineCols[0].trim();
          if (maybeCor && !NOISE_COR_RX.test(maybeCor) && !/^\d+$/.test(maybeCor)) {
            cur.cor2 += (cur.cor2 ? " " : "") + maybeCor;
          }
        }
      }
    }

    finalizeCurrent();
    return rows;
  }

  /**
   * Resolve um objeto de imagem no pdf.js (objs ou commonObjs) com timeout de segurança.
   */
  function getPdfImageObject(page, imgName) {
    return new Promise((resolve) => {
      const store = imgName.startsWith("g_") ? page.commonObjs : page.objs;
      try {
        if (store.has(imgName)) {
          resolve(store.get(imgName));
          return;
        }
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, 3000);
        store.get(imgName, (obj) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(obj || null);
          }
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  /**
   * Converte um objeto de imagem do pdf.js em dataURL JPEG (~640px, qualidade 0.8).
   */
  function imageObjectToJpeg(imgObj, maxDim = 640, quality = 0.8) {
    if (!imgObj) return null;

    const srcW = imgObj.width || (imgObj.bitmap && imgObj.bitmap.width) || 0;
    const srcH = imgObj.height || (imgObj.bitmap && imgObj.bitmap.height) || 0;
    if (srcW < 16 || srcH < 16) return null;

    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = srcW;
    srcCanvas.height = srcH;
    const srcCtx = srcCanvas.getContext("2d");

    if (imgObj.bitmap) {
      srcCtx.drawImage(imgObj.bitmap, 0, 0);
    } else if (imgObj.data) {
      const imageData = srcCtx.createImageData(srcW, srcH);
      const dest = imageData.data;
      const src = imgObj.data;
      const totalPixels = srcW * srcH;

      if (src.length === totalPixels * 4) {
        dest.set(src);
      } else if (src.length === totalPixels * 3) {
        for (let i = 0, j = 0; i < src.length; i += 3, j += 4) {
          dest[j] = src[i];
          dest[j + 1] = src[i + 1];
          dest[j + 2] = src[i + 2];
          dest[j + 3] = 255;
        }
      } else if (src.length === totalPixels) {
        for (let i = 0, j = 0; i < src.length; i++, j += 4) {
          const v = src[i];
          dest[j] = v;
          dest[j + 1] = v;
          dest[j + 2] = v;
          dest[j + 3] = 255;
        }
      } else {
        let p = 0;
        const rowBytes = Math.ceil(srcW / 8);
        for (let y = 0; y < srcH; y++) {
          for (let x = 0; x < srcW; x++) {
            const byte = src[y * rowBytes + (x >> 3)];
            const bit = (byte >> (7 - (x & 7))) & 1;
            const v = bit ? 255 : 0;
            dest[p++] = v;
            dest[p++] = v;
            dest[p++] = v;
            dest[p++] = 255;
          }
        }
      }
      srcCtx.putImageData(imageData, 0, 0);
    } else {
      return null;
    }

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const outCanvas = document.createElement("canvas");
    outCanvas.width = dstW;
    outCanvas.height = dstH;
    const outCtx = outCanvas.getContext("2d");
    outCtx.fillStyle = "#ffffff";
    outCtx.fillRect(0, 0, dstW, dstH);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = "high";
    outCtx.drawImage(srcCanvas, 0, 0, dstW, dstH);

    return outCanvas.toDataURL("image/jpeg", quality);
  }

  function multiplyMatrix(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
  }

  /**
   * Extrai todas as fotos de uma página via getOperatorList + paintImageXObject,
   * rastreando a matriz CTM (save/restore/transform) para saber a posição Y exata
   * de cada imagem na página.
   */
  async function extractPageImages(page, pdfjsLib, pageNum) {
    const OPS = pdfjsLib.OPS;
    const opList = await page.getOperatorList();
    const images = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stack.push(ctm.slice());
        continue;
      }
      if (fn === OPS.restore) {
        ctm = stack.length ? stack.pop() : [1, 0, 0, 1, 0, 0];
        continue;
      }
      if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyMatrix(ctm, args);
        continue;
      }

      let jpeg = null;
      if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintJpegXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        const imgName = args && args[0];
        if (!imgName) continue;
        const imgObj = await getPdfImageObject(page, imgName);
        jpeg = imageObjectToJpeg(imgObj, 640, 0.8);
      } else if (fn === OPS.paintInlineImageXObject) {
        const imgObj = args && args[0];
        jpeg = imageObjectToJpeg(imgObj, 640, 0.8);
      }

      if (jpeg) {
        const y0 = ctm[5];
        const y1 = ctm[5] + ctm[3];
        const topY = Math.max(y0, y1);
        const centerY = (y0 + y1) / 2;
        images.push({
          dataUrl: jpeg,
          page: pageNum || 1,
          topY,
          centerY,
        });
      }
    }

    return images;
  }

  /**
   * Associa cada linha de produto à sua foto usando a página e a posição vertical Y.
   * Se uma página tiver a mesma quantidade de linhas e fotos, faz pareamento 1:1;
   * caso contrário (ex.: 1 produto sem foto no Linx), casa cada foto com a linha
   * de Y mais próximo na mesma página para nunca desalinhar os demais produtos.
   */
  function matchImagesToRows(rows, rawImages) {
    const matched = new Array(rows.length).fill("");
    const pages = new Set();
    rows.forEach((r) => pages.add(r.page || 1));

    let alignedByPosition = false;

    for (const p of pages) {
      const rowIndices = [];
      for (let i = 0; i < rows.length; i++) {
        if ((rows[i].page || 1) === p) rowIndices.push(i);
      }
      const pageImgs = rawImages.filter((im) => (im.page || 1) === p);
      if (!rowIndices.length || !pageImgs.length) continue;

      if (rowIndices.length === pageImgs.length) {
        const sortedImgs = pageImgs.slice().sort((a, b) => b.topY - a.topY);
        for (let k = 0; k < rowIndices.length; k++) {
          matched[rowIndices[k]] = sortedImgs[k].dataUrl;
        }
      } else {
        alignedByPosition = true;
        const pairs = [];
        for (let ri = 0; ri < rowIndices.length; ri++) {
          const row = rows[rowIndices[ri]];
          for (let ii = 0; ii < pageImgs.length; ii++) {
            const img = pageImgs[ii];
            const dist = Math.min(
              Math.abs(row.y - img.topY),
              Math.abs(row.y - img.centerY)
            );
            pairs.push({ ri, ii, dist });
          }
        }
        pairs.sort((a, b) => a.dist - b.dist);

        const usedRows = new Set();
        const usedImgs = new Set();
        const MAX_Y_DIST = 95;

        for (const pair of pairs) {
          if (pair.dist > MAX_Y_DIST) break;
          if (usedRows.has(pair.ri) || usedImgs.has(pair.ii)) continue;
          usedRows.add(pair.ri);
          usedImgs.add(pair.ii);
          matched[rowIndices[pair.ri]] = pageImgs[pair.ii].dataUrl;
        }
      }
    }

    return { matched, alignedByPosition };
  }

  /**
   * Extrai data e hora do cabeçalho do PDF do Linx
   * Ex.: "Lista de separação 03/12/2026 21:41" ou "03/12/2026, 21:41 Linx - Omni In Store"
   */
  function extractPdfDateTime(allLines) {
    const firstPageLines = allLines.filter((ln) => (ln.page || 1) === 1);
    for (const ln of firstPageLines) {
      const m1 = ln.trimmed.match(
        /Lista\s+de\s+separa[cç][aã]o\D*(\d{2}\s*\/\s*\d{2}\s*\/\s*\d{4})[,\s]+(\d{2}\s*:\s*\d{2})/i
      );
      if (m1) {
        return `${m1[1].replace(/\s+/g, "")} ${m1[2].replace(/\s+/g, "")}`;
      }
    }
    for (const ln of firstPageLines) {
      const m2 = ln.trimmed.match(
        /\b(\d{2}\s*\/\s*\d{2}\s*\/\s*\d{4})[,\s]+(\d{2}\s*:\s*\d{2})\b/
      );
      if (m2) {
        return `${m2[1].replace(/\s+/g, "")} ${m2[2].replace(/\s+/g, "")}`;
      }
    }
    // Fallback: data e hora em linhas separadas no topo da página 1
    const page1Text = firstPageLines.map((l) => l.trimmed).join(" ");
    const m3 = page1Text.match(/\b(\d{2}\/\d{2}\/\d{4})[,\s]+(\d{2}:\d{2})\b/);
    return m3 ? `${m3[1]} ${m3[2]}` : "";
  }

  /**
   * Lê um File / ArrayBuffer de PDF do Linx e retorna:
   * { items, images, rawRowCount, rawImageCount, mismatch, alignedByPosition, missingPhotoCount, pdfDateTime, pageCount }
   */
  async function parseLinxPdf(fileOrBuffer, onProgress) {
    const pdfjsLib = global.pdfjsLib;
    if (!pdfjsLib) {
      throw new Error("pdf.js não foi carregado. Verifique sua conexão com a internet.");
    }

    const data =
      fileOrBuffer instanceof ArrayBuffer
        ? new Uint8Array(fileOrBuffer)
        : new Uint8Array(await fileOrBuffer.arrayBuffer());

    const loadingTask = pdfjsLib.getDocument({ data });
    const pdf = await loadingTask.promise;
    const totalPages = pdf.numPages;

    const allLines = [];
    const allRawImages = [];

    for (let p = 1; p <= totalPages; p++) {
      if (typeof onProgress === "function") {
        onProgress({ page: p, totalPages });
      }
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      const pageLines = buildVisualLines(textContent, p);
      allLines.push(...pageLines);

      const pageImages = await extractPageImages(page, pdfjsLib, p);
      allRawImages.push(...pageImages);
    }

    const rows = parseLinesToRows(allLines);
    const pdfDateTime = extractPdfDateTime(allLines);
    const { matched, alignedByPosition } = matchImagesToRows(rows, allRawImages);

    // Deduplica imagens idênticas em memória
    const uniqueImages = [];
    const imgIndexMap = new Map();
    const rowImgIndices = rows.map((_, idx) => {
      const dataUrl = matched[idx] || "";
      if (!dataUrl) return -1;
      if (imgIndexMap.has(dataUrl)) return imgIndexMap.get(dataUrl);
      const newIdx = uniqueImages.length;
      uniqueImages.push(dataUrl);
      imgIndexMap.set(dataUrl, newIdx);
      return newIdx;
    });

    // Agrupa linhas com mesmo SKU + sufixo em um produto só, somando quantidade (q)
    const items = [];
    const keyToIndex = new Map();

    for (let idx = 0; idx < rows.length; idx++) {
      const r = rows[idx];
      const fullCode = `${r.sku} ${r.suf}`;
      if (keyToIndex.has(fullCode)) {
        const existing = items[keyToIndex.get(fullCode)];
        existing.q += 1;
        if (r.pedido && !existing.p.includes(r.pedido)) {
          existing.p.push(r.pedido);
        }
        if (existing.i === -1 && rowImgIndices[idx] >= 0) {
          existing.i = rowImgIndices[idx];
        }
        continue;
      }
      keyToIndex.set(fullCode, items.length);
      items.push({
        n: r.name,
        b: r.brand,
        g: formatGroup(r.grp),
        c: r.cor || "—",
        s: r.tok || "—",
        k: r.sku,
        f: fullCode,
        e: r.ean || "—",
        p: r.pedido ? [r.pedido] : [],
        q: 1,
        i: rowImgIndices[idx],
      });
    }

    const missingPhotoCount = items.filter((it) => it.i === -1).length;

    return {
      items,
      images: uniqueImages,
      rawRowCount: rows.length,
      rawImageCount: allRawImages.length,
      mismatch: allRawImages.length !== rows.length,
      alignedByPosition,
      missingPhotoCount,
      pdfDateTime,
      pageCount: totalPages,
    };
  }

  global.LinxPdfParser = {
    parseLinxPdf,
    buildVisualLines,
    parseLinesToRows,
    matchImagesToRows,
    extractPdfDateTime,
    detectBrand,
    splitColorAndSize,
    formatGroup,
  };
})(typeof window !== "undefined" ? window : globalThis);
