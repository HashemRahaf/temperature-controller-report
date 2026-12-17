/* UI and self-test for the "Ask the report" page. The retrieval itself is in rag.js. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const ix = Rag.buildIndex(window.CORPUS.chunks);
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const EXAMPLES = [
    "How much overshoot does the controller have?",
    "Does the board check the server certificate?",
    "Which keys does the operator screen hold?",
    "What happens when the temperature exceeds the limit?",
    "What was not tested on real hardware?",
    "Which mistakes did the AI make?",
  ];

  function render(question) {
    const out = $("answer");
    question = question.trim();
    if (!question) { out.innerHTML = ""; return; }
    const r = Rag.answer(question, ix);
    const packed = r.refused ? { used: [], dropped: [], spent: 0, budget: +$("budget").value } : Rag.pack(r.hits, +$("budget").value);

    if (r.refused) {
      out.innerHTML = `<div class="answer refuse"><p><strong>Not covered in the report.</strong></p>
        <p>No section matches enough of the question (coverage ${(r.coverage * 100).toFixed(0)} %, needed ${(Rag.MIN_COVERAGE * 100).toFixed(0)} %).
        The assistant would rather say nothing than guess. Try other words, or browse the pages in the menu.</p></div>`;
    } else {
      const parts = packed.used.map((h, i) => `${esc(Rag.extract(question, h))} <sup><a href="#src-${i + 1}">[${i + 1}]</a></sup>`);
      out.innerHTML = `<div class="answer"><p>${parts.join(" ")}</p>
        <p class="score">Best matching sentences from ${packed.used.length} section(s). Open the sources to read the full text.</p>
        <ol class="sources">${packed.used.map((h, i) => `<li id="src-${i + 1}"><a href="${h.chunk.url}">${esc(h.chunk.pageTitle)} &rsaquo; ${esc(h.chunk.title)}</a>
          <span class="score">score ${h.score.toFixed(1)}</span><br>${Rag.highlight(h.chunk.text, question)}</li>`).join("")}</ol></div>`;
    }

    const ctx = Rag.buildContext(question, packed);
    const pct = Math.min(100, (packed.spent / packed.budget) * 100);
    $("context").innerHTML = `<p>Context that would be sent to a language model: about <b>${packed.spent}</b> of <b>${packed.budget}</b> tokens.</p>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <pre class="ctx">${esc(ctx)}</pre>`;
  }

  /* ---- self-test: fixed questions with the section that must be found ---- */
  const TESTS = [
    ["How much overshoot does the controller have?", ["control-step-results", "index-headline"]],
    ["What is the settling time?", ["control-step-results", "index-headline"]],
    ["How is the controller tuned?", ["control-model"]],
    ["What is the time constant of the output filter?", ["hardware-output-stage"]],
    ["Does the board verify the server certificate?", ["security-cert-test"]],
    ["Which keys does the operator screen hold?", ["software-cloud"]],
    ["What happens when the temperature exceeds the limit?", ["software-safety"]],
    ["What was not tested on real hardware?", ["index-status", "discussion-limits"]],
    ["What does the anti-windup test show?", ["control-windup-results"]],
    ["How does the cloud service handle security?", ["security-cloud-security"]],
    ["Who is the customer?", ["index-customer"]],
    ["Which mistakes did the AI make?", ["ai-use-ai-errors"]],
    ["Which AI tool was used?", ["ai-use-ai-tool"]],
    ["How often is data uploaded?", ["software-structure", "software-cloud"]],
    ["Which risks were identified?", ["security-risk-matrix"]],
    ["How was the thermistor wired?", ["hardware-parts", "hardware-wiring", "hardware-sensors"]],
  ];
  const OUT_OF_SCOPE = [
    "What is the price of the unit?",
    "Which operating system does the Raspberry Pi use?",
    "Who won the football match yesterday?",
    "How many employees does the customer have?",
  ];

  function selfTest() {
    let hit = 0, refusedOk = 0;
    const rows = TESTS.map(([q, want]) => {
      const r = Rag.search(ix, q);
      const top3 = r.hits.slice(0, 3).map((h) => h.chunk.id);
      const ok = !Rag.answer(q, ix).refused && want.some((w) => top3.some((id) => id === w || id.startsWith(w + "-")));
      if (ok) hit++;
      return `<tr><td>${esc(q)}</td><td>${want.join(" or ")}</td><td>${esc(top3[0] || "none")}</td><td class="${ok ? "pass" : "fail"}">${ok ? "pass" : "FAIL"}</td></tr>`;
    });
    const rows2 = OUT_OF_SCOPE.map((q) => {
      const refused = Rag.answer(q, ix).refused;
      if (refused) refusedOk++;
      return `<tr><td>${esc(q)}</td><td>refuse</td><td>${refused ? "refused" : "answered"}</td><td class="${refused ? "pass" : "fail"}">${refused ? "pass" : "FAIL"}</td></tr>`;
    });
    $("test-out").innerHTML = `<p><b>Found in top 3:</b> ${hit} of ${TESTS.length} &middot; <b>Correctly refused:</b> ${refusedOk} of ${OUT_OF_SCOPE.length}</p>
      <div class="table-wrap"><table><thead><tr><th>Question</th><th>Expected</th><th>Top result</th><th>Result</th></tr></thead><tbody>${rows.join("")}${rows2.join("")}</tbody></table></div>`;
    window.__ragTest = { hit, total: TESTS.length, refusedOk, refusalTotal: OUT_OF_SCOPE.length };
  }

  $("chips").innerHTML = EXAMPLES.map((q) => `<button type="button" class="chip">${esc(q)}</button>`).join("");
  $("chips").addEventListener("click", (e) => {
    if (e.target.classList.contains("chip")) { $("q").value = e.target.textContent; render(e.target.textContent); }
  });
  $("ask-form").addEventListener("submit", (e) => { e.preventDefault(); render($("q").value); });
  $("budget").addEventListener("input", () => { $("budget-o").textContent = $("budget").value; render($("q").value); });
  $("run-test").addEventListener("click", selfTest);
  $("corpus-info").textContent = `${ix.N} sections from ${new Set(window.CORPUS.chunks.map((c) => c.page)).size} pages, built ${window.CORPUS.built}.`;
})();
