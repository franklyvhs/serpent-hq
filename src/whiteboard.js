// ============================================================
// SERPENT HQ — in-world notice board (the physical whiteboard)
// A dry-erase board: marker-colored lines in Comic Sans, no paper
// notes. Edit LINES below to change the board. The notice-board map
// object in main.ts opens this via window.WHITEBOARD.open().
// ============================================================
(function () {
  "use strict";

  var LINES = [
    { marker: "#16337f", text: "New contracts drop Fridays. Verify everything. Trust no one." },
    { marker: "#b3241d", text: "Pizza Friday is CANCELLED. You know who you are." },
    { marker: "#b3241d", text: "The server room is NOT a phone booth. Cuts both ways, Gary." },
    { marker: "#1d1d1b", text: "Lost: one (1) rubber spoon. Answers to \u201cSnakelor\u201d. Reward: a slightly smaller spoon." },
    { marker: "#1f7a33", text: "Please stop feeding the printer. \u2014 K" },
    { marker: "#b3241d", text: "Bio-scanner fixed. No more thumbs in the coin tray. (GARY.)" },
    { marker: "#16337f", text: "How to play: read README.TXT on the computer. Mandatory." }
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
