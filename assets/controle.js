/* Bancada DualSense (controle.html): diagnóstico ao vivo, calibração gravada no controle e laudo para o cliente.
   WebHID, só por cabo USB (relatório de entrada 0x01, saída 0x02).
   Protocolo baseado no dualshock-tools (MIT): https://github.com/dualshock-tools/dualshock-tools.github.io */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var SONY = 0x054c, MODELS = { 0x0ce6: "DualSense", 0x0df2: "DualSense Edge" };
  var N = 48; // setores de ângulo para a circularidade (igual ao dualshock-tools)
  var L = window.LOJA || {};

  var dev = null, model = "", isEdge = false, serial = "", last = null, frame = 0;
  var S; // estado do diagnóstico deste controle
  function fresh() {
    return { seen: {}, circ: { l: new Array(N).fill(0), r: new Array(N).fill(0) }, trig: { l2: { max: 0, back: false }, r2: { max: 0, back: false } },
      fingers: 0, touchArea: 0, imu0: null, imuMoved: false, center: null, before: null, after: null, status: {} };
  }
  S = fresh();

  // ---------- itens do laudo (os ids são os mesmos que laudo.html entende) ----------
  var ITEMS = [
    ["btn", "Botões"], ["dpad", "Direcional"], ["stl", "Analógico esquerdo"], ["str", "Analógico direito"],
    ["l2", "Gatilho L2"], ["r2", "Gatilho R2"], ["adp", "Gatilhos adaptativos"], ["tp", "Touchpad"],
    ["imu", "Sensor de movimento"], ["vib", "Vibração"], ["led", "Lightbar e LEDs"], ["mic", "Botão e LED do mute"],
    ["bat", "Bateria"], ["usb", "Conector USB-C"], ["edg", "Botões traseiros e Fn (Edge)"]
  ];
  function autoOk(id) { if (!S.status[id]) { S.status[id] = 1; drawChecklist(); } }

  // ---------- botões ----------
  var KEYS = [
    ["triangle", "△"], ["circle", "○"], ["cross", "✕"], ["square", "□"],
    ["up", "↑"], ["right", "→"], ["down", "↓"], ["left", "←"],
    ["l1", "L1"], ["r1", "R1"], ["l2", "L2"], ["r2", "R2"], ["l3", "L3"], ["r3", "R3"],
    ["create", "Create"], ["options", "Options"], ["ps", "PS"], ["touch", "Touch"], ["mute", "Mute"],
    ["fnl", "Fn E", 1], ["fnr", "Fn D", 1], ["pl", "Trás E", 1], ["pr", "Trás D", 1]
  ];
  var DPAD = ["up", "right", "down", "left"];
  function keyList() { return KEYS.filter(function (k) { return isEdge || !k[2]; }); }

  // ---------- leitura do relatório de entrada USB (0x01, sem o id) ----------
  function parse(dv) {
    var b7 = dv.getUint8(7), b8 = dv.getUint8(8), b9 = dv.getUint8(9), hat = b7 & 0x0f;
    function n(v) { return (v - 127.5) / 127.5; }
    function finger(o) {
      var c = dv.getUint8(o), b2 = dv.getUint8(o + 2);
      return { on: !(c & 0x80), x: dv.getUint8(o + 1) | ((b2 & 0x0f) << 8), y: (b2 >> 4) | (dv.getUint8(o + 3) << 4) };
    }
    return {
      lx: n(dv.getUint8(0)), ly: n(dv.getUint8(1)), rx: n(dv.getUint8(2)), ry: n(dv.getUint8(3)),
      l2: dv.getUint8(4), r2: dv.getUint8(5),
      btn: {
        up: hat === 0 || hat === 1 || hat === 7, right: hat >= 1 && hat <= 3, down: hat >= 3 && hat <= 5, left: hat >= 5 && hat <= 7,
        square: !!(b7 & 0x10), cross: !!(b7 & 0x20), circle: !!(b7 & 0x40), triangle: !!(b7 & 0x80),
        l1: !!(b8 & 1), r1: !!(b8 & 2), l2: !!(b8 & 4), r2: !!(b8 & 8), create: !!(b8 & 0x10), options: !!(b8 & 0x20), l3: !!(b8 & 0x40), r3: !!(b8 & 0x80),
        ps: !!(b9 & 1), touch: !!(b9 & 2), mute: !!(b9 & 4), fnl: !!(b9 & 0x10), fnr: !!(b9 & 0x20), pl: !!(b9 & 0x40), pr: !!(b9 & 0x80)
      },
      gyro: [dv.getInt16(15, true), dv.getInt16(17, true), dv.getInt16(19, true)],
      acc: [dv.getInt16(21, true), dv.getInt16(23, true), dv.getInt16(25, true)],
      f1: finger(32), f2: finger(36), bat: battery(dv.getUint8(52))
    };
  }
  function battery(b) {
    var lvl = Math.min((b & 0x0f) * 10 + 5, 100), st = b >> 4;
    if (st === 0) return { pct: lvl, txt: lvl + "% (na bateria)" };
    if (st === 1) return { pct: lvl, txt: lvl + "% · carregando" };
    if (st === 2) return { pct: 100, txt: "100% · carga completa" };
    if (st === 15) return { pct: 0, txt: "descarregada · carregando" };
    return { pct: null, txt: "erro na bateria (código " + st + ")" };
  }

  // ---------- circularidade (erro RMS em %, como o dualshock-tools) ----------
  function addCirc(arr, x, y) {
    var r = Math.hypot(x, y);
    if (r < 0.2) return;
    var i = Math.round((Math.atan2(y, x) + Math.PI) / (2 * Math.PI) * N) % N;
    if (r > arr[i]) arr[i] = r;
  }
  function circError(arr) {
    var v = arr.filter(function (r) { return r > 0.5; });
    if (v.length < N - 4) return null; // volta incompleta
    var s = v.reduce(function (a, r) { return a + (r - 1) * (r - 1); }, 0);
    return Math.sqrt(s / v.length) * 100;
  }
  function coverage(arr) { return arr.filter(function (r) { return r > 0.6; }).length / N; }

  // ---------- desenho ----------
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888"; }
  function drawStick(cv, x, y, arr, dz) {
    var c = cv.getContext("2d"), w = cv.width, R = w * 0.42, cx = w / 2, cy = w / 2;
    c.clearRect(0, 0, w, w);
    c.lineWidth = 3; c.strokeStyle = css("--line");
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R); c.stroke();
    if (arr.some(function (r) { return r > 0; })) {
      c.beginPath();
      for (var i = 0; i <= N; i++) {
        var a = (i % N) / N * 2 * Math.PI - Math.PI, r = arr[i % N] || 0;
        var px = cx + Math.cos(a) * r * R, py = cy + Math.sin(a) * r * R;
        if (i) c.lineTo(px, py); else c.moveTo(px, py);
      }
      c.fillStyle = "color-mix(in srgb, " + css("--brand") + " 22%, transparent)";
      c.fill(); c.lineWidth = 2; c.strokeStyle = css("--brand"); c.stroke();
    }
    if (dz) { c.beginPath(); c.setLineDash([6, 6]); c.strokeStyle = css("--warn"); c.arc(cx, cy, Math.max(2, dz / 100 * R), 0, Math.PI * 2); c.stroke(); c.setLineDash([]); }
    c.fillStyle = css("--err");
    c.beginPath(); c.arc(cx + x * R, cy + y * R, 14, 0, Math.PI * 2); c.fill();
  }
  function drawTouch(f1, f2) {
    var cv = $("cv-touch"), c = cv.getContext("2d");
    c.clearRect(0, 0, cv.width, cv.height);
    [f1, f2].forEach(function (f, i) {
      if (!f.on) return;
      c.fillStyle = i ? css("--ok") : css("--brand");
      c.beginPath(); c.arc(f.x / 1920 * cv.width, f.y / 1080 * cv.height, 34, 0, Math.PI * 2); c.fill();
    });
  }
  function pct(v) { return v == null ? "—" : v.toFixed(1) + "%"; }

  // registra a cada relatório (~250/s): um toque rápido no botão cabe entre dois quadros da tela
  function track(d) {
    addCirc(S.circ.l, d.lx, d.ly); addCirc(S.circ.r, d.rx, d.ry);
    keyList().forEach(function (k) { if (d.btn[k[0]]) S.seen[k[0]] = true; });
    ["l2", "r2"].forEach(function (t) {
      var T = S.trig[t];
      if (d[t] > T.max) T.max = d[t];
      if (T.max >= 250 && d[t] <= 2 && !T.back) { T.back = true; autoOk(t); }
    });
    var nf = (d.f1.on ? 1 : 0) + (d.f2.on ? 1 : 0);
    if (nf > S.fingers) { S.fingers = nf; if (nf >= 2) autoOk("tp"); }
    if (!S.imu0) S.imu0 = d.gyro.slice();
    if (!S.imuMoved && d.gyro.some(function (g, i) { return Math.abs(g - S.imu0[i]) > 3000; })) { S.imuMoved = true; autoOk("imu"); }
  }

  function render() {
    frame = 0;
    var d = last; if (!d) return;
    // analógicos
    var dz = S.center || {};
    drawStick($("cv-l"), d.lx, d.ly, S.circ.l, dz.l && dz.l.dz);
    drawStick($("cv-r"), d.rx, d.ry, S.circ.r, dz.r && dz.r.dz);
    $("nums-l").textContent = "X " + d.lx.toFixed(3) + " · Y " + d.ly.toFixed(3);
    $("nums-r").textContent = "X " + d.rx.toFixed(3) + " · Y " + d.ry.toFixed(3);
    $("circ-l").textContent = pct(circError(S.circ.l));
    $("circ-r").textContent = pct(circError(S.circ.r));
    if (range.on) {
      var p = Math.round(Math.min(coverage(S.circ.l), coverage(S.circ.r)) * 100);
      $("range-bar").style.width = p + "%"; $("range-txt").textContent = p + "%";
      if (p >= 90) $("btn-range-done").disabled = false;
    }
    // botões
    var keys = keyList(), nOk = 0;
    keys.forEach(function (k) {
      var on = !!d.btn[k[0]], el = $("key-" + k[0]);
      if (S.seen[k[0]]) nOk++;
      if (el) { el.classList.toggle("on", on); el.classList.toggle("ok", !!S.seen[k[0]]); el.setAttribute("aria-pressed", String(!!S.seen[k[0]])); }
    });
    $("keys-count").textContent = nOk + " de " + keys.length + " testados";
    var main = keys.filter(function (k) { return !k[2] && DPAD.indexOf(k[0]) < 0; });
    if (main.every(function (k) { return S.seen[k[0]]; })) autoOk("btn");
    if (DPAD.every(function (k) { return S.seen[k]; })) autoOk("dpad");
    if (isEdge && keys.filter(function (k) { return k[2]; }).every(function (k) { return S.seen[k[0]]; })) autoOk("edg");
    if (S.seen.mute) autoOk("mic");
    // gatilhos
    ["l2", "r2"].forEach(function (t) {
      $("bar-" + t).style.width = (d[t] / 255 * 100) + "%";
      $("val-" + t).textContent = d[t] + " · máx " + S.trig[t].max;
    });
    // touchpad
    var nf = (d.f1.on ? 1 : 0) + (d.f2.on ? 1 : 0);
    drawTouch(d.f1, d.f2);
    $("touch-info").textContent = nf + (nf === 1 ? " dedo" : " dedos") + " · máx " + S.fingers;
    // movimento
    $("imu-info").textContent = S.imuMoved ? "movimento detectado ✓" : "gire o controle";
    var rows = [["Giro X", d.gyro[0]], ["Giro Y", d.gyro[1]], ["Giro Z", d.gyro[2]], ["Acel X", d.acc[0]], ["Acel Y", d.acc[1]], ["Acel Z", d.acc[2]]];
    rows.forEach(function (r, i) {
      var w = Math.min(50, Math.abs(r[1]) / 32768 * 50), bar = $("imu-b" + i);
      bar.style.width = w + "%"; bar.style.left = (r[1] < 0 ? 50 - w : 50) + "%";
      $("imu-v" + i).textContent = r[1];
    });
    $("i-bat").textContent = d.bat.txt;
  }

  // ---------- WebHID ----------
  function featSize(id) {
    var cols = (dev && dev.collections) || [];
    for (var i = 0; i < cols.length; i++) {
      var fr = cols[i].featureReports || [];
      for (var j = 0; j < fr.length; j++) if (fr[j].reportId === id && fr[j].items && fr[j].items[0]) return fr[j].items[0].reportCount;
    }
    return 0;
  }
  function sendFeat(id, data) {
    var buf = new Uint8Array(featSize(id) || data.length);
    buf.set(data.slice(0, buf.length));
    return dev.sendFeatureReport(id, buf);
  }
  function getFeat(id) { return dev.receiveFeatureReport(id); }
  function bytes(dv, a, b) { return new Uint8Array(dv.buffer, dv.byteOffset + a, Math.min(b, dv.byteLength) - a); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function sysInfo(base, num, len) {
    await sendFeat(0x80, [base, num]);
    var d = await getFeat(0x81);
    if (d.getUint8(1) !== base || d.getUint8(2) !== num || d.getUint8(3) !== 2) return "";
    return new TextDecoder().decode(bytes(d, 4, 4 + len)).replace(/\0/g, "").trim();
  }
  async function nvStatus() {
    await sendFeat(0x80, [3, 3]);
    var r = (await getFeat(0x81)).getUint32(1, false);
    return r === 0x03030201 ? "travada (normal)" : r === 0x03030200 ? "destravada (gravando)" : r === 0x15010100 ? "reconecte o cabo para concluir" : "desconhecido (0x" + r.toString(16) + ")";
  }
  async function nvUnlock() { await sendFeat(0x80, [3, 2, 101, 50, 64, 12]); await getFeat(0x81); }
  async function nvLock() { await sendFeat(0x80, [3, 1]); await getFeat(0x81); }
  async function calStep(cmd, expect) {
    await sendFeat(0x82, cmd);
    var v = (await getFeat(0x83)).getUint32(0, false);
    if (v !== expect) throw new Error("o controle respondeu 0x" + v.toString(16) + " (esperado 0x" + expect.toString(16) + ")");
  }
  function board(hw) {
    var a = (hw >> 8) & 0xff;
    return { 3: "BDM-010", 4: "BDM-020", 5: "BDM-030", 6: "BDM-040", 7: "BDM-050", 8: "BDM-050", 9: "BDM-060R", 0x11: "BDM-060M", 0x13: "BDM-060X" }[a] || "desconhecida";
  }

  // ---------- saídas (relatório 0x02, 47 bytes) ----------
  var OUT = { vr: 0, vl: 0, mute: 0, pl: 0, r: 0, g: 0, b: 255, rt: [0, 0, 0, 0], lt: [0, 0, 0, 0] };
  function sendOut(f0, f1) {
    var b = new Uint8Array(47);
    b[0] = f0; b[1] = f1; b[2] = OUT.vr; b[3] = OUT.vl; b[8] = OUT.mute;
    b.set(OUT.rt, 10); b.set(OUT.lt, 21);
    b[43] = OUT.pl; b[44] = OUT.r; b[45] = OUT.g; b[46] = OUT.b;
    return dev.sendReport(0x02, b);
  }
  var OUTS = {
    "vib-l": async function () { OUT.vl = 255; await sendOut(0x03, 0); await sleep(700); OUT.vl = 0; await sendOut(0x03, 0); return "Motor esquerdo vibrou?"; },
    "vib-r": async function () { OUT.vr = 255; await sendOut(0x03, 0); await sleep(700); OUT.vr = 0; await sendOut(0x03, 0); return "Motor direito vibrou?"; },
    "trig-on": async function () { OUT.rt = [0x02, 0x40, 0xa0, 0xff]; OUT.lt = [0x02, 0x40, 0xa0, 0xff]; await sendOut(0x0c, 0); return "Aperte L2 e R2: a resistência aparece no meio do curso."; },
    "trig-off": async function () { OUT.rt = [0, 0, 0, 0]; OUT.lt = [0, 0, 0, 0]; await sendOut(0x0c, 0); return "Gatilhos sem resistência."; },
    "lb": async function (b) { var c = b.dataset.rgb.split(",").map(Number); OUT.r = c[0]; OUT.g = c[1]; OUT.b = c[2]; await sendOut(0, 0x04); return "Lightbar trocada."; },
    "leds": async function () { var seq = [0x04, 0x0a, 0x15, 0x1b, 0x1f]; for (var i = 0; i < seq.length; i++) { OUT.pl = seq[i]; await sendOut(0, 0x10); await sleep(350); } return "Os 5 LEDs acenderam?"; },
    "leds-off": async function () { OUT.pl = 0; await sendOut(0, 0x10); return "LEDs apagados."; },
    "mute": async function (b) { OUT.mute = Number(b.dataset.v); await sendOut(0, 0x01); return ["LED do mute apagado.", "LED do mute ligado.", "LED do mute piscando."][OUT.mute]; }
  };
  document.querySelectorAll("[data-out]").forEach(function (b) {
    b.addEventListener("click", async function () {
      if (!dev) return;
      try { $("out-msg").className = "msg ok"; $("out-msg").textContent = await OUTS[b.dataset.out](b); }
      catch (e) { $("out-msg").className = "msg err"; $("out-msg").textContent = "Não foi possível enviar: " + e.message; }
    });
  });
  async function quiet() { // nada vibrando nem travando quando sai
    if (!dev || !dev.opened) return;
    OUT.vl = OUT.vr = 0; OUT.rt = [0, 0, 0, 0]; OUT.lt = [0, 0, 0, 0];
    try { await sendOut(0x0f, 0); } catch (_) {}
  }

  // ---------- estados da conexão ----------
  function show(state, msg) {
    $("st-empty").classList.toggle("hidden", state !== "empty" && state !== "error");
    $("st-loading").classList.toggle("hidden", state !== "loading");
    $("st-error").classList.toggle("hidden", state !== "error");
    $("st-ok").classList.toggle("hidden", state !== "ok");
    if (state === "error") $("st-error").textContent = msg;
    var pill = $("conn-pill");
    pill.className = "pill" + (state === "ok" ? " ok" : state === "error" ? " bad" : "");
    pill.textContent = { empty: "sem controle", loading: "conectando…", error: "erro", ok: model + " conectado" }[state];
    document.querySelectorAll(".need-dev").forEach(function (el) { el.classList.toggle("hidden", state !== "ok"); });
    if (state === "ok") document.querySelectorAll(".need-seen").forEach(function (el) { el.classList.remove("hidden"); });
  }
  function kv(rows) {
    var dl = $("info"); dl.textContent = "";
    rows.forEach(function (r) {
      var dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = r[0]; dd.textContent = r[1]; if (r[2]) dd.id = r[2];
      dl.append(dt, dd);
    });
  }

  async function attach(d) {
    show("loading");
    try {
      if (!d.opened) await d.open();
      dev = d; model = MODELS[d.productId] || "DualSense"; isEdge = d.productId === 0x0df2;
      d.addEventListener("inputreport", onInput);
      var rows = [["Modelo", model]], fw = "", hw = 0;
      try {
        var v = await getFeat(0x20);
        fw = new TextDecoder().decode(bytes(v, 1, 12)) + " " + new TextDecoder().decode(bytes(v, 12, 20));
        hw = v.getUint32(24, true);
        rows.push(["Firmware", fw.trim() + " · v" + v.getUint32(28, true).toString(16)]);
        if (!isEdge) rows.push(["Placa", board(hw)]);
      } catch (_) { rows.push(["Firmware", "não respondeu"]); }
      try { serial = await sysInfo(1, 19, 17); } catch (_) { serial = ""; }
      rows.push(["Nº de série", serial || "não respondeu (pode ser paralelo)"]);
      var nv = "—"; try { nv = await nvStatus(); } catch (_) {}
      rows.push(["Memória (NVS)", nv, "i-nvs"], ["Bateria", "lendo…", "i-bat"]);
      kv(rows);
      buildKeys(); buildImu(); drawChecklist();
      $("cal-edge").classList.toggle("hidden", !isEdge);
      document.querySelectorAll("[data-cal]").forEach(function (b) { b.disabled = isEdge; });
      OUT.r = 0; OUT.g = 0; OUT.b = 255;
      try { await sendOut(0, 0xf7); } catch (_) {}
      show("ok");
      autoOk("usb");
    } catch (e) {
      dev = null;
      show("error", "Não consegui abrir o controle: " + e.message + ". Feche outros programas que usam o controle (Steam, DS4Windows, outra aba com esta página) e tente de novo.");
    }
  }
  function onInput(e) {
    if (e.reportId !== 0x01 || e.data.byteLength < 63) {
      if (e.reportId === 0x31 || e.data.byteLength < 63) show("error", "O controle parece estar no Bluetooth. Ligue pelo cabo USB e conecte de novo.");
      return;
    }
    last = parse(e.data);
    track(last);
    if (!frame) frame = requestAnimationFrame(render);
    if (center.on) center.samples.push([last.lx, last.ly, last.rx, last.ry]);
  }

  $("btn-connect").addEventListener("click", async function () {
    if (!("hid" in navigator)) return;
    try {
      var list = await navigator.hid.requestDevice({ filters: [{ vendorId: SONY, productId: 0x0ce6 }, { vendorId: SONY, productId: 0x0df2 }] });
      if (list[0]) await attach(list[0]);
    } catch (e) { show("error", "Conexão cancelada ou recusada: " + e.message); }
  });
  $("btn-disconnect").addEventListener("click", async function () { await quiet(); if (dev) { try { await dev.close(); } catch (_) {} } detach(); });
  $("btn-new").addEventListener("click", async function () {
    await quiet(); if (dev) { try { await dev.close(); } catch (_) {} }
    detach(); S = fresh(); serial = "";
    ["f-order", "f-client", "f-obs"].forEach(function (id) { $(id).value = ""; });
    $("laudo-out").classList.add("hidden"); $("center-tbl").classList.add("hidden");
    document.querySelectorAll(".need-seen").forEach(function (el) { el.classList.add("hidden"); });
    drawBefore(); drawChecklist();
  });
  function detach() {
    if (dev) dev.removeEventListener("inputreport", onInput);
    dev = null; last = null; range.on = false; $("range-panel").classList.add("hidden");
    show("empty");
  }
  if ("hid" in navigator) {
    navigator.hid.addEventListener("disconnect", function (e) { if (e.device === dev) detach(); });
    navigator.hid.getDevices().then(function (list) {
      var d = list.find(function (x) { return x.vendorId === SONY && MODELS[x.productId]; });
      if (d) attach(d);
    }).catch(function () {});
  } else {
    $("no-hid").classList.remove("hidden"); $("btn-connect").disabled = true;
  }
  addEventListener("pagehide", quiet);

  // ---------- montagem das listas ----------
  function buildKeys() {
    var box = $("keys"); box.textContent = "";
    keyList().forEach(function (k) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "key"; b.id = "key-" + k[0]; b.textContent = k[1];
      b.setAttribute("aria-label", k[1] + " (toque para marcar como testado)");
      b.addEventListener("click", function () { S.seen[k[0]] = !S.seen[k[0]]; render(); });
      box.append(b);
    });
  }
  function buildImu() {
    var box = $("imu"); box.textContent = "";
    ["Giro X", "Giro Y", "Giro Z", "Acel X", "Acel Y", "Acel Z"].forEach(function (name, i) {
      var row = document.createElement("div"); row.className = "bar-row";
      var b = document.createElement("b"); b.textContent = name[0] + name.slice(-1); b.title = name; // GX, AX…
      var m = document.createElement("div"); m.className = "meterbar mid";
      var bar = document.createElement("i"); bar.id = "imu-b" + i; m.append(bar);
      var s = document.createElement("span"); s.id = "imu-v" + i; s.textContent = "0";
      row.append(b, m, s); row.setAttribute("aria-label", name); box.append(row);
    });
  }
  function drawChecklist() {
    var box = $("checklist"); box.textContent = "";
    ITEMS.forEach(function (it) {
      if (it[0] === "edg" && !isEdge) return;
      var row = document.createElement("div"); row.className = "tri";
      var name = document.createElement("span"); name.textContent = it[1];
      var seg = document.createElement("div"); seg.className = "seg"; seg.setAttribute("role", "group"); seg.setAttribute("aria-label", it[1]);
      [[0, "—"], [1, "OK"], [2, "Problema"]].forEach(function (o) {
        var b = document.createElement("button"); b.type = "button"; b.dataset.v = o[0]; b.textContent = o[1];
        b.setAttribute("aria-pressed", String((S.status[it[0]] || 0) === o[0]));
        b.addEventListener("click", function () { S.status[it[0]] = o[0]; drawChecklist(); });
        seg.append(b);
      });
      row.append(name, seg); box.append(row);
    });
  }

  // ---------- medição do centro (drift e zona morta) ----------
  var center = { on: false, samples: [] };
  async function measureCenter() {
    center.samples = []; center.on = true;
    await sleep(2000);
    center.on = false;
    var s = center.samples;
    if (s.length < 20) throw new Error("poucas leituras; o controle está conectado?");
    function stick(ix, iy) {
      var mx = 0, my = 0, worst = 0;
      s.forEach(function (p) { mx += p[ix]; my += p[iy]; worst = Math.max(worst, Math.hypot(p[ix], p[iy])); });
      mx /= s.length; my /= s.length;
      if (worst > 0.35) throw new Error("um analógico foi mexido durante a medição; solte os dois e repita");
      return { drift: Math.hypot(mx, my) * 100, dz: Math.ceil(worst * 100 + 1) };
    }
    return { l: stick(0, 1), r: stick(2, 3) };
  }
  $("btn-center").addEventListener("click", async function () {
    var b = this; b.disabled = true; b.textContent = "Medindo… não toque";
    try {
      S.center = await measureCenter();
      $("center-tbl").classList.remove("hidden");
      $("c-drift-l").textContent = pct(S.center.l.drift); $("c-dz-l").textContent = S.center.l.dz + "%";
      $("c-drift-r").textContent = pct(S.center.r.drift); $("c-dz-r").textContent = S.center.r.dz + "%";
    } catch (e) { alertMsg("cal-msg", e.message, true); }
    b.disabled = false; b.textContent = "Medir centro (solte 2 s)";
  });
  $("btn-circ-reset").addEventListener("click", function () { S.circ = { l: new Array(N).fill(0), r: new Array(N).fill(0) }; render(); });

  // ---------- antes / depois ----------
  async function snapshot(which, btn) {
    var old = btn.textContent; btn.disabled = true; btn.textContent = "Medindo… não toque";
    try {
      var c = await measureCenter();
      S[which] = { drift: [c.l.drift, c.r.drift], circ: [circError(S.circ.l), circError(S.circ.r)] };
      S.center = c; drawBefore();
      alertMsg("cal-msg", which === "before" ? "Medição de antes salva." : "Medição de depois salva.", false);
    } catch (e) { alertMsg("cal-msg", e.message, true); }
    btn.disabled = false; btn.textContent = old;
  }
  function drawBefore() {
    [["before", "a"], ["after", "d"]].forEach(function (w) {
      var m = S[w[0]];
      $("ba-d" + w[1] + "-l").textContent = m ? pct(m.drift[0]) : "—";
      $("ba-d" + w[1] + "-r").textContent = m ? pct(m.drift[1]) : "—";
      $("ba-c" + w[1] + "-l").textContent = m ? pct(m.circ[0]) : "—";
      $("ba-c" + w[1] + "-r").textContent = m ? pct(m.circ[1]) : "—";
    });
  }
  $("btn-before").addEventListener("click", function () { snapshot("before", this); });
  $("btn-after").addEventListener("click", function () { snapshot("after", this); });

  // ---------- calibração (grava no controle; 2 toques) ----------
  function alertMsg(id, txt, bad) { var el = $(id); el.className = "msg " + (bad ? "err" : "ok"); el.textContent = txt; }
  function twoTaps(btn, run) {
    var label = btn.textContent, timer = 0;
    btn.addEventListener("click", function () {
      if (!dev || btn.disabled) return;
      if (!btn.dataset.armed) {
        btn.dataset.armed = "1"; btn.textContent = "Toque de novo para gravar no controle";
        btn.classList.replace("btn-ghost", "btn-primary");
        timer = setTimeout(reset, 5000);
        return;
      }
      clearTimeout(timer); reset(); run(btn);
    });
    function reset() { delete btn.dataset.armed; btn.textContent = label; btn.classList.replace("btn-primary", "btn-ghost"); }
  }
  function busy(on) { document.querySelectorAll("[data-cal]").forEach(function (b) { b.disabled = on || isEdge; }); }
  async function save() { // igual ao "flash" do dualshock-tools: destrava e trava a memória para gravar
    await nvUnlock(); await nvLock();
    try { $("i-nvs").textContent = await nvStatus(); } catch (_) {}
  }
  function calFail(e) {
    alertMsg("cal-msg", "A calibração falhou: " + e.message + ". Desconecte o cabo, conecte de novo e repita. Se falhar sempre, o controle pode não ser original.", true);
  }
  twoTaps($("btn-cal-center"), async function () {
    busy(true); alertMsg("cal-msg", "Calibrando o centro… não toque no controle.", false);
    try {
      await nvUnlock();
      await calStep([1, 1, 1], 0x83010101);
      for (var i = 0; i < 5; i++) { await sleep(150); await calStep([3, 1, 1], 0x83010101); }
      await calStep([2, 1, 1], 0x83010102);
      await save();
      alertMsg("cal-msg", "Centro calibrado e gravado ✓. Agora calibre o alcance ou meça o depois.", false);
    } catch (e) { calFail(e); }
    busy(false);
  });
  var range = { on: false, timer: 0 };
  twoTaps($("btn-cal-range"), async function () {
    busy(true);
    try {
      await nvUnlock();
      await calStep([1, 1, 2], 0x83010201);
      S.circ = { l: new Array(N).fill(0), r: new Array(N).fill(0) };
      range.on = true; $("range-panel").classList.remove("hidden"); $("btn-range-done").disabled = true;
      range.timer = setTimeout(function () { $("btn-range-done").disabled = false; }, 15000);
      alertMsg("cal-msg", "Gire os dois analógicos devagar, encostando na borda: 2 voltas para cada lado.", false);
    } catch (e) { calFail(e); busy(false); }
  });
  $("btn-range-done").addEventListener("click", async function () {
    var b = this; b.disabled = true; clearTimeout(range.timer);
    try {
      await calStep([2, 1, 2], 0x83010202);
      await save();
      alertMsg("cal-msg", "Alcance calibrado e gravado ✓. Zere a circularidade, gire de novo e meça o depois.", false);
    } catch (e) { calFail(e); }
    range.on = false; $("range-panel").classList.add("hidden"); busy(false);
  });

  // ---------- laudo: link com os dados no #hash + QR ----------
  function r1(v) { return v == null ? null : Math.round(v * 10) / 10; }
  function encode(obj) {
    var u = new TextEncoder().encode(JSON.stringify(obj)), s = "";
    u.forEach(function (c) { s += String.fromCharCode(c); });
    return "v1." + btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function laudoUrl() {
    var st = {};
    ITEMS.forEach(function (it) { if (S.status[it[0]]) st[it[0]] = S.status[it[0]]; });
    var data = { v: 1, m: model || "DualSense", d: new Date().toISOString().slice(0, 10), i: st };
    if (serial) data.s = serial;
    var n = $("f-order").value.trim(), c = $("f-client").value.trim(), o = $("f-obs").value.trim();
    if (n) data.n = n; if (c) data.c = c; if (o) data.o = o;
    if (S.before) { data.da = S.before.drift.map(r1); data.ca = S.before.circ.map(r1); }
    if (S.after) { data.dd = S.after.drift.map(r1); data.cd = S.after.circ.map(r1); }
    var base = location.protocol === "https:" ? new URL(".", location.href).href : (L.site || new URL(".", location.href).href);
    return base + "laudo.html#" + encode(data);
  }
  $("btn-laudo").addEventListener("click", function () {
    var url = laudoUrl();
    $("laudo-out").classList.remove("hidden");
    $("laudo-link").textContent = url; $("btn-open").href = url;
    var q = $("qr"); q.textContent = "";
    if (window.qrcode) {
      var qr = window.qrcode(0, "M"); qr.addData(url); qr.make();
      q.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
    } else {
      q.textContent = "QR indisponível (sem internet para carregar o gerador). Use o link.";
    }
  });
  $("btn-copy").addEventListener("click", function () {
    var b = this, url = $("laudo-link").textContent;
    function ok() { b.textContent = "Copiado ✓"; setTimeout(function () { b.textContent = "Copiar link"; }, 1800); }
    function sel() { var r = document.createRange(); r.selectNodeContents($("laudo-link")); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, sel); else sel();
  });

  drawChecklist(); drawBefore(); show("empty");
  // usado só pelo teste automático (Playwright) para simular um controle
  window.__bancada = { attach: attach, parse: parse, encode: encode, circError: circError };
})();
