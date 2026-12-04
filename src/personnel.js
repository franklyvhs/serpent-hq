// ============================================================
// SERPENT HQ — PERSONNEL.EXE (the personnel filing cabinet)
// A SERPENT OS window with a dossier per staff member plus
// one for Special Agent K (the player). Structure per file:
// DETAILS / STATS / BIO / NOTES. Unit roster (canonical):
//   Management, A.S.I.C. (All Source Intelligence Cell),
//   Field Operations, B.T.R.U. (Borderless Tactical Response
//   Unit). Portraits load from /assets/personnel/<id>.png and
//   fall back to a color block when no PNG exists.
// Frank paints a Tiled point object named "personnel-file"
// (or "personnel-file-<n>"); main.ts opens this via
// window.PERSONNEL.open().
// ============================================================
(function () {
  "use strict";

  var FILES = [
    {
      id: "julia",
      name: "Julia Sharpe",
      unit: "Management",
      role: "The Overseer",
      initials: "JS",
      color: "#aa82c8",
      fileNo: "SER-000-002",
      details: {
        role: "The Overseer",
        dept: "Management",
        clearance: "LEVEL 6",
        status: "ON SITE",
      },
      stats: { NEGOTIATION: 10, ANALYSIS: 9, COMBAT: 6, DIPLOMACY: 10 },
      bio: "Former MI6 officer, callsign Sable. Joined SERPENT after the Prague exchange, in which a hostage operation she was handling was revealed as a setup and turned inside out, resulting in the capture of an entire Order of Hades cell. Recruited personally by Edmund Vance. Oversees the political cover of the entire operation and directs the Directorate of Operations from HQ.",
      notes: [
        "Maintains political cover for the operation across three parliaments.",
        "Prague operation record sealed at Level 6.",
        "Recruited via personal correspondence by E. Vance.",
        "Direct superior for all personnel matters.",
      ],
    },
    {
      id: "klumgongyn",
      name: "Klumgongyn",
      unit: "Management",
      role: "Liaison Officer",
      initials: "KL",
      color: "#6edc8c",
      fileNo: "SER-000-007",
      details: {
        role: "Xenodiplomatic Liaison",
        dept: "Management",
        clearance: "COSMIC",
        status: "ASSIGNED TO HQ — PERMANENT",
      },
      stats: { DIPLOMACY: 10, ANALYSIS: 8, COMBAT: 5, ADMINISTRATION: 10 },
      bio: "Official delegate from the Volrac people of the planet Varnyr, seconded to SERPENT as xenodiplomatic liaison. Manages off-world relations, equipment requisitions and the agency's financial administration, which runs through Tiberian Dynamics Worldwide. Operates under standing arrangements negotiated with the founding directorate.",
      notes: [
        "Native system: Varnyr (three moons).",
        "Authorizes equipment requisitions; Form 27-B applies.",
        "Financial records held by Tiberian Dynamics Worldwide.",
        "Maintains an active chess rating; ranked doubles with Agent Meyer.",
      ],
    },
    {
      id: "k",
      name: "Special Agent K",
      unit: "A.S.I.C.",
      role: "OSINT & Forensics",
      initials: "K",
      color: "#4b9fe0",
      fileNo: "SER-000-001",
      details: {
        role: "Open Source Intelligence & Forensics",
        dept: "A.S.I.C. (All Source Intelligence Cell)",
        clearance: "LEVEL 5",
        status: "ACTIVE — CONTRACT ASSIGNMENTS",
      },
      stats: null, // withheld
      bio: "SERPENT's open-source intelligence and forensics specialist. Conducts investigations from headquarters using publicly available sources: records, registries, imagery, networks and publication traces. Assigned to contract cases through the Contract Console, with findings verified and scored by the agency. The subject maintains this file personally; the full history is sealed at Level 6 and may be requested from the Directorate of Operations.",
      notes: [
        "Current assignments are tracked through the Contract Console.",
        "Investigations are conducted from open sources; field deployment is not required.",
        "Findings are filed after each contract.",
        "Corrections to this record should be addressed to the subject directly.",
      ],
    },
    {
      id: "oriana",
      name: "Oriana Olivetti",
      unit: "A.S.I.C.",
      role: "CTI & Signals Intelligence",
      initials: "OO",
      color: "#5aaae6",
      fileNo: "SER-000-011",
      details: {
        role: "CTI & Signals Intelligence Specialist",
        dept: "A.S.I.C. (All Source Intelligence Cell)",
        clearance: "LEVEL 4",
        status: "AT HER TERMINAL",
      },
      stats: { ANALYSIS: 9, TECHNICAL: 10, "COUNTER-SURVEILLANCE": 10, COMBAT: 4 },
      bio: "Cyber threat intelligence and signals specialist focused on counter-surveillance: detection of hostile telemetry, interception, and operational security for field teams. Conducted Operation Runner, in which civilian vacation photography was repurposed as location intelligence. Runs signal diagnostics on all devices entering headquarters.",
      notes: [
        "All personal devices are subject to inspection on entry.",
        "Author of the HQ signal-security protocols.",
        "Operational reference: Operation Runner (successful).",
        "Personal effects on her desk are not to be handled.",
      ],
    },
    {
      id: "dmitri",
      name: "Dmitri Zechev",
      unit: "A.S.I.C.",
      role: "Red Team & Tech Support",
      initials: "DZ",
      color: "#e6aa5a",
      fileNo: "SER-000-009",
      details: {
        role: "Red Team Lead & Tech Support",
        dept: "A.S.I.C. (All Source Intelligence Cell)",
        clearance: "LEVEL 4",
        status: "ON OPERATIONS",
      },
      stats: { ANALYSIS: 8, TECHNICAL: 10, INTRUSION: 10, COMBAT: 3 },
      bio: "Self-taught programmer and former investigative journalist. Early exposés contributed to the collapse of a corrupt government; the resulting indictment is preserved in his office. Leads red team operations against hostile infrastructure, including intrusion campaigns attributed to the Order of Hades, and provides technical support for HQ systems.",
      notes: [
        "Authorized for offensive operations against designated hostile networks.",
        "Handles hostile intrusion attempts on SERPENT infrastructure.",
        "Early career: investigative journalism; first indictment on office display.",
        "Red team protocol: document everything, log everyone.",
      ],
    },
    {
      id: "mei",
      name: "Mei Huang",
      unit: "A.S.I.C.",
      role: "Psychology, Linguistics & Culture",
      initials: "MH",
      color: "#dc78a0",
      fileNo: "SER-000-005",
      details: {
        role: "Psychology, Linguistics & Cultural Expert",
        dept: "A.S.I.C. (All Source Intelligence Cell)",
        clearance: "LEVEL 4",
        status: "ON SITE",
      },
      stats: { ANALYSIS: 10, PROFILING: 10, LINGUISTICS: 10, COMBAT: 2 },
      bio: "Psychologist and linguist with command of twelve languages, including Volrac glyph script. Her thesis on the subject was assessed by MI6 as academic curiosity; the same work is now considered central to several standing operations. Profiles Order of Hades recruitment pipelines: cultures, dialects, sects and sigils, and advises on the psychology of hostile actors.",
      notes: [
        "Volrac glyph script: primary analysis asset.",
        "Profiles hostile recruitment pipelines from documentary evidence.",
        "Advises field teams on cultural and sectarian context.",
        "Psychological assessments available on request for active operations.",
      ],
    },
    {
      id: "fox",
      name: "Fox Meyer",
      unit: "Field Operations",
      role: "Field Operative",
      initials: "FM",
      color: "#78d2be",
      fileNo: "SER-000-008",
      details: {
        role: "Field Operative",
        dept: "Field Operations",
        clearance: "LEVEL 3",
        status: "ON INVESTIGATION",
      },
      stats: { FIELDWORK: 8, ANALYSIS: 9, COMBAT: 5, OBSERVATION: 7 },
      bio: "Former TFBI investigator who separated from the bureau, leaving a single paper record behind. In 2015 in Nevada he logged Krondakhyr telemetry before the source self-destructed; the event remains officially filed as weather balloon debris. Serves as a field operative, assigned to investigation of anomalous and unexplained events.",
      notes: [
        "Sole documented witness of the 2015 Nevada telemetry event.",
        "Field assignments: anomalous events and unexplained incidents.",
        "Telemetry logs from Nevada 2015 archived at Level 3.",
        "Maintains the anomalous materials registry.",
      ],
    },
    {
      id: "cassandra",
      name: "Cassandra Laurent",
      unit: "Field Operations",
      role: "Field Operative",
      initials: "CL",
      color: "#a08ce6",
      fileNo: "SER-000-006",
      details: {
        role: "Field Operative",
        dept: "Field Operations",
        clearance: "LEVEL 4",
        status: "ON CALLS",
      },
      stats: { FIELDWORK: 6, ANALYSIS: 9, COMBAT: 3, DIPLOMACY: 8 },
      bio: "Field operative with a contact network spanning political and journalistic circles in fifteen languages. Identified the Brussels leak ahead of the relevant intelligence committee. Manages SERPENT's relationships with both the intelligence community and the open-source intelligence community, and runs field liaison on active operations.",
      notes: [
        "Contact book audited and classified at Level 4.",
        "Operational reference: Brussels leak (identified ahead of committee).",
        "Liaison for the French OSINT community.",
        "Handles informal information exchanges on behalf of the Directorate.",
      ],
    },
    {
      id: "james",
      name: "James Brown",
      unit: "Field Operations",
      role: "Field Operative",
      initials: "JB",
      color: "#d4af37",
      fileNo: "SER-000-011",
      details: {
        role: "Field Operative",
        dept: "Field Operations",
        clearance: "LEVEL 5",
        status: "ON LEAVE",
      },
      stats: { FIELDWORK: 9, ANALYSIS: 6, COMBAT: 9, DIPLOMACY: 8 },
      bio: "Senior field operative with a long, largely redacted service record across four decades of deniable operations. Specializes in entries, exits and occasions where both are meant to be impossible. Notable for an unbroken operational success rate that the Audit Office considers statistically suspicious and the Directorate considers excellent. Remains on active roster at own insistence.",
      notes: [
        "Four vehicle incident reports filed this quarter; all marked 'expected'.",
        "Audit Office inquiries pending regarding mission report brevity.",
        "Martini preferences on file; not an operational matter.",
        "Currently on approved leave. Reachable, per usual, immediately.",
      ],
    },
    {
      id: "amir",
      name: "Amir Hussaini",
      unit: "B.T.R.U.",
      role: "Team Leader, Breacher & Explosives",
      initials: "AH",
      color: "#e69678",
      fileNo: "SER-000-003",
      details: {
        role: "Team Leader, Breacher & Explosives Expert",
        dept: "B.T.R.U. (Borderless Tactical Response Unit)",
        clearance: "LEVEL 4",
        status: "ON SITE",
      },
      stats: { LEADERSHIP: 8, COMBAT: 8, DEMOLITIONS: 10, FIELDWORK: 9 },
      bio: "Team leader of B.T.R.U. Breacher and demolitions expert with a background in structural engineering learned from his father. In a prior field operation he mapped a bazaar's blasting requirements from memory ahead of the briefing. Promoted to command of the unit by the Agency after extensive field service.",
      notes: [
        "Authorized for demolition planning and execution.",
        "Structural engineering background (family trade).",
        "BTRU reports directly to Management.",
        "Unit strength: three (Hussaini, Häyhä, Adams).",
      ],
    },
    {
      id: "mikko",
      name: "Mikko Häyhä",
      unit: "B.T.R.U.",
      role: "Marksman & Medic",
      initials: "MH",
      color: "#b4dce6",
      fileNo: "SER-000-010",
      details: {
        role: "Marksman & Medic",
        dept: "B.T.R.U. (Borderless Tactical Response Unit)",
        clearance: "LEVEL 4",
        status: "ON SITE",
      },
      stats: { MARKSMANSHIP: 10, MEDICAL: 8, STEALTH: 9, FIELDWORK: 10 },
      bio: "Marksman and medic from eastern Finland. Served eleven days at minus forty in Svalbard guarding a site officially logged as a meteor impact, where SERPENT recruited him. Assigned to BTRU alongside Hussaini and Adams; provides overwatch and field medical support for unit operations.",
      notes: [
        "Cold-weather operations specialist.",
        "Designated rifle on the equipment register: Aila.",
        "Certified for field trauma care.",
        "Possible relation to a Winter War-era marksman: unconfirmed.",
      ],
    },
    {
      id: "gabriel",
      name: "Gabriel Adams",
      unit: "B.T.R.U.",
      role: "Operator & Observer",
      initials: "GA",
      color: "#78b4e6",
      fileNo: "SER-000-012",
      details: {
        role: "Operator & Observer",
        dept: "B.T.R.U. (Borderless Tactical Response Unit)",
        clearance: "LEVEL 3",
        status: "ON SITE",
      },
      stats: { FIELDWORK: 8, OBSERVATION: 9, COMBAT: 7, ANALYSIS: 6 },
      bio: "Operator and observer in B.T.R.U. Handles surveillance, close protection and field observation for unit operations. Background includes combat training in the Baltimore area; further details are not on record.",
      notes: [
        "BTRU field observation: primary assignment.",
        "Maintains surveillance equipment for the unit.",
        "Personal training background: partially documented.",
        "Operational reports filed after every deployment.",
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

  // sidebar: unit first, then role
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
    var un = document.createElement("span");
    un.className = "pf-row-role";
    un.textContent = f.unit + " · " + f.role;
    row.appendChild(nm);
    row.appendChild(un);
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
  statusbar.textContent = "Confidential. Unauthorized access is a Form 88-P offense.";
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

  function statRow(label, val) {
    var pct = Math.max(0, Math.min(10, val)) * 10;
    return (
      '<div class="pf-stat">' +
      '<span class="pf-stat-l">' + esc(label) + "</span>" +
      '<span class="pf-bar"><span class="pf-bar-fill" style="width:' + pct + '%"></span></span>' +
      '<span class="pf-stat-v">' + val + "/10</span>" +
      "</div>"
    );
  }

  function render() {
    rows.forEach(function (r, i) {
      r.classList.toggle("sel", i === sel);
    });
    var f = FILES[sel];
    var html = '<div class="pf-stamp">CLASSIFIED</div>';

    // head: portrait (larger) + name
    html += '<div class="pf-head">';
    html += '<div class="pf-photo-frame" data-pid="' + esc(f.id) + '" data-ini="' + esc(f.initials) + '" data-col="' + f.color + '"></div>';
    html += '<div><div class="pf-name">' + esc(f.name) + "</div>";
    html += '<div class="pf-fileno">FILE NO. ' + esc(f.fileNo) + " \u2014 EYES ONLY</div></div></div>";

    // DETAILS
    html += '<div class="pf-sec">DETAILS</div>';
    html += '<div class="pf-grid">';
    html += fieldRow("UNIT", f.unit);
    html += fieldRow("ROLE", f.details.role);
    html += fieldRow("DEPARTMENT", f.details.dept);
    html += fieldRow("CLEARANCE", f.details.clearance);
    html += fieldRow("STATUS", f.details.status);
    html += "</div>";

    // STATS
    html += '<div class="pf-sec">STATS</div>';
    if (f.stats) {
      html += '<div class="pf-stats">';
      for (var sl in f.stats) html += statRow(sl, f.stats[sl]);
      html += "</div>";
    } else {
      html += '<div class="pf-stats pf-stats-void">WITHHELD PENDING ASSESSMENT</div>';
    }

    // BIO
    html += '<div class="pf-sec">BIO</div>';
    html += '<p class="pf-bio">' + esc(f.bio) + "</p>";

    // NOTES
    html += '<div class="pf-sec">NOTES</div>';
    html += '<ul class="pf-notes">';
    f.notes.forEach(function (n) {
      html += "<li>" + esc(n) + "</li>";
    });
    html += "</ul>";

    page.innerHTML = html;
    page.scrollTop = 0;

    // portrait: real PNG, initials block as fallback
    var frame = page.querySelector(".pf-photo-frame");
    if (frame) {
      var img = document.createElement("img");
      img.className = "pf-photo-img";
      img.alt = f.name;
      img.src = "/assets/personnel/" + f.id + ".png";
      img.onerror = function () {
        frame.innerHTML = '<div class="pf-photo" style="background:' + f.color + '">' + esc(f.initials) + "</div>";
      };
      frame.appendChild(img);
    }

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
