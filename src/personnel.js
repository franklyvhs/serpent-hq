// ============================================================
// SERPENT HQ — PERSONNEL.EXE (the personnel filing cabinet)
// A SERPENT OS window with a classified dossier per staff
// member, plus one for Special Agent K (that's you).
// Frank paints a Tiled point object named "personnel-file"
// (or "personnel-file-<n>") on the map; main.ts opens this
// via window.PERSONNEL.open(). Files marked "REDACTED" stay
// that way until the Oversight Directorate says otherwise.
// ============================================================
(function () {
  "use strict";

  var FILES = [
    {
      id: "k",
      name: "Special Agent K",
      photo: "K",
      color: "#4b9fe0",
      fileNo: "SER-000-001",
      role: "Field Operative (that is you)",
      dept: "Field Operations",
      clearance: "LEVEL 5 (self-reported)",
      status: "ACTIVE",
      notes: [
        "This file is you. Writing in it is a conflict of interest, which is exactly how SERPENT does things.",
        "Competence rating: under review by the subject. The review keeps going well.",
        "Known associates: one rubber spoon (lost), one coffee machine (loyal), one notice board (write-only).",
        "The remainder of this page is REDACTED pending the subject's own authorization. Take it up with yourself.",
      ],
    },
    {
      id: "klumgongyn",
      name: "Klumgongyn",
      photo: "KL",
      color: "#6edc8c",
      fileNo: "SER-000-007",
      role: "Xenodiplomatic Liaison",
      dept: "Middle Management (allegedly)",
      clearance: "COSMIC (own term)",
      status: "IN REVIEW. PERMANENTLY.",
      notes: [
        "Point of contact for all off-world matters. Home system: Varnyr. Three (3) moons. Do not schedule meetings during tide season.",
        "Signs requisitions in blue ink or blood. Blood is faster. Both are on file as valid Form 27-B completions.",
        "Chess doubles partner of Agent Meyer. Undefeated. Declines rematches with Analyst Huang. This is the only known weakness on record.",
        "Cover employer: Tiberian Dynamics Worldwide, a perfectly normal software company. Stop asking.",
      ],
    },
    {
      id: "julia",
      name: "Julia Sharpe",
      photo: "JS",
      color: "#aa82c8",
      fileNo: "SER-000-002",
      role: "The Overseer",
      dept: "Directorate of Operations",
      clearance: "LEVEL 6",
      status: "ON SITE. KNOCK.",
      notes: [
        "Ex-MI6. Callsign: Sable. A negotiator's callsign should be something the other side can't quite catch.",
        "Recruited via postcard by Edmund Vance. The postcard read 'You'll know when it's time.' Infuriating man. He was right.",
        "The Prague Exchange: officially logged as 'a routine debrief.' For the unofficial version, see clearance LEVEL 6 and above. You have LEVEL 5. Self-reported.",
        "Maintains political cover for the entire operation. Three parliaments have quietly forgotten SERPENT exists. She intends to keep it that way.",
      ],
    },
    {
      id: "oriana",
      name: "Oriana Olivetti",
      photo: "OO",
      color: "#5aaae6",
      fileNo: "SER-000-011",
      role: "Counter-Surveillance (SIGINT)",
      dept: "Field Operations — Signals",
      clearance: "LEVEL 4",
      status: "AT HER TERMINAL. DO NOT TOUCH THE MATE GOURD.",
      notes: [
        "Detects leaks: phone telemetry, hostile signals, and gossip, in ascending order of accuracy.",
        "Operation Runner: her vacation photos became location intelligence. Hobbies are officially on-the-record productivity.",
        "Mate protocol: boiling water, metal straw, no sugar. Violations will be continued in Spanish.",
        "Assessed your phone on her way past. You will hear about it after lunch.",
      ],
    },
    {
      id: "dmitri",
      name: "Dmitri Zechev",
      photo: "DZ",
      color: "#e6aa5a",
      fileNo: "SER-000-009",
      role: "Red Team Lead",
      dept: "Offensive Security",
      clearance: "LEVEL 4",
      status: "INSIDE SOMEONE'S FIREWALL.",
      notes: [
        "Self-taught at age seven, on a machine that booted out of pure spite. Do not lend him equipment you like.",
        "Returns hostile phishing campaigns with the sender's own infrastructure inside. Petty is on file as a core competency.",
        "First exposé helped take down a corrupt government. The indictment is framed above his desk at a suspiciously convenient angle.",
        "Rule one of red team: if you are polite to the firewall, you deserve to be logged.",
      ],
    },
    {
      id: "mei",
      name: "Mei Huang",
      photo: "MH",
      color: "#dc78a0",
      fileNo: "SER-000-005",
      role: "Profiler / Linguist",
      dept: "Directorate of Analysis",
      clearance: "LEVEL 4",
      status: "AVAILABLE FOR CHESS ON THURSDAY.",
      notes: [
        "Twelve languages. The only one that matters here is Volrac glyph script. Both statements are on file and both are correct.",
        "Thesis assessed by MI6 as 'academic curiosity.' Also the reason this building still stands. Both assessments are on file.",
        "Profiles Order of Hades recruitment pipelines: cultures, dialects, sects, sigils. The paper trail is a fingerprint. She reads fingerprints.",
        "The only person in HQ Klumgongyn refuses a chess rematch. Draw your own conclusions. She already drew yours.",
      ],
    },
    {
      id: "fox",
      name: "Fox Meyer",
      photo: "FM",
      color: "#78d2be",
      fileNo: "SER-000-008",
      role: "Xeno-Anomalies",
      dept: "Directorate of Analysis",
      clearance: "LEVEL 3",
      status: "FOLLOWING A LEAD (STANDING).",
      notes: [
        "Formerly TFBI. 'Separated.' That is the single paper record he left. Everything else he erased himself.",
        "2015, Nevada: logged Krondakhyr telemetry before it self-destructed. Officially weather balloon debris. Balloons do not scream in forty frequencies.",
        "The mug, the file, and the entire career read I WANT TO BELIEVE. It is not a motto. It is a filing condition.",
        "Chess doubles with Klumgongyn: undefeated. It is the only statistic he cares about.",
      ],
    },
    {
      id: "cassandra",
      name: "Cassandra Laurent",
      photo: "CL",
      color: "#a08ce6",
      fileNo: "SER-000-006",
      role: "Human Intelligence / OSINT Liaison",
      dept: "Directorate of Analysis",
      clearance: "LEVEL 4",
      status: "ON THE PHONE WITH BOTH HALVES.",
      notes: [
        "Knows where power leaks. In fifteen languages.",
        "Found the Brussels leak before the intelligence committee did. Keeps both communities. Only one of them returns her calls.",
        "Half her contact book owes her unspecified favors. The other half owes her specified ones. Both halves are useful.",
        "Can end an argument with Klumgongyn in under a minute by being more polite than he is. Devastating.",
      ],
    },
    {
      id: "mikko",
      name: "Mikko Häyhä",
      photo: "MH",
      color: "#b4dce6",
      fileNo: "SER-000-010",
      role: "Marksman / Recon, BTRU",
      dept: "BTRU — Field Reconnaissance",
      clearance: "LEVEL 4",
      status: "AT THE TREADMILL. OR NOWHERE.",
      notes: [
        "Eastern Finland. The region produces silence, patience, and marksmen, in that order.",
        "Svalbard: eleven days at minus forty, guarding a 'meteor impact site' that was no meteor. Took the SERPENT job on the spot. It was the warmest thing that happened all month.",
        "Rifle's name is Aila, after his grandmother. Whether that is a compliment is between the three of them.",
        "Any relation to a certain legendary Winter War sniper: neither confirmed nor denied. He appreciates the question.",
        "BTRU runs three deep: Hussaini, Adams, Häyhä. Small units leave quiet footprints. He has stood in footprints. He prefers the quiet ones.",
      ],
    },
    {
      id: "gabriel",
      name: "Gabriel Adams",
      photo: "GA",
      color: "#78b4e6",
      fileNo: "SER-000-012",
      role: "Field Medic, BTRU",
      dept: "BTRU — Medical",
      clearance: "LEVEL 3",
      status: "DO NOT KNOCK. HE WILL KNOW.",
      notes: [
        "Describes the stall as a SCIF for the next four minutes. This is not regulation. This is also not challenged.",
        "Patched Hussaini up after more than one 'experiment.' Calls him mostly reliable. From a man who eats last, that is a love letter.",
        "Any question regarding a boxing gym in Baltimore will be answered with a denial and a subject change, in that order.",
        "Trusts the math. The math has never once asked him a personal question.",
      ],
    },
    {
      id: "amir",
      name: "Amir Hussaini",
      photo: "AH",
      color: "#e69678",
      fileNo: "SER-000-003",
      role: "BTRU Command / Demolitions",
      dept: "BTRU — Command",
      clearance: "LEVEL 4",
      status: "AT THE PUNCHING BAG.",
      notes: [
        "Command of BTRU is his now. The Agency does not hand out promotions for fun. He intends to be worth the paperwork.",
        "His father taught him how buildings stand up. Then all the interesting ways they change their mind.",
        "Mapped a bazaar's blasting requirements from memory before the briefing started. People looked at him strangely. They also looked at the detonators strangely.",
        "Everything is an explosive if you respect it enough.",
      ],
    },
  ];

  var sel = 0;
  var lastTracked = null;

  var overlay = document.createElement("div");
  overlay.id = "personnel-overlay";
  overlay.className = "hidden";

  var win = document.createElement("div");
  win.className = "pf-window";

  var titlebar = document.createElement("div");
  titlebar.className = "pf-titlebar";
  var tbText = document.createElement("span");
  tbText.textContent = "PERSONNEL.EXE — SERPENT PERSONNEL FILES";
  titlebar.appendChild(tbText);
  var closeBtn = document.createElement("button");
  closeBtn.className = "pf-close";
  closeBtn.type = "button";
  closeBtn.title = "Close the filing cabinet";
  closeBtn.textContent = "\u2715";
  titlebar.appendChild(closeBtn);
  win.appendChild(titlebar);

  var body = document.createElement("div");
  body.className = "pf-body";

  // sidebar
  var sidebar = document.createElement("div");
  sidebar.className = "pf-sidebar";
  var sbTitle = document.createElement("div");
  sbTitle.className = "pf-side-title";
  sbTitle.textContent = "ON FILE (" + FILES.length + ")";
  sidebar.appendChild(sbTitle);

  var list = document.createElement("div");
  list.className = "pf-list";
  var rows = [];
  FILES.forEach(function (f, i) {
    var row = document.createElement("button");
    row.type = "button";
    row.className = "pf-row";
    var nm = document.createElement("span");
    nm.className = "pf-row-name";
    nm.textContent = f.name;
    var rl = document.createElement("span");
    rl.className = "pf-row-role";
    rl.textContent = f.role;
    row.appendChild(nm);
    row.appendChild(rl);
    row.onclick = function () { show(i); };
    list.appendChild(row);
    rows.push(row);
  });
  sidebar.appendChild(list);
  body.appendChild(sidebar);

  // page
  var page = document.createElement("div");
  page.className = "pf-page";
  body.appendChild(page);

  win.appendChild(body);

  var statusbar = document.createElement("div");
  statusbar.className = "pf-status";
  statusbar.textContent = "Confidential. Misfiling personnel is a form 88-P offense.";
  win.appendChild(statusbar);

  overlay.appendChild(win);
  document.body.appendChild(overlay);

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fieldRow(label, value) {
    return '<div class="pf-field"><span class="pf-fl">' + esc(label) + '</span><span class="pf-fv">' + esc(value) + "</span></div>";
  }

  function render() {
    rows.forEach(function (r, i) {
      r.classList.toggle("sel", i === sel);
    });
    var f = FILES[sel];
    var html = '<div class="pf-stamp">CLASSIFIED</div>';
    html += '<div class="pf-head">';
    html += '<div class="pf-photo" style="background:' + f.color + '">' + esc(f.photo) + "</div>";
    html += '<div><div class="pf-name">' + esc(f.name) + "</div>";
    html += '<div class="pf-fileno">FILE NO. ' + esc(f.fileNo) + " \u2014 EYES ONLY</div></div></div>";
    html += '<div class="pf-grid">';
    html += fieldRow("ROLE", f.role);
    html += fieldRow("DEPARTMENT", f.dept);
    html += fieldRow("CLEARANCE", f.clearance);
    html += fieldRow("STATUS", f.status);
    html += "</div>";
    html += '<div class="pf-notes-title">FIELD NOTES (COMPLIANCE-EDITED)</div>';
    html += '<ul class="pf-notes">';
    f.notes.forEach(function (n) {
      html += "<li>" + esc(n) + "</li>";
    });
    html += "</ul>";
    page.innerHTML = html;
    page.scrollTop = 0;
    if (lastTracked !== f.id) {
      lastTracked = f.id;
      window.serpentTrack && window.serpentTrack("personnel_profile_viewed", { profile: f.id });
    }
  }

  function show(i) {
    sel = i;
    render();
  }

  function open() {
    overlay.classList.remove("hidden");
    lastTracked = null;
    render();
    window.serpentTrack && window.serpentTrack("personnel_file_opened");
    window.dispatchEvent(new CustomEvent("serpent-personnel", { detail: { open: true } }));
  }
  function close() {
    overlay.classList.add("hidden");
    window.dispatchEvent(new CustomEvent("serpent-personnel", { detail: { open: false } }));
  }

  closeBtn.onclick = function (e) { e.stopPropagation(); close(); };
  overlay.onclick = function (e) { if (e.target === overlay) close(); };

  window.addEventListener("keydown", function (e) {
    if (overlay.classList.contains("hidden")) return;
    if (e.target instanceof HTMLInputElement) return;
    var kk = e.key.toLowerCase();
    if (kk === "escape") { close(); return; }
    if (kk === "arrowdown" || kk === "s") {
      e.preventDefault();
      show(Math.min(sel + 1, FILES.length - 1));
    } else if (kk === "arrowup" || kk === "w") {
      e.preventDefault();
      show(Math.max(sel - 1, 0));
    }
  }, true);

  window.PERSONNEL = {
    open: open,
    close: close,
    isOpen: function () { return !overlay.classList.contains("hidden"); },
  };
})();
