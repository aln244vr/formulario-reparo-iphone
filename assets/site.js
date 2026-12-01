/* Vitrine e guia: idioma, preços do catálogo, link do WhatsApp e botões de copiar.
   (O formulário pedido.html usa só assets/form.js.) */
(function () {
  "use strict";
  var root = document.documentElement, KEY = "yuso-shuri-lang";
  var L = window.LOJA || {};
  var WA = String(L.whatsapp || "").replace(/\D/g, "").replace(/^0/, "81");

  // links antigos: index.html?tipo=console abria o formulário direto
  var tipo = new URLSearchParams(location.search).get("tipo");
  if (tipo && /(^|\/)(index\.html)?$/.test(location.pathname)) { location.replace("pedido.html?tipo=" + encodeURIComponent(tipo)); return; }

  function lang() { return root.dataset.lang === "pt" ? "pt" : "ja"; }
  function t(ja, pt) { return lang() === "pt" ? pt : ja; }

  function waText() {
    return t("こんにちは！修理・カスタムについて相談したいです。\n機種：\n内容：", "Olá! Quero um orçamento.\nAparelho:\nO que precisa:");
  }
  function sync() {
    document.querySelectorAll("[data-set-lang]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.setLang === lang())); });
    document.querySelectorAll("[data-wa]").forEach(function (a) { if (WA) a.href = "https://wa.me/" + WA + "?text=" + encodeURIComponent(waText()); });
    fillPrices();
  }
  document.querySelectorAll("[data-set-lang]").forEach(function (b) {
    b.addEventListener("click", function () {
      root.dataset.lang = root.lang = b.dataset.setLang;
      try { localStorage.setItem(KEY, b.dataset.setLang); } catch (_) {}
      sync();
    });
  });

  // copiar número / e-mail (com seleção do texto se o navegador recusar)
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () {
      var v = b.dataset.copy, old = b.textContent;
      function ok() { b.textContent = t("コピーしました", "Copiado ✓"); setTimeout(function () { b.textContent = old; }, 1800); }
      function sel() { var el = document.getElementById(b.dataset.sel || ""); if (!el) return; var r = document.createRange(); r.selectNodeContents(el); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(ok, sel); else sel();
    });
  });

  // preços "a partir de" lidos do catálogo (o mesmo que o formulário usa)
  var CAT = null;
  function minPrice(s) {
    var vals = [];
    if (typeof s.preco === "number") vals.push(s.preco);
    (s.opcoes || []).forEach(function (o) {
      if (typeof o.preco === "number") vals.push(o.preco);
      Object.keys(o.precoModelo || {}).forEach(function (m) { if (typeof o.precoModelo[m] === "number") vals.push(o.precoModelo[m]); });
    });
    return vals.length ? Math.min.apply(null, vals) : null;
  }
  function fillPrices() {
    if (!CAT) return;
    document.querySelectorAll("[data-preco]").forEach(function (el) {
      var ids = el.dataset.preco.split(","), best = null;
      ids.forEach(function (k) {
        var p = k.split(":"), tp = CAT.tipos && CAT.tipos[p[0]], s = tp && (tp.servicos || []).find(function (x) { return x.id === p[1]; });
        var v = s ? minPrice(s) : null;
        if (v != null && (best == null || v < best)) best = v;
      });
      el.classList.toggle("has", best != null);
      el.textContent = best != null ? "¥" + best.toLocaleString("ja-JP") + t("〜", "+") : t("お見積り", "orçamento");
    });
  }
  if (document.querySelector("[data-preco]")) {
    fetch("assets/catalogo.json", { cache: "no-cache" }).then(function (r) { return r.json(); }).then(function (c) { CAT = c; fillPrices(); }).catch(function () {});
  }
  var y = document.getElementById("ano"); if (y) y.textContent = new Date().getFullYear();
  sync();
})();
