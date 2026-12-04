// ============================================================
// SERPENT HQ — in-world notice board (the physical whiteboard)
// A dry-erase board: all-black marker lines in a handwritten
// print-style webfont (Patrick Hand), no paper
// notes. Edit LINES below to change the board. The notice-board map
// object in main.ts opens this via window.WHITEBOARD.open().
// ============================================================
(function () {
  "use strict";

  var LINES = [
    { marker: "#1d1d1b", text: "New Contract coming soon, make sure shifts are covered." },
    { marker: "#1d1d1b", text: "Pizza Friday is CANCELLED. You know who you are." },
    { marker: "#1d1d1b", text: "Parking must be reserved in advance, and lock your cars." },
    { marker: "#1d1d1b", text: "Please update your holidays in the personnel file." },
    { marker: "#1d1d1b", text: "The printer is broken again, Dmitri plz fix." },
    { marker: "#1d1d1b", text: "Bio-scanner fixed. No more thumbs in the coin tray. — Dmitri" }
  ];
  var overlay = document.createElement("div");
  overlay.id = "whiteboard-overlay";
  overlay.className = "hidden";

  var board = document.createElement("div");
  board.className = "wb-board";
  var title = document.createElement("div");
  title.className = "wb-title";
  title.textContent = "NOTICE BOARD \u2014 SERPENT HQ";
  board.appendChild(title);

  LINES.forEach(function (l) {
    var line = document.createElement("div");
    line.className = "wb-line";
    line.style.color = l.marker;
    line.textContent = l.text;
    board.appendChild(line);
  });

  var closeBtn = document.createElement("button");
  closeBtn.className = "wb-close";
  closeBtn.type = "button";
  closeBtn.title = "Step away from the board";
  closeBtn.textContent = "\u2715";
  board.appendChild(closeBtn);

  overlay.appendChild(board);
  document.body.appendChild(overlay);

  function open() {
    overlay.classList.remove("hidden");
    window.serpentTrack && window.serpentTrack("whiteboard_opened");
    window.dispatchEvent(new CustomEvent("serpent-whiteboard", { detail: { open: true } }));
  }
  function close() {
    overlay.classList.add("hidden");
    window.dispatchEvent(new CustomEvent("serpent-whiteboard", { detail: { open: false } }));
  }

  closeBtn.onclick = function (e) { e.stopPropagation(); close(); };
  overlay.onclick = function (e) { if (e.target === overlay) close(); };
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !overlay.classList.contains("hidden")) {
      if (e.target instanceof HTMLInputElement) return;
      close();
    }
  }, true);

  window.WHITEBOARD = { open: open, close: close, isOpen: function () { return !overlay.classList.contains("hidden"); } };
})();
