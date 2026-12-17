/* Retrieval core for the "Ask the report" assistant.
 *
 * Pipeline:  question -> tokens -> BM25 ranking over page sections -> refusal check
 *            -> pack passages into a fixed token budget -> extractive answer with citations.
 * No language model and no network call: the answer can only contain sentences from the pages.
 * The corpus (window.CORPUS) is generated from the page sources by build.py.
 */
(function () {
  "use strict";

  const STOP = new Set(("a an the and or but if of to in on at by for from with without as is are was were be been being " +
    "it its this that these those there here what which who whom how why when where does do did can could should would " +
    "will shall may might must about into than then so such not no yes also any all each both more most other some very " +
    "i me my we our you your they them their he she his her tell show give explain describe please used use using " +
    "have has had get got make made often long much many identified found").split(" "));

  // Small, hand-made synonym list. Expansion terms count less than the words the user typed.
  const SYNONYMS = {
    pid: ["pi", "controller"], controller: ["pi"], hack: ["attack", "risk"], attack: ["risk", "threat"],
    cert: ["certificate"], safe: ["safety"], broken: ["fault"], error: ["fault"], ai: ["claude", "artificial"],
    wifi: ["wireless"], cloud: ["thingspeak", "channel"], thingspeak: ["cloud"], overheat: ["over-temperature", "cutoff"],
    sensor: ["thermistor", "dht11"], dial: ["potentiometer"], gui: ["operator", "screen"], hmi: ["operator", "screen"],
    password: ["key", "secret"], secret: ["key"], limitation: ["limit"], shortcoming: ["limit"], future: ["improvement"],
  };

  const stem = (w) => (w.length <= 3 ? w : w.replace(/ies$/, "y").replace(/(ing|edly|ed|es|s|ly)$/, ""));

  function tokenize(text) {
    const words = text.toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)?/g) || [];
    return words.filter((w) => !STOP.has(w)).map(stem);
  }

  function buildIndex(chunks) {
    const docs = chunks.map((c) => {
      // the section title counts three times: a title match is a strong signal
      const toks = tokenize(c.title + " " + c.title + " " + c.title + " " + c.text);
      const tf = new Map();
      toks.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
      return { chunk: c, tf, len: toks.length };
    });
    const df = new Map();
    docs.forEach((d) => d.tf.forEach((_, t) => df.set(t, (df.get(t) || 0) + 1)));
    const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
    return { docs, df, N: docs.length, avgLen };
  }

  const idf = (ix, t) => {
    const n = ix.df.get(t) || 0;
    return Math.log(1 + (ix.N - n + 0.5) / (n + 0.5));
  };

  function queryTerms(question) {
    const own = [...new Set(tokenize(question))];
    const weights = new Map(own.map((t) => [t, 1]));
    question.toLowerCase().match(/[a-z0-9]+/g)?.forEach((w) => {
      (SYNONYMS[w] || []).forEach((s) => {
        const st = stem(s);
        if (!weights.has(st)) weights.set(st, 0.5);
      });
    });
    return { own, weights };
  }

  /** Rank all chunks for a question. Returns {hits, own, coverage}. */
  function search(ix, question, k1 = 1.4, b = 0.75) {
    const { own, weights } = queryTerms(question);
    const hits = ix.docs.map((d) => {
      let score = 0;
      weights.forEach((w, t) => {
        const f = d.tf.get(t);
        if (!f) return;
        score += w * idf(ix, t) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / ix.avgLen)));
      });
      return { chunk: d.chunk, score, doc: d };
    }).filter((h) => h.score > 0).sort((a, b2) => b2.score - a.score);

    // Coverage: how much of the question (weighted by rarity) does the best passage contain?
    // A word that appears nowhere on the site is the strongest sign that the question is out of scope.
    const maxIdf = Math.log(1 + ix.N + 0.5);
    let total = 0, found = 0;
    own.forEach((t) => {
      const w = ix.df.has(t) ? idf(ix, t) : maxIdf;
      total += w;
      if (hits[0] && hits[0].doc.tf.has(t)) found += w;
    });
    return { hits, own, coverage: total ? found / total : 0 };
  }

  const MIN_COVERAGE = 0.5;
  const tokensOf = (text) => Math.ceil(text.split(/\s+/).length * 1.3);   // rough estimate

  /** Choose the passages that go into the context, within a token budget. */
  function pack(hits, budget, ratio = 0.35, maxPassages = 5) {
    const top = hits.length ? hits[0].score : 0;
    const used = [], dropped = [];
    let spent = 0;
    hits.slice(0, maxPassages + 3).forEach((h) => {
      if (h.score < ratio * top) return;                       // too weak: not worth the space
      const cost = tokensOf(h.chunk.text) + 12;                // +12 for the passage header
      if (used.length < maxPassages && spent + cost <= budget) { used.push(h); spent += cost; }
      else dropped.push(h);
    });
    return { used, dropped, spent, budget };
  }

  const SYSTEM_RULES =
    "Answer only from the numbered passages. Cite them as [n]. If the passages do not contain the answer, " +
    "reply: \"Not covered in the report.\" Never use outside knowledge. Keep numbers and units exactly as written.";

  /** The text that a language model would receive. Shown on the page to make the context visible. */
  function buildContext(question, packed) {
    const lines = ["SYSTEM: " + SYSTEM_RULES, "", "QUESTION: " + question, "", "PASSAGES:"];
    packed.used.forEach((h, i) => lines.push(`[${i + 1}] ${h.chunk.pageTitle} > ${h.chunk.title} (${h.chunk.id})`, h.chunk.text, ""));
    if (packed.dropped.length) lines.push(`(${packed.dropped.length} further passage(s) left out: over budget or too weak)`);
    return lines.join("\n");
  }

  const sentences = (text) => text.match(/[^.!?]+(?:[.!?]+|$)/g)?.map((s) => s.trim()).filter(Boolean) || [];

  /** Extractive answer: the best sentences of each packed passage, each followed by its citation. */
  function answer(question, ix) {
    const r = search(ix, question);
    if (!r.hits.length || r.coverage < MIN_COVERAGE) return { refused: true, ...r };
    return { refused: false, ...r };
  }

  function extract(question, passage, n = 2) {
    const terms = new Set(queryTerms(question).own);
    const ranked = sentences(passage.chunk.text).map((s, i) => ({
      s, i, score: tokenize(s).filter((t) => terms.has(t)).length,
    })).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, n).sort((a, b) => a.i - b.i);
    return ranked.filter((x) => x.score > 0).map((x) => x.s).join(" ") || sentences(passage.chunk.text)[0];
  }

  function highlight(text, question) {
    const terms = new Set(queryTerms(question).own);
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    return text.replace(/[A-Za-z0-9]+(?:\.[0-9]+)?|[^A-Za-z0-9]+/g, (w) =>
      /^[A-Za-z0-9]/.test(w) && terms.has(stem(w.toLowerCase())) ? `<mark>${esc(w)}</mark>` : esc(w));
  }

  window.Rag = { tokenize, buildIndex, search, pack, buildContext, answer, extract, highlight, tokensOf, MIN_COVERAGE, SYSTEM_RULES };
})();
