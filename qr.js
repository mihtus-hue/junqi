// Компактный генератор QR-кодов (байтовый режим, коррекция L, версии 1–10).
// Без зависимостей: используется онлайн-клиентом для ссылки-приглашения.
// Наружу отдаёт globalThis.QR = { encode(text) -> { size, get(x,y), version } }.

(function (global) {
  'use strict';

  // версия, всего кодовых слов, данных, ECC на блок, блоков, координаты выравнивания
  var VERSIONS = [
    [1, 26, 19, 7, 1, []],
    [2, 44, 34, 10, 1, [6, 18]],
    [3, 70, 55, 15, 1, [6, 22]],
    [4, 100, 80, 20, 1, [6, 26]],
    [5, 134, 108, 26, 1, [6, 30]],
    [6, 172, 136, 18, 2, [6, 34]],
    [7, 196, 156, 20, 2, [6, 22, 38]],
    [8, 242, 194, 24, 2, [6, 24, 42]],
    [9, 292, 232, 30, 2, [6, 26, 46]],
    [10, 346, 274, 18, 4, [6, 28, 50]],
  ];

  /* ---------- GF(256) и Reed–Solomon ---------- */
  var EXP = new Uint8Array(512);
  var LOG = new Uint8Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function mul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    var poly = [1];
    for (var d = 0; d < degree; d++) {
      var next = new Array(poly.length + 1).fill(0);
      for (var i = 0; i < poly.length; i++) {
        next[i] ^= poly[i];
        next[i + 1] ^= mul(poly[i], EXP[d]);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, degree) {
    var gen = rsGenerator(degree);
    var res = new Array(degree).fill(0);
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ res[0];
      res.shift();
      res.push(0);
      for (var j = 0; j < degree; j++) res[j] ^= mul(gen[j + 1], factor);
    }
    return res;
  }

  /* ---------- кодирование данных ---------- */
  function utf8Bytes(text) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(text));
    var out = [];
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  function pickVersion(byteLen) {
    for (var i = 0; i < VERSIONS.length; i++) {
      var v = VERSIONS[i][0];
      var dataCw = VERSIONS[i][2];
      var countBits = v < 10 ? 8 : 16;
      var needBits = 4 + countBits + byteLen * 8;
      if (Math.ceil(needBits / 8) <= dataCw) return VERSIONS[i];
    }
    return null;
  }

  function buildCodewords(bytes, spec) {
    var version = spec[0], dataCw = spec[2], ecPerBlock = spec[3], blocks = spec[4];
    var bits = [];
    function push(value, len) {
      for (var i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    }
    push(4, 4);                                  // байтовый режим
    push(bytes.length, version < 10 ? 8 : 16);   // длина
    for (var i = 0; i < bytes.length; i++) push(bytes[i], 8);
    var totalBits = dataCw * 8;
    if (bits.length > totalBits) throw new Error('слишком длинные данные для QR');
    // терминатор: до четырёх нулей, затем выравнивание по байту
    for (var t = 0; t < 4 && bits.length < totalBits; t++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    var data = [];
    for (var b = 0; b < bits.length; b += 8) {
      var byte = 0;
      for (var k = 0; k < 8; k++) byte = (byte << 1) | bits[b + k];
      data.push(byte);
    }
    // заполнитель: 0xEC, 0x11, 0xEC, 0x11, ...
    var pad = 0xec;
    while (data.length < dataCw) {
      data.push(pad);
      pad ^= 0xec ^ 0x11;
    }

    // блоки: короткие сначала, затем длинные
    var shortLen = Math.floor(dataCw / blocks);
    var longCount = dataCw % blocks;
    var shortCount = blocks - longCount;
    var dataBlocks = [], ecBlocks = [], pos = 0;
    for (var bi = 0; bi < blocks; bi++) {
      var len = shortLen + (bi >= shortCount ? 1 : 0);
      var chunk = data.slice(pos, pos + len);
      pos += len;
      dataBlocks.push(chunk);
      ecBlocks.push(rsRemainder(chunk, ecPerBlock));
    }

    var out = [];
    var maxLen = Math.max.apply(null, dataBlocks.map(function (d) { return d.length; }));
    for (var c = 0; c < maxLen; c++) {
      for (var d2 = 0; d2 < dataBlocks.length; d2++) {
        if (c < dataBlocks[d2].length) out.push(dataBlocks[d2][c]);
      }
    }
    for (var e = 0; e < ecPerBlock; e++) {
      for (var b2 = 0; b2 < ecBlocks.length; b2++) out.push(ecBlocks[b2][e]);
    }
    return out;
  }

  /* ---------- матрица ---------- */
  function encode(text) {
    var bytes = utf8Bytes(String(text));
    var spec = pickVersion(bytes.length);
    if (!spec) throw new Error('слишком длинная ссылка для QR');
    var version = spec[0];
    var size = 17 + version * 4;
    var modules = [];
    var func = [];
    for (var r = 0; r < size; r++) {
      modules.push(new Array(size).fill(false));
      func.push(new Array(size).fill(false));
    }
    function setFunc(r, c, dark) {
      modules[r][c] = !!dark;
      func[r][c] = true;
    }

    // шаблоны поиска
    function finder(row, col) {
      for (var dr = -1; dr <= 7; dr++) {
        for (var dc = -1; dc <= 7; dc++) {
          var rr = row + dr, cc = col + dc;
          if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
          var inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          var dark = inside && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
          setFunc(rr, cc, dark);
        }
      }
    }
    finder(0, 0);
    finder(0, size - 7);
    finder(size - 7, 0);

    // синхронизация
    for (var t = 8; t < size - 8; t++) {
      setFunc(6, t, t % 2 === 0);
      setFunc(t, 6, t % 2 === 0);
    }

    // выравнивание
    var align = spec[5];
    for (var ai = 0; ai < align.length; ai++) {
      for (var aj = 0; aj < align.length; aj++) {
        var ar = align[ai], ac = align[aj];
        if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue;
        for (var dy = -2; dy <= 2; dy++) {
          for (var dx = -2; dx <= 2; dx++) {
            var dark = Math.max(Math.abs(dy), Math.abs(dx)) !== 1;
            setFunc(ar + dy, ac + dx, dark);
          }
        }
      }
    }

    // тёмный модуль и резерв под формат
    setFunc(size - 8, 8, true);
    for (var i2 = 0; i2 <= 8; i2++) {
      if (i2 !== 6) { setFunc(8, i2, false); setFunc(i2, 8, false); }
    }
    for (var j2 = 0; j2 < 8; j2++) setFunc(8, size - 1 - j2, false);      // верхний правый угол
    for (var j3 = 0; j3 < 7; j3++) setFunc(size - 1 - j3, 8, false);      // нижний левый угол

    // версия (для 7+)
    if (version >= 7) {
      var vinfo = versionInfo(version);
      for (var k2 = 0; k2 < 18; k2++) {
        var bit = ((vinfo >> k2) & 1) === 1;
        var a = size - 11 + (k2 % 3), b3 = Math.floor(k2 / 3);
        setFunc(b3, a, bit);
        setFunc(a, b3, bit);
      }
    }

    // данные
    var codewords = buildCodewords(bytes, spec);
    var bitIndex = 0;
    var upward = true;
    for (var col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (var n = 0; n < size; n++) {
        var row = upward ? size - 1 - n : n;
        for (var d = 0; d < 2; d++) {
          var cc2 = col - d;
          if (func[row][cc2]) continue;
          var darkBit = false;
          if (bitIndex < codewords.length * 8) {
            darkBit = ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) === 1;
          }
          bitIndex++;
          modules[row][cc2] = darkBit;
        }
      }
      upward = !upward;
    }

    // маска 0: (row + col) % 2 === 0
    for (var mr = 0; mr < size; mr++) {
      for (var mc = 0; mc < size; mc++) {
        if (!func[mr][mc] && (mr + mc) % 2 === 0) modules[mr][mc] = !modules[mr][mc];
      }
    }

    // информация формата: уровень L (01), маска 000
    var fmt = formatInfo(0);
    for (var f = 0; f < 15; f++) {
      var fb = ((fmt >> f) & 1) === 1;
      // первый экземпляр вокруг верхнего левого поиска
      if (f <= 5) setFunc(f, 8, fb);
      else if (f === 6) setFunc(7, 8, fb);
      else if (f === 7) setFunc(8, 8, fb);
      else if (f === 8) setFunc(8, 7, fb);
      else setFunc(8, 14 - f, fb);
      // второй экземпляр
      if (f < 8) setFunc(8, size - 1 - f, fb);
      else setFunc(size - 15 + f, 8, fb);
    }

    return {
      size: size,
      version: version,
      get: function (x, y) { return modules[y][x]; },
    };
  }

  function bch(data, poly, polyBits) {
    var value = data << (polyBits - 1);
    while (bitLength(value) >= polyBits) {
      value ^= poly << (bitLength(value) - polyBits);
    }
    return value;
  }

  function bitLength(n) {
    var len = 0;
    while (n) { len++; n >>>= 1; }
    return len;
  }

  function formatInfo(mask) {
    var data = (1 << 3) | mask;           // 01 = уровень L
    return ((data << 10) | bch(data, 0x537, 11)) ^ 0x5412;
  }

  function versionInfo(version) {
    return (version << 12) | bch(version, 0x1f25, 13);
  }

  global.QR = { encode: encode, _versions: VERSIONS };
})(typeof window !== 'undefined' ? window : globalThis);
