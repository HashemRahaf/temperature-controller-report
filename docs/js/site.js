/* Overview page: three levels of detail for the system sketch. */
(function () {
  "use strict";
  const box = document.getElementById("sketch-box");
  if (!box) return;
  const captions = {
    1: "Step 1: the idea. A controller keeps the temperature of a heater, the cloud stores the data, and an operator screen shows it and sends commands.",
    2: "Step 2: the parts. A dial sets the target, two sensors measure the air, the heating power is a 0–5 V signal, and two lamps show the state.",
    3: "Step 3: the details. What each part is, and what is real and what is simulated.",
  };
  const svg = box.querySelector("svg");
  // Level 1 only has the main row, so the empty space above and below is cropped away.
  const viewBoxes = { 1: "0 140 1000 160", 2: "0 10 1000 400", 3: "0 10 1000 415" };
  const buttons = document.querySelectorAll(".layers button");
  buttons.forEach((b) => b.addEventListener("click", () => {
    box.dataset.level = b.dataset.level;
    svg.setAttribute("viewBox", viewBoxes[b.dataset.level]);
    buttons.forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
    document.getElementById("sketch-caption").textContent = captions[b.dataset.level];
  }));
})();
